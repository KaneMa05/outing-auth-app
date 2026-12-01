import XCTest
import UIKit

final class NativeFooterLayoutTests: XCTestCase {
    func testWebFooterReachesBottomAndLeavesTabsAboveHomeGesture() {
        let app = XCUIApplication()
        app.launchArguments = ["--footer-layout-fixture"]
        app.launch()

        let web = app.webViews.firstMatch
        let tab = web.buttons["Footer test tab"]
        XCTAssertTrue(tab.waitForExistence(timeout: 20))
        let extended = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let bottom = app.frame.maxY
            return abs(web.frame.maxY - bottom) <= 2 && bottom - tab.frame.maxY >= 25
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [extended], timeout: 15), .completed)

        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "student-web-footer-to-bottom"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
