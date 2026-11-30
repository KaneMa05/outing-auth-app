import XCTest

final class NativePracticeExamplesScreenTests: XCTestCase {
    private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
        XCTAssertTrue(element.waitForExistence(timeout: 10))
        for _ in 0..<8 {
            if element.isHittable { return }
            app.swipeUp()
        }
        XCTAssertTrue(element.isHittable)
    }
    private func verifyCompletedResultAndHistory(mode: String) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--native-practice-examples-fixture", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        if mode == "personality" { app.launchArguments.append("--examples-personality") }
        app.launch()
        let title = app.staticTexts["1. 동료와 협력하여 문제를 해결한 경험을 말씀해주세요."]
        XCTAssertTrue(title.waitForExistence(timeout: 15), "Results must show the same complete title as the admin catalog")
        let playback = app.buttons["practice.playback.toggle.1"]
        reveal(playback, in: app)
        XCTAssertTrue(playback.isEnabled)
        XCTAssertTrue(app.sliders["practice.playback.seek.1"].exists)
        let caption = app.staticTexts["practice.recording-caption.1"]
        XCTAssertTrue(caption.waitForExistence(timeout: 10))
        XCTAssertEqual(caption.label, "녹음에서 확인한 나의 협업 답변입니다.")
        let example = app.buttons["예시답변"]
        reveal(example, in: app); example.tap()
        let answer = app.staticTexts["관리자에 등록된 예시답변입니다. 상황을 확인하고 동료와 협력했습니다."]
        XCTAssertTrue(answer.waitForExistence(timeout: 5))
        reveal(answer, in: app)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "native-\(mode)-registered-example-with-caption"; evidence.lifetime = .keepAlways; add(evidence)
        let records = app.buttons["practice.records"]
        reveal(records, in: app); records.tap()
        let open = app.buttons["practice.record-open.11111111-1111-4111-8111-111111111111"]
        reveal(open, in: app); open.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        reveal(example, in: app)
        if !answer.exists { example.tap() }
        XCTAssertTrue(answer.waitForExistence(timeout: 5), "The registered example must remain in saved history")
        XCTAssertEqual(caption.label, "녹음에서 확인한 나의 협업 답변입니다.")
        XCTAssertTrue(playback.exists)
        app.terminate()
    }
    func testJobResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption() {
        verifyCompletedResultAndHistory(mode: "job")
    }
    func testPersonalityResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption() {
        verifyCompletedResultAndHistory(mode: "personality")
    }
}
