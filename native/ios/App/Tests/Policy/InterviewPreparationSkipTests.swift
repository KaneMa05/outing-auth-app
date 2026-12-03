import XCTest
@testable import InterviewNative

#if DEBUG || INTERVIEW_TEST_APP
final class InterviewPreparationSkipTests: XCTestCase {
    private let capability: InterviewJSON = ["id": "fixed-voice-v1", "minimumSeconds": 900, "maximumSeconds": 1200]
    private let randomFormat: InterviewJSON = ["name": "focused12", "seconds": 900, "targetSeconds": 720, "answerSeconds": 90,
                                               "minimumSeconds": 720, "completionPolicy": "questions_complete", "completionMinimumSeconds": 0]

    @MainActor private func model(demo: Bool = true, authorized: Bool = true, ready: Bool = true) -> InterviewModel {
        let model = InterviewModel(code: "", demo: demo)
        model.screen = .prep
        model.applyReadiness(["ready": ready, "totalLimit": 10, "remainingTotal": 7, "usedTotal": 3,
                              "format": randomFormat, "availableTestScenarios": authorized ? [capability] : []])
        return model
    }

    @MainActor func testOrdinaryAccountCannotSkipEvenWhenItsNormalInterviewIsReady() {
        let model = model(authorized: false); defer { model.dispose() }
        var permissionRequests = 0
        model.requestMicrophonePermission = { _ in permissionRequests += 1 }
        XCTAssertTrue(model.ready)
        XCTAssertFalse(model.preparationSkipAvailable)
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .prep)
        XCTAssertFalse(model.preparationSkippedForTesting)
        XCTAssertEqual(permissionRequests, 0)
    }

    @MainActor func testApprovedAccountStillUsesEnvironmentGuardForNormalStart() {
        let model = model(); defer { model.dispose() }
        XCTAssertTrue(model.preparationSkipAvailable)
        XCTAssertFalse(model.environmentCheck.ready)
        model.start()
        XCTAssertEqual(model.screen, .prep)
        XCTAssertFalse(model.preparationSkippedForTesting)
        XCTAssertFalse(model.environmentCheck.ready)
    }

    @MainActor func testExplicitSkipDoesNotTurnRandomIntoFixedOrPretendEnvironmentPassed() {
        let model = model(); defer { model.dispose() }
        XCTAssertFalse(model.fixedTestSelected)
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .live)
        XCTAssertTrue(model.preparationSkippedForTesting)
        XCTAssertFalse(model.fixedTestSelected)
        XCTAssertFalse(model.api.fixedVoiceTest)
        XCTAssertTrue(model.focused12)
        XCTAssertFalse(model.media.cameraOn)
        XCTAssertFalse(model.environmentCheck.ready)
        XCTAssertTrue(model.videoNotice.contains("카메라 영상은 저장하지 않습니다"))
        XCTAssertEqual(model.totalLimit, 10)
        XCTAssertEqual(model.remainingTotal, 7)
        XCTAssertEqual(model.usedTotal, 3, "Only the existing server begin path consumes an attempt")
    }

    @MainActor func testExplicitFixedSelectionIsPreservedBySkip() async {
        let model = model(); defer { model.dispose() }
        model.selectFixedTest(true)
        for _ in 0..<10 { await Task.yield() }
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 7,
                              "format": ["name": "mixed15", "seconds": 1200, "minimumSeconds": 900],
                              "testScenario": capability, "availableTestScenarios": [capability]])
        XCTAssertTrue(model.preparationSkipAvailable)
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .live)
        XCTAssertTrue(model.fixedTestSelected)
        XCTAssertTrue(model.api.fixedVoiceTest)
        XCTAssertTrue(model.preparationSkippedForTesting)
    }

    @MainActor func testUnavailableOrStaleReadinessCannotSkip() {
        let model = model(ready: false); defer { model.dispose() }
        XCTAssertFalse(model.preparationSkipAvailable)
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .prep)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 7,
                              "availableTestScenarios": [["id": "unapproved", "minimumSeconds": 900, "maximumSeconds": 1200]]])
        XCTAssertFalse(model.preparationSkipAvailable)
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .prep)
    }

    @MainActor func testCheckingOrAnyNonPreparationScreenCannotSkip() {
        let model = model(); defer { model.dispose() }
        model.checkingReady = true
        XCTAssertFalse(model.preparationSkipAvailable)
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .prep)
        model.checkingReady = false
        for screen in [InterviewModel.Screen.auth, .connecting, .live, .closing, .result, .records, .error] {
            model.screen = screen
            XCTAssertFalse(model.preparationSkipAvailable)
            model.startSkippingPreparationForTesting()
            XCTAssertEqual(model.screen, screen)
            XCTAssertFalse(model.preparationSkippedForTesting)
        }
    }

    @MainActor func testDisposedApprovedModelCannotSkip() {
        let model = model()
        model.dispose()
        XCTAssertFalse(model.preparationSkipAvailable)
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .prep)
        XCTAssertFalse(model.preparationSkippedForTesting)
    }

    @MainActor func testRealStartStillRequestsMicrophonePermissionAndDenialDoesNotOpenACall() async {
        let model = model(demo: false); defer { model.dispose() }
        var requests = 0
        model.requestMicrophonePermission = { reply in requests += 1; reply(false) }
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(requests, 1)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(model.screen, .prep)
        XCTAssertFalse(model.preparationSkippedForTesting)
        XCTAssertFalse(model.firstQuestionReceived)
        XCTAssertEqual(model.notice, "설정에서 마이크 권한을 허용해주세요.")
        XCTAssertEqual(model.videoNotice, "설정에서 마이크 권한을 허용한 뒤 음성 테스트를 시작해주세요.")
    }

    @MainActor func testPermissionReplyAfterDisposalCannotBeginPaidInterview() async {
        let model = model(demo: false)
        var permission: ((Bool) -> Void)?
        model.requestMicrophonePermission = { permission = $0 }
        model.startSkippingPreparationForTesting()
        XCTAssertEqual(model.screen, .connecting)
        XCTAssertNotNil(permission)
        model.dispose()
        permission?(true)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertFalse(model.firstQuestionReceived)
        XCTAssertNotEqual(model.screen, .live)
    }

    @MainActor func testPermissionReplyAfterLeavingStartCannotBeginPaidInterview() async {
        let model = model(demo: false); defer { model.dispose() }
        var permission: ((Bool) -> Void)?
        model.requestMicrophonePermission = { permission = $0 }
        model.startSkippingPreparationForTesting()
        model.screen = .prep
        permission?(true)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertFalse(model.firstQuestionReceived)
        XCTAssertEqual(model.screen, .prep)
    }

    @MainActor func testResultMarkerStaysWithItsOwnRunAndDoesNotLabelAnotherRecord() async {
        let model = model(); defer { model.dispose() }
        model.startSkippingPreparationForTesting()
        let run = UUID().uuidString
        model.applyCallReady(id: run, question: "질문입니다.")
        await model.loadRecord(run)
        XCTAssertTrue(model.preparationSkippedForTesting)
        await model.loadRecord(UUID().uuidString)
        XCTAssertFalse(model.preparationSkippedForTesting)
    }

    @MainActor func testNewReadinessResetsThePreviousTestEntryWithoutChangingMode() async {
        let model = model(); defer { model.dispose() }
        model.startSkippingPreparationForTesting()
        XCTAssertTrue(model.preparationSkippedForTesting)
        await model.checkReady()
        XCTAssertEqual(model.screen, .prep)
        XCTAssertFalse(model.preparationSkippedForTesting)
        XCTAssertEqual(model.videoNotice, "")
        XCTAssertFalse(model.fixedTestSelected)
        XCTAssertFalse(model.api.fixedVoiceTest)
    }
}
#endif
