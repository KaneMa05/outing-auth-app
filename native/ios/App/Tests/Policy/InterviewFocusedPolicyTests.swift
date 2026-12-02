import XCTest
import CryptoKit
import AVFoundation
@testable import InterviewNative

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
        policy.voice(level: 0.8, noise: -50, calibrating: false, at: 7)
        policy.voice(level: 0.8, noise: -50, calibrating: false, at: 7.7)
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
        check.playSpeaker()
        XCTAssertEqual(session.category, .playback)
        XCTAssertEqual(session.mode, .spokenAudio)
        XCTAssertFalse(session.currentRoute.outputs.contains { $0.portType == .builtInReceiver })
        XCTAssertFalse(check.speakerPassed, "Replaying must still require the student's hearing confirmation")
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
