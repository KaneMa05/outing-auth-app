import XCTest
import UIKit

final class StudentWebUITests: XCTestCase {
    private func matchesLoginBackground(_ image: UIImage, x: CGFloat, y: CGFloat) -> Bool {
        guard let cg = image.cgImage, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return false }
        var pixel = [UInt8](repeating: 0, count: 4)
        pixel.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(data: buffer.baseAddress, width: 1, height: 1, bitsPerComponent: 8,
                                          bytesPerRow: 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
            context.translateBy(x: -(x * image.scale), y: -(CGFloat(cg.height) - y * image.scale - 1))
            context.draw(cg, in: CGRect(x: 0, y: 0, width: CGFloat(cg.width), height: CGFloat(cg.height)))
        }
        return abs(Int(pixel[0]) - 5) <= 5 && abs(Int(pixel[1]) - 15) <= 5 && abs(Int(pixel[2]) - 28) <= 5
    }
    func testInterviewLoginColorsBothNativeSafeAreas() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-login-preview", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()
        XCTAssertTrue(app.webViews.buttons["카카오 로그인하기"].waitForExistence(timeout: 60))
        let colored = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let image = app.screenshot().image
            return self.matchesLoginBackground(image, x: 10, y: 10) &&
                self.matchesLoginBackground(image, x: 10, y: image.size.height - 10)
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [colored], timeout: 20), .completed,
                       "The native top and bottom safe areas must match #050f1c without white bands")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "08-interview-login-safe-areas"; screenshot.lifetime = .keepAlways; add(screenshot)
    }
    func testInstalledAppShowsStudentLoginWithoutInstallGate() {
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()
        XCTAssertTrue(app.webViews.textFields["예: 18004"].waitForExistence(timeout: 60),
                      "Installed iOS app must show student login, not the browser install gate")
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "07-student-login"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

final class InterviewUITests: XCTestCase {
    private var app: XCUIApplication!
    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()
        XCTAssertTrue(app.buttons["interview.start"].waitForExistence(timeout: 15))
    }
    private func tap(_ id: String) {
        let button = app.buttons[id]
        XCTAssertTrue(button.waitForExistence(timeout: 5), "Missing native control: \(id)")
        for _ in 0..<5 { if button.isHittable { break }; app.swipeUp() }
        XCTAssertTrue(button.isHittable, "Offscreen native control: \(id)"); button.tap()
    }
    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
    }
    func testNativeQuestionFollowupAndRecordFlow() {
        XCTAssertEqual(app.webViews.count, 0, "Interview preview must render native views")
        capture("01-preparation")
        tap("interview.start")
        XCTAssertTrue(app.staticTexts["협업 중 의견 차이를 해결한 경험을 말씀해주세요."].waitForExistence(timeout: 5))
        capture("02-interview")
        tap("interview.answer")
        XCTAssertTrue(app.staticTexts["그 과정에서 본인이 직접 맡은 역할은 무엇이었나요?"].waitForExistence(timeout: 5))
        capture("03-followup")
        tap("interview.answer"); tap("interview.answer")
        XCTAssertTrue(app.staticTexts["완료한 답변 3개"].waitForExistence(timeout: 5))
        capture("04-result")
        app.segmentedControls.buttons["질문별 기록"].tap()
        XCTAssertTrue(app.staticTexts["2 · 꼬리 질문"].waitForExistence(timeout: 5))
        capture("05-records")
    }
    func testExitCanBeCancelledAndBackgroundEndsInterview() {
        tap("interview.start"); tap("interview.end")
        XCTAssertTrue(app.buttons["계속 면접하기"].waitForExistence(timeout: 5))
        app.buttons["계속 면접하기"].tap()
        XCTAssertTrue(app.buttons["interview.answer"].exists)
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(app.staticTexts["완료한 답변 0개"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["interview.answer"].exists)
        capture("06-background-ended")
    }
}

