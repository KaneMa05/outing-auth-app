import XCTest
@testable import InterviewNative

final class InterviewCompletionPolicyTests: XCTestCase {
    private let fixed: InterviewJSON = ["name": "mixed15", "seconds": 1200, "minimumSeconds": 900, "completionMinimumSeconds": 0, "completionPolicy": "questions_complete"]
    private let random: InterviewJSON = ["name": "focused12", "seconds": 900, "targetSeconds": 720, "answerSeconds": 90, "minimumSeconds": 720, "completionMinimumSeconds": 0, "completionPolicy": "questions_complete"]
    private let capability: InterviewJSON = ["id": "fixed-voice-v1", "minimumSeconds": 900, "completionMinimumSeconds": 0, "maximumSeconds": 1200, "completionPolicy": "questions_complete"]

    func testQuestionCompletionKeepsTheFixedTwentyMinuteLimit() {
        XCTAssertTrue(InterviewSessionPolicy.mixed(fixed))
        XCTAssertTrue(InterviewSessionPolicy.completesAfterQuestions(fixed))
        XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(fixed), 1200)
    }
    func testQuestionCompletionKeepsTheRandomClosingGrace() {
        XCTAssertTrue(InterviewSessionPolicy.focused(random))
        XCTAssertEqual(random["seconds"] as? Int, 900)
        XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(random), 930)
    }
    func testOlderServerFormatsRetainTheirExistingLimits() {
        let mixed: InterviewJSON = ["name": "mixed15", "seconds": 1200, "minimumSeconds": 900]
        let focused: InterviewJSON = ["name": "focused12", "seconds": 900, "targetSeconds": 720, "answerSeconds": 90]
        XCTAssertTrue(InterviewSessionPolicy.mixed(mixed)); XCTAssertTrue(InterviewSessionPolicy.focused(focused))
        XCTAssertFalse(InterviewSessionPolicy.completesAfterQuestions(mixed))
        XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(mixed), 1200)
        XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(focused), 930)
    }
    func testZeroMinimumRequiresTheExplicitCompletionPolicy() {
        for marker in [nil, "unknown"] as [String?] {
            var mixed = fixed, focused = random
            mixed["minimumSeconds"] = 0; focused["minimumSeconds"] = 0
            mixed["completionPolicy"] = marker; focused["completionPolicy"] = marker
            XCTAssertFalse(InterviewSessionPolicy.mixed(mixed)); XCTAssertFalse(InterviewSessionPolicy.focused(focused))
            XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(mixed), 600)
            XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(focused), 600)
        }
        var future = fixed; future["minimumSeconds"] = 0; future.removeValue(forKey: "completionMinimumSeconds")
        XCTAssertTrue(InterviewSessionPolicy.mixed(future)); XCTAssertTrue(InterviewSessionPolicy.completesAfterQuestions(future))
    }
    func testUnknownDurationsCannotMasqueradeAsSupportedSessions() {
        var mixed = fixed, focused = random
        mixed["seconds"] = 1800; focused["seconds"] = 1800
        XCTAssertFalse(InterviewSessionPolicy.mixed(mixed)); XCTAssertFalse(InterviewSessionPolicy.focused(focused))
        XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(mixed), 600)
        XCTAssertEqual(InterviewSessionPolicy.callLimitSeconds(focused), 600)
    }
    @MainActor func testNewFixedCapabilityRemainsExplicitlyOptedIn() async {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        await model.load()
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "format": random, "availableTestScenarios": [capability]])
        XCTAssertTrue(model.fixedTestAvailable); XCTAssertFalse(model.fixedTestSelected)
        model.selectFixedTest(true)
        for _ in 0..<10 { await Task.yield() }
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 9, "format": fixed, "testScenario": capability, "availableTestScenarios": [capability]])
        XCTAssertTrue(model.ready); XCTAssertTrue(model.fixedTestSelected); XCTAssertTrue(model.mixed15)
        XCTAssertTrue(model.completesAfterQuestions); XCTAssertEqual(model.sessionSeconds, 1200)
    }
    @MainActor func testUnsupportedFixedCapabilityStaysHidden() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        var invalid = capability; invalid["minimumSeconds"] = 0; invalid.removeValue(forKey: "completionPolicy")
        model.applyReadiness(["availableTestScenarios": [invalid]])
        XCTAssertFalse(model.fixedTestAvailable)
        invalid = capability; invalid["maximumSeconds"] = 1800
        model.applyReadiness(["availableTestScenarios": [invalid]])
        XCTAssertFalse(model.fixedTestAvailable)
    }
    @MainActor func testMetadataResetClearsTheNewCompletionPolicy() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.applyLiveMetadata(["format": fixed])
        XCTAssertTrue(model.mixed15); XCTAssertTrue(model.completesAfterQuestions)
        model.applyLiveMetadata([:], reset: true)
        XCTAssertFalse(model.mixed15); XCTAssertFalse(model.completesAfterQuestions)
        XCTAssertEqual(model.sessionSeconds, 600)
    }
}

