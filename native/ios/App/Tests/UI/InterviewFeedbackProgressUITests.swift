import XCTest

final class InterviewFeedbackProgressUITests: XCTestCase {
    private func launch(_ fixture: String, extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-feedback-layout-fixture", fixture] + extra
        app.launch()
        XCTAssertTrue(app.staticTexts["interview.feedback.title"].waitForExistence(timeout: 12))
        return app
    }
    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
    }
    private func verifyRecordingAndTranscript(_ app: XCUIApplication) {
        let transcript = app.descendants(matching: .any).matching(identifier: "interview.feedback.transcript.0").firstMatch
        let footer = app.buttons["interview.result.menu"]
        XCTAssertTrue(footer.waitForExistence(timeout: 5))
        let topLimit = app.frame.minY + app.frame.height * 0.15
        let bottomLimit = footer.frame.minY - 20
        for _ in 0..<10 {
            if transcript.exists, transcript.isHittable, transcript.frame.height > 0,
               transcript.frame.minY >= topLimit, transcript.frame.maxY <= bottomLimit { break }
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55))
            let destination = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: transcript.exists && transcript.frame.minY < topLimit ? 0.75 : 0.35))
            start.press(forDuration: 0.05, thenDragTo: destination)
        }
        XCTAssertTrue(app.staticTexts["본인 녹음"].firstMatch.exists)
        XCTAssertTrue(transcript.isHittable)
        XCTAssertGreaterThanOrEqual(transcript.frame.minY, topLimit)
        XCTAssertLessThanOrEqual(transcript.frame.maxY, bottomLimit)
        transcript.tap()
        XCTAssertTrue(app.staticTexts["서로의 근거를 확인한 뒤 역할을 나누었습니다."].waitForExistence(timeout: 5))
        XCTAssertTrue(footer.isHittable)
    }
    func testPartialFeedbackShowsHonestRemainingProgressAndKeepsAnswersAvailable() {
        let app = launch("--interview-feedback-progress-fixture")
        XCTAssertTrue(app.staticTexts["직무 답변의 내용을 검토하고 있어요"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["판단의 이유와 행동 순서를 설명했습니다."].exists)
        XCTAssertTrue(app.staticTexts["먼저 준비된 피드백을 확인할 수 있어요. 나머지 결과도 완료되면 자동으로 표시됩니다."].exists)
        XCTAssertTrue(app.buttons["interview.feedback.refresh"].exists)
        XCTAssertFalse(app.staticTexts["분석 완료 여부를 확인해야 합니다. 자동으로 다시 실행하지 않습니다."].exists)
        capture(app, "피드백 · 먼저 준비된 결과와 직무 검토 진행")
        verifyRecordingAndTranscript(app)
        capture(app, "피드백 처리 중 · 본인 녹음과 자막 유지")
    }
    func testUnknownResultShowsFriendlyStatusAndReadOnlyRefreshRecovers() {
        let app = launch("--interview-feedback-unknown-fixture")
        XCTAssertTrue(app.staticTexts["피드백 준비가 지연되고 있어요"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["완료 상태를 자동으로 확인하고 있어요. 녹음과 자막은 먼저 확인할 수 있습니다."].exists)
        XCTAssertFalse(app.buttons["interview.feedback.retry"].exists)
        XCTAssertFalse(app.staticTexts["분석 완료 여부를 확인해야 합니다. 자동으로 다시 실행하지 않습니다."].exists)
        XCTAssertTrue(app.buttons["interview.result.menu"].isHittable)
        capture(app, "피드백 · 완료 상태 확인과 결과 다시 확인")
        app.buttons["interview.feedback.refresh"].tap()
        XCTAssertTrue(app.staticTexts["판단의 이유와 행동 순서를 설명했습니다."].waitForExistence(timeout: 8))
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "interview.feedback.progress").firstMatch.exists)
        verifyRecordingAndTranscript(app)
        capture(app, "기존 피드백 결과 확인 완료 · 본인 답변과 목록 버튼")
    }
    func testFeedbackRetryRequiresConfirmationAndKeepsSavedAnswers() {
        let app = launch("--interview-feedback-unknown-fixture", extra: ["--interview-feedback-retry-fixture"])
        XCTAssertTrue(app.staticTexts["피드백을 완료하지 못했어요"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["저장된 녹음과 답변으로 피드백을 다시 만들 수 있어요."].exists)
        let retry = app.buttons["interview.feedback.retry"]
        XCTAssertTrue(retry.waitForExistence(timeout: 8)); retry.tap()
        XCTAssertTrue(app.alerts["피드백을 다시 만들까요?"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.alerts.staticTexts["이 면접의 저장된 녹음과 답변으로 피드백을 다시 만듭니다."].exists)
        capture(app, "피드백 다시 만들기 확인 · 저장된 녹음과 답변 재사용")
        app.alerts.buttons["취소"].tap()
        XCTAssertFalse(app.staticTexts["저장된 답변으로 피드백을 다시 만들었습니다."].exists)
        capture(app, "피드백 다시 만들기 취소 · 기존 상태 보존")
        retry.tap(); app.alerts.buttons["다시 만들기"].tap()
        XCTAssertTrue(app.staticTexts["저장된 답변으로 피드백을 다시 만들었습니다."].waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["interview.feedback.retry"].exists)
        verifyRecordingAndTranscript(app)
        capture(app, "확인 후 피드백 다시 만들기 · 저장 답변과 목록 버튼 유지")
    }
    func testQuestionDeliveryFailureIsClearlyShownOnTheInterruptedResult() {
        let app = launch("--interview-delivery-error-fixture")
        XCTAssertEqual(app.staticTexts["interview.feedback.title"].label, "면접이 중단되었어요")
        let failure = app.staticTexts["interview.delivery.failure"]
        XCTAssertTrue(failure.waitForExistence(timeout: 8))
        XCTAssertEqual(failure.label, "질문 음성을 끝까지 전달하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해주세요.")
        XCTAssertFalse(app.staticTexts["면접이 종료되었습니다. 기록을 확인해주세요."].exists)
        XCTAssertTrue(app.buttons["interview.result.menu"].isHittable)
        capture(app, "질문 전달 실패 · 중단 안내와 기존 기록")
        verifyRecordingAndTranscript(app)
        capture(app, "질문 전달 실패 후 · 본인 녹음과 자막 유지")
    }
    func testTwoSecondAnswerCountdownIsShownInTheLivePreview() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "--interview-live-layout-fixture", "--interview-live-countdown-fixture"]
        app.launch()
        let countdown = app.descendants(matching: .any).matching(identifier: "interview.answer-countdown").firstMatch
        XCTAssertTrue(countdown.waitForExistence(timeout: 10))
        XCTAssertTrue(countdown.label.contains("다음 질문까지 2초"))
        capture(app, "실전 모의면접 · 답변 종료 확인 2초")
    }
}