final class InterviewEnvironmentUITests: XCTestCase {
    func testMissingFirstQuestionReturnsToPreparationInsteadOfEmptyFeedback() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-first-question-failure-fixture"]
        app.launch()
        XCTAssertTrue(app.staticTexts["첫 질문을 시작하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해주세요."].waitForExistence(timeout: 12))
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].exists)
        XCTAssertFalse(app.staticTexts["interview.feedback.title"].exists)
        XCTAssertFalse(app.buttons["interview.result.menu"].exists)
        let capture = XCTAttachment(screenshot: app.screenshot()); capture.name = "첫 질문 실패 · 빈 피드백 대신 재시도 안내"; capture.lifetime = .keepAlways; add(capture)
    }
    func testMicrophoneWaitsForConfirmationBeforeCamera() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-microphone-layout-fixture"]
        app.launch()
        let confirm = app.buttons["interview.check.microphone.confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 15)); XCTAssertFalse(confirm.isEnabled)
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "interview.check.camera").firstMatch.exists)
        app.terminate(); app.launchArguments += ["--interview-microphone-ready-fixture"]; app.launch()
        XCTAssertTrue(confirm.waitForExistence(timeout: 15)); XCTAssertTrue(confirm.isEnabled); XCTAssertTrue(confirm.isHittable)
        XCTAssertTrue(app.staticTexts["면접 준비 · 2/3"].exists)
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "interview.check.camera").firstMatch.exists)
        let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = "마이크 문장 점검 후 직접 확인"; attachment.lifetime = .keepAlways; add(attachment)
        confirm.tap()
        XCTAssertTrue(app.staticTexts["면접 준비 · 3/3"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.check.camera").firstMatch.exists)
    }

    func testEnvironmentChecksBlockStartUntilCompleted() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["interview.check.microphone"].isEnabled)
        XCTAssertFalse(app.buttons["interview.check.camera.step"].isEnabled)
        XCTAssertTrue(app.staticTexts["면접 준비 · 1/3"].exists)
        XCTAssertTrue(app.buttons["interview.check.speaker.confirm"].isHittable)
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].isHittable)
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "interview.check.camera").firstMatch.exists,
                       "The camera preview and outline must not appear in the speaker stage")
        XCTAssertFalse(app.buttons["interview.start"].exists, "Show the interview start action only in the camera stage")
        XCTAssertFalse(app.staticTexts["지금은 면접을 시작할 수 없습니다. 이용 권한을 확인하거나 잠시 후 다시 시도해주세요."].exists)
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "환경 점검 - 스피커 자동 재생 및 카메라 숨김"; attachment.lifetime = .keepAlways; add(attachment)
    }
}


final class InterviewFocusedLiveUITests: XCTestCase {
    func testVoiceOnlyInterviewKeepsCameraLargeAndHidesQuestionCaptionsAndTime() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-live-layout-fixture", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()
        XCTAssertTrue(app.buttons["interview.answer"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["interview.end"].isHittable)
        let camera = app.descendants(matching: .any).matching(identifier: "interview.live-camera").firstMatch
        XCTAssertTrue(camera.exists)
        XCTAssertGreaterThan(camera.frame.height, app.frame.height * 0.45)
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.voice-indicator").firstMatch.exists)
        for id in ["interview.question", "interview.spoken", "interview.transcript", "interview.progress", "interview.avatar"] {
            XCTAssertFalse(app.descendants(matching: .any).matching(identifier: id).firstMatch.exists)
        }
        XCTAssertFalse(app.staticTexts["화면에 표시되면 안 되는 질문"].exists)
        XCTAssertFalse(app.staticTexts["화면에 표시되면 안 되는 답변 자막"].exists)
        XCTAssertFalse(app.buttons["자막 보기"].exists)
        XCTAssertFalse(app.buttons["카메라 켜기"].exists, "Camera must be enabled in preparation, never in the interview")
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "실전 모의면접 - 음성 아이콘과 큰 내 모습"; attachment.lifetime = .keepAlways; add(attachment)
        app.terminate()
        app.launchArguments += ["--interview-live-countdown-fixture"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.answer-countdown").firstMatch.waitForExistence(timeout: 10))
        let pause = XCTAttachment(screenshot: app.screenshot()); pause.name = "실전 면접 - 답변 후 다음 질문 카운트다운"; pause.lifetime = .keepAlways; add(pause)
        app.terminate()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-connecting-layout-fixture"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.interviewer.loading").firstMatch.waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts["interview.starting-message"].label, "면접이 곧 시작됩니다")
        XCTAssertTrue(app.staticTexts["interview.starting-message"].isHittable)
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.live-camera").firstMatch.exists)
        XCTAssertFalse(app.buttons["interview.answer"].isEnabled)
        let connecting = XCTAttachment(screenshot: app.screenshot()); connecting.name = "AI 면접관 연결 스켈레톤"; connecting.lifetime = .keepAlways; add(connecting)
    }
}


