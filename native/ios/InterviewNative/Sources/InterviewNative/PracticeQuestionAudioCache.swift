import Foundation
import CryptoKit

/// Fetch only an exact, checksum-verified public recording for the current prompt.
actor PracticeQuestionAudioCache {
    static let shared = PracticeQuestionAudioCache()
    private struct Clip: Decodable { let id: String, prompt: String, file: String, sha256: String; let bytes: Int; let spokenPrompt: String?; let displayPrompt: String? }
    private struct Catalog: Decodable { let version: Int; let clips: [Clip] }
    private var catalogs: [String: [String: Clip]] = [:]
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral; config.httpCookieStorage = nil
        config.timeoutIntervalForRequest = 15; config.timeoutIntervalForResource = 20
        return URLSession(configuration: config)
    }()
    private func catalog(mode: String) async throws -> [String: Clip] {
        if let cached = catalogs[mode] { return cached }
        let url = URL(string: "https://app.ronparkpass.com/assets/interview-\(mode)-audio/catalog.json")!
        let (data, response) = try await session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200, response.url == url, data.count <= 8_000_000 else { throw URLError(.badServerResponse) }
        let catalog = try JSONDecoder().decode(Catalog.self, from: data)
        guard catalog.version == 1 else { throw URLError(.cannotParseResponse) }
        let indexed = catalog.clips.reduce(into: [String: Clip]()) { $0[$1.id] = $1 }
        catalogs[mode] = indexed; return indexed
    }
    // Titles use the same exact ID and original text as recordings, including reclassified questions.
    // This metadata request never downloads an MP3 or changes the authenticated question bank.
    func displayPrompts(mode: String, questions: [String: String]) async -> [String: String] {
        guard ["job", "personality"].contains(mode) else { return [:] }
        var titles: [String: String] = [:]
        for category in [mode, mode == "job" ? "personality" : "job"] {
            guard let clips = try? await catalog(mode: category) else { continue }
            for (id, prompt) in questions where titles[id] == nil {
                guard let clip = clips[id], clip.prompt == prompt else { continue }
                if let display = clip.displayPrompt, !display.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { titles[id] = display }
                else if let spoken = clip.spokenPrompt, !spoken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { titles[id] = spoken }
            }
        }
        return titles
    }
    func resolve(mode: String, id: String, prompt: String) async -> URL? {
        guard ["job", "personality"].contains(mode) else { return nil }
        do {
            var selected: (String, Clip)?
            for category in [mode, mode == "job" ? "personality" : "job"] {
                guard let clips = try? await catalog(mode: category), let clip = clips[id], clip.prompt == prompt else { continue }
                selected = (category, clip); break
            }
            guard let (category, clip) = selected,
                  clip.file.range(of: "^[A-Za-z0-9_-]+\\.mp3$", options: .regularExpression) != nil,
                  clip.sha256.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
                  clip.bytes > 0, clip.bytes <= 1_048_576 else { return nil }
            let base = URL(string: "https://app.ronparkpass.com/assets/interview-\(category)-audio/")!
            let root = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("PracticeQuestionAudio", isDirectory: true)
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            let file = root.appendingPathComponent(clip.file)
            func valid(_ data: Data) -> Bool { data.count == clip.bytes && SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() == clip.sha256 }
            if let data = try? Data(contentsOf: file), valid(data) { return file }
            let url = base.appendingPathComponent(clip.file), (data, response) = try await session.data(from: url)
            guard (response as? HTTPURLResponse)?.statusCode == 200, response.url == url, valid(data) else { return nil }
            try data.write(to: file, options: .atomic); return file
        } catch { return nil }
    }
}
