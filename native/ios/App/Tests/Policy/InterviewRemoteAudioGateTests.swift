import XCTest
import WebRTC
@testable import InterviewNative

private final class RemoteGateObserver: NSObject, RTCPeerConnectionDelegate {
    private let lock = NSLock()
    private var entries: [[String: Any]] = []
    private var storedGate: InterviewRemoteAudioGate?
    private var errors: [String] = []
    var gate: InterviewRemoteAudioGate? {
        get { lock.lock(); defer { lock.unlock() }; return storedGate }
        set { lock.lock(); storedGate = newValue; lock.unlock() }
    }
    func failures() -> [String] { lock.lock(); defer { lock.unlock() }; return errors }
    private func check(_ body: (InterviewRemoteAudioGate) throws -> Void) {
        guard let gate else { return }
        do { try body(gate) } catch { lock.lock(); errors.append("remote gate rejected callback"); lock.unlock() }
    }
    func values() -> [[String: Any]] { lock.lock(); defer { lock.unlock() }; return entries }
    private func observe(_ receiver: RTCRtpReceiver, callback: String) {
        let track = receiver.track as? RTCAudioTrack
        let row: [String: Any] = ["callback": callback, "receiverID": receiver.receiverId,
            "trackID": track?.trackId ?? "missing", "enabled": track?.isEnabled ?? true, "volume": track?.source.volume ?? -1]
        lock.lock(); entries.append(row); lock.unlock()
        check { try $0.observe(receiver: receiver) }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd rtpReceiver: RTCRtpReceiver, streams: [RTCMediaStream]) {
        observe(rtpReceiver, callback: "didAddReceiver-entry")
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didStartReceivingOn transceiver: RTCRtpTransceiver) {
        observe(transceiver.receiver, callback: "didStartReceiving-entry")
        check { try $0.observe(transceiver: transceiver) }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}

final class InterviewRemoteAudioGateTests: XCTestCase {
    private func offer(_ peer: RTCPeerConnection) async throws -> RTCSessionDescription {
        try await withCheckedThrowingContinuation { continuation in
            peer.offer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { value, error in
                if let value { continuation.resume(returning: value) }
                else { continuation.resume(throwing: error ?? NSError(domain: "local-offer", code: 1)) }
            }
        }
    }
    private func answer(_ peer: RTCPeerConnection) async throws -> RTCSessionDescription {
        try await withCheckedThrowingContinuation { continuation in
            peer.answer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { value, error in
                if let value { continuation.resume(returning: value) }
                else { continuation.resume(throwing: error ?? NSError(domain: "local-answer", code: 1)) }
            }
        }
    }
    private func apply(_ sdp: RTCSessionDescription, to peer: RTCPeerConnection, local: Bool) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            let done: (Error?) -> Void = { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
            if local { peer.setLocalDescription(sdp, completionHandler: done) }
            else { peer.setRemoteDescription(sdp, completionHandler: done) }
        }
    }
    private func report(_ row: [String: Any]) {
        let data = try! JSONSerialization.data(withJSONObject: row, options: [.sortedKeys])
        print("SDK_RECEIVER_SNAPSHOT " + String(data: data, encoding: .utf8)!)
    }
    @MainActor func testGatePinsReceiverAndPreservesEnabledSenderAcrossSDKNegotiation() async throws {
        RTCInitializeSSL()
        // SDK state/SDP audit only: prohibit WebRTC AudioUnit startup for both
        // directions. This is not the proposed production output gate.
        let audioSession = RTCAudioSession.sharedInstance()
        let manual = audioSession.useManualAudio, audioEnabled = audioSession.isAudioEnabled
        audioSession.useManualAudio = true; audioSession.isAudioEnabled = false
        defer { audioSession.isAudioEnabled = audioEnabled; audioSession.useManualAudio = manual }
        let factory = RTCPeerConnectionFactory(), observer = RemoteGateObserver(), otherObserver = RemoteGateObserver()
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        let config = RTCConfiguration(); config.sdpSemantics = .unifiedPlan
        let peer = try XCTUnwrap(factory.peerConnection(with: config, constraints: constraints, delegate: observer))
        let other = try XCTUnwrap(factory.peerConnection(with: config, constraints: constraints, delegate: otherObserver))
        defer { peer.close(); other.close() }
        let input = factory.audioTrack(with: factory.audioSource(with: constraints), trackId: "local-disabled-input")
        // Logical sender stays enabled as in the app. The fixture's global
        // manual-audio gate above prevents hardware capture for this audit.
        input.isEnabled = true
        let senderSource = input.source, senderVolume = input.source.volume
        let initValue = RTCRtpTransceiverInit(); initValue.direction = .sendRecv; initValue.streamIds = ["local-audit"]
        let transceiver = try XCTUnwrap(peer.addTransceiver(with: input, init: initValue))
        let receiver = transceiver.receiver
        let track = try XCTUnwrap(receiver.track as? RTCAudioTrack, "Does the SDK create the receiver audio track before offer?")
        report(["stage": "before-mute-before-offer", "receiverID": receiver.receiverId, "trackID": track.trackId,
                "enabled": track.isEnabled, "volume": track.source.volume])
        let gate = try InterviewRemoteAudioGate(transceiver: transceiver, studentTrack: input)
        observer.gate = gate
        func check(_ stage: String) throws {
            try gate.validate(peer: peer, requireMID: ["after-local-before-remote", "after-remote-answer"].contains(stage),
                              negotiated: stage == "after-remote-answer")
            let current = transceiver.receiver
            let currentTrack = try XCTUnwrap(current.track as? RTCAudioTrack)
            let currentSender = try XCTUnwrap(transceiver.sender.track as? RTCAudioTrack)
            report(["stage": stage, "receiverID": current.receiverId, "trackID": currentTrack.trackId,
                    "sameReceiver": receiver.isEqual(current), "sameTrack": track.isEqual(currentTrack),
                    "enabled": currentTrack.isEnabled, "volume": currentTrack.source.volume,
                    "retainedRemoteSourceGainRequest": gate.requestedGain,
                    "senderEnabled": currentSender.isEnabled, "sameSender": currentSender.isEqual(input),
                    "senderSourceGainUnchanged": senderSource.volume == senderVolume && currentSender.source.volume == senderVolume])
            XCTAssertEqual(current.receiverId, receiver.receiverId)
            XCTAssertTrue(receiver.isEqual(current)); XCTAssertTrue(track.isEqual(currentTrack))
            XCTAssertEqual(currentTrack.trackId, track.trackId); XCTAssertFalse(currentTrack.isEnabled)
            XCTAssertEqual(currentTrack.source.volume, 0, accuracy: 0.00001)
            XCTAssertEqual(gate.requestedGain, 0, accuracy: 0.00001)
            XCTAssertTrue(currentSender.isEqual(input)); XCTAssertEqual(currentSender.trackId, input.trackId)
            XCTAssertTrue(currentSender.isEnabled)
            XCTAssertEqual(senderSource.volume, senderVolume, accuracy: 0.00001)
            XCTAssertEqual(currentSender.source.volume, senderVolume, accuracy: 0.00001)
        }
        try check("muted-before-offer")
        _ = peer.dataChannel(forLabel: "audit-events", configuration: RTCDataChannelConfiguration())
        let localOffer = try await offer(peer)
        XCTAssertTrue(localOffer.sdp.contains("a=sendrecv")); XCTAssertFalse(localOffer.sdp.contains("a=candidate:"))
        try check("after-offer-before-local")
        try await apply(localOffer, to: peer, local: true); try check("after-local-before-remote")
        let mid = transceiver.mid
        let otherInput = factory.audioTrack(with: factory.audioSource(with: constraints), trackId: "remote-disabled-input")
        otherInput.isEnabled = false
        try await apply(localOffer, to: other, local: false)
        _ = other.add(otherInput, streamIds: ["remote-audit"])
        let remoteAnswer = try await answer(other)
        report(["stage": "mock-answer-directions", "directions": remoteAnswer.sdp.components(separatedBy: .newlines).filter { ["a=sendrecv", "a=recvonly", "a=sendonly", "a=inactive"].contains($0) }])
        XCTAssertTrue(remoteAnswer.sdp.contains("a=sendrecv")); XCTAssertFalse(remoteAnswer.sdp.contains("a=candidate:"))
        try await apply(remoteAnswer, to: other, local: true)
        try await apply(remoteAnswer, to: peer, local: false)
        try check("after-remote-answer")
        let matched = try XCTUnwrap(peer.transceivers.first { $0.mid == mid })
        XCTAssertEqual(matched.receiver.receiverId, receiver.receiverId)
        XCTAssertTrue(matched.receiver.isEqual(receiver))
        let activeTrack = try XCTUnwrap(matched.receiver.track as? RTCAudioTrack)
        XCTAssertTrue(activeTrack.isEqual(track)); XCTAssertFalse(activeTrack.isEnabled)
        XCTAssertEqual(activeTrack.source.volume, 0, accuracy: 0.00001)
        XCTAssertEqual(peer.receivers.filter { $0.track is RTCAudioTrack }.count, 1)
        var negotiated = RTCRtpTransceiverDirection.inactive
        XCTAssertTrue(transceiver.currentDirection(&negotiated)); XCTAssertEqual(negotiated, .sendRecv)
        XCTAssertTrue(observer.failures().isEmpty)
        XCTAssertEqual(gate.mid, mid)
        for row in observer.values() {
            report(row)
            XCTAssertEqual(row["receiverID"] as? String, receiver.receiverId)
            XCTAssertEqual(row["trackID"] as? String, track.trackId)
            XCTAssertEqual(row["enabled"] as? Bool, false, "Observe the callback before any defensive remute")
            XCTAssertEqual(row["volume"] as? Double, 0)
        }
        report(["result": "local-sdk-state-only", "callbacksObserved": observer.values().count,
                "rtpConnected": false, "physicalPlaybackMeasured": false, "providerCalled": false])
    }
    @MainActor func testGateRejectsChangedReceiverReenableAndExtraAudioWithoutMutatingStudent() throws {
        RTCInitializeSSL()
        let session = RTCAudioSession.sharedInstance(), manual = session.useManualAudio, enabled = session.isAudioEnabled
        session.useManualAudio = true; session.isAudioEnabled = false
        defer { session.isAudioEnabled = enabled; session.useManualAudio = manual }
        let factory = RTCPeerConnectionFactory(), observer = RemoteGateObserver()
        let config = RTCConfiguration(); config.sdpSemantics = .unifiedPlan
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        let peer = try XCTUnwrap(factory.peerConnection(with: config, constraints: constraints, delegate: observer))
        let other = try XCTUnwrap(factory.peerConnection(with: config, constraints: constraints, delegate: RemoteGateObserver()))
        defer { peer.close(); other.close() }
        let student = factory.audioTrack(with: factory.audioSource(with: constraints), trackId: "student-input-unchanged")
        student.isEnabled = true
        let initValue = RTCRtpTransceiverInit(); initValue.direction = .sendRecv; initValue.streamIds = ["audit"]
        let transceiver = try XCTUnwrap(peer.addTransceiver(with: student, init: initValue))
        let gate = try InterviewRemoteAudioGate(transceiver: transceiver, studentTrack: student)
        try gate.validate(peer: peer)
        XCTAssertThrowsError(try gate.observe(track: student)); XCTAssertTrue(student.isEnabled)
        let unrelated = try XCTUnwrap(other.addTransceiver(of: .audio, init: initValue))
        let unrelatedTrack = try XCTUnwrap(unrelated.receiver.track as? RTCAudioTrack)
        XCTAssertThrowsError(try gate.observe(receiver: unrelated.receiver)); XCTAssertFalse(unrelatedTrack.isEnabled)
        XCTAssertTrue(student.isEnabled)
        let remote = try XCTUnwrap(transceiver.receiver.track as? RTCAudioTrack)
        remote.isEnabled = true
        XCTAssertThrowsError(try gate.observe(receiver: transceiver.receiver)); XCTAssertFalse(remote.isEnabled)
        XCTAssertTrue(student.isEnabled)
        student.isEnabled = false
        try gate.observe(receiver: transceiver.receiver)
        XCTAssertFalse(student.isEnabled, "The gate must not undo an explicit student mute")
        student.isEnabled = true
        _ = try XCTUnwrap(peer.addTransceiver(of: .audio, init: initValue))
        XCTAssertThrowsError(try gate.validate(peer: peer))
        gate.stop(); XCTAssertNil(gate.mid); XCTAssertThrowsError(try gate.validate(peer: peer))
        XCTAssertNoThrow(try gate.observe(receiver: transceiver.receiver))
        XCTAssertTrue(student.isEnabled)
    }

}