final class InterviewQuotaMenuUITests: XCTestCase {
    func testMenuShowsAllowanceAndRequiresConfirmationWithoutChargingOnClose() {
        let app = XCUIApplication(); app.launchArguments = ["--interview-menu-preview"]; app.launch()
        let ai = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "실전 모의면접")).firstMatch
        XCTAssertTrue(ai.waitForExistence(timeout: 20))
        XCTAssertTrue(ai.label.contains("총 10회 · 가능 10회"))
        let menu = XCTAttachment(screenshot: app.screenshot()); menu.name = "모의면접 메뉴 - 총 횟수와 가능 횟수"; menu.lifetime = .keepAlways; add(menu)
        ai.tap()
        XCTAssertTrue(app.webViews.staticTexts["모의면접 횟수가 차감됩니다."].waitForExistence(timeout: 5))
        XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "질문과 답변에 따라 최대 20분")).firstMatch.exists)
        XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "충분한 시간을 확보하고 조용한 장소")).firstMatch.exists)
        XCTAssertTrue(app.webViews.staticTexts["중간에 종료하더라도 모의면접 횟수가 차감됩니다."].exists)
        XCTAssertFalse(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "환경 점검만 하거나 닫으면")).firstMatch.exists)
        let popup = XCTAttachment(screenshot: app.screenshot()); popup.name = "모의면접 진행 확인"; popup.lifetime = .keepAlways; add(popup)
        app.webViews.buttons["닫기"].tap()
        XCTAssertTrue(ai.exists)
        XCTAssertFalse(app.webViews.buttons["면접 준비하기"].exists)
        ai.tap(); app.webViews.buttons["진행"].tap()
        XCTAssertFalse(app.webViews.buttons["면접 준비하기"].exists, "No intermediate bridge button")
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].waitForExistence(timeout: 10))
    }
}


final class InterviewFinalFeedbackUITests: XCTestCase {
    func testFeedbackGroupsQuestionTranscriptAndJobEvidence() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview","--interview-legacy-fixture","--interview-feedback-layout-fixture"]
        app.launch()
        XCTAssertTrue(app.staticTexts["interview.feedback.title"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["동료와 의견이 달랐던 경험을 말씀해 주시겠습니까?"].exists)
        XCTAssertFalse(app.staticTexts["동료와 의견이 달랐던 경험을 말해보라"].exists)
        XCTAssertFalse(app.staticTexts["네.감사합니다. 동료와 의견이 달랐던 경험을 말씀해 주시겠습니까?"].exists)
        XCTAssertFalse(app.staticTexts["질문 음성 자막과 고정 대본의 표현이 다릅니다. 녹음과 함께 확인해주세요."].exists)
        app.descendants(matching: .any).matching(identifier: "interview.feedback.transcript.0").firstMatch.tap()
        XCTAssertTrue(app.staticTexts["서로의 근거를 확인한 뒤 역할을 나누었습니다."].exists)
        let attachment = XCTAttachment(screenshot: app.screenshot());attachment.name="최종 면접 피드백";attachment.lifetime = .keepAlways;add(attachment)
        app.terminate(); app.launchArguments += ["--interview-feedback-acronym-fixture"]; app.launch()
        XCTAssertTrue(app.staticTexts["V-PASS와 AIS의 차이를 말씀해 주시겠습니까?"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["V-PASS와 AIS의 목적을 구분했습니다."].exists)
        app.descendants(matching: .any).matching(identifier: "interview.feedback.transcript.0").firstMatch.tap()
        XCTAssertTrue(app.staticTexts["V-PASS는 위치 확인을 돕습니다. AIS와 목적이 다릅니다."].exists)
        let acronym = XCTAttachment(screenshot: app.screenshot()); acronym.name = "피드백 영어 표기 V-PASS AIS"; acronym.lifetime = .keepAlways; add(acronym)

    }
    func testDetailedFeedbackSeparatesMyAnswerFromThreeFeedbackSections() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-feedback-layout-fixture"]
        app.launch()
        let details = app.descendants(matching: .any).matching(identifier: "interview.feedback.details").firstMatch
        XCTAssertTrue(details.waitForExistence(timeout: 12)); details.tap()
        XCTAssertTrue(app.staticTexts["잘한 점"].exists)
        XCTAssertTrue(app.staticTexts["내 답변에서"].firstMatch.exists)
        XCTAssertTrue(app.staticTexts["AI 피드백"].firstMatch.exists)
        XCTAssertTrue(app.staticTexts["상대의 판단 근거를 먼저 확인한 행동이 드러납니다."].exists)
        let first = XCTAttachment(screenshot: app.screenshot()); first.name = "상세 피드백 · 내 답변과 AI 피드백 구분"; first.lifetime = .keepAlways; add(first)
        for _ in 0..<4 where !app.staticTexts["보완할 점"].isHittable { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["보완할 점"].isHittable)
        XCTAssertTrue(app.staticTexts["역할을 나눈 기준과 본인의 구체적인 기여를 덧붙여 주세요."].exists)
        for _ in 0..<4 where !app.staticTexts["다음 연습"].isHittable { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["다음 연습"].isHittable)
        XCTAssertTrue(app.staticTexts["판단 근거와 결과를 연결해 한 번 더 답변해 보세요."].exists)
        let next = XCTAttachment(screenshot: app.screenshot()); next.name = "상세 피드백 · 보완할 점과 다음 연습"; next.lifetime = .keepAlways; add(next)
        XCTAssertTrue(app.buttons["interview.result.menu"].isHittable)
    }
    #if INTERVIEW_TEST_APP
    func testFinishedInterviewReturnsToTheExistingMockMenu() {
        let app = XCUIApplication()
        app.launchArguments = ["--focused-practice-entry-fixture", "--interview-feedback-layout-fixture"]
        app.launch()
        let menu = app.buttons["focused.practice.menu.ai"]
        XCTAssertTrue(menu.waitForExistence(timeout: 12)); menu.tap()
        let back = app.buttons["interview.result.menu"]
        XCTAssertTrue(back.waitForExistence(timeout: 12)); XCTAssertTrue(back.isHittable); back.tap()
        XCTAssertTrue(menu.waitForExistence(timeout: 10)); XCTAssertTrue(menu.isHittable)
        menu.tap(); XCTAssertTrue(back.waitForExistence(timeout: 12))
    }
    #endif
}