final class InterviewDeliveryPolicyTests: XCTestCase {
    func testFeedbackStripsOnlyTheKnownNoAnswerPrefixAndKeepsTheQuestionUnchanged() {
        let question = "당시 어떤 판단을 하셨습니까?"
        for prefix in ["답변이 없으면 다음 질문으로 넘어가겠습니다. ", "네, 알겠습니다. 답변이 없으면 다음 질문으로 넘어가겠습니다. ", "면접을 시작하겠습니다. 네.감사합니다. 답변이 없으면 다음 질문으로 넘어가겠습니다. "] {
            XCTAssertEqual(InterviewView.feedbackQuestion(["heardQuestion": prefix + question]), question)
        }
        XCTAssertEqual(InterviewView.feedbackQuestion(["question": question]), question)
        let substantive = "답변이 없으면 다음 질문으로 넘어가겠습니다라는 안내는 언제 사용하나요?"
        XCTAssertEqual(InterviewView.feedbackQuestion(["question": substantive]), substantive)
    }
    @MainActor func testTwoSecondCountdownAndLegacyFourSecondWireRemainSupported() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.screen = .live; model.focused12 = true
        model.applyAnswerState(["phase": "countdown", "remainingSeconds": 2])
        XCTAssertEqual(model.answerSilenceRemaining, 2); XCTAssertEqual(model.answerSilenceTotal, 2)
        model.applyAnswerState(["phase": "countdown", "remainingSeconds": 1])
        XCTAssertEqual(model.answerSilenceRemaining, 1); XCTAssertEqual(model.answerSilenceTotal, 2)
        model.applyAnswerState(["phase": "listening"])
        model.applyAnswerState(["phase": "countdown", "remainingSeconds": 4])
        XCTAssertEqual(model.answerSilenceRemaining, 4); XCTAssertEqual(model.answerSilenceTotal, 4)
        model.applyAnswerState(["phase": "countdown", "remainingSeconds": 2])
        XCTAssertEqual(model.answerSilenceRemaining, 2); XCTAssertEqual(model.answerSilenceTotal, 4)
        model.applyAnswerState(["phase": "speaking"])
        XCTAssertNil(model.answerSilenceRemaining); XCTAssertEqual(model.answerSilenceTotal, 2)
    }
    @MainActor func testDeliveryFailureBeforeQuestionAudioReturnsToPreparationWithTheSpecificMessage() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.applyCallReady(id: "delivery-test", question: "질문")
        model.handleCallEnd(id: "delivery-test", failed: true, error: InterviewError.server(InterviewQuestionDeliveryFailure.code))
        XCTAssertEqual(model.screen, .prep); XCTAssertNil(model.record)
        XCTAssertEqual(model.startupFailureNotice, InterviewQuestionDeliveryFailure.message)
        XCTAssertEqual(model.deliveryFailureNotice, InterviewQuestionDeliveryFailure.message)
    }
    @MainActor func testDeliveryFailureAfterAudioShowsAnInterruptedResultAndStopsTheSpeakingState() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.applyCallReady(id: "delivery-test", question: "질문")
        model.applyCallEvent(["type": "interview.voice", "speaking": true])
        model.transcript = "보존할 답변"
        model.applyCallEvent(["type": "interview.delivery_error", "code": InterviewQuestionDeliveryFailure.code])
        XCTAssertEqual(model.screen, .closing); XCTAssertFalse(model.interviewerSpeaking)
        XCTAssertNil(model.answerSilenceRemaining)
        XCTAssertEqual(model.deliveryFailureNotice, InterviewQuestionDeliveryFailure.message)
        model.handleCallEnd(id: "delivery-test", failed: true, error: InterviewError.server(InterviewQuestionDeliveryFailure.code))
        XCTAssertEqual(model.screen, .result); XCTAssertEqual(model.transcript, "보존할 답변")
        XCTAssertEqual(model.deliveryFailureNotice, InterviewQuestionDeliveryFailure.message)
        model.applyCallReady(id: "next-delivery-test", question: "다음 면접")
        XCTAssertNil(model.deliveryFailureNotice)
    }
}

