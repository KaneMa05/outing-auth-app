import Foundation
import AVFoundation
import WebRTC

enum InterviewQuestionDeliveryFailure {
    static let code = "question_delivery_unavailable"
    static let message = "질문 음성을 끝까지 전달하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해주세요."
}

enum InterviewSessionPolicy {
    static func completesAfterQuestions(_ metadata: InterviewJSON?) -> Bool {
        // Older installed apps still require the legacy wire minimum.
        metadata?["completionPolicy"] as? String == "questions_complete" &&
            (metadata?["minimumSeconds"] as? Int == 0 || metadata?["completionMinimumSeconds"] as? Int == 0)
    }
    static func focused(_ format: InterviewJSON?) -> Bool {
        guard format?["name"] as? String == "focused12", format?["seconds"] as? Int == 900,
              format?["targetSeconds"] as? Int == 720, format?["answerSeconds"] as? Int == 90 else { return false }
        return format?["minimumSeconds"] as? Int != 0 || completesAfterQuestions(format)
    }
    static func mixed(_ format: InterviewJSON?) -> Bool {
        format?["name"] as? String == "mixed15" && format?["seconds"] as? Int == 1200 &&
            (format?["minimumSeconds"] as? Int == 900 || format?["minimumSeconds"] as? Int == 0 && completesAfterQuestions(format))
    }
    static func fixedScenarioAvailable(_ metadata: InterviewJSON) -> Bool {
        metadata["id"] as? String == "fixed-voice-v1" && metadata["maximumSeconds"] as? Int == 1200 &&
            (metadata["minimumSeconds"] as? Int == 900 || metadata["minimumSeconds"] as? Int == 0 && completesAfterQuestions(metadata))
    }
    static func callLimitSeconds(_ format: InterviewJSON?) -> Double {
        if focused(format) { return 930 }
        return mixed(format) ? 1200 : 600
    }
}

/// A provider session and a ready primary media transport are independent of
/// the optional arrival order of the frontend's session.started notification.
struct InterviewCallStartup {
    var providerReady = false
    var transportReady = false
    var sessionStarted = false
    var remoteApplied = false
    var recordingReady = false
    private(set) var beginRequested = false
    private(set) var beginAcknowledged = false
    private(set) var closed = false
    var canBegin: Bool {
        !closed && !beginRequested && remoteApplied && recordingReady &&
            (sessionStarted || providerReady && transportReady)
    }
    mutating func requestBegin() -> Bool {
        guard canBegin else { return false }; beginRequested = true; return true
    }
    mutating func acknowledgeBegin() -> Bool {
        guard !closed, beginRequested, !beginAcknowledged else { return false }
        beginAcknowledged = true; return true
    }
    mutating func close() { closed = true }
}

