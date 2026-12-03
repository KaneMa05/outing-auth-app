import Foundation
import WebRTC

/// Pin and silence the receiver before creating any SDP. Callback muting is
/// defensive only; it is never the initial output gate. No sender/global audio
/// setting is changed by this object.
final class InterviewRemoteAudioGate {
    private let transceiver: RTCRtpTransceiver
    private let receiver: RTCRtpReceiver
    private let track: RTCAudioTrack
    private let source: RTCAudioSource
    private let studentTrack: RTCAudioTrack
    let receiverID: String
    let trackID: String
    private let lock = NSLock()
    private var pinnedMID: String?
    private var stopped = false

    init(transceiver: RTCRtpTransceiver, studentTrack: RTCAudioTrack) throws {
        guard transceiver.mediaType == .audio, transceiver.direction == .sendRecv,
              let sender = transceiver.sender.track, sender.isEqual(studentTrack), studentTrack.isEnabled,
              let track = transceiver.receiver.track as? RTCAudioTrack, !track.isEqual(studentTrack) else {
            throw InterviewError.server("approved_playback_media_unavailable")
        }
        self.transceiver = transceiver; receiver = transceiver.receiver
        self.track = track; source = track.source; self.studentTrack = studentTrack
        receiverID = receiver.receiverId; trackID = track.trackId
        track.isEnabled = false
        // Retain this source wrapper: its getter is only a cached requested
        // gain, not proof of the underlying PCM level. Native track.enabled
        // and exact receiver/track identity are checked independently.
        source.volume = 0
        guard !track.isEnabled else { throw InterviewError.server("approved_playback_media_unavailable") }
    }
    private var isStopped: Bool { lock.lock(); defer { lock.unlock() }; return stopped }
    var mid: String? { lock.lock(); defer { lock.unlock() }; return pinnedMID }
    var requestedGain: Double { source.volume }
    private func unavailable() -> InterviewError { .server("approved_playback_media_unavailable") }
    static func silenceUnexpected(_ track: RTCAudioTrack) { track.isEnabled = false; track.source.volume = 0 }

    private func checkTrack(_ value: RTCAudioTrack) throws {
        guard !value.isEqual(studentTrack) else { throw unavailable() }
        guard value.trackId == trackID, value.isEqual(track), !value.isEnabled else {
            Self.silenceUnexpected(value); throw unavailable()
        }
        source.volume = 0
    }
    private func checkReceiver(_ value: RTCRtpReceiver) throws {
        guard value.receiverId == receiverID, value.isEqual(receiver), let audio = value.track as? RTCAudioTrack else {
            if let audio = value.track as? RTCAudioTrack, !audio.isEqual(studentTrack) { Self.silenceUnexpected(audio) }
            throw unavailable()
        }
        try checkTrack(audio)
    }
    private func checkMID(_ value: RTCRtpTransceiver, bind: Bool) throws {
        guard bind || mid != nil else { return }
        let candidate = value.mid
        guard !candidate.isEmpty else { throw unavailable() }
        lock.lock(); defer { lock.unlock() }
        if let pinnedMID { guard pinnedMID == candidate else { throw unavailable() } }
        else if bind { pinnedMID = candidate }
    }
    func validate(peer: RTCPeerConnection, requireMID: Bool = false, negotiated: Bool = false) throws {
        guard !isStopped else { throw unavailable() }
        let audio = peer.transceivers.filter { $0.mediaType == .audio }
        guard audio.count == 1, audio[0].isEqual(transceiver), transceiver.direction == .sendRecv,
              let sender = transceiver.sender.track, sender.isEqual(studentTrack), studentTrack.isEnabled else { throw unavailable() }
        try checkReceiver(audio[0].receiver); try checkMID(audio[0], bind: requireMID)
        if negotiated {
            var direction = RTCRtpTransceiverDirection.inactive
            guard transceiver.currentDirection(&direction), direction == .sendRecv else { throw unavailable() }
        }
    }
    func observe(receiver: RTCRtpReceiver) throws {
        guard !isStopped else { return }
        try checkReceiver(receiver); try checkMID(transceiver, bind: false)
    }
    func observe(transceiver: RTCRtpTransceiver) throws {
        guard !isStopped else { return }
        guard transceiver.mediaType == .audio, transceiver.isEqual(self.transceiver) else {
            if let audio = transceiver.receiver.track as? RTCAudioTrack, !audio.isEqual(studentTrack) { Self.silenceUnexpected(audio) }
            throw unavailable()
        }
        try checkReceiver(transceiver.receiver); try checkMID(transceiver, bind: false)
    }
    func observe(track: RTCAudioTrack) throws {
        guard !isStopped else { return }; try checkTrack(track)
    }
    func stop() { lock.lock(); stopped = true; pinnedMID = nil; lock.unlock() }
}
