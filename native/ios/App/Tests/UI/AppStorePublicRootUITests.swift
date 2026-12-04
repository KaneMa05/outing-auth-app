#if INTERVIEW_PRODUCTION
import XCTest

final class AppStorePublicRootUITests: XCTestCase {
    func testPublicBuildKeepsTheWholeStudentWebAppAndHasNoTestRoot() {
        let app = XCUIApplication(); app.launchArguments = []; app.launch()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 20))
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "interview.testflight.root").firstMatch.exists)
        XCTAssertFalse(app.buttons["interview.preparation.skip"].exists)
        XCTAssertFalse(app.switches["interview.fixed-test.selector"].exists)
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = "App Store 공개용 · 기존 전체 수강생 앱 시작 화면"
        image.lifetime = .keepAlways; add(image)
        app.terminate()
    }
}
#endif
