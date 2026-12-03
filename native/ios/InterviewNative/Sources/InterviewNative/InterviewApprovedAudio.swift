import Foundation
import CoreFoundation
import CryptoKit

struct InterviewApprovedClip {
    let utteranceID: String
    let pcm: Data
    let text: String
    let kind: String
}

struct InterviewApprovedAudioAssembler {
    private struct Manifest {
        let id: String, text: String, kind: String, hash: String
        let bytes: Int, chunks: Int
        var sequence = 0
        var pcm = Data()
    }
    private let runID: String
    private var manifest: Manifest?
    private var retired = Set<String>()
    var currentID: String? { manifest?.id }
    init(runID: String) { self.runID = runID }
    mutating func reset() { manifest = nil; retired.removeAll() }

    private func integer(_ value: Any?, minimum: Int, maximum: Int) throws -> Int {
        guard let value = value as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(),
              value.doubleValue.isFinite, value.doubleValue.rounded() == value.doubleValue,
              value.doubleValue >= Double(minimum), value.doubleValue <= Double(maximum) else { throw InterviewError.invalidResponse }
        return value.intValue
    }
    private mutating func retire(_ id: String) throws {
        guard retired.contains(id) || retired.count < 512 else { throw InterviewError.invalidResponse }
        retired.insert(id)
    }
    mutating func accept(_ event: InterviewJSON) throws -> InterviewApprovedClip? {
        guard UUID(uuidString: runID) != nil, event["runId"] as? String == runID,
              let id = event["utteranceId"] as? String, UUID(uuidString: id) != nil,
              let type = event["type"] as? String,
              ["interview.playback.begin", "interview.playback.chunk", "interview.playback.commit", "interview.playback.cancel"].contains(type) else { throw InterviewError.invalidResponse }
        if retired.contains(id) { return nil }
        if type == "interview.playback.cancel" {
            if manifest?.id == id { manifest = nil }
            try retire(id); return nil
        }
        if type == "interview.playback.begin" {
            guard manifest == nil, event["format"] as? String == "pcm_s16le",
                  try integer(event["sampleRate"], minimum: 24_000, maximum: 24_000) == 24_000,
                  try integer(event["channels"], minimum: 1, maximum: 1) == 1,
                  let text = event["text"] as? String, text.utf16.count <= 2_000,
                  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let kind = event["kind"] as? String, ["question", "notice", "closing"].contains(kind),
                  let hash = event["sha256"] as? String,
                  hash.range(of: "^[a-fA-F0-9]{64}$", options: .regularExpression) != nil else { throw InterviewError.invalidResponse }
            let bytes = try integer(event["byteCount"], minimum: 2, maximum: 2_880_000)
            let chunks = try integer(event["chunkCount"], minimum: 1, maximum: 120)
            guard bytes.isMultiple(of: 2), bytes <= chunks * 24_000, chunks <= bytes / 2 else { throw InterviewError.invalidResponse }
            manifest = Manifest(id: id, text: text, kind: kind, hash: hash.lowercased(), bytes: bytes, chunks: chunks)
            return nil
        }
        guard var current = manifest, current.id == id else { throw InterviewError.invalidResponse }
        if type == "interview.playback.chunk" {
            let sequence = try integer(event["sequence"], minimum: 0, maximum: 119)
            guard sequence == current.sequence, sequence < current.chunks,
                  let encoded = event["audio"] as? String, encoded.utf8.count <= 32_000,
                  let data = Data(base64Encoded: encoded), !data.isEmpty, data.count <= 24_000,
                  data.count.isMultiple(of: 2), data.base64EncodedString() == encoded,
                  current.pcm.count + data.count <= current.bytes else { throw InterviewError.invalidResponse }
            current.pcm.append(data); current.sequence += 1; manifest = current; return nil
        }
        guard current.sequence == current.chunks, current.pcm.count == current.bytes,
              SHA256.hash(data: current.pcm).map({ String(format: "%02x", $0) }).joined() == current.hash else { throw InterviewError.invalidResponse }
        try retire(id); manifest = nil
        return InterviewApprovedClip(utteranceID: id, pcm: current.pcm, text: current.text, kind: current.kind)
    }
}

enum InterviewApprovedSDP {
    private static let directions = ["a=sendrecv", "a=sendonly", "a=recvonly", "a=inactive"]
    static func validateOffer(_ sdp: String) throws { try validate(sdp, expected: "a=sendrecv") }
    static func validateAnswer(_ sdp: String) throws { try validate(sdp, expected: "a=sendrecv") }
    private struct Media { let audio: Bool, active: Bool; var direction: String? }
    private static func validate(_ sdp: String, expected: String) throws {
        guard !sdp.contains("\0"), sdp.utf8.count <= 240_000 else { throw InterviewError.invalidResponse }
        let lines = sdp.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard lines.first == "v=0" else { throw InterviewError.invalidResponse }
        var sessionDirection: String?, media: [Media] = []
        for line in lines {
            if line.hasPrefix("m=") {
                let fields = line.dropFirst(2).split(separator: " ", omittingEmptySubsequences: true)
                guard fields.count >= 4, let port = Int(fields[1]), (0...65_535).contains(port),
                      fields[1].allSatisfy({ $0.isNumber }) else { throw InterviewError.invalidResponse }
                media.append(Media(audio: fields[0] == "audio", active: port != 0, direction: nil))
            } else if directions.contains(line) {
                if media.isEmpty {
                    guard sessionDirection == nil else { throw InterviewError.invalidResponse }; sessionDirection = line
                } else {
                    guard media[media.count - 1].direction == nil else { throw InterviewError.invalidResponse }
                    media[media.count - 1].direction = line
                }
            }
        }
        let audio = media.filter { $0.audio && $0.active }
        guard audio.count == 1, audio.allSatisfy({ ($0.direction ?? sessionDirection ?? "a=sendrecv") == expected }) else { throw InterviewError.invalidResponse }
    }
}