#if INTERVIEW_TEST_APP
final class InterviewTestFlightStartupUITests: XCTestCase {
    func testReleaseStartsInterviewTestAppWithoutLaunchArguments() {
        let app = XCUIApplication(); app.launchArguments = []; app.launch()
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.testflight.root").firstMatch.waitForExistence(timeout: 15))
        app.terminate()
    }
}
#endif

final class InterviewFixedVoiceUITests: XCTestCase {
    func testSelectorHiddenForOrdinaryPreviewAndExplicitlyOptedInForAuthorizedFixture() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.switches["interview.fixed-test.selector"].exists)
        app.terminate(); app.launchArguments += ["--interview-fixed-test-layout-fixture"]; app.launch()
        let toggle = app.switches["interview.fixed-test.selector"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 15)); XCTAssertTrue(toggle.isHittable)
        XCTAssertEqual(toggle.value as? String, "0")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        XCTAssertTrue(app.staticTexts["테스트 전용 · 직무 3개 → 인성 2개 · 최소 15분, 최대 20분 · 이용 횟수 차감 적용"].waitForExistence(timeout: 5))
        XCTAssertEqual(toggle.value as? String, "1")
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].isHittable)
        let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = "고정 질문 테스트 - 명시적 선택 및 시간 안내"; attachment.lifetime = .keepAlways; add(attachment)
    }
}


final class InterviewRecordsUITests: XCTestCase {
    func testRecordsEntrySkipsPreparationAndCapture() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-records-entry-fixture"]
        app.launch()
        XCTAssertTrue(app.staticTexts["무료 테스트 기록은 결과 화면에서만 확인할 수 있습니다."].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["interview.check.speaker.play"].exists)
        XCTAssertFalse(app.buttons["interview.check.microphone.confirm"].exists)
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "interview.check.camera").firstMatch.exists)
        XCTAssertFalse(app.buttons["interview.start"].exists)
        let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = "모의면접 기록 바로 열기 · 환경 점검 없음"; attachment.lifetime = .keepAlways; add(attachment)
    }
}


final class InterviewLocalVideoUITests: XCTestCase {
    func testPendingVideoAllowsRetryAndDeviceOnlyDeletionWithoutRemovingFeedback() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-video-pending-fixture"]
        app.launch()
        let retry = app.buttons["interview.video.retry.a1111111-1111-4111-8111-111111111111"]
        XCTAssertTrue(retry.waitForExistence(timeout: 15)); XCTAssertTrue(retry.isHittable)
        XCTAssertTrue(app.staticTexts["면접 영상 · 본인 답변 음성"].exists)
        XCTAssertTrue(app.staticTexts["이 기기에만 저장됩니다."].exists)
        XCTAssertFalse(app.buttons["영상 보기"].exists, "Do not advertise a silent, unfinished movie as complete")
        let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = "본인 영상·답변 음성 저장 및 재시도"; attachment.lifetime = .keepAlways; add(attachment)
        app.buttons["영상 삭제"].tap()
        XCTAssertTrue(app.staticTexts["이 기기의 영상만 삭제합니다. 서버의 녹음과 피드백은 유지됩니다."].waitForExistence(timeout: 5))
        let confirm = app.buttons.matching(identifier: "영상 삭제").allElementsBoundByIndex.last { $0.isHittable }
        XCTAssertNotNil(confirm); confirm?.tap()
        XCTAssertFalse(retry.exists)
        XCTAssertTrue(app.staticTexts["interview.feedback.title"].exists)
    }
}


