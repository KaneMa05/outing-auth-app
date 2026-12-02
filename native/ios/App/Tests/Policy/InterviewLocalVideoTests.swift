import XCTest
import AVFoundation
import CoreVideo
@testable import InterviewNative

final class InterviewLocalVideoTests: XCTestCase {
    private let id = "a1111111-1111-4111-8111-111111111111"
    private func setupStore() throws -> (InterviewVideoStore, URL) {
        let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        return (try InterviewVideoStore(account: "synthetic-owner", base: base), base)
    }
    func testOwnerIsolationAndTraversalAndOutputURLsAreRejected() throws {
        let (s, base) = try setupStore(); defer { try? FileManager.default.removeItem(at: base) }
        let other = try InterviewVideoStore(account: "different-owner", base: base)
        XCTAssertNotEqual(s.root, other.root); XCTAssertFalse(s.root.path.contains("synthetic-owner"))
        _ = try s.prepare(id); XCTAssertTrue(other.list().isEmpty)
        for bad in ["../outside", "", "a/b", "ordinary-name"] { XCTAssertThrowsError(try s.directory(bad)) }
        XCTAssertThrowsError(try s.file(id, "output.wav"))
        let u = "https://ehzrwkvuarertwvwoyus.supabase.co/storage/v1/object/sign/interview-live/\(id)/"
        XCTAssertTrue(InterviewVideoStore.acceptsAudioURL(URL(string: u + "input.wav?token=fixture")!, run: id))
        for bad in [u + "output.wav", u.replacingOccurrences(of: "https:", with: "http:") + "input.wav", u.replacingOccurrences(of: ".supabase.co", with: ".supabase.co.attacker.test") + "input.wav", u.replacingOccurrences(of: id, with: UUID().uuidString) + "input.wav"] {
            XCTAssertFalse(InterviewVideoStore.acceptsAudioURL(URL(string: bad)!, run: id))
        }
    }
    func testClockAndRangePreserveLeadingSilenceAndRejectInvalidMarkers() throws {
        XCTAssertEqual(try InterviewVideoStore.offset(inputBytes: 96_000, sentAt: 11, receivedAt: 11.2, videoStartedAt: 10), 0.9, accuracy: 0.001)
        XCTAssertThrowsError(try InterviewVideoStore.offset(inputBytes: -2, sentAt: 0, receivedAt: 1, videoStartedAt: 0))
        XCTAssertThrowsError(try InterviewVideoStore.offset(inputBytes: 3, sentAt: 0, receivedAt: 1, videoStartedAt: 0))
        XCTAssertThrowsError(try InterviewVideoStore.offset(inputBytes: 0, sentAt: 10, receivedAt: 30, videoStartedAt: 9))
        let leading = try InterviewVideoStore.audioRange(offset: -0.2, video: 2, audio: 2)
        XCTAssertEqual(leading.destination, 0.2); XCTAssertEqual(leading.start, 0); XCTAssertEqual(leading.duration, 1.8)
        let cut = try InterviewVideoStore.audioRange(offset: 0.5, video: 2, audio: 3)
        XCTAssertEqual(cut.start, 0.5); XCTAssertEqual(cut.destination, 0); XCTAssertEqual(cut.duration, 2)
        XCTAssertThrowsError(try InterviewVideoStore.audioRange(offset: .nan, video: 2, audio: 2))
        XCTAssertThrowsError(try InterviewVideoStore.audioRange(offset: 5, video: 2, audio: 2))
    }
    func testInterruptedAppRecoversPendingVideoAndDeletionIsRunScoped() throws {
        let (s, base) = try setupStore(); defer { try? FileManager.default.removeItem(at: base) }
        let raw = try s.prepare(id); try Data([1,2,3]).write(to: raw); try s.setOffset(id, seconds: 0.1)
        let recovered = try InterviewVideoStore(account: "synthetic-owner", base: base)
        XCTAssertEqual(try recovered.load(id).state, "awaitingAudio"); XCTAssertEqual(try recovered.load(id).audioOffset, 0.1)
        XCTAssertNil(recovered.playable(id))
        let second = UUID().uuidString.lowercased(); _ = try recovered.prepare(second)
        try recovered.delete(id); XCTAssertEqual(recovered.list().map(\.id), [second])
    }
    func testQuotaPreventsUnboundedAccumulationWithoutDeletingExistingMovies() throws {
        let (s, base) = try setupStore(); defer { try? FileManager.default.removeItem(at: base) }
        let raw = try s.prepare(id); FileManager.default.createFile(atPath: raw.path, contents: nil)
        let f = try FileHandle(forWritingTo: raw); try f.truncate(atOffset: UInt64(InterviewVideoStore.quota)); try f.close()
        XCTAssertThrowsError(try s.preflight()); XCTAssertTrue(FileManager.default.fileExists(atPath: raw.path))
    }
    private func makeVideo(_ url: URL) async throws {
        let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 64, AVVideoHeightKey: 64])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: 64, kCVPixelBufferHeightKey as String: 64])
        writer.add(input); XCTAssertTrue(writer.startWriting()); writer.startSession(atSourceTime: .zero)
        for frame in 0..<20 {
            while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 1_000_000) }
            var buffer: CVPixelBuffer?; CVPixelBufferCreate(nil, 64, 64, kCVPixelFormatType_32ARGB, nil, &buffer)
            let b = try XCTUnwrap(buffer); CVPixelBufferLockBaseAddress(b, [])
            memset(CVPixelBufferGetBaseAddress(b), Int32(frame * 8), CVPixelBufferGetDataSize(b)); CVPixelBufferUnlockBaseAddress(b, [])
            XCTAssertTrue(adaptor.append(b, withPresentationTime: CMTime(value: Int64(frame), timescale: 10)))
        }
        input.markAsFinished(); await writer.finishWriting(); XCTAssertEqual(writer.status, .completed)
    }
    private func makeInput(_ url: URL) throws {
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1))
        let file = try AVAudioFile(forWriting: url, settings: format.settings)
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 72_000)); buffer.frameLength = 72_000
        for index in 0..<72_000 { buffer.floatChannelData![0][index] = Float(sin(Double(index) * 2 * .pi * 440 / 24000) * 0.2) }
        try file.write(from: buffer)
    }
    func testRealExportCreatesPlayableMovieWithOnlyInputAudioAndRemovesStagingFiles() async throws {
        let (s, base) = try setupStore(); defer { try? FileManager.default.removeItem(at: base) }
        let raw = try s.prepare(id); try await makeVideo(raw); try makeInput(s.file(id, "input.wav"))
        try s.setOffset(id, seconds: 0.5); try s.captured(id, success: true); try await s.combine(id)
        let url = try XCTUnwrap(s.playable(id)), asset = AVURLAsset(url: url)
        let video = try await asset.loadTracks(withMediaType: .video), audio = try await asset.loadTracks(withMediaType: .audio)
        XCTAssertEqual(video.count, 1); XCTAssertEqual(audio.count, 1)
        let duration = try await asset.load(.duration); XCTAssertGreaterThan(duration.seconds, 1.5); XCTAssertLessThan(duration.seconds, 2.2)
        for name in ["raw.mov", "input.wav", "input.m4a"] { XCTAssertFalse(FileManager.default.fileExists(atPath: try s.file(id, name).path)) }
        let reopened = try InterviewVideoStore(account: "synthetic-owner", base: base); XCTAssertNotNil(reopened.playable(id))
    }
    func testMissingAudioKeepsVideoForRetryAndNeverMarksSilentMovieReady() async throws {
        let (s, base) = try setupStore(); defer { try? FileManager.default.removeItem(at: base) }
        let raw = try s.prepare(id); try await makeVideo(raw); try s.setOffset(id, seconds: 0); try s.captured(id, success: true)
        do { try await s.combine(id); XCTFail("Missing input must not produce a ready movie") } catch {}
        XCTAssertNil(s.playable(id)); XCTAssertTrue(FileManager.default.fileExists(atPath: raw.path)); XCTAssertEqual(try s.load(id).state, "awaitingAudio")
    }
}
