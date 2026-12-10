import Foundation
import CoreFoundation
import AVFoundation

/// Output only. The existing WebRTC audio session continues to own microphone
/// capture and recording; this player never changes category or activates input.
protocol InterviewApprovedAudioPlaying: AnyObject {
    var onStarted: (() -> Void)? { get set }
    var onFinished: ((Bool) -> Void)? { get set }
    var onAudible: ((Bool) -> Void)? { get set }
    func play(pcm: Data) throws
    func stop()
}

final class InterviewApprovedAudioPlayer: NSObject, InterviewApprovedAudioPlaying, AVAudioPlayerDelegate {
    var onStarted: (() -> Void)?
    var onFinished: ((Bool) -> Void)?
    var onAudible: ((Bool) -> Void)?
    private var player: AVAudioPlayer?
    private var meter: Timer?
    private var audible = false

    func play(pcm: Data) throws {
        stop()
        guard !pcm.isEmpty, pcm.count <= 2_880_000, pcm.count.isMultiple(of: 2) else { throw InterviewError.invalidResponse }
        var wav = Data()
        func ascii(_ value: String) { wav.append(contentsOf: value.utf8) }
        func le<T: FixedWidthInteger>(_ value: T) { var value = value.littleEndian; withUnsafeBytes(of: &value) { wav.append(contentsOf: $0) } }
        ascii("RIFF"); le(UInt32(36 + pcm.count)); ascii("WAVEfmt "); le(UInt32(16))
        le(UInt16(1)); le(UInt16(1)); le(UInt32(24_000)); le(UInt32(48_000)); le(UInt16(2)); le(UInt16(16))
        ascii("data"); le(UInt32(pcm.count)); wav.append(pcm)
        let next = try AVAudioPlayer(data: wav)
        next.delegate = self; next.volume = 1; next.isMeteringEnabled = true
        guard next.prepareToPlay(), next.play() else { throw InterviewError.connection }
        player = next
        let timer = Timer(timeInterval: 0.05, repeats: true) { [weak self, weak next] _ in
            guard let self, let next, self.player === next else { return }
            next.updateMeters()
            self.setAudible(next.isPlaying && next.currentTime > 0 && next.averagePower(forChannel: 0) > -60)
        }
        meter = timer; RunLoop.main.add(timer, forMode: .common)
        onStarted?()
    }
    private func setAudible(_ value: Bool) {
        guard audible != value else { return }; audible = value; onAudible?(value)
    }
    func stop() {
        meter?.invalidate(); meter = nil
        player?.delegate = nil; player?.stop(); player = nil
        setAudible(false)
    }
    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard self.player === player else { return }
        stop(); onFinished?(flag)
    }
    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        guard self.player === player else { return }
        stop(); onFinished?(false)
    }
}

/// Bridges validated clips to output and authenticated playback acknowledgments.
/// All call sites and player callbacks are confined to the main queue.
final class InterviewApprovedPlayback {
    typealias Acknowledge = (Result<InterviewJSON, Error>) -> Void
    private var assembler: InterviewApprovedAudioAssembler
    private let player: InterviewApprovedAudioPlaying
    private let send: (String, String, @escaping Acknowledge) -> Void
    private let voice: (Bool) -> Void
    private let started: (InterviewApprovedClip) -> Void
    private let finished: (InterviewApprovedClip) -> Void
    private let failure: () -> Void
    private let gate: (@escaping () -> Void) -> Void
    private let schedule: (TimeInterval, @escaping () -> Void) -> Void
    private let now: () -> TimeInterval
    private var generation = UUID()
    private var enabled = false, stopped = false, didStart = false, didFinish = false
    private var waitingClip: InterviewApprovedClip?
    private var finishRequest: UUID?
    private var finishAttempts = 0
    private var finishDeadline: TimeInterval = 0
    private(set) var currentID: String?
    var isAwaitingCompletionAck: Bool { currentID != nil && didFinish }
    let runID: String

