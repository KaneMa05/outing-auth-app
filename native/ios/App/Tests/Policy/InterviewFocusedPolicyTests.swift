import XCTest
import CryptoKit
import AVFoundation
@testable import InterviewNative

@MainActor private final class PreparationAudioStub: InterviewPreparationAudioPlaying {
    private(set) var callbacks: [(Bool) -> Void] = []
    func play(completion: @escaping (Bool) -> Void) throws { callbacks.append(completion) }
    func stop() {}
    func finish(_ index: Int, success: Bool = true) { callbacks[index](success) }
}

private final class PreparationMicrophoneStub: PracticeMicrophoneChecking {
    private(set) var starts = 0
    var sample: ((Float, Double, Bool) -> Void)?
    func start(sample: @escaping (Float, Double, Bool) -> Void, completion: @escaping (Bool) -> Void) { starts += 1; self.sample = sample; completion(true) }
    func stop() { sample = nil }
}

final class InterviewEnvironmentPolicyTests: XCTestCase {
    private let face = CGRect(x: 0.40, y: 0.14, width: 0.20, height: 0.20)
    private let body = InterviewBodyFrame(shoulders: [CGPoint(x: 0.25, y: 0.45), CGPoint(x: 0.75, y: 0.45)], bounds: CGRect(x: 0.14, y: 0.10, width: 0.72, height: 0.80))
    func testFaceRequiresTwoSecondsAndRecentFrames() {
        var policy = InterviewEnvironmentPolicy()
        for time in stride(from: 0.0, through: 1.5, by: 0.5) { policy.face([face], body: body, at: time) }
        XCTAssertFalse(policy.cameraPassed(at: 1.9))
        policy.face([face], body: body, at: 2)
        XCTAssertTrue(policy.cameraPassed(at: 2.1))
        XCTAssertFalse(policy.cameraPassed(at: 2.8), "Frozen camera frames must not unlock starting")
        policy.face([face], body: body, at: 3)
        XCTAssertFalse(policy.cameraPassed(at: 3), "Resuming after a gap requires another hold")
    }
    func testLeavingGuideOrAdditionalFaceResetsHold() {
        var policy = InterviewEnvironmentPolicy()
        for time in stride(from: 0.0, through: 2.0, by: 0.5) { policy.face([face], body: body, at: time) }
        policy.face([face, face], body: body, at: 2.1)
        XCTAssertFalse(policy.cameraPassed(at: 2.1))
        policy.face([face], body: body, at: 3)
        XCTAssertFalse(policy.cameraPassed(at: 3.1))
        policy.face([CGRect(x: 0, y: 0, width: 0.4, height: 0.4)], body: body, at: 5)
        XCTAssertFalse(policy.cameraPassed(at: 5))
        policy.face([], body: body, at: 6)
        XCTAssertFalse(policy.cameraPassed(at: 6))
    }
    func testDistantFaceCannotPass() {
        var policy = InterviewEnvironmentPolicy()
        let distant = CGRect(x: 0.4, y: 0.3, width: 0.08, height: 0.08)
        for time in stride(from: 0.0, through: 3.0, by: 0.5) { policy.face([distant], body: body, at: time) }
        XCTAssertFalse(policy.cameraPassed(at: 3))
    }
    func testFaceAloneMissingShouldersOrCroppedWaistCannotPass() {
        var policy = InterviewEnvironmentPolicy()
        for time in stride(from: 0.0, through: 3.0, by: 0.5) { policy.face([face], body: nil, at: time) }
        XCTAssertFalse(policy.cameraPassed(at: 3))
        var cropped = InterviewBodyFrame(shoulders: body.shoulders, bounds: CGRect(x: 0.14, y: 0.10, width: 0.72, height: 1.0))
        for time in stride(from: 4.0, through: 7.0, by: 0.5) { policy.face([face], body: cropped, at: time) }
        XCTAssertFalse(policy.cameraPassed(at: 7))
        cropped = InterviewBodyFrame(shoulders: [CGPoint(x: -0.1, y: 0.45), body.shoulders[1]], bounds: body.bounds)
        for time in stride(from: 8.0, through: 11.0, by: 0.5) { policy.face([face], body: cropped, at: time) }
        XCTAssertFalse(policy.cameraPassed(at: 11))
    }
    func testPreviewConversionAccountsForPortraitCropAndVisionOrigin() {
        let image = CGSize(width: 480, height: 640), preview = CGSize(width: 300, height: 400)
        let face = InterviewFramingGeometry.previewRect(CGRect(x: 0.4, y: 0.6, width: 0.2, height: 0.2), image: image, preview: preview)
        XCTAssertEqual(face.minY, 0.2, accuracy: 0.001)
        XCTAssertEqual(face.width, 0.2, accuracy: 0.001)
        let cropped = InterviewFramingGeometry.previewPoint(CGPoint(x: 0, y: 0.5), image: CGSize(width: 640, height: 480), preview: preview)
        XCTAssertLessThan(cropped.x, 0, "Points hidden by aspect-fill cropping must stay outside the guide")
    }
    func testMicrophoneRejectsCalibrationNoiseAndShortSpikes() {
        var policy = InterviewEnvironmentPolicy()
        policy.voice(level: 0.8, noise: -50, calibrating: true, at: 0)
        policy.voice(level: 0.8, noise: -50, calibrating: true, at: 2)
        XCTAssertFalse(policy.microphonePassed)
        policy.voice(level: 0.8, noise: -20, calibrating: false, at: 3)
        policy.voice(level: 0.8, noise: -20, calibrating: false, at: 5)
        XCTAssertFalse(policy.microphonePassed)
        policy.voice(level: 0.8, noise: -50, calibrating: false, at: 6)
        policy.voice(level: 0, noise: -50, calibrating: false, at: 6.1)
        XCTAssertFalse(policy.microphonePassed)
        for time in stride(from: 7.0, through: 10.0, by: 0.1) { policy.voice(level: 0.8, noise: -50, calibrating: false, at: time) }
        XCTAssertFalse(policy.microphonePassed, "A sentence still being read must not advance")
        policy.voice(level: 0, noise: -50, calibrating: false, at: 11.9)
        XCTAssertFalse(policy.microphonePassed, "Allow a quiet tail after the sentence")
        policy.voice(level: 0, noise: -50, calibrating: false, at: 12.1)
        XCTAssertTrue(policy.microphonePassed)
    }
    func testFramingExplainsMissingShouldersAndHoldProgressWithoutRequiringHips() {
        var policy = InterviewEnvironmentPolicy()
        policy.face([face], body: nil, at: 0)
        XCTAssertTrue(policy.framingHint.contains("어깨"))
        for time in stride(from: 1.0, through: 3.0, by: 0.25) { policy.face([face], body: body, at: time) }
        XCTAssertTrue(policy.cameraPassed(at: 3.1))
        XCTAssertEqual(policy.framingProgress(at: 3.1), 1)
        policy.face([], body: nil, at: 3.2)
        XCTAssertEqual(policy.framingProgress(at: 3.2), 0)
        XCTAssertTrue(policy.framingHint.contains("얼굴"))
    }
    @MainActor func testReadinessReasonNeverOverridesDeviceCheckWithGenericFailure() {
        let model = InterviewModel(code: "", demo: true)
        defer { model.dispose() }
        model.applyReadiness(["ready": false, "reason": "admission_busy"])
        XCTAssertFalse(model.ready); XCTAssertTrue(model.notice.contains("이전 면접"))
        model.applyReadiness(["ready": false, "reason": "attempt_limit"])
        XCTAssertEqual(model.notice, "모의면접 총 10회를 모두 사용했습니다.")
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10])
        XCTAssertTrue(model.ready)
        model.applyReadiness(["ready": true])
        XCTAssertFalse(model.ready, "Missing allowance metadata must not enable a paid start")
    }
    @MainActor func testSpeakerTestUsesMediaVolumeAndLoudspeakerRoute() throws {
        let session = AVAudioSession.sharedInstance()
        let category = session.category, mode = session.mode, options = session.categoryOptions
        defer { try? session.setActive(false); try? session.setCategory(category, mode: mode, options: options) }
        let media = InterviewMedia(), check = InterviewEnvironmentCheck()
        check.begin(media: media); defer { check.end() }
        XCTAssertEqual(session.category, .playback)
        XCTAssertEqual(session.mode, .spokenAudio)
        XCTAssertFalse(session.currentRoute.outputs.contains { $0.portType == .builtInReceiver })
        XCTAssertFalse(check.speakerPassed, "Replaying must still require the student's hearing confirmation")
    }
    @MainActor func testEntryAutomaticallyPlaysOnceAndCameraWaitsForMicrophone() async throws {
        let audio = AVAudioSession.sharedInstance()
        let category = audio.category, mode = audio.mode, options = audio.categoryOptions
        defer { try? audio.setActive(false); try? audio.setCategory(category, mode: mode, options: options) }
        let speech = PreparationAudioStub(), microphone = PreparationMicrophoneStub()
        var permissionRequests = 0, now: TimeInterval = 0
        let media = InterviewMedia(micMonitor: microphone, requestMicrophonePermission: { completion in permissionRequests += 1; completion(true) })
        let check = InterviewEnvironmentCheck(playback: speech, uptime: { now })
        check.begin(media: media); defer { check.end() }
        XCTAssertEqual(speech.callbacks.count, 1, "Entry must play without a button tap")
        XCTAssertEqual(check.stage, .speaker)
        XCTAssertTrue(check.playing)
        check.toggleCamera()
        XCTAssertFalse(media.cameraOn)
        XCTAssertEqual(media.message, "", "Early camera controls must not even request camera access")
        check.confirmSpeaker()
        XCTAssertEqual(check.stage, .speaker, "The student must wait for playback before confirming")
        speech.finish(0)
        for _ in 0..<5 { await Task.yield() }
        check.confirmSpeaker()
        XCTAssertEqual(check.stage, .microphone)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(permissionRequests, 1, "Entering the microphone stage requests permission automatically")
        XCTAssertEqual(microphone.starts, 1)
        check.toggleCamera(); XCTAssertFalse(media.cameraOn)
        for time in stride(from: 0.0, through: 3.0, by: 0.1) {
            now = time; microphone.sample?(0.8, -50, false)
            XCTAssertEqual(check.stage, .microphone, "Do not advance in the middle of reading")
        }
        now = 4.9; microphone.sample?(0, -50, false); XCTAssertEqual(check.stage, .microphone)
        check.confirmMicrophone(); XCTAssertEqual(check.stage, .microphone, "Cannot confirm a sentence before its quiet tail")
        now = 5.1; microphone.sample?(0, -50, false)
        XCTAssertTrue(check.microphoneReady); XCTAssertFalse(check.microphonePassed)
        XCTAssertEqual(check.stage, .microphone, "Reading completion waits for explicit confirmation")
        XCTAssertFalse(media.cameraOn)
        check.confirmMicrophone()
        XCTAssertEqual(check.stage, .camera)
        #if targetEnvironment(simulator)
        XCTAssertTrue(media.message.contains("시뮬레이터"), "Camera starts only after voice passes")
        #endif
        check.playSpeaker()
        XCTAssertEqual(check.stage, .speaker)
        XCTAssertFalse(media.cameraOn)
        XCTAssertFalse(check.microphonePassed); XCTAssertFalse(check.microphoneReady)
        // A delayed finish from cancelled playback cannot confirm the replacement.
        speech.finish(0)
        for _ in 0..<5 { await Task.yield() }
        XCTAssertFalse(check.speakerPlayed)
        XCTAssertTrue(check.playing)
        speech.finish(1, success: false)
        check.confirmSpeaker()
        XCTAssertFalse(check.speakerPlayed); XCTAssertFalse(check.speakerPassed)
        XCTAssertEqual(check.stage, .speaker, "An audio decode/playback failure must not pass the speaker check")
    }
    @MainActor func testDeniedMicrophonePermissionKeepsCameraClosed() async throws {
        let speech = PreparationAudioStub(), microphone = PreparationMicrophoneStub()
        var requests = 0
        let media = InterviewMedia(micMonitor: microphone, requestMicrophonePermission: { reply in requests += 1; reply(false) })
        let check = InterviewEnvironmentCheck(playback: speech)
        check.begin(media: media); defer { check.end() }
        speech.finish(0)
        for _ in 0..<5 { await Task.yield() }
        check.confirmSpeaker()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(requests, 1); XCTAssertEqual(microphone.starts, 0)
        check.confirmMicrophone(); XCTAssertFalse(check.microphoneReady); XCTAssertFalse(check.microphonePassed)
        XCTAssertEqual(check.stage, .microphone); XCTAssertFalse(check.ready)
        XCTAssertFalse(media.cameraOn); XCTAssertTrue(media.message.contains("권한"))
    }
    @MainActor func testAnswerPauseStateResetsOnResumedSpeechAndIgnoresInvalidDuration() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.screen = .live
        model.applyAnswerState(["phase": "countdown", "remainingSeconds": 3])
        XCTAssertEqual(model.answerSilenceRemaining, 3)
        model.applyAnswerState(["phase": "speaking"])
        XCTAssertNil(model.answerSilenceRemaining)
        model.applyAnswerState(["phase": "countdown", "remainingSeconds": 90])
        XCTAssertNil(model.answerSilenceRemaining, "The answer limit must never become the visible pause timer")
        model.interviewerSpeaking = true
        model.applyAnswerState(["phase": "countdown", "remainingSeconds": 2])
        XCTAssertNil(model.answerSilenceRemaining)
    }
    func testFeedbackUsesTheHeardQuestionInsteadOfSourceInstructions() {
        XCTAssertEqual(InterviewView.feedbackQuestion(["question": "지원 동기를 짧게 말해보라", "spokenQuestion": "면접을 시작하겠습니다. 지원 동기를 간략히 말씀해 주시겠습니까?"]), "지원 동기를 간략히 말씀해 주시겠습니까?")
        XCTAssertEqual(InterviewView.feedbackQuestion(["question": "원문", "heardQuestion": "당시 어떤 판단을 하셨습니까?", "spokenQuestion": "네, 감사합니다. 당시 어떤 판단을 하셨습니까?"]), "당시 어떤 판단을 하셨습니까?")
        for prefix in ["네.감사합니다. ", "네, 감사합니다. ", "예. 감사합니다. ", "네. 알겠습니다. ", "감사합니다. ", "면접을 시작하겠습니다. 네.감사합니다. "] {
            XCTAssertEqual(InterviewView.feedbackQuestion(["heardQuestion": prefix + "당시 어떤 판단을 하셨습니까?"]), "당시 어떤 판단을 하셨습니까?")
            XCTAssertEqual(InterviewView.feedbackQuestion(["question": prefix + "당시 어떤 판단을 하셨습니까?"]), "당시 어떤 판단을 하셨습니까?")
        }
        XCTAssertEqual(InterviewView.feedbackQuestion(["heardQuestion": "네 가지 절차를 말씀해 주시겠습니까?"]), "네 가지 절차를 말씀해 주시겠습니까?")
        XCTAssertEqual(InterviewView.feedbackQuestion(["heardQuestion": "감사합니다라는 표현은 언제 사용합니까?"]), "감사합니다라는 표현은 언제 사용합니까?")
    }
    @MainActor func testStartCannotBypassEnvironmentEvenInPreview() {
        let model = InterviewModel(code: "", demo: true)
        model.ready = true; model.screen = .prep
        model.start()
        XCTAssertEqual(model.screen, .prep)
    }
}

