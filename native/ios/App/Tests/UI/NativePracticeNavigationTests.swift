import XCTest

final class NativePracticeNavigationTests: XCTestCase {
    func testBothModesPushNativePreparationAndReturnToList() {
        let app = XCUIApplication(); app.launchArguments = ["--native-practice-navigation-fixture"]; app.launch()
        for mode in ["job", "personality"] {
            let menu = app.buttons["native.menu.\(mode)"]; XCTAssertTrue(menu.waitForExistence(timeout: 10)); menu.tap()
            XCTAssertTrue(app.buttons["practice.back"].waitForExistence(timeout: 10))
            XCTAssertTrue(app.staticTexts["베타"].exists)
            XCTAssertTrue(app.buttons["practice.quick-start"].exists)
            XCTAssertTrue(app.buttons["practice.question-catalog"].exists)
            app.buttons["practice.question-catalog"].tap()
            XCTAssertTrue(app.segmentedControls["practice.catalog-answer-filter"].waitForExistence(timeout: 10))
            XCTAssertEqual(app.segmentedControls.matching(identifier: "practice.catalog-answer-filter").count, 1)
            app.navigationBars["질문 골라 연습"].buttons.firstMatch.tap()
            XCTAssertTrue(app.buttons["practice.quick-start"].waitForExistence(timeout: 8))
            let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = "native-\(mode)-preparation"; attachment.lifetime = .keepAlways; add(attachment)
            app.buttons["practice.back"].tap(); XCTAssertTrue(menu.waitForExistence(timeout: 10))
        }
    }
}

final class NativePracticeAnswerStatusUITests: XCTestCase {
    private func verifyCatalog(mode: String) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--interview-native-preview", "--practice-catalog-status-fixture", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        if mode == "personality" { app.launchArguments.append("--practice-status-personality") }
        app.launch()
        let catalog = app.buttons["practice.question-catalog"].firstMatch
        XCTAssertTrue(catalog.waitForExistence(timeout: 15)); catalog.tap()
        let filters = app.segmentedControls["practice.catalog-answer-filter"].firstMatch
        XCTAssertTrue(filters.waitForExistence(timeout: 10))
        XCTAssertEqual(app.segmentedControls.matching(identifier: "practice.catalog-answer-filter").count, 1)
        XCTAssertTrue(app.navigationBars["질문 골라 연습"].buttons.firstMatch.exists)
        XCTAssertEqual(app.staticTexts["practice.catalog-counts"].firstMatch.label, "질문 3개 · 완료 1 · 미완료 2")
        filters.buttons["답변 완료"].tap()
        XCTAssertTrue(app.buttons["practice.question-start.status-done"].firstMatch.exists)
        XCTAssertFalse(app.buttons["practice.question-start.status-todo"].firstMatch.exists)
        XCTAssertTrue(app.staticTexts["practice.question-progress.status-done"].firstMatch.label.hasPrefix("답변 완료 · 1회"))
        filters.buttons["답변 미완료"].tap()
        XCTAssertFalse(app.buttons["practice.question-start.status-done"].firstMatch.exists)
        XCTAssertTrue(app.buttons["practice.question-start.status-todo"].firstMatch.exists)
        XCTAssertTrue(app.staticTexts["practice.question-progress.status-todo"].firstMatch.label.hasPrefix("답변 미완료 · 0회"))
        filters.buttons["전체"].tap()
        app.buttons["practice.favorite.status-done"].firstMatch.tap()
        app.segmentedControls["practice.catalog-favorites-only"].firstMatch.buttons["즐겨찾기"].tap()
        XCTAssertEqual(app.staticTexts["practice.catalog-counts"].firstMatch.label, "질문 1개 · 완료 1 · 미완료 0")
        filters.buttons["답변 미완료"].tap()
        XCTAssertTrue(app.staticTexts["선택한 조건에 답변 미완료 질문이 없습니다."].firstMatch.exists)
        app.segmentedControls["practice.catalog-favorites-only"].firstMatch.buttons["전체 질문"].tap()
        app.buttons["practice.catalog-field"].firstMatch.tap(); app.buttons["두 번째 분야"].firstMatch.tap()
        XCTAssertEqual(app.staticTexts["practice.catalog-counts"].firstMatch.label, "질문 1개 · 완료 0 · 미완료 1")
        XCTAssertTrue(app.buttons["practice.question-start.status-other"].firstMatch.exists)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "answer-filter-\(mode)"; shot.lifetime = .keepAlways; add(shot)
        app.navigationBars["질문 골라 연습"].buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["practice.quick-start"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["practice.quick-start"].isEnabled)
        app.terminate()
    }
    func testJobSavedAnswersFilterWithFavoritesAndFields() { verifyCatalog(mode: "job") }
    func testPersonalitySavedAnswersFilterWithFavoritesAndFields() { verifyCatalog(mode: "personality") }
}