    init(runID: String, player: InterviewApprovedAudioPlaying = InterviewApprovedAudioPlayer(),
         send: @escaping (String, String, @escaping Acknowledge) -> Void,
         voice: @escaping (Bool) -> Void, started: @escaping (InterviewApprovedClip) -> Void,
         finished: @escaping (InterviewApprovedClip) -> Void = { _ in }, failure: @escaping () -> Void,
         gate: @escaping (@escaping () -> Void) -> Void = { $0() },
         schedule: @escaping (TimeInterval, @escaping () -> Void) -> Void = { seconds, work in
             DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
         }, now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.runID = runID; assembler = InterviewApprovedAudioAssembler(runID: runID)
        self.player = player; self.send = send; self.voice = voice; self.started = started
        self.finished = finished; self.failure = failure; self.gate = gate; self.schedule = schedule; self.now = now
    }
    func enable() {
        guard !stopped else { return }; enabled = true
        if let clip = waitingClip { waitingClip = nil; play(clip) }
    }
    func receive(_ event: InterviewJSON) {
        guard !stopped else { return }
        do {
            if event["type"] as? String == "interview.playback.cancel",
               event["runId"] as? String == runID, event["utteranceId"] as? String == currentID {
                cancelCurrent()
            }
            let clip = try assembler.accept(event)
            // Retired IDs are ignored by the assembler before this overlap
            // check, so an old begin cannot stop a new approved clip.
            if event["type"] as? String == "interview.playback.begin",
               assembler.currentID == event["utteranceId"] as? String,
               currentID != nil || waitingClip != nil { throw InterviewError.invalidResponse }
            if let clip {
                guard currentID == nil, waitingClip == nil else { throw InterviewError.invalidResponse }
                if enabled { play(clip) } else { waitingClip = clip }
            }
            if event["type"] as? String == "interview.playback.cancel",
               event["runId"] as? String == runID, event["utteranceId"] as? String == waitingClip?.utteranceID {
                waitingClip = nil
            }
        } catch { failCurrent() }
    }
    private func play(_ clip: InterviewApprovedClip) {
        guard !stopped, currentID == nil else { failCurrent(); return }
        currentID = clip.utteranceID; didStart = false; didFinish = false; finishAttempts = 0
        generation = UUID(); let active = generation
        gate { [weak self] in
            guard let self, self.valid(active, clip.utteranceID) else { return }
            self.startPlayer(clip, active: active)
        }
    }
    private func valid(_ active: UUID, _ id: String) -> Bool {
        !stopped && generation == active && currentID == id
    }
    private func startPlayer(_ clip: InterviewApprovedClip, active: UUID) {
        player.onStarted = { [weak self] in
            guard let self, self.valid(active, clip.utteranceID), !self.didStart else { return }
            self.didStart = true
            self.send("playback_started", clip.utteranceID) { [weak self] result in
                guard let self, self.valid(active, clip.utteranceID) else { return }
                guard case .success(let value) = result, value["ignored"] as? Bool != true else { self.failCurrent(); return }
            }
            guard self.valid(active, clip.utteranceID) else { return }
            self.started(clip)
        }
        player.onAudible = { [weak self] audible in
            guard let self, self.valid(active, clip.utteranceID), self.didStart, !self.didFinish else { return }
            self.voice(audible)
        }
        player.onFinished = { [weak self] success in
            guard let self, self.valid(active, clip.utteranceID), !self.didFinish else { return }
            guard success && self.didStart else { self.failCurrent(); return }
            self.didFinish = true; self.player.stop(); self.voice(false)
            self.finishDeadline = self.now() + 10
            self.acknowledgeFinish(clip, active: active)
        }
        do { try player.play(pcm: clip.pcm) }
        catch { failCurrent() }
    }
    private func acknowledgeFinish(_ clip: InterviewApprovedClip, active: UUID) {
        guard valid(active, clip.utteranceID), didFinish else { return }
        guard finishAttempts < 4, now() <= finishDeadline else { failCurrent(); return }
        finishAttempts += 1; let request = UUID(); finishRequest = request
        send("playback_finished", clip.utteranceID) { [weak self] result in
            guard let self, self.valid(active, clip.utteranceID), self.finishRequest == request else { return }
            self.finishRequest = nil
            guard case .success(let value) = result else { self.failCurrent(); return }
            if value["ignored"] as? Bool == true {
                guard let delay = value["retryAfterMs"] as? NSNumber,
                      CFGetTypeID(delay) != CFBooleanGetTypeID(), delay.doubleValue.isFinite,
                      delay.doubleValue.rounded() == delay.doubleValue,
                      (1.0...10_000.0).contains(delay.doubleValue), self.finishAttempts < 4,
                      self.now() + delay.doubleValue / 1000 <= self.finishDeadline else { self.failCurrent(); return }
                self.schedule(delay.doubleValue / 1000) { [weak self] in self?.acknowledgeFinish(clip, active: active) }
                return
            }
            self.cancelCurrent(); self.finished(clip)
        }
    }
    private func cancelCurrent() {
        generation = UUID(); currentID = nil; didStart = false; didFinish = false; finishRequest = nil
        player.onStarted = nil; player.onAudible = nil; player.onFinished = nil
        player.stop(); voice(false)
    }
    private func failCurrent() {
        guard !stopped else { return }
        let id = currentID ?? waitingClip?.utteranceID ?? assembler.currentID
        stopped = true; cancelCurrent(); waitingClip = nil; assembler.reset()
        if let id { send("playback_failed", id) { _ in } }
        failure()
    }
    func stop() {
        guard !stopped else { return }
        stopped = true; enabled = false; waitingClip = nil
        cancelCurrent(); assembler.reset()
    }
}