final class InterviewFocusedPracticePolicyTests: XCTestCase {
    @MainActor func testJobRecordingsRemainAvailableWithoutPracticeFeedback() async throws {
        let account = "record-first-" + UUID().uuidString
        let scope = SHA256.hash(data: Data(account.utf8)).map { String(format: "%02x", $0) }.joined()
        let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("InterviewAccounts/" + scope)
        defer { try? FileManager.default.removeItem(at: root) }
        let model = PracticeModel(); defer { model.dispose() }
        model.mode = "job"; model.sessionLoader = { ["accountId": account, "track": "공채", "mode": "job", "questions": []] }
        var calls: [String] = []; var responses: [String: [String: Any]] = [:]
        model.cliRequest = { action, fields in
            if action == "status" { return ["ok": true, "ready": true] }
            calls.append(action); let id = fields["id"] as? String ?? ""
            if action == "record" {
                responses[id] = ["ok": true, "id": id, "state": "recorded", "workflow": "record_first", "phase": "recording", "recording": ["text": "스스로 확인할 녹음 기록"], "referenceAnswer": "기존 예시답변입니다."]
            }
            if action == "feedback", var response = responses[id] {
                response["state"] = "completed"; response["phase"] = "feedback"
                response["report"] = ["analysis": ["summary": "선택한 문항 피드백", "strengths": [], "improvements": [], "nextPractice": []]]
                responses[id] = response
            }
            return responses[id] ?? ["ok": false, "error": "not_found"]
        }
        await model.load(); let store = try PracticeStore(root: root)
        var saved = PracticeRecord(id: UUID().uuidString, mode: "job", track: "공채")
        saved.accountID = account; saved.recordFirst = true; saved.completed = true; saved.finished = true
        saved.turns = (1...3).map { PracticeTurn(id: $0, question: "질문 \($0)", duration: 1, audio: "\($0).wav", questionID: "q-\($0)") }
        try store.save(saved)
        for turn in saved.turns { try Data(repeating: 0, count: 64).write(to: store.audio(saved.id, turn.audio)) }
        model.record = saved; model.screen = .result; model.prepareRecordingRecords(); model.prepareRecordingRecords()
        for _ in 0..<500 { if model.record?.turns.allSatisfy({ $0.analysisState == "recorded" }) == true { break }; try await Task.sleep(nanoseconds: 1_000_000) }
        XCTAssertEqual(calls.filter { $0 == "record" }.count, 3); XCTAssertFalse(calls.contains("feedback")); XCTAssertFalse(calls.contains("submit"))
        XCTAssertTrue(model.record!.turns.allSatisfy { $0.answer == "스스로 확인할 녹음 기록" && $0.analysis == nil && !model.canRequestFeedback(for: $0) })
        model.record = try store.load(saved.id); model.foreground()
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(calls.filter { $0 == "record" }.count, 3)
        model.requestFeedback(2); model.requestFeedback(2)
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(calls.filter { $0 == "feedback" }.count, 0); XCTAssertEqual(calls.filter { $0 == "record" }.count, 3)
        XCTAssertNil(model.record?.turns[1].analysis)
        XCTAssertEqual(model.record?.turns[0].analysisState, "recorded"); XCTAssertEqual(model.record?.turns[2].analysisState, "recorded")
    }

}
final class InterviewCallStartupTests: XCTestCase {
    func testVerifiedProviderAndReadyMediaStartWithoutFrontendNotification() {
        var state = InterviewCallStartup()
        state.providerReady = true; state.transportReady = true
        state.remoteApplied = true; state.recordingReady = true
        XCTAssertFalse(state.sessionStarted)
        XCTAssertTrue(state.requestBegin(), "Do not wait for a missing frontend notification when provider and media are ready")
        XCTAssertFalse(state.requestBegin(), "A repeated transport callback must not consume another attempt")
    }
    func testMediaCannotStartBeforeRecordingAndRemoteDescription() {
        var state = InterviewCallStartup()
        state.providerReady = true; state.transportReady = true
        XCTAssertFalse(state.requestBegin())
        state.remoteApplied = true; XCTAssertFalse(state.requestBegin())
        state.recordingReady = true; XCTAssertTrue(state.requestBegin())
    }
    func testOlderServerStillUsesTheSessionStartedEvent() {
        var state = InterviewCallStartup()
        state.remoteApplied = true; state.recordingReady = true; state.transportReady = true
        XCTAssertFalse(state.requestBegin())
        state.sessionStarted = true; XCTAssertTrue(state.requestBegin())
    }
    func testReadinessEventsInAnyOrderBeginExactlyOnce() {
        let orders = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]
        for order in orders {
            var state = InterviewCallStartup(); state.providerReady = true; var begins = 0
            for event in order {
                if event == 0 { state.remoteApplied = true }
                if event == 1 { state.recordingReady = true }
                if event == 2 { state.transportReady = true }
                if state.requestBegin() { begins += 1 }
            }
            state.sessionStarted = true; if state.requestBegin() { begins += 1 }
            XCTAssertEqual(begins, 1)
        }
    }
    func testClosingRejectsLateReadinessAndAcknowledgment() {
        var state = InterviewCallStartup(); state.close()
        state.providerReady = true; state.transportReady = true; state.remoteApplied = true; state.recordingReady = true
        XCTAssertFalse(state.requestBegin()); XCTAssertFalse(state.acknowledgeBegin())
    }
    func testAcknowledgmentMustFollowTheBeginRequestAndIsIdempotent() {
        var state = InterviewCallStartup(); XCTAssertFalse(state.acknowledgeBegin())
        state.sessionStarted = true; state.remoteApplied = true; state.recordingReady = true
        XCTAssertTrue(state.requestBegin()); XCTAssertFalse(state.beginAcknowledged)
        XCTAssertTrue(state.acknowledgeBegin()); XCTAssertFalse(state.acknowledgeBegin())
    }
    @MainActor func testTheModelWaitsForActualQuestionAudioAfterTheBeginAcknowledgment() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.focused12 = true; model.applyCallReady(id: "synthetic-start", question: "첫 질문")
        XCTAssertEqual(model.screen, .connecting); XCTAssertFalse(model.firstQuestionReceived)
        model.applyCallEvent(["type": "interview.voice", "speaking": false])
        model.applyCallEvent(["type": "session.output_transcript.delta", "delta": "첫 질문입니다."])
        XCTAssertEqual(model.screen, .connecting); XCTAssertFalse(model.firstQuestionReceived)
        model.applyCallEvent(["type": "interview.voice", "speaking": true])
        XCTAssertEqual(model.screen, .live); XCTAssertTrue(model.firstQuestionReceived)
    }
    @MainActor func testFailureBeforeTheFirstQuestionReturnsToPreparationInsteadOfFeedback() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.applyCallReady(id: "synthetic-start", question: "첫 질문")
        model.handleCallEnd(id: "synthetic-start", failed: true, error: InterviewError.server("first_question_unavailable"))
        XCTAssertEqual(model.screen, .prep); XCTAssertNil(model.record); XCTAssertEqual(model.questionNumber, 0)
        XCTAssertTrue(model.notice.contains("첫 질문"))
    }
    @MainActor func testARealQuestionKeepsTheNormalResultFlow() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.applyCallReady(id: "synthetic-start", question: "첫 질문")
        model.applyCallEvent(["type": "interview.voice", "speaking": true])
        model.handleCallEnd(id: "synthetic-start", failed: false, error: nil)
        XCTAssertEqual(model.screen, .result)
    }
    @MainActor func testLateReadinessCannotReopenADisposedInterview() {
        let model = InterviewModel(code: "", demo: true); model.dispose()
        model.applyCallReady(id: "synthetic-start", question: "첫 질문")
        XCTAssertNotEqual(model.screen, .connecting)
    }
    func testFirstQuestionFailureMessageDoesNotClaimAnInterviewWasCompleted() {
        let message = InterviewStartFailure.message("first_question_unavailable")
        XCTAssertTrue(message.contains("첫 질문")); XCTAssertTrue(message.contains("다시 시도")); XCTAssertFalse(message.contains("피드백"))
    }
    @MainActor func testStartFailureStillHonorsTheAttemptLimit() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        model.applyCallReady(id: "synthetic-start", question: "첫 질문")
        model.handleCallEnd(id: "synthetic-start", failed: true, error: InterviewError.server("attempt_limit"))
        XCTAssertEqual(model.screen, .prep); XCTAssertFalse(model.ready)
        XCTAssertEqual(model.notice, "모의면접 총 10회를 모두 사용했습니다.")
    }
}
