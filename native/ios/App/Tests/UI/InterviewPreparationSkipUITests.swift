import XCTest

final class InterviewPreparationSkipUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    private func preview(approved: Bool, microphonePreparation: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--interview-legacy-fixture", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        if approved { app.launchArguments.append("--interview-fixed-test-layout-fixture") }
        if microphonePreparation { app.launchArguments.append("--interview-microphone-layout-fixture") }
        app.launch()
        return app
    }

    func testOrdinaryPreparationHasNoSkipEntry() {
        let app = preview(approved: false)
        XCTAssertTrue(app.buttons["interview.check.speaker.play"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["interview.preparation.skip"].exists)
        XCTAssertFalse(app.buttons["interview.start"].exists)
    }

    func testApprovedRandomEntryOpensAudioOnlyWithoutSpeakerMicOrCameraConfirmation() {
        let app = preview(approved: true)
        let skip = app.buttons["interview.preparation.skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 15))
        XCTAssertTrue(skip.isEnabled); XCTAssertTrue(skip.isHittable)
        let fixed = app.switches["interview.fixed-test.selector"]
        XCTAssertTrue(fixed.exists); XCTAssertEqual(fixed.value as? String, "0")
        skip.tap()
        XCTAssertTrue(app.buttons["interview.answer"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.preparation.skipped").firstMatch.exists)
        XCTAssertFalse(app.buttons["interview.check.speaker.play"].exists)
        XCTAssertFalse(app.buttons["interview.check.microphone.confirm"].exists)
        XCTAssertFalse(app.staticTexts["면접 준비 · 3/3"].exists)
        XCTAssertFalse(app.staticTexts["interview.fixed-test.badge"].exists)
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.live-camera").firstMatch.label.contains("카메라 미사용"))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "테스트 계정 준비 생략 · 랜덤 음성 화면"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        for _ in 0..<3 { app.buttons["interview.answer"].tap() }
        XCTAssertTrue(app.staticTexts["interview.feedback.title"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.preparation.skipped").firstMatch.exists)
    }

    func testApprovedFixedEntryRetainsItsExplicitSelection() {
        let app = preview(approved: true)
        let skip = app.buttons["interview.preparation.skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 15))
        let fixed = app.switches["interview.fixed-test.selector"]
        fixed.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        let selected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            fixed.value as? String == "1"
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 5), .completed)
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            skip.exists && skip.isEnabled && skip.isHittable
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 5), .completed)
        skip.tap()
        XCTAssertTrue(app.buttons["interview.answer"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["interview.fixed-test.badge"].exists)
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.preparation.skipped").firstMatch.exists)
    }

    func testApprovedAccountCanLeaveTheBlockedMicrophonePreparation() {
        let app = preview(approved: true, microphonePreparation: true)
        XCTAssertTrue(app.staticTexts["면접 준비 · 2/3"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["interview.check.microphone.confirm"].isEnabled)
        let skip = app.buttons["interview.preparation.skip"]
        XCTAssertTrue(skip.isHittable)
        skip.tap()
        XCTAssertTrue(app.buttons["interview.answer"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "interview.preparation.skipped").firstMatch.exists)
    }
}
