import Foundation
import AVFoundation
import CryptoKit

struct InterviewLocalVideo: Codable, Identifiable {
    let id: String
    let createdAt: Date
    var state = "recording"
    var audioOffset: Double?
}

enum InterviewVideoError: Error { case invalidRecord, space, recording, audioPending, unavailable }

/// Private, account-scoped files. No movie URL or movie bytes are sent to the server.
final class InterviewVideoStore {
    static let quota: Int64 = 2_147_483_648
    static let reservation: Int64 = 268_435_456
    let root: URL
    private let fm = FileManager.default
    init(account: String, base: URL? = nil) throws {
        guard !account.isEmpty else { throw InterviewVideoError.invalidRecord }
        let hash = SHA256.hash(data: Data(("live-video-v1:" + account).utf8)).map { String(format: "%02x", $0) }.joined()
        let parent = try base ?? fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("InterviewLiveVideos", isDirectory: true)
        root = parent.appendingPathComponent(hash, isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var url = root; var values = URLResourceValues(); values.isExcludedFromBackup = true; try url.setResourceValues(values)
        // A terminated app may leave a finalized fragment without the finish callback.
        for var item in list() where item.state == "recording" {
            if fm.fileExists(atPath: try file(item.id, "raw.mov").path) { item.state = "awaitingAudio"; try save(item) }
            else { try delete(item.id) }
        }
    }
    func directory(_ id: String) throws -> URL {
        guard UUID(uuidString: id) != nil else { throw InterviewVideoError.invalidRecord }
        return root.appendingPathComponent(id.lowercased(), isDirectory: true)
    }
    func file(_ id: String, _ name: String) throws -> URL {
        guard ["raw.mov", "interview.mov", "input.wav", "input.m4a", "record.json"].contains(name) else { throw InterviewVideoError.invalidRecord }
        return try directory(id).appendingPathComponent(name)
    }
    func usedBytes() throws -> Int64 {
        let files = fm.enumerator(at: root, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey])
        var total: Int64 = 0
        while let file = files?.nextObject() as? URL {
            let v = try file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]); if v.isRegularFile == true { total += Int64(v.fileSize ?? 0) }
        }
        return total
    }
    func preflight() throws {
        let free = try fm.attributesOfFileSystem(forPath: root.path)[.systemFreeSize] as? NSNumber
        guard try usedBytes() + 3 * Self.reservation <= Self.quota,
              (free?.int64Value ?? 0) >= 3 * Self.reservation else { throw InterviewVideoError.space }
    }
    func prepare(_ id: String) throws -> URL {
        try preflight(); let dir = try directory(id)
        guard !fm.fileExists(atPath: dir.path) else { throw InterviewVideoError.invalidRecord }
        try fm.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        try save(InterviewLocalVideo(id: id.lowercased(), createdAt: Date()))
        return try file(id, "raw.mov")
    }
    func save(_ record: InterviewLocalVideo) throws {
        try JSONEncoder().encode(record).write(to: file(record.id, "record.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    func load(_ id: String) throws -> InterviewLocalVideo {
        let value = try JSONDecoder().decode(InterviewLocalVideo.self, from: Data(contentsOf: file(id, "record.json")))
        guard value.id == id.lowercased() else { throw InterviewVideoError.invalidRecord }; return value
    }
    func list() -> [InterviewLocalVideo] {
        let urls = (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return urls.compactMap { try? load($0.lastPathComponent) }.sorted { $0.createdAt > $1.createdAt }
    }
    func setOffset(_ id: String, seconds: Double) throws {
        guard seconds.isFinite, (-15...1260).contains(seconds) else { throw InterviewVideoError.invalidRecord }
        var record = try load(id); record.audioOffset = seconds; try save(record)
    }
    func captured(_ id: String, success: Bool) throws {
        var record = try load(id)
        guard success, fm.fileExists(atPath: try file(id, "raw.mov").path) else { try delete(id); throw InterviewVideoError.recording }
        record.state = "awaitingAudio"; try save(record)
    }
    func playable(_ id: String) -> URL? {
        guard let record = try? load(id), record.state == "ready", let url = try? file(id, "interview.mov"), fm.fileExists(atPath: url.path) else { return nil }
        return url
    }
    func original(_ id: String) -> URL? {
        guard let record = try? load(id), record.state == "awaitingAudio", let url = try? file(id, "raw.mov"), fm.fileExists(atPath: url.path) else { return nil }; return url
    }
    func delete(_ id: String) throws { let url = try directory(id); if fm.fileExists(atPath: url.path) { try fm.removeItem(at: url) } }
    /// A marker comes from the server's existing input PCM stream, not a second microphone capture.
    static func offset(inputBytes: Int, sentAt: Double, receivedAt: Double, videoStartedAt: Double, processingMilliseconds: Double = 0) throws -> Double {
        guard inputBytes >= 0, inputBytes <= 60_480_000, inputBytes % 2 == 0,
              [sentAt, receivedAt, videoStartedAt].allSatisfy(\.isFinite), receivedAt >= sentAt,
              receivedAt - sentAt <= 15, processingMilliseconds.isFinite, processingMilliseconds >= 0, processingMilliseconds <= (receivedAt - sentAt) * 1000, sentAt >= videoStartedAt else { throw InterviewVideoError.invalidRecord }
        return Double(inputBytes) / 48_000 - ((sentAt + receivedAt) / 2 + processingMilliseconds / 2000 - videoStartedAt)
    }
    static func acceptsAudioURL(_ url: URL, run: String) -> Bool {
        guard UUID(uuidString: run) != nil else { return false }
        return url.scheme == "https" && url.host == "ehzrwkvuarertwvwoyus.supabase.co" && url.user == nil && url.password == nil &&
            (url.port == nil || url.port == 443) && url.path == "/storage/v1/object/sign/interview-live/\(run.lowercased())/input.wav"
    }
    static func audioRange(offset: Double, video: Double, audio: Double) throws -> (start: Double, destination: Double, duration: Double) {
        guard [offset, video, audio].allSatisfy(\.isFinite), video > 0, video <= 1265, audio > 0, audio <= 1265 else { throw InterviewVideoError.invalidRecord }
        let start = max(0, offset), destination = max(0, -offset), duration = min(video - destination, audio - start)
        guard duration > 0 else { throw InterviewVideoError.audioPending }; return (start, destination, duration)
    }
    func compressInput(_ id: String) throws -> URL {
        let source = try file(id, "input.wav"), destination = try file(id, "input.m4a")
        if fm.fileExists(atPath: destination.path), let cached = try? AVAudioFile(forReading: destination), cached.length > 0 { return destination }
        let temporary = destination.deletingLastPathComponent().appendingPathComponent(UUID().uuidString + ".m4a")
        defer { try? fm.removeItem(at: temporary) }
        try autoreleasepool {
            let input = try AVAudioFile(forReading: source)
            guard input.length > 0, input.processingFormat.channelCount == 1, input.processingFormat.sampleRate == 24000 else { throw InterviewVideoError.invalidRecord }
            let output = try AVAudioFile(forWriting: temporary, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 24000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32000], commonFormat: .pcmFormatFloat32, interleaved: false)
            guard let buffer = AVAudioPCMBuffer(pcmFormat: input.processingFormat, frameCapacity: 8192) else { throw InterviewVideoError.invalidRecord }
            while input.framePosition < input.length { try input.read(into: buffer); guard buffer.frameLength > 0 else { throw InterviewVideoError.invalidRecord }; try output.write(from: buffer) }
        }
        guard try AVAudioFile(forReading: temporary).length > 0 else { throw InterviewVideoError.audioPending }
        try fm.moveItem(at: temporary, to: destination)
        try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: destination.path)
        return destination
    }
    func combine(_ id: String) async throws {
        let record = try load(id); guard record.state == "awaitingAudio", let offset = record.audioOffset else { throw InterviewVideoError.audioPending }
        let audioURL = try compressInput(id)
        let video = AVURLAsset(url: try file(id, "raw.mov")), audio = AVURLAsset(url: audioURL)
        guard let sourceVideo = try await video.loadTracks(withMediaType: .video).first,
              let sourceAudio = try await audio.loadTracks(withMediaType: .audio).first else { throw InterviewVideoError.invalidRecord }
        let vd = try await video.load(.duration), ad = try await audio.load(.duration)
        let range = try Self.audioRange(offset: offset, video: vd.seconds, audio: ad.seconds)
        let composition = AVMutableComposition()
        guard let v = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
              let a = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw InterviewVideoError.unavailable }
        try v.insertTimeRange(CMTimeRange(start: .zero, duration: vd), of: sourceVideo, at: .zero)
        v.preferredTransform = try await sourceVideo.load(.preferredTransform)
        try a.insertTimeRange(CMTimeRange(start: CMTime(seconds: range.start, preferredTimescale: 24000), duration: CMTime(seconds: range.duration, preferredTimescale: 24000)), of: sourceAudio, at: CMTime(seconds: range.destination, preferredTimescale: 24000))
        guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough) else { throw InterviewVideoError.unavailable }
        let destination = try file(id, "interview.mov"); try? fm.removeItem(at: destination)
        export.outputURL = destination; export.outputFileType = .mov
        await withTaskCancellationHandler(operation: { await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in export.exportAsynchronously { c.resume() } } }, onCancel: { export.cancelExport() })
        guard export.status == .completed, !Task.isCancelled else { try? fm.removeItem(at: destination); throw InterviewVideoError.unavailable }
        // Mark ready only after the complete, audio-bearing movie exists. Preserve the raw movie on failure.
        guard !(try await AVURLAsset(url: destination).loadTracks(withMediaType: .audio)).isEmpty else { throw InterviewVideoError.audioPending }
        try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: destination.path)
        var ready = try load(id); ready.state = "ready"; try save(ready)
        for name in ["raw.mov", "input.wav", "input.m4a"] { try? fm.removeItem(at: file(id, name)) }
    }
}
