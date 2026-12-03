import XCTest
import CryptoKit
@testable import InterviewNative

private final class ApprovedPlayerStub: InterviewApprovedAudioPlaying {
    var onStarted: (() -> Void)?
    var onFinished: ((Bool) -> Void)?
    var onAudible: ((Bool) -> Void)?
    var history: [(() -> Void, (Bool) -> Void, (Bool) -> Void)] = []
    var plays = 0, stops = 0, throwsOnPlay = false
    func play(pcm: Data) throws {
        plays += 1
        if throwsOnPlay { throw InterviewError.connection }
        history.append((onStarted ?? {}, onFinished ?? { _ in }, onAudible ?? { _ in }))
    }
    func stop() { stops += 1 }
}

final class InterviewApprovedAudioPolicyTests: XCTestCase {
    private let run = "11111111-1111-4111-8111-111111111111"
    private let id = "22222222-2222-4222-8222-222222222222"
    private let next = "33333333-3333-4333-8333-333333333333"
    private let pcm = Data([1, 0, 2, 0])
    private func event(_ type: String, id: String? = nil, extra: InterviewJSON = [:]) -> InterviewJSON {
        ["type": "interview.playback." + type, "runId": run, "utteranceId": id ?? self.id].merging(extra) { _, value in value }
    }
    private func begin(id: String? = nil, extra: InterviewJSON = [:]) -> InterviewJSON {
        event("begin", id: id, extra: ["format": "pcm_s16le", "sampleRate": 24_000, "channels": 1,
              "byteCount": pcm.count, "chunkCount": 1, "sha256": SHA256.hash(data: pcm).map { String(format: "%02x", $0) }.joined(),
              "text": "경험을 말씀해 주시겠습니까?", "kind": "question"].merging(extra) { _, value in value })
    }
    private func chunk(id: String? = nil, extra: InterviewJSON = [:]) -> InterviewJSON {
        event("chunk", id: id, extra: ["sequence": 0, "audio": pcm.base64EncodedString()].merging(extra) { _, value in value })
    }
    private func complete(_ assembler: inout InterviewApprovedAudioAssembler, id: String? = nil) throws -> InterviewApprovedClip? {
        XCTAssertNil(try assembler.accept(begin(id: id)))
        XCTAssertNil(try assembler.accept(chunk(id: id)))
        return try assembler.accept(event("commit", id: id))
    }
    func testWholeClipRequiresManifestChunksAndHashBeforeRelease() throws {
        var a = InterviewApprovedAudioAssembler(runID: run)
        let clip = try complete(&a)
        XCTAssertEqual(clip?.pcm, pcm); XCTAssertEqual(clip?.utteranceID, id)
        XCTAssertEqual(clip?.kind, "question"); XCTAssertNil(a.currentID)
    }
    func testForeignRunOrMalformedIdentityNeverProducesAudio() {
        let cases: [InterviewJSON] = [["runId": next], ["utteranceId": "invalid"], ["type": "interview.voice"]]
        for extra in cases {
            var a = InterviewApprovedAudioAssembler(runID: run)
            XCTAssertThrowsError(try a.accept(begin(extra: extra)))
        }
    }
    func testFixedFormatAndStrictNumericFieldsRejectBooleansFractionsAndNonfinite() {
        let cases: [InterviewJSON] = [["sampleRate": 48_000], ["channels": 2], ["format": "wav"], ["channels": true],
            ["chunkCount": false], ["byteCount": 4.5], ["sampleRate": Double.nan], ["sampleRate": Double.infinity]]
        for extra in cases { var a = InterviewApprovedAudioAssembler(runID: run); XCTAssertThrowsError(try a.accept(begin(extra: extra))) }
    }
    func testManifestByteAndChunkBoundsAreEnforcedBeforeBuffering() {
        let cases: [InterviewJSON] = [["byteCount": 0], ["byteCount": 3], ["byteCount": 2_880_002], ["chunkCount": 0],
            ["chunkCount": 121], ["byteCount": 24_002], ["chunkCount": 3], ["text": ""], ["text": String(repeating: "가", count: 2001)],
            ["sha256": String(repeating: "z", count: 64)], ["kind": "answer"]]
        for extra in cases { var a = InterviewApprovedAudioAssembler(runID: run); XCTAssertThrowsError(try a.accept(begin(extra: extra))) }
    }
    func testOutOfOrderDuplicateAndBooleanSequenceAreRejected() throws {
        for sequence in [1, -1, true] as [Any] {
            var a = InterviewApprovedAudioAssembler(runID: run); _ = try a.accept(begin())
            XCTAssertThrowsError(try a.accept(chunk(extra: ["sequence": sequence])))
        }
        var a = InterviewApprovedAudioAssembler(runID: run); _ = try a.accept(begin()); _ = try a.accept(chunk())
        XCTAssertThrowsError(try a.accept(chunk()))
    }
    func testUncommittedTruncatedTamperedOrOversizedPCMNeverReleases() throws {
        var a = InterviewApprovedAudioAssembler(runID: run); _ = try a.accept(begin())
        XCTAssertThrowsError(try a.accept(event("commit")))
        var b = InterviewApprovedAudioAssembler(runID: run); _ = try b.accept(begin()); _ = try b.accept(chunk(extra: ["audio": Data([9, 0, 8, 0]).base64EncodedString()]))
        XCTAssertThrowsError(try b.accept(event("commit")))
        for data in [Data([1]), Data(repeating: 1, count: 24_002), Data(repeating: 1, count: 6)] {
            var c = InterviewApprovedAudioAssembler(runID: run); _ = try c.accept(begin())
            XCTAssertThrowsError(try c.accept(chunk(extra: ["audio": data.base64EncodedString()])))
        }
    }
    func testBase64MustBeCanonicalAndCurrentIdentityMustMatch() throws {
        var a = InterviewApprovedAudioAssembler(runID: run); _ = try a.accept(begin())
        XCTAssertThrowsError(try a.accept(chunk(extra: ["audio": pcm.base64EncodedString() + "\n"])))
        XCTAssertThrowsError(try a.accept(chunk(id: next)))
        XCTAssertThrowsError(try a.accept(begin(id: next)))
    }
    func testCancelledAndConsumedIDsNeverReplayIntoNewQuestion() throws {
        var a = InterviewApprovedAudioAssembler(runID: run); _ = try a.accept(begin()); _ = try a.accept(event("cancel"))
        XCTAssertNil(a.currentID); XCTAssertNil(try a.accept(chunk())); XCTAssertNil(try a.accept(event("commit")))
        XCTAssertNotNil(try complete(&a, id: next))
        XCTAssertNil(try a.accept(begin(id: next))); XCTAssertNil(try a.accept(chunk(id: next))); XCTAssertNil(try a.accept(event("commit", id: next)))
    }
    func testResetDiscardsPartialAssembly() throws {
        var a = InterviewApprovedAudioAssembler(runID: run); _ = try a.accept(begin()); a.reset()
        XCTAssertNil(a.currentID); XCTAssertThrowsError(try a.accept(event("commit")))
    }
    private func sdp(_ direction: String?, session: Bool = false, port: String = "9") -> String {
        "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" +
            (session ? "a=\(direction ?? "sendrecv")\r\n" : "") + "m=audio \(port) UDP/TLS/RTP/SAVPF 111\r\n" +
            (!session && direction != nil ? "a=\(direction!)\r\n" : "") + "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"
    }
    func testSendOnlyOfferAndRecvOnlyAnswerAreTheOnlyAcceptedDirections() throws {
        try InterviewApprovedSDP.validateOffer(sdp("sendonly")); try InterviewApprovedSDP.validateAnswer(sdp("recvonly"))
        for direction in [nil, "sendrecv", "recvonly", "inactive"] { XCTAssertThrowsError(try InterviewApprovedSDP.validateOffer(sdp(direction))) }
        for direction in [nil, "sendrecv", "sendonly", "inactive"] { XCTAssertThrowsError(try InterviewApprovedSDP.validateAnswer(sdp(direction))) }
    }
    func testSDPSessionInheritanceCannotHideReceivingAudioOrExtraActiveTracks() throws {
        try InterviewApprovedSDP.validateOffer(sdp("sendonly", session: true)); try InterviewApprovedSDP.validateAnswer(sdp("recvonly", session: true))
        XCTAssertThrowsError(try InterviewApprovedSDP.validateOffer(sdp("sendonly", session: true).replacingOccurrences(of: "m=application", with: "a=recvonly\r\nm=application")))
        XCTAssertThrowsError(try InterviewApprovedSDP.validateOffer(sdp("sendonly") + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendonly\r\n"))
        for port in ["0", "-1", "65536", "9/2", "bad"] { XCTAssertThrowsError(try InterviewApprovedSDP.validateOffer(sdp("sendonly", port: port))) }
        XCTAssertThrowsError(try InterviewApprovedSDP.validateOffer(sdp("sendonly").replacingOccurrences(of: "a=sendonly", with: "a=sendonly\r\na=recvonly")))
    }
    private func playback(_ player: ApprovedPlayerStub, commands: @escaping (String, String) -> Void = { _, _ in }, voice: @escaping (Bool) -> Void = { _ in }, failure: @escaping () -> Void = {}) -> InterviewApprovedPlayback {
        InterviewApprovedPlayback(runID: run, player: player, send: { action, id, done in
            commands(action, id); done(.success(["ok": true]))
        }, voice: voice, started: { _ in }, failure: failure)
    }
    private func deliver(_ p: InterviewApprovedPlayback, id: String? = nil) { p.receive(begin(id: id)); p.receive(chunk(id: id)); p.receive(event("commit", id: id)) }
    func testPlayerWaitsForBeginAcknowledgmentAndActualStartBeforeACK() {
        let player = ApprovedPlayerStub(); var sent = [String]()
        let p = playback(player, commands: { action, _ in sent.append(action) }); deliver(p)
        XCTAssertEqual(player.plays, 0); XCTAssertTrue(sent.isEmpty)
        p.enable(); XCTAssertEqual(player.plays, 1); XCTAssertTrue(sent.isEmpty)
        player.history[0].0(); XCTAssertEqual(sent, ["playback_started"])
        player.history[0].1(true); XCTAssertEqual(sent, ["playback_started", "playback_finished"]); XCTAssertNil(p.currentID)
    }
    func testPlaybackCancellationStopsSoundAndInvalidatesLateCallbacks() {
        let player = ApprovedPlayerStub(); var sent = [String](), voice = [Bool]()
        let p = playback(player, commands: { action, _ in sent.append(action) }, voice: { voice.append($0) }); p.enable(); deliver(p)
        let old = player.history[0]; old.0(); old.2(true); p.receive(event("cancel"))
        XCTAssertNil(p.currentID); XCTAssertGreaterThan(player.stops, 0); XCTAssertEqual(voice.last, false)
        old.1(true); old.2(true); XCTAssertEqual(sent, ["playback_started"])
        deliver(p, id: next); XCTAssertEqual(player.plays, 2)
    }
    func testStoppedSenderAndPlayerCannotACKOrReplayOldClip() {
        let player = ApprovedPlayerStub(); var sent = [String]()
        let p = playback(player, commands: { action, _ in sent.append(action) }); p.enable(); deliver(p)
        let old = player.history[0]; old.0(); p.stop(); XCTAssertNil(p.currentID)
        old.1(true); old.0(); old.2(true); deliver(p, id: next); p.enable()
        XCTAssertEqual(player.plays, 1); XCTAssertEqual(sent, ["playback_started"])
    }
    func testDuplicateCallbacksOrReplayCannotFinishTwice() {
        let player = ApprovedPlayerStub(); var sent = [String]()
        let p = playback(player, commands: { action, _ in sent.append(action) }); p.enable(); deliver(p)
        let callbacks = player.history[0]; callbacks.0(); callbacks.0(); callbacks.1(true); callbacks.1(true); deliver(p)
        XCTAssertEqual(sent, ["playback_started", "playback_finished"]); XCTAssertEqual(player.plays, 1)
    }
    func testPlayerFailureSendsFailedAndStopsInsteadOfFallback() {
        let player = ApprovedPlayerStub(); var sent = [String](), failures = 0
        let p = playback(player, commands: { action, _ in sent.append(action) }, failure: { failures += 1 }); p.enable(); deliver(p)
        player.history[0].0(); player.history[0].1(false)
        XCTAssertEqual(sent, ["playback_started", "playback_failed"]); XCTAssertEqual(failures, 1); XCTAssertNil(p.currentID)
        deliver(p, id: next); XCTAssertEqual(player.plays, 1)
    }
    func testMalformedCurrentBufferFailsWithoutPlaybackAndReportsCurrentID() {
        let player = ApprovedPlayerStub(); var sent = [(String, String)](), failures = 0
        let p = playback(player, commands: { sent.append(($0, $1)) }, failure: { failures += 1 }); p.enable()
        p.receive(begin()); p.receive(event("commit"))
        XCTAssertEqual(player.plays, 0); XCTAssertEqual(failures, 1); XCTAssertEqual(sent.first?.0, "playback_failed"); XCTAssertEqual(sent.first?.1, id)
    }
    func testPlayerPreparationThrowCannotRetryOrUseDirectAudio() {
        let player = ApprovedPlayerStub(); player.throwsOnPlay = true
        var sent = [String](), failures = 0
        let p = playback(player, commands: { sent.append($0); _ = $1 }, failure: { failures += 1 })
        p.enable(); deliver(p)
        XCTAssertEqual(sent, ["playback_failed"]); XCTAssertEqual(failures, 1); XCTAssertNil(p.currentID)
        deliver(p, id: next); XCTAssertEqual(player.plays, 1)
    }
    func testOverlappingClipAndCommitBeforeActualStartFailClosed() {
        let player = ApprovedPlayerStub(); var failures = 0, sent = [String]()
        let p = playback(player, commands: { sent.append($0); _ = $1 }, failure: { failures += 1 }); p.enable(); deliver(p)
        p.receive(begin(id: next)); XCTAssertEqual(failures, 1); XCTAssertNil(p.currentID); XCTAssertEqual(sent, ["playback_failed"])
        let other = ApprovedPlayerStub(); var invalid = [String]()
        let q = playback(other, commands: { invalid.append($0); _ = $1 }); q.enable(); deliver(q); other.history[0].1(true)
        XCTAssertEqual(invalid, ["playback_failed"])
    }
    func testRetiredBeginCannotInterruptTheNextPlayingClip() {
        let player = ApprovedPlayerStub(); var failures = 0
        let p = playback(player, failure: { failures += 1 }); p.enable(); deliver(p)
        player.history[0].0(); player.history[0].1(true); deliver(p, id: next)
        p.receive(begin()); p.receive(chunk()); p.receive(event("commit"))
        XCTAssertEqual(player.plays, 2); XCTAssertEqual(p.currentID, next); XCTAssertEqual(failures, 0)
    }
    func testFinishRetainsIdentityUntilAcceptedAndOnlyRetriesTheACK() {
        let player = ApprovedPlayerStub(); var calls: [(String, InterviewApprovedPlayback.Acknowledge)] = []
        var jobs: [() -> Void] = [], now: TimeInterval = 0, confirmed = 0
        let p = InterviewApprovedPlayback(runID: run, player: player, send: { action, _, done in calls.append((action, done)) },
            voice: { _ in }, started: { _ in }, finished: { _ in confirmed += 1 }, failure: { XCTFail("valid bounded ACK retry must recover") },
            schedule: { delay, work in XCTAssertEqual(delay, 2); jobs.append(work) }, now: { now })
        p.enable(); deliver(p); player.history[0].0(); calls[0].1(.success(["ok": true])); player.history[0].1(true)
        XCTAssertEqual(p.currentID, id); XCTAssertTrue(p.isAwaitingCompletionAck)
        calls[1].1(.success(["ok": true, "ignored": true, "retryAfterMs": 2000]))
        XCTAssertEqual(p.currentID, id); XCTAssertEqual(confirmed, 0); XCTAssertEqual(jobs.count, 1)
        now = 2; jobs.removeFirst()(); XCTAssertEqual(calls.map { $0.0 }, ["playback_started", "playback_finished", "playback_finished"])
        calls[2].1(.success(["ok": true])); XCTAssertNil(p.currentID); XCTAssertFalse(p.isAwaitingCompletionAck)
        XCTAssertEqual(confirmed, 1); XCTAssertEqual(player.plays, 1)
    }
    func testIgnoredCurrentACKWithoutValidRetryIsNeverSuccessful() {
        let cases: [InterviewJSON] = [[:], ["retryAfterMs": true], ["retryAfterMs": 0], ["retryAfterMs": -1], ["retryAfterMs": 10001], ["retryAfterMs": 1.5]]
        for value in cases {
            let player = ApprovedPlayerStub(); var failures = 0, confirmed = 0
            let p = InterviewApprovedPlayback(runID: run, player: player, send: { action, _, done in
                done(.success(action == "playback_finished" ? ["ok": true, "ignored": true].merging(value) { _, v in v } : ["ok": true]))
            }, voice: { _ in }, started: { _ in }, finished: { _ in confirmed += 1 }, failure: { failures += 1 })
            p.enable(); deliver(p); player.history[0].0(); player.history[0].1(true)
            XCTAssertEqual(failures, 1); XCTAssertEqual(confirmed, 0); XCTAssertNil(p.currentID)
        }
    }
    func testACKRetryIsBoundedByAttemptsAndTenSecondDeadline() {
        for delay in [1000, 10000] {
            let player = ApprovedPlayerStub(); var jobs: [(TimeInterval, () -> Void)] = [], now: TimeInterval = 0, attempts = 0, failures = 0
            let p = InterviewApprovedPlayback(runID: run, player: player, send: { action, _, done in
                if action == "playback_finished" { attempts += 1; done(.success(["ok": true, "ignored": true, "retryAfterMs": delay])) }
                else { done(.success(["ok": true])) }
            }, voice: { _ in }, started: { _ in }, failure: { failures += 1 }, schedule: { jobs.append(($0, $1)) }, now: { now })
            p.enable(); deliver(p); player.history[0].0(); player.history[0].1(true)
            for _ in 0..<5 where !jobs.isEmpty { let job = jobs.removeFirst(); now += job.0; job.1() }
            XCTAssertEqual(failures, 1); XCTAssertLessThanOrEqual(attempts, 4); XCTAssertLessThanOrEqual(now, 10); XCTAssertEqual(player.plays, 1)
        }
    }
    func testStopInvalidatesBothQueuedPlaybackGateAndACKRetry() {
        let player = ApprovedPlayerStub(); var gates: [() -> Void] = []
        let p = InterviewApprovedPlayback(runID: run, player: player, send: { _, _, done in done(.success(["ok": true])) }, voice: { _ in }, started: { _ in }, failure: {}, gate: { gates.append($0) })
        p.enable(); deliver(p); XCTAssertEqual(player.plays, 0); p.stop(); gates[0](); XCTAssertEqual(player.plays, 0)
        let other = ApprovedPlayerStub(); var jobs: [() -> Void] = [], attempts = 0
        let q = InterviewApprovedPlayback(runID: run, player: other, send: { action, _, done in
            if action == "playback_finished" { attempts += 1; done(.success(["ok": true, "ignored": true, "retryAfterMs": 1])) }
            else { done(.success(["ok": true])) }
        }, voice: { _ in }, started: { _ in }, failure: {}, schedule: { _, work in jobs.append(work) })
        q.enable(); deliver(q); other.history[0].0(); other.history[0].1(true); q.stop(); jobs[0]()
        XCTAssertEqual(attempts, 1); XCTAssertNil(q.currentID)
    }
    func testCommandsAreFIFOAndPlaybackWaitsForTheInFlightCommand() {
        let queue = InterviewControlCommandQueue(); var order = [String](), completed: [() -> Void] = []
        queue.enqueue("start", run: { order.append("start"); completed.append($0) })
        queue.enqueue("heartbeat", run: { order.append("stale-heartbeat"); completed.append($0) })
        queue.whenIdle {
            order.append("player-start")
            queue.enqueue("playback_started", run: { order.append("playback_started"); completed.append($0) })
        }
        XCTAssertEqual(order, ["start"]); completed.removeFirst()()
        XCTAssertEqual(order, ["start", "player-start", "playback_started"])
        queue.enqueue("playback_finished", run: { order.append("playback_finished"); completed.append($0) })
        XCTAssertEqual(order.count, 3); completed.removeFirst()(); XCTAssertEqual(order.last, "playback_finished")
    }
    func testClosingQueueDropsOldWorkAndOnlyAllowsFinish() {
        let queue = InterviewControlCommandQueue(); var order = [String](), cancelled = 0, completed: (() -> Void)?
        queue.enqueue("heartbeat", run: { completed = $0; order.append("heartbeat") })
        queue.enqueue("playback_started", run: { _ in XCTFail("cancelled ACK must not send") }, cancel: { cancelled += 1 })
        queue.beginClosing(); queue.enqueue("heartbeat", run: { _ in XCTFail("closing heartbeat must not send") })
        queue.enqueue("finish", run: { done in order.append("finish"); done() })
        XCTAssertEqual(order, ["heartbeat"]); XCTAssertEqual(cancelled, 1); completed?(); XCTAssertEqual(order, ["heartbeat", "finish"])
        queue.stop(); completed?(); queue.enqueue("finish", run: { _ in XCTFail("stopped queue cannot reopen") })
    }
    func testHeartbeatQueuedAfterThePlaybackGateCannotDelayActualStartedACK() {
        let queue = InterviewControlCommandQueue(); var beginCompleted: (() -> Void)?, order = [String]()
        queue.enqueue("begin", run: { beginCompleted = $0 })
        queue.whenIdle {
            order.append("player-start")
            queue.enqueue("playback_started", run: { done in order.append("playback_started"); done() })
        }
        queue.enqueue("heartbeat", run: { done in order.append("late-heartbeat"); done() })
        beginCompleted?()
        XCTAssertEqual(order, ["player-start", "playback_started"])
    }
    func testOnlyMatchingClosingCompletionCanPermitProviderFinalization() {
        var state = InterviewApprovedClosingState()
        let closing = InterviewApprovedClip(utteranceID: id, pcm: pcm, text: "수고하셨습니다.", kind: "closing")
        state.start(closing); XCTAssertFalse(state.completionPending); XCTAssertFalse(state.finishing(next))
        XCTAssertTrue(state.finishing(id)); XCTAssertTrue(state.completionPending)
        XCTAssertFalse(state.confirmed(next)); XCTAssertTrue(state.completionPending)
        XCTAssertTrue(state.confirmed(id)); XCTAssertFalse(state.completionPending); XCTAssertNil(state.utteranceID)
        state.start(closing); state.finishing(id); state.reset(); XCTAssertFalse(state.completionPending); XCTAssertFalse(state.confirmed(id))
    }
}