final class InterviewFeedbackMonitoringPolicyTests: XCTestCase {
    private let completed: InterviewJSON = ["state": "completed", "stage": "completed", "report": ["analysis": ["summary": "저장된 피드백"]]]
    @MainActor private func model(processing: InterviewJSON?) -> InterviewModel {
        let model = InterviewModel(code: "", demo: true)
        model.applyCallReady(id: "feedback-test", question: "질문")
        model.record = ["run": ["id": "feedback-test", "turns": [["answer": "보존할 답변"]]], "recordings": ["input": "https://example.invalid/answer.wav"], "analysisEnabled": true]
        model.record?["processing"] = processing
        model.screen = .result
        return model
    }
    func testPartialFeedbackKeepsTheRemainingStageVisible() {
        let status = InterviewFeedbackStatus(processing: ["state": "running", "stage": "grading", "report": ["analysis": ["summary": "먼저 준비된 피드백"]]])
        XCTAssertTrue(status.hasFeedback); XCTAssertTrue(status.shouldPoll); XCTAssertFalse(status.complete)
        XCTAssertEqual(status.title(monitoring: true), "직무 답변의 내용을 검토하고 있어요")
        XCTAssertTrue(status.detail(monitoring: true).contains("먼저 준비된"))
        let delayed = InterviewFeedbackStatus(processing: ["state": "unknown", "report": ["analysis": ["summary": "먼저 준비된 피드백"]]])
        XCTAssertTrue(delayed.title(monitoring: true).contains("남은 피드백"))
        XCTAssertFalse(delayed.retryAvailable)
    }
    @MainActor func testUnknownLateCompletionUsesOnlyExistingStatusReads() async {
        let model = model(processing: ["state": "unknown", "stage": "attention"]); defer { model.dispose() }
        var actions: [String] = []
        let saving: InterviewJSON = ["state": "running", "stage": "saving"]
        let finished = completed
        model.feedbackCommand = { action, _ in
            actions.append(action)
            let processing: InterviewJSON
            if actions.count == 1 { processing = saving } else { processing = finished }
            return ["processing": processing]
        }
        await model.monitorFeedback(attempts: 3, pause: { await Task.yield() })
        XCTAssertEqual(actions, ["analysis_get", "analysis_get"])
        XCTAssertEqual((model.record?["processing"] as? InterviewJSON)?["state"] as? String, "completed")
        XCTAssertFalse(model.feedbackMonitoring)
    }
    @MainActor func testStatusPollingPreservesRecordingsAndTranscript() async {
        let model = model(processing: ["state": "running", "stage": "analyzing"]); defer { model.dispose() }
        model.feedbackCommand = { action, _ in XCTAssertEqual(action, "analysis_get"); return ["processing": self.completed] }
        await model.monitorFeedback(attempts: 2, pause: {})
        XCTAssertEqual((model.record?["recordings"] as? [String: String])?["input"], "https://example.invalid/answer.wav")
        let run = model.record?["run"] as? InterviewJSON
        XCTAssertEqual((run?["turns"] as? [InterviewJSON])?.first?["answer"] as? String, "보존할 답변")
    }
    @MainActor func testNewMonitorSupersedesAnOlderInFlightRead() async {
        let model = model(processing: ["state": "running"]); defer { model.dispose() }
        var held: CheckedContinuation<InterviewJSON, Error>?
        var calls = 0
        model.feedbackCommand = { _, _ in
            calls += 1
            if calls == 1 { return try await withCheckedThrowingContinuation { held = $0 } }
            return ["processing": self.completed]
        }
        let old = Task { @MainActor in await model.monitorFeedback(attempts: 1, pause: {}) }
        for _ in 0..<100 where held == nil { await Task.yield() }
        guard let held else { old.cancel(); XCTFail("The first status read did not start"); return }
        await model.monitorFeedback(attempts: 2, pause: {})
        held.resume(returning: ["processing": ["state": "running", "stage": "analyzing"]])
        await old.value
        XCTAssertEqual(calls, 2)
        XCTAssertEqual((model.record?["processing"] as? InterviewJSON)?["state"] as? String, "completed")
        XCTAssertFalse(model.feedbackMonitoring)
    }
    @MainActor func testUnavailableFeedbackStopsPollingWithAnActionableNotice() async {
        let model = model(processing: ["state": "unknown"]); defer { model.dispose() }
        var actions: [String] = []
        model.feedbackCommand = { action, _ in actions.append(action); return ["processing": ["state": "unknown", "stage": "attention"]] }
        await model.monitorFeedback(attempts: 2, pause: {})
        XCTAssertEqual(actions, ["analysis_get", "analysis_get"])
        XCTAssertFalse(model.feedbackMonitoring)
        XCTAssertTrue(model.feedbackStatusNotice?.contains("결과 다시 확인") == true)
    }
    @MainActor func testAnInitialRequestIsNotAutomaticallyRepeated() async {
        let model = model(processing: nil); defer { model.dispose() }
        var actions: [String] = []
        let preparing: InterviewJSON = ["state": "running", "stage": "preparing"]
        let finished = completed
        model.feedbackCommand = { action, _ in
            actions.append(action)
            let processing: InterviewJSON
            if action == "analysis_request" { processing = preparing } else { processing = finished }
            return ["processing": processing]
        }
        await model.monitorFeedback(attempts: 2, pause: {})
        await model.monitorFeedback(attempts: 2, pause: {})
        XCTAssertEqual(actions, ["analysis_request", "analysis_get"])
    }
    @MainActor func testCompletedWithoutAReportIsVisibleAsAProblem() async {
        let processing: InterviewJSON = ["state": "completed", "stage": "completed"]
        let model = model(processing: processing); defer { model.dispose() }
        model.feedbackCommand = { _, _ in XCTFail("A completed missing report must not trigger generation or endless polling"); return [:] }
        await model.monitorFeedback(attempts: 2, pause: {})
        let status = InterviewFeedbackStatus(processing: processing)
        XCTAssertFalse(status.complete); XCTAssertTrue(status.needsAttention); XCTAssertFalse(status.shouldPoll)
    }
    @MainActor func testManualRefreshCannotGenerateAnotherPaidRequest() async {
        let model = model(processing: ["state": "unknown"]); defer { model.dispose() }
        var actions: [String] = []
        model.feedbackCommand = { action, _ in actions.append(action); return ["processing": self.completed] }
        await model.refreshFeedbackStatus()
        XCTAssertEqual(actions, ["analysis_get"])
        XCTAssertEqual((model.record?["processing"] as? InterviewJSON)?["state"] as? String, "completed")
    }
    @MainActor func testAnUncertainInitialRequestIsNotAutomaticallyRetried() async {
        let model = model(processing: nil); defer { model.dispose() }
        var actions: [String] = []
        model.feedbackCommand = { action, _ in
            actions.append(action)
            if action == "analysis_request" { throw InterviewError.connection }
            return ["processing": self.completed]
        }
        await model.requestAnalysis()
        await model.monitorFeedback(attempts: 2, pause: {})
        XCTAssertEqual(actions, ["analysis_request", "analysis_get"])
    }
    func testLateFullRecordReloadKeepsNewerProcessingWithoutKeepingOldRecordingLinks() {
        var currentProcessing = completed; currentProcessing["updatedAt"] = "2026-12-03T02:00:02.000Z"
        let current: InterviewJSON = ["run": ["id": "same-run"], "processing": currentProcessing, "recordings": ["input": "old-link"]]
        var incoming: InterviewJSON = ["run": ["id": "same-run"], "processing": ["state": "running", "updatedAt": "2026-12-03T02:00:01Z"], "recordings": ["input": "fresh-link"]]
        let merged = InterviewFeedbackStatus.mergingRecord(incoming, current: current)
        XCTAssertEqual((merged["processing"] as? InterviewJSON)?["state"] as? String, "completed")
        XCTAssertEqual((merged["recordings"] as? [String: String])?["input"], "fresh-link")
        var partial = current; partial["processing"] = ["state": "running", "stage": "grading", "updatedAt": "2026-12-03T02:00:02Z", "report": ["analysis": ["summary": "먼저 준비된 피드백"]]]
        let kept = InterviewFeedbackStatus.mergingRecord(incoming, current: partial)
        XCTAssertEqual((kept["processing"] as? InterviewJSON)?["stage"] as? String, "grading")
        incoming["processing"] = ["state": "running", "stage": "preparing", "updatedAt": "2026-12-03T02:00:03Z"]
        XCTAssertEqual((InterviewFeedbackStatus.mergingRecord(incoming, current: current)["processing"] as? InterviewJSON)?["stage"] as? String, "preparing")
        incoming["run"] = ["id": "different-run"]
        XCTAssertEqual((InterviewFeedbackStatus.mergingRecord(incoming, current: current)["processing"] as? InterviewJSON)?["state"] as? String, "running")
    }
    @MainActor func testCancellingFeedbackRetrySendsNoRequestAndExistingResultsCannotBeRetried() async {
        let model = model(processing: ["state": "unknown", "retryAvailable": true, "retryCount": 0]); defer { model.dispose() }
        var calls = 0
        model.feedbackCommand = { _, _ in calls += 1; return [:] }
        XCTAssertTrue(model.prepareFeedbackRetry()); model.cancelFeedbackRetry()
        await model.retryFeedback()
        XCTAssertEqual(calls, 0)
        model.record?["processing"] = ["state": "unknown", "retryAvailable": true, "report": ["analysis": ["summary": "보존할 피드백"]]]
        XCTAssertFalse(model.prepareFeedbackRetry())
        model.record?["processing"] = ["state": "unknown"]
        XCTAssertFalse(model.prepareFeedbackRetry(), "An older server without retryAvailable must remain read-only")
    }
    @MainActor func testConfirmedRetryIgnoresDoubleTapAndReusesItsKeyAfterNetworkUncertainty() async {
        let model = model(processing: ["state": "unknown", "retryAvailable": true, "retryCount": 0]); defer { model.dispose() }
        var held: CheckedContinuation<InterviewJSON, Error>?
        var keys: [String] = []
        model.feedbackCommand = { action, fields in
            XCTAssertEqual(action, "analysis_retry")
            keys.append(fields["requestKey"] as? String ?? "")
            if keys.count == 1 { return try await withCheckedThrowingContinuation { held = $0 } }
            return ["processing": self.completed]
        }
        XCTAssertTrue(model.prepareFeedbackRetry())
        let first = Task { @MainActor in await model.retryFeedback() }
        for _ in 0..<100 where held == nil { await Task.yield() }
        guard let held else { first.cancel(); XCTFail("The confirmed request did not start"); return }
        XCTAssertTrue(model.feedbackRetrying); XCTAssertFalse(model.prepareFeedbackRetry())
        await model.retryFeedback()
        XCTAssertEqual(keys.count, 1); XCTAssertNotNil(UUID(uuidString: keys[0]))
        held.resume(throwing: InterviewError.connection); await first.value
        XCTAssertFalse(model.feedbackRetrying)
        XCTAssertTrue(model.prepareFeedbackRetry()); await model.retryFeedback()
        XCTAssertEqual(keys.count, 2); XCTAssertEqual(keys[0], keys[1])
        await model.retryFeedback(); XCTAssertEqual(keys.count, 2)
        XCTAssertEqual((model.record?["processing"] as? InterviewJSON)?["state"] as? String, "completed")
        XCTAssertEqual((model.record?["recordings"] as? [String: String])?["input"], "https://example.invalid/answer.wav")
        let run = model.record?["run"] as? InterviewJSON
        XCTAssertEqual((run?["turns"] as? [InterviewJSON])?.first?["answer"] as? String, "보존할 답변")
    }
}
