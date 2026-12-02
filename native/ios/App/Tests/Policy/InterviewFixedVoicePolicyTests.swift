import XCTest
@testable import InterviewNative

final class InterviewFixedVoicePolicyTests: XCTestCase {
    private let capability: InterviewJSON = ["id": "fixed-voice-v1", "minimumSeconds": 900, "maximumSeconds": 1200]
    private let format: InterviewJSON = ["name": "mixed15", "seconds": 1200, "minimumSeconds": 900]
    @MainActor func testModeRequiresCapabilityAndExplicitSelection() async {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        await model.load()
        XCTAssertFalse(model.fixedTestSelected); XCTAssertFalse(model.fixedTestAvailable)
        model.selectFixedTest(true); XCTAssertFalse(model.fixedTestSelected)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "availableTestScenarios": [capability]])
        XCTAssertTrue(model.fixedTestAvailable); XCTAssertFalse(model.fixedTestSelected, "Availability never selects paid test mode automatically")
        model.selectFixedTest(true)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertTrue(model.fixedTestSelected); XCTAssertTrue(model.mixed15); XCTAssertEqual(model.sessionSeconds, 1200)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 9, "availableTestScenarios": [capability], "testScenario": capability, "format": format])
        XCTAssertTrue(model.ready)
        model.screen = .live; model.selectFixedTest(false); XCTAssertTrue(model.fixedTestSelected, "A running interview cannot change its scenario")
        model.screen = .prep; model.selectFixedTest(false)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertFalse(model.fixedTestSelected)
    }
    @MainActor func testChosenModeNeverSilentlyFallsBackToRandomOrWrongDuration() async {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        await model.load()
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "availableTestScenarios": [capability]])
        model.selectFixedTest(true)
        for _ in 0..<10 { await Task.yield() }
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "format": format])
        XCTAssertFalse(model.ready); XCTAssertTrue(model.fixedTestSelected)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "testScenario": capability, "format": ["name": "mixed15", "seconds": 600]])
        XCTAssertFalse(model.ready)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10])
        XCTAssertFalse(model.ready); XCTAssertFalse(model.fixedTestAvailable)
    }
}
