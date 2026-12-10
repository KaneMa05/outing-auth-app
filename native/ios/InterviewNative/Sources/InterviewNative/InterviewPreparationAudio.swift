import AVFoundation

@MainActor protocol InterviewPreparationAudioPlaying: AnyObject {
    func play(completion: @escaping (Bool) -> Void) throws
    func stop()
}

/// One bundled, AI-generated Korean welcome. No speech synthesis or network at runtime.
@MainActor final class InterviewPreparationAudio: NSObject, InterviewPreparationAudioPlaying, AVAudioPlayerDelegate {
    static var assetURL: URL? { Bundle.module.url(forResource: "speaker-check-ko", withExtension: "wav") }
    private var player: AVAudioPlayer?
    private var completion: ((Bool) -> Void)?
    func play(completion: @escaping (Bool) -> Void) throws {
        stop()
        guard let url = Self.assetURL else { throw InterviewError.invalidResponse }
        let player = try AVAudioPlayer(contentsOf: url)
        player.delegate = self; player.volume = 1.0; player.prepareToPlay()
        self.player = player; self.completion = completion
        guard player.play() else { stop(); throw InterviewError.connection }
    }
    func stop() {
        completion = nil; player?.delegate = nil; player?.stop(); player = nil
    }
    private func finished(_ player: AVAudioPlayer, success: Bool) {
        guard self.player === player else { return }
        let callback = completion; stop(); callback?(success)
    }
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in self?.finished(player, success: flag) }
    }
    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor [weak self] in self?.finished(player, success: false) }
    }
}
