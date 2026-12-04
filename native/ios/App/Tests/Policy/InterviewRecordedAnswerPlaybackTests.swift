import XCTest
import AVFoundation
@testable import InterviewNative

final class InterviewRecordedAnswerPlaybackTests: XCTestCase {
    private func segment(_ start: Double, _ end: Double) -> RecordingSegment {
        RecordingSegment(start: start, end: end)!
    }
    private func wave(_ parts: [(Double, Float)], rate: Double = 24_000, channels: AVAudioChannelCount = 1,
                      audibleChannel: Int = 0) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".wav")
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate,
                                      AVNumberOfChannelsKey: channels, AVLinearPCMBitDepthKey: 16,
                                      AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
        let file = try AVAudioFile(forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        for (seconds, amplitude) in parts {
            let frames = AVAudioFrameCount(seconds * rate)
            let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frames)!
            buffer.frameLength = frames
            for channel in 0..<Int(channels) {
                for frame in 0..<Int(frames) {
                    buffer.floatChannelData![channel][frame] = channel == audibleChannel ? amplitude * sin(Float(frame) * 0.13) : 0
                }
            }
            try file.write(from: buffer)
        }
        return url
    }

    func testLongQuestionSilenceIsSkippedWithHalfSecondPaddingAndOriginalFileIntact() throws {
        let url = try wave([(12, 0), (2, 0.12), (2, 0)])
        let original = try Data(contentsOf: url), range = segment(0, 16)
        let result = try RecordingSilenceTrimmer.playbackSegment(url: url, segment: range)
        XCTAssertEqual(result.start, 11.5, accuracy: 0.03)
        XCTAssertEqual(result.end, range.end)
        XCTAssertEqual(try Data(contentsOf: url), original)
    }
    func testLaterAnswerSearchStaysInsideItsOwnSavedSegment() throws {
        let url = try wave([(1, 0.2), (9, 0), (2, 0.1), (2, 0)])
        let result = try RecordingSilenceTrimmer.playbackSegment(url: url, segment: segment(2, 14))
        XCTAssertEqual(result.start, 9.5, accuracy: 0.03)
        XCTAssertEqual(result.end, 14)
    }
    func testQuietShortFirstWordIsRetainedBeforeALongPauseAndLouderAnswer() throws {
        let url = try wave([(3, 0), (0.08, 0.00025), (2, 0), (1, 0.2)])
        let result = try RecordingSilenceTrimmer.playbackSegment(url: url, segment: segment(0, 6.08))
        XCTAssertEqual(result.start, 2.5, accuracy: 0.03)
        XCTAssertEqual(result.end, 6.08)
    }
    func testImmediateShortAnswerAndInternalSilenceAreNotRemoved() throws {
        let url = try wave([(0.08, 0.1), (4, 0), (1, 0.1), (1, 0)])
        let range = segment(0, 6.08)
        XCTAssertEqual(try RecordingSilenceTrimmer.playbackSegment(url: url, segment: range), range)
    }
    func testShortNaturalLeadInIsUnchanged() throws {
        let url = try wave([(0.6, 0), (1, 0.2)])
        let range = segment(0, 1.6)
        XCTAssertEqual(try RecordingSilenceTrimmer.playbackSegment(url: url, segment: range), range)
    }
    func testSilentAnswerDoesNotJumpIntoTheFollowingAnswer() throws {
        let url = try wave([(4, 0), (1, 0.2)]), range = segment(0, 4)
        XCTAssertEqual(try RecordingSilenceTrimmer.playbackSegment(url: url, segment: range), range)
    }
    func testOutOfFileSegmentRemainsAvailableForExistingPlaybackValidation() throws {
        let url = try wave([(1, 0)]), range = segment(3, 5)
        XCTAssertEqual(try RecordingSilenceTrimmer.playbackSegment(url: url, segment: range), range)
    }
    func testSampleRateAndSecondChannelAreReadFromTheFile() throws {
        let url = try wave([(3, 0), (1, 0.12)], rate: 48_000, channels: 2, audibleChannel: 1)
        let result = try RecordingSilenceTrimmer.playbackSegment(url: url, segment: segment(0, 4))
        XCTAssertEqual(result.start, 2.5, accuracy: 0.03)
        XCTAssertEqual(result.end, 4)
    }
    func testSegmentCannotContainInvalidBounds() {
        XCTAssertNil(RecordingSegment(start: -1, end: 2))
        XCTAssertNil(RecordingSegment(start: 2, end: 2))
        XCTAssertNil(RecordingSegment(start: .nan, end: 2))
        XCTAssertNil(RecordingSegment(start: 0, end: .infinity))
    }

    @MainActor private final class Sound: PracticeAnswerSound {
        var duration: TimeInterval = 30
        var currentTime: TimeInterval = 0
        var onFinish: ((Bool) -> Void)?
        var plays = 0
        func play() -> Bool { plays += 1; return true }
        func pause() {}
        func stop() {}
    }
    @MainActor private func waitUntil(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<200 {
            if condition() { return }
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTFail("Playback did not reach the expected state", file: file, line: line)
    }
    private func downloadedFile() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".wav")
        try Data("synthetic download".utf8).write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }
    @MainActor func testDefaultPlaybackKeepsOriginalBoundsWithoutAnalysis() async throws {
        let file = try downloadedFile(), sound = Sound()
        let player = PracticeAnswerPlayback(makeSound: { _ in sound }, configure: {})
        var trims = 0
        let remote = RemoteAnswerPlayback(playback: player, download: { _ in file }, trimSegment: { _, range in trims += 1; return range })
        defer { remote.stop() }
        remote.toggle(key: "ordinary", rawURL: "https://example.invalid/input.wav", segment: segment(2, 15), stopOtherPlayback: {})
        await waitUntil { player.isPlaying }
        XCTAssertEqual(trims, 0); XCTAssertEqual(sound.currentTime, 2); XCTAssertEqual(player.duration, 13)
    }
    @MainActor func testLiveOptInSkipsSilenceAndPauseResumeDoesNotRescanOrResetPosition() async throws {
        let file = try downloadedFile(), sound = Sound()
        let player = PracticeAnswerPlayback(makeSound: { _ in sound }, configure: {})
        var trims = 0
        let remote = RemoteAnswerPlayback(playback: player, download: { _ in file }, trimSegment: { _, range in trims += 1; return self.segment(5.5, range.end) })
        defer { remote.stop() }
        func toggle() { remote.toggle(key: "answer", rawURL: "https://example.invalid/input.wav", fileKey: "run/input", segment: segment(0, 15), skipLeadingSilence: true, stopOtherPlayback: {}) }
        toggle(); await waitUntil { player.isPlaying }
        XCTAssertEqual(sound.currentTime, 5.5); XCTAssertEqual(player.duration, 9.5)
        sound.currentTime = 6.2; toggle(); XCTAssertFalse(player.isPlaying)
        toggle(); XCTAssertTrue(player.isPlaying); XCTAssertEqual(trims, 1)
        XCTAssertEqual(sound.currentTime, 6.2); XCTAssertEqual(player.position, 0.7, accuracy: 0.001)
    }
    @MainActor func testSwitchingCachedAnswersReusesDownloadAndAppliesEachAnswersBounds() async throws {
        let file = try downloadedFile()
        var downloads = 0, trims = 0, sounds: [Sound] = []
        let player = PracticeAnswerPlayback(makeSound: { _ in let sound = Sound(); sounds.append(sound); return sound }, configure: {})
        let remote = RemoteAnswerPlayback(playback: player, download: { _ in downloads += 1; return file }, trimSegment: { _, range in trims += 1; return self.segment(range.start + 3, range.end) })
        defer { remote.stop() }
        remote.toggle(key: "first", rawURL: "https://example.invalid/input.wav", fileKey: "run/input", segment: segment(0, 10), skipLeadingSilence: true, stopOtherPlayback: {})
        await waitUntil { player.isPlaying }
        remote.toggle(key: "second", rawURL: nil, fileKey: "run/input", segment: segment(10, 20), skipLeadingSilence: true, stopOtherPlayback: {})
        await waitUntil { player.isPlaying && player.key == "second" }
        XCTAssertEqual(downloads, 1); XCTAssertEqual(trims, 2); XCTAssertEqual(sounds.last?.currentTime, 13)
        XCTAssertEqual(player.duration, 7)
    }
    @MainActor func testLeavingDuringAnalysisCannotStartPlaybackLater() async throws {
        let file = try downloadedFile(), sound = Sound()
        let player = PracticeAnswerPlayback(makeSound: { _ in sound }, configure: {})
        var pending: CheckedContinuation<RecordingSegment, Never>?
        let remote = RemoteAnswerPlayback(playback: player, download: { _ in file }, trimSegment: { _, _ in await withCheckedContinuation { pending = $0 } })
        remote.toggle(key: "answer", rawURL: "https://example.invalid/input.wav", segment: segment(0, 15), skipLeadingSilence: true, stopOtherPlayback: {})
        await waitUntil { pending != nil }
        remote.stop(); pending?.resume(returning: segment(5, 15))
        for _ in 0..<10 { await Task.yield() }
        XCTAssertFalse(player.isPlaying); XCTAssertNil(remote.requestedKey); XCTAssertFalse(remote.loading)
        XCTAssertEqual(sound.plays, 0); XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }
    @MainActor func testFailedSilenceInspectionFallsBackToTheWholeSavedSegment() async throws {
        let file = try downloadedFile(), sound = Sound()
        let player = PracticeAnswerPlayback(makeSound: { _ in sound }, configure: {})
        let remote = RemoteAnswerPlayback(playback: player, download: { _ in file })
        defer { remote.stop() }
        remote.toggle(key: "answer", rawURL: "https://example.invalid/input.wav", segment: segment(2, 15), skipLeadingSilence: true, stopOtherPlayback: {})
        await waitUntil { player.isPlaying }
        XCTAssertEqual(sound.currentTime, 2); XCTAssertEqual(player.duration, 13); XCTAssertNil(remote.error)
    }
}