final class InterviewDatedRecordsUITests: XCTestCase {
    func testDateRowsKeepVideoActionWithItsRunAndAvoidDuplicateVideoSections() {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-records-list-fixture"]
        app.launch()
        XCTAssertTrue(app.staticTexts["2026.12.02 20:30"].waitForExistence(timeout: 15))
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label == %@", "2026.12.02 20:30")).count, 1)
        XCTAssertTrue(app.staticTexts["2026.12.01 18:05"].exists)
        XCTAssertFalse(app.staticTexts["면접 준비 화면을 불러오고 있습니다."].exists)
        XCTAssertFalse(app.staticTexts["interview.notice"].exists, "Do not leave an empty notice card below the list")
        XCTAssertTrue(app.buttons["interview.record.open.a1111111-1111-4111-8111-111111111111"].exists)
        let video = app.buttons["interview.record.retry.a1111111-1111-4111-8111-111111111111"]
        XCTAssertTrue(video.exists); XCTAssertTrue(video.isHittable); XCTAssertGreaterThanOrEqual(video.frame.height, 44)
        XCTAssertTrue(app.staticTexts["이 기기에 저장된 영상 없음"].exists)
        XCTAssertFalse(app.staticTexts["이 기기에 저장된 영상"].exists)
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "T11:30")).count, 0)
        let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = "날짜별 모의면접 기록과 회차별 영상"; attachment.lifetime = .keepAlways; add(attachment)
    }
}

/// Exercises the TestFlight root's real typed navigation path, not a standalone practice view.
final class FocusedPracticeEntryUITests: XCTestCase {
    private func verifyEntry(mode: String) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--focused-practice-entry-fixture", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launch()
        let menu = app.buttons["focused.practice.menu.\(mode)"]
        XCTAssertTrue(menu.waitForExistence(timeout: 10)); menu.tap()
        let opened = app.buttons["practice.quick-start"].waitForExistence(timeout: 8)
        if !opened {
            let capture = XCTAttachment(screenshot: app.screenshot()); capture.name = "focused-practice-entry-failure"; capture.lifetime = .keepAlways; add(capture)
            print("FOCUSED_ENTRY_STATE: \(app.state.rawValue)\n\(app.debugDescription)")
        }
        XCTAssertTrue(opened, "Menu entry must keep the app alive and open native preparation")
        let capture = XCTAttachment(screenshot: app.screenshot()); capture.name = "focused-practice-\(mode)-preparation"; capture.lifetime = .keepAlways; add(capture)
        app.buttons["practice.question-catalog"].tap()
        XCTAssertTrue(app.segmentedControls["practice.catalog-answer-filter"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertEqual(app.segmentedControls.matching(identifier: "practice.catalog-answer-filter").count, 1)
        XCTAssertFalse(app.buttons["practice.back"].exists, "The root close action must not replace the catalog's native back action")
        let back = app.navigationBars["질문 골라 연습"].buttons.firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 8)); back.tap()
        XCTAssertTrue(app.buttons["practice.quick-start"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["practice.quick-start"].isEnabled)
        app.buttons["practice.back"].tap()
        XCTAssertTrue(menu.waitForExistence(timeout: 10), "Back must return to the existing menu")
        menu.tap()
        XCTAssertTrue(app.buttons["practice.quick-start"].waitForExistence(timeout: 10), "Reopening must create a fresh practice flow")
        app.buttons["practice.back"].tap()
        XCTAssertTrue(menu.waitForExistence(timeout: 10))
        app.terminate()
    }
    func testJobEntryFromActualTestFlightRoot() { verifyEntry(mode: "job") }
    func testPersonalityEntryFromActualTestFlightRoot() { verifyEntry(mode: "personality") }
    func testAIEntryKeepsItsExistingTypedNavigationPath() {
        continueAfterFailure = false
        let app = XCUIApplication(); app.launchArguments = ["--focused-practice-entry-fixture"]; app.launch()
        let menu = app.buttons["focused.practice.menu.ai"]
        XCTAssertTrue(menu.waitForExistence(timeout: 10)); menu.tap()
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].waitForExistence(timeout: 12))
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(menu.waitForExistence(timeout: 10))
        app.terminate()
    }
}