// All mutable call state is confined to the main queue. The server chooses and speaks questions.
final class InterviewCall: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    private static let initialized: Void = { RTCInitializeSSL() }()
    let api: InterviewAPI
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    var interviewer: String?
    #endif
    var canBegin: (() -> Bool)?
    var prepareRecording: ((String, @escaping (Bool) -> Void) -> Void)?
    var onRecordingClock: ((InterviewJSON, Double, Double) -> Void)?
    var onReady: ((String, String) -> Void)?
    var onEvent: ((InterviewJSON) -> Void)?
    var onEnd: ((String, Bool) -> Void)?
    private var factory: RTCPeerConnectionFactory?
    private var peer: RTCPeerConnection?
    private var audioTrack: RTCAudioTrack?
    private var studentTransceiver: RTCRtpTransceiver?
    private let remoteGateLock = NSLock()
    private var storedRemoteGate: InterviewRemoteAudioGate?
    private var remoteAudioGate: InterviewRemoteAudioGate? {
        get { remoteGateLock.lock(); defer { remoteGateLock.unlock() }; return storedRemoteGate }
        set { remoteGateLock.lock(); storedRemoteGate = newValue; remoteGateLock.unlock() }
    }
    private var approvedPlayback: InterviewApprovedPlayback?
    private var pendingClosingEvent: InterviewJSON?
    private var approvedQuestionPlaying = false
    private var approvedClosing = InterviewApprovedClosingState()
    private let commands = InterviewControlCommandQueue()
    private var usesApprovedPlayback: Bool { api.requestsApprovedPlayback }
    private var channel: RTCDataChannel?
    private var socket: URLSessionWebSocketTask?
    private var runID = ""
    private var sentOffer = false, closing = false, ended = false
    private var startup = InterviewCallStartup()
    private var startResult: InterviewJSON = [:]
    private var bufferedEvents: [InterviewJSON] = []
    private var receivedFirstQuestion = false
    private var counter = 0
    private var pending: [Int: (Result<InterviewJSON, Error>) -> Void] = [:]
    private var timers: [DispatchWorkItem] = []
    private var interruption: NSObjectProtocol?
    private var oldCategory: AVAudioSession.Category?
    private var oldMode: AVAudioSession.Mode?
    private var oldOptions: AVAudioSession.CategoryOptions?
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    private var oldRTCConfiguration: RTCAudioSessionConfiguration?
    #endif
    private var finishing: InterviewCall?
    private(set) var failure: Error?
    init(api: InterviewAPI) { self.api = api; super.init() }
    private func later(_ seconds: Double, _ body: @escaping () -> Void) {
        let item = DispatchWorkItem(block: body); timers.append(item)
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
    }
    func start() {
        guard peer == nil, !ended, !closing else { return }
        _ = Self.initialized
        do {
            let av = AVAudioSession.sharedInstance()
            oldCategory = av.category; oldMode = av.mode; oldOptions = av.categoryOptions
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            oldRTCConfiguration = InterviewSpeakerAudio.installDefaults()
            #endif
            let rtcAudio = RTCAudioSession.sharedInstance()
            rtcAudio.lockForConfiguration(); defer { rtcAudio.unlockForConfiguration() }
            try rtcAudio.setCategory(AVAudioSession.Category.playAndRecord, with: [.defaultToSpeaker, .allowBluetooth])
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            try rtcAudio.setMode(AVAudioSession.Mode.videoChat)
            #else
            try rtcAudio.setMode(AVAudioSession.Mode.voiceChat)
            #endif
            try rtcAudio.setActive(true)
            interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification,
                object: nil, queue: .main) { [weak self] _ in self?.stop(failed: true) }
            let f = RTCPeerConnectionFactory(); factory = f
            let config = RTCConfiguration(); config.sdpSemantics = .unifiedPlan
            let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
            guard let p = f.peerConnection(with: config, constraints: constraints, delegate: self) else { throw InterviewError.connection }
            peer = p
            let source = f.audioSource(with: RTCMediaConstraints(mandatoryConstraints: nil,
                optionalConstraints: ["googEchoCancellation": "true", "googNoiseSuppression": "true"]))
            let track = f.audioTrack(with: source, trackId: "student-audio")
            audioTrack = track
            if usesApprovedPlayback {
                let initial = RTCRtpTransceiverInit(); initial.direction = .sendRecv; initial.streamIds = ["interview"]
                guard let transceiver = p.addTransceiver(with: track, init: initial) else { throw InterviewError.server("approved_playback_unavailable") }
                studentTransceiver = transceiver
                let gate = try InterviewRemoteAudioGate(transceiver: transceiver, studentTrack: track)
                remoteAudioGate = gate; try gate.validate(peer: p)
            } else { p.add(track, streamIds: ["interview"]) }
            channel = p.dataChannel(forLabel: "oai-events", configuration: RTCDataChannelConfiguration())
            channel?.delegate = self
            p.offer(for: constraints) { [weak self] offer, error in DispatchQueue.main.async {
                guard let self, !self.closing, !self.ended else { return }
                guard error == nil, let offer else { self.stop(failed: true); return }
                if self.usesApprovedPlayback {
                    do {
                        try InterviewApprovedSDP.validateOffer(offer.sdp)
                        guard let gate = self.remoteAudioGate else { throw InterviewError.invalidResponse }
                        try gate.validate(peer: p)
                    }
                    catch { self.stop(failed: true, error: InterviewError.server("approved_playback_unavailable")); return }
                }
                p.setLocalDescription(offer) { error in DispatchQueue.main.async {
                    guard !self.closing, !self.ended else { return }
                    if error != nil { self.stop(failed: true) }
                    else {
                        if self.usesApprovedPlayback {
                            do {
                                guard let gate = self.remoteAudioGate else { throw InterviewError.invalidResponse }
                                try gate.validate(peer: p, requireMID: true)
                            }
                            catch { self.stop(failed: true, error: InterviewError.server("approved_playback_media_unavailable")); return }
                        }
                        if p.iceGatheringState == .complete { self.sendOffer() }
                    }
                }}
            }}
            later(15) { [weak self] in if let self, !self.sentOffer { self.stop(failed: true) } }
        } catch { stop(failed: true) }
    }
    private func sendOffer() {
        guard !ended, !closing, !sentOffer, let sdp = peer?.localDescription?.sdp else { return }
        sentOffer = true
        var fields: InterviewJSON = ["requestKey": UUID().uuidString, "sdp": sdp]
        if usesApprovedPlayback {
            do { try InterviewApprovedSDP.validateOffer(sdp) }
            catch { stop(failed: true, error: InterviewError.server("approved_playback_unavailable")); return }
            do {
                guard let peer, let gate = remoteAudioGate else { throw InterviewError.invalidResponse }
                try gate.validate(peer: peer, requireMID: true)
            } catch { stop(failed: true, error: InterviewError.server("approved_playback_media_unavailable")); return }
            fields["playbackProtocol"] = "approved-pcm-v1"
        }
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if let interviewer { fields["interviewer"] = interviewer }
        #endif
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let result = try await api.command("start", fields)
                guard !closing, !ended else { return }
                guard result["transport"] as? String == "websocket", result["url"] as? String == "/api/interview-live-socket",
                      let ticket = result["ticket"] as? String else { throw InterviewError.invalidResponse }
                var req = URLRequest(url: URL(string: InterviewAPI.origin.replacingOccurrences(of: "https:", with: "wss:") + "/api/interview-live-socket")!)
                req.setValue(InterviewAPI.origin, forHTTPHeaderField: "Origin")
                let ws = api.controlSession.webSocketTask(with: req); socket = ws; ws.resume(); receive()
                send("start", fields, ticket: ticket) { [weak self] result in
                    guard let self else { return }
                    switch result {
                    case .failure(let error): self.stop(failed: true, error: error)
                    case .success(let value):
                        guard let id = value["runId"] as? String, let answer = value["sdp"] as? String else { self.stop(failed: true); return }
                        self.runID = id
                        self.startResult = value
                        self.startup.providerReady = value["providerReady"] as? Bool == true
                        if self.usesApprovedPlayback {
                            do {
                                let format = value["format"] as? InterviewJSON
                                guard value["playbackProtocol"] as? String == "approved-pcm-v1",
                                      InterviewSessionPolicy.completesAfterQuestions(format),
                                      InterviewSessionPolicy.focused(format) || InterviewSessionPolicy.mixed(format) else { throw InterviewError.invalidResponse }
                                try InterviewApprovedSDP.validateAnswer(answer)
                                guard let peer = self.peer, let gate = self.remoteAudioGate else { throw InterviewError.invalidResponse }
                                try gate.validate(peer: peer, requireMID: true)
                            } catch { self.stop(failed: true, error: InterviewError.server("approved_playback_unavailable")); return }
                            self.prepareApprovedPlayback(runID: id)
                        }
                        guard !self.closing, !self.ended else { return }
                        self.peer?.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: answer)) { error in DispatchQueue.main.async {
                            guard !self.closing, !self.ended else { return }
                            guard error == nil else { self.stop(failed: true); return }
                            if self.usesApprovedPlayback {
                                do {
                                    guard let peer = self.peer, let gate = self.remoteAudioGate else { throw InterviewError.invalidResponse }
                                    try gate.validate(peer: peer, requireMID: true, negotiated: true)
                                } catch { self.stop(failed: true, error: InterviewError.server("approved_playback_media_unavailable")); return }
                            }
                            self.startup.remoteApplied = true
                            guard self.canBegin?() != false else { self.stop(failed: true); return }
                            let proceed: (Bool) -> Void = { [weak preparedCall = self] prepared in
                                guard let self = preparedCall, !self.closing, !self.ended else { return }
                                guard prepared else { self.stop(failed: true, error: InterviewVideoError.recording); return }
                                self.startup.recordingReady = true; self.begin()
                            }
                            if let prepare = self.prepareRecording {
                                prepare(id, proceed)
                                self.later(10) { [weak pendingCall = self] in if let pendingCall, !pendingCall.startup.recordingReady { pendingCall.stop(failed: true, error: InterviewVideoError.recording) } }
                            } else { proceed(true) }
                            self.later(10) { [weak pendingStart = self] in
                                if let pendingStart, !pendingStart.startup.beginRequested { pendingStart.stop(failed: true, error: InterviewError.server("first_question_unavailable")) }
                            }

                        }}
                    }
                }
            } catch { stop(failed: true, error: error) }
        }
    }
    private func send(_ action: String, _ fields: InterviewJSON = [:], ticket: String? = nil,
                      done: @escaping (Result<InterviewJSON, Error>) -> Void) {
        guard usesApprovedPlayback else { transmit(action, fields, ticket: ticket, done: done); return }
        if action == "playback_finished" { commands.discardHeartbeats() }
        commands.enqueue(action, run: { [weak self] completed in
            guard let self, !self.ended, !self.closing || action == "finish" else {
                done(.failure(InterviewError.connection)); completed(); return
            }
            self.transmit(action, fields, ticket: ticket) { result in done(result); completed() }
        }, cancel: {
            // A superseded heartbeat has no caller-visible completion work.
            if action != "heartbeat" { done(.failure(InterviewError.connection)) }
        })
    }
    private func transmit(_ action: String, _ fields: InterviewJSON = [:], ticket: String? = nil,
                          done: @escaping (Result<InterviewJSON, Error>) -> Void) {
        guard let socket, !ended else { done(.failure(InterviewError.connection)); return }
        counter += 1; let id = counter
        var body = fields; body["action"] = action
        if action != "start" { body["runId"] = runID }
        var message: InterviewJSON = ["id": id, "body": body]
        if let ticket { message["ticket"] = ticket }
        guard let data = try? JSONSerialization.data(withJSONObject: message), let text = String(data: data, encoding: .utf8) else {
            done(.failure(InterviewError.invalidResponse)); return
        }
        pending[id] = done
        later(55) { [weak self] in
            guard let self, let cb = self.pending.removeValue(forKey: id) else { return }
            cb(.failure(InterviewError.connection)); self.stop(failed: true)
        }
        socket.send(.string(text)) { [weak self] error in
            if error != nil { DispatchQueue.main.async { self?.stop(failed: true) } }
        }
    }
    private func receive() {
        socket?.receive { [weak self] result in DispatchQueue.main.async {
            guard let self, !self.ended else { return }
            switch result {
            case .failure: self.stop(failed: true)
            case .success(let message):
                let data: Data
                switch message { case .string(let s): data = Data(s.utf8); case .data(let d): data = d; @unknown default: self.stop(failed: true); return }
                guard let value = (try? JSONSerialization.jsonObject(with: data)) as? InterviewJSON else { self.stop(failed: true); return }
                if let event = value["event"] as? InterviewJSON { if !self.closing { self.deliver(event, fromControl: true) } }
                else if let id = value["id"] as? Int, let cb = self.pending.removeValue(forKey: id) {
                    if let response = value["result"] as? InterviewJSON, response["ok"] as? Bool == true { cb(.success(response)) }
                    else { cb(.failure(InterviewError.server(value["error"] as? String ?? "connection"))) }
                }
                if !self.ended { self.receive() }
            }
        }}
    }
    private func begin() {
        guard !runID.isEmpty, !closing, !ended, startup.canBegin else { return }
        guard canBegin?() != false else { stop(failed: true); return }
        guard startup.requestBegin() else { return }
        let sentAt = ProcessInfo.processInfo.systemUptime
        send("begin") { [weak self] result in
            guard let self, !self.closing, !self.ended else { return }
            switch result {
            case .failure(let error): self.stop(failed: true, error: error)
            case .success(let value):
                guard value["startedAt"] as? String != nil else { self.stop(failed: true, error: InterviewError.invalidResponse); return }
                guard self.startup.acknowledgeBegin() else { return }
                self.onReady?(self.runID, self.startResult["question"] as? String ?? "")
                self.onEvent?(["type": "interview.question", "question": self.startResult["question"] ?? "", "format": self.startResult["format"] ?? [:], "progress": self.startResult["progress"] ?? [:]])
                let events = self.bufferedEvents; self.bufferedEvents.removeAll()
                events.forEach { self.onEvent?($0) }
                self.approvedPlayback?.enable()
                if let clock = value["recordingClock"] as? InterviewJSON { self.onRecordingClock?(clock, sentAt, ProcessInfo.processInfo.systemUptime) }
                if value["remainingTotal"] != nil { self.onEvent?(value.merging(["type":"interview.quota"]) { _, new in new }) }
                let format = self.startResult["format"] as? InterviewJSON
                let seconds = InterviewSessionPolicy.callLimitSeconds(format)
                self.heartbeat(); self.later(seconds) { [weak self] in self?.stop() }
                self.later(self.usesApprovedPlayback ? 45 : 8) { [weak self] in
                    if let self, !self.receivedFirstQuestion { self.stop(failed: true, error: InterviewError.server("first_question_unavailable")) }
                }
            }
        }
    }
    private func prepareApprovedPlayback(runID: String) {
        approvedPlayback?.stop(); pendingClosingEvent = nil; approvedQuestionPlaying = false
        approvedClosing.reset()
        approvedPlayback = InterviewApprovedPlayback(runID: runID, send: { [weak self] action, id, done in
            guard let self, !self.closing, !self.ended else { done(.failure(InterviewError.connection)); return }
            if action == "playback_finished" { self.approvedClosing.finishing(id) }
            self.send(action, ["utteranceId": id], done: done)
        }, voice: { [weak self] audible in
            guard let self, !self.closing, !self.ended else { return }
            if audible && self.approvedQuestionPlaying { self.receivedFirstQuestion = true }
            self.onEvent?(["type": "interview.voice", "speaking": audible])
        }, started: { [weak self] clip in
            guard let self, !self.closing, !self.ended else { return }
            self.approvedQuestionPlaying = clip.kind == "question"
            self.approvedClosing.start(clip)
            if clip.kind == "closing", let event = self.pendingClosingEvent {
                self.pendingClosingEvent = nil; self.onEvent?(event)
                self.onEvent?(["type": "interview.voice", "speaking": false])
            }
            self.onEvent?(["type": "session.output_transcript.delta", "delta": clip.text])
        }, finished: { [weak self] clip in
            guard let self, !self.closing, !self.ended else { return }
            if self.approvedClosing.confirmed(clip.utteranceID) {
                // Accepted closing completion includes durable server finish;
                // do not race it with a second finish command.
                self.release(false)
            }
        }, failure: { [weak self] in self?.stop(failed: true, error: InterviewError.server("approved_playback_failed")) },
           gate: { [weak self] play in self?.commands.whenIdle(play) })
    }
    private func deliver(_ event: InterviewJSON, fromControl: Bool = false) {
        guard !closing, !ended else { return }
        let type = event["type"] as? String
        if usesApprovedPlayback {
            if type?.hasPrefix("interview.playback.") == true {
                guard fromControl, let approvedPlayback else { return }
                approvedPlayback.receive(event); return
            }
            // The provider data channel is not an authority for UI questions,
            // speaker state, or approved text. Input transcription is retained.
            if type == "interview.voice" || type == "session.output_transcript.delta" { return }
            if type?.hasPrefix("interview.") == true, !fromControl { return }
            if type == "interview.closing" { pendingClosingEvent = event; return }
        }
        if type == "session.started" { startup.sessionStarted = true; begin() }
        if type == "session.closed" {
            if usesApprovedPlayback && approvedClosing.completionPending { return }
            stop(failed: usesApprovedPlayback || !receivedFirstQuestion); return
        }
        if type == "error" { stop(failed: true); return }
        if type == "interview.delivery_error" {
            if startup.beginAcknowledged {
                onEvent?(["type": "interview.delivery_error", "code": InterviewQuestionDeliveryFailure.code, "message": InterviewQuestionDeliveryFailure.message])
            }
            stop(failed: true, error: InterviewError.server(InterviewQuestionDeliveryFailure.code)); return
        }
        let format = startResult["format"] as? InterviewJSON
        let controlled = format?["name"] as? String == "focused12" || startResult["testScenario"] != nil
        if !usesApprovedPlayback, type == "interview.voice", event["speaking"] as? Bool == true { receivedFirstQuestion = true }
        if !controlled, type == "session.output_transcript.delta", !(event["delta"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { receivedFirstQuestion = true }
        guard startup.beginAcknowledged else {
            guard bufferedEvents.count < 128 else { stop(failed: true, error: InterviewError.invalidResponse); return }
            bufferedEvents.append(event); return
        }
        onEvent?(event)
    }
    private func heartbeat() {
        guard !closing, !ended else { return }
        if usesApprovedPlayback && (commands.hasHeartbeat || approvedPlayback?.isAwaitingCompletionAck == true) {
            later(10) { [weak self] in self?.heartbeat() }; return
        }
        send("heartbeat") { [weak self] result in
            switch result {
            case .failure: self?.stop(failed: true)
            case .success(let data):
                let state = (data["run"] as? InterviewJSON)?["state"] as? String ?? ""
                if ["completed", "interrupted", "unknown"].contains(state) { self?.stop() }
            }
        }
        later(10) { [weak self] in self?.heartbeat() }
    }
    func answer(_ done: @escaping (Result<InterviewJSON, Error>) -> Void) { send("answer_done", done: done) }
    func mute(_ value: Bool) { audioTrack?.isEnabled = !value }
    func stop(failed: Bool = false, error: Error? = nil) {
        if let error, failure == nil { failure = error }
        guard !closing, !ended else { return }; closing = true; startup.close(); finishing = self; audioTrack?.isEnabled = false
        approvedPlayback?.stop(); approvedPlayback = nil; pendingClosingEvent = nil; approvedQuestionPlaying = false
        remoteAudioGate?.stop()
        approvedClosing.reset(); commands.beginClosing()
        if channel?.readyState == .open,
           let data = try? JSONSerialization.data(withJSONObject: ["type": "session.close", "event_id": UUID().uuidString]) {
            channel?.sendData(RTCDataBuffer(data: data, isBinary: false))
        }
        // Stop hardware capture now; the separate control socket owns durable finalization.
        peer?.close()
        guard !runID.isEmpty, socket != nil else { release(failed); return }
        send("finish") { [weak self] result in
            if case .failure = result { self?.release(true) } else { self?.release(failed) }
        }
        later(20) { [weak self] in self?.release(true) }
    }
    private func release(_ failed: Bool) {
        guard !ended else { return }; ended = true
        commands.stop()
        timers.forEach { $0.cancel() }; timers.removeAll()
        let callbacks = Array(pending.values); pending.removeAll()
        callbacks.forEach { $0(.failure(InterviewError.connection)) }
        socket?.cancel(with: .normalClosure, reason: nil); socket = nil
        channel?.delegate = nil; channel?.close(); channel = nil
        approvedPlayback?.stop(); approvedPlayback = nil; pendingClosingEvent = nil; approvedQuestionPlaying = false
        remoteAudioGate?.stop(); remoteAudioGate = nil
        approvedClosing.reset()
        peer?.close(); peer = nil; audioTrack = nil; studentTransceiver = nil; factory = nil
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if let oldRTCConfiguration { InterviewSpeakerAudio.restoreDefaults(oldRTCConfiguration) }
        oldRTCConfiguration = nil
        #endif
        if let interruption { NotificationCenter.default.removeObserver(interruption) }; interruption = nil
        let rtcAudio = RTCAudioSession.sharedInstance(); rtcAudio.lockForConfiguration()
        try? rtcAudio.setActive(false)
        if let oldCategory, let oldMode, let oldOptions {
            try? rtcAudio.setCategory(oldCategory, with: oldOptions)
            try? rtcAudio.setMode(oldMode)
        }
        rtcAudio.unlockForConfiguration()
        onEnd?(runID, failed)
        finishing = nil
    }
    func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        guard dataChannel.readyState == .open else { return }
        DispatchQueue.main.async { [weak self] in self?.startup.transportReady = true; self?.begin() }
    }
    func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.ended, !self.closing else { return }
            guard let event = (try? JSONSerialization.jsonObject(with: buffer.data)) as? InterviewJSON else { self.stop(failed: true); return }
            self.deliver(event)
        }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {
        guard usesApprovedPlayback else { return }
        for track in stream.audioTracks { checkRemoteAudio(tracks: [track]) { gate in try gate.observe(track: track) } }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd rtpReceiver: RTCRtpReceiver, streams: [RTCMediaStream]) {
        guard usesApprovedPlayback else { return }
        checkRemoteAudio(tracks: [rtpReceiver.track as? RTCAudioTrack].compactMap { $0 }) { gate in try gate.observe(receiver: rtpReceiver) }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didStartReceivingOn transceiver: RTCRtpTransceiver) {
        guard usesApprovedPlayback else { return }
        checkRemoteAudio(tracks: [transceiver.receiver.track as? RTCAudioTrack].compactMap { $0 }) { gate in try gate.observe(transceiver: transceiver) }
    }
    private func checkRemoteAudio(tracks: [RTCAudioTrack], _ verify: (InterviewRemoteAudioGate) throws -> Void) {
        guard let gate = remoteAudioGate else {
            for track in tracks where audioTrack?.isEqual(track) != true { InterviewRemoteAudioGate.silenceUnexpected(track) }
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.ended, !self.closing, self.remoteAudioGate == nil else { return }
                self.stop(failed: true, error: InterviewError.server("approved_playback_media_unavailable"))
            }
            return
        }
        do { try verify(gate) }
        catch { DispatchQueue.main.async { [weak self] in self?.stop(failed: true, error: InterviewError.server("approved_playback_media_unavailable")) } }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        DispatchQueue.main.async { [weak self] in
            if newState == .connected || newState == .completed { self?.startup.transportReady = true; self?.begin() }
            if self?.usesApprovedPlayback == true && self?.approvedClosing.completionPending == true { return }
            if newState == .failed { self?.stop(failed: true) }
            if newState == .disconnected { self?.later(5) { [weak self] in
                if self?.usesApprovedPlayback == true && self?.approvedClosing.completionPending == true { return }
                if self?.peer?.iceConnectionState == .disconnected { self?.stop(failed: true) }
            }}
        }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {
        if newState == .complete { DispatchQueue.main.async { [weak self] in self?.sendOffer() } }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        dataChannel.delegate = self
        if dataChannel.readyState == .open { dataChannelDidChangeState(dataChannel) }
    }
}