/// WebSocket handlers reject simultaneous commands. Local playback barriers share
/// this queue so a real playback_started can be transmitted without a heartbeat
/// already occupying the server handler.
final class InterviewControlCommandQueue {
    private struct Work {
        let id = UUID()
        let action: String
        let run: (@escaping () -> Void) -> Void
        let cancel: () -> Void
    }
    private var queued: [Work] = []
    private var active: Work?
    private var closing = false, stopped = false
    var hasHeartbeat: Bool { active?.action == "heartbeat" || queued.contains { $0.action == "heartbeat" } }
    func enqueue(_ action: String, run: @escaping (@escaping () -> Void) -> Void, cancel: @escaping () -> Void = {}) {
        guard !stopped, !closing || action == "finish" else { cancel(); return }
        queued.append(Work(action: action, run: run, cancel: cancel)); drain()
    }
    func whenIdle(_ body: @escaping () -> Void) {
        discardHeartbeats()
        enqueue("playback_gate", run: { [weak self] done in
            // begin's callback can enqueue its first heartbeat after this gate
            // was queued. Remove that work before the actual player starts.
            self?.discardHeartbeats(); body(); done()
        })
    }
    func discardHeartbeats() {
        let removed = queued.filter { $0.action == "heartbeat" }
        queued.removeAll { $0.action == "heartbeat" }; removed.forEach { $0.cancel() }
    }
    func beginClosing() {
        closing = true
        let removed = queued.filter { $0.action != "finish" }
        queued.removeAll { $0.action != "finish" }; removed.forEach { $0.cancel() }
    }
    func stop() {
        stopped = true; closing = true; active = nil
        let removed = queued; queued.removeAll(); removed.forEach { $0.cancel() }
    }
    private func drain() {
        guard !stopped, active == nil, !queued.isEmpty else { return }
        let work = queued.removeFirst(); active = work
        work.run { [weak self] in
            guard let self, self.active?.id == work.id else { return }
            self.active = nil; self.drain()
        }
    }
}

struct InterviewApprovedClosingState {
    private(set) var utteranceID: String?
    private(set) var completionPending = false
    mutating func start(_ clip: InterviewApprovedClip) {
        utteranceID = clip.kind == "closing" ? clip.utteranceID : nil; completionPending = false
    }
    @discardableResult mutating func finishing(_ id: String) -> Bool {
        guard utteranceID == id else { return false }; completionPending = true; return true
    }
    mutating func confirmed(_ id: String) -> Bool {
        guard completionPending, utteranceID == id else { return false }; reset(); return true
    }
    mutating func reset() { utteranceID = nil; completionPending = false }
}
