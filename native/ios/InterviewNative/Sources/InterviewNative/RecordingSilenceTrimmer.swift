import Foundation
import AVFoundation

/// Changes only the playback offset. The downloaded recording and saved turn
/// boundaries remain intact, and internal pauses and the ending are retained.
enum RecordingSilenceTrimmer {
    static func playbackSegment(url: URL, segment: RecordingSegment) throws -> RecordingSegment {
        let audio = try AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
        let format = audio.processingFormat, rate = format.sampleRate
        guard rate.isFinite, (8_000...192_000).contains(rate), (1...8).contains(format.channelCount) else { return segment }
        let fileEnd = Double(audio.length) / rate
        guard segment.start < fileEnd else { return segment }
        let first = AVAudioFramePosition(segment.start * rate)
        let end = AVAudioFramePosition(min(segment.end, fileEnd) * rate)
        let window = AVAudioFrameCount(max(1, rate * 0.02))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: window) else { return segment }
        audio.framePosition = first
        while audio.framePosition < end {
            let position = audio.framePosition
            try audio.read(into: buffer, frameCount: AVAudioFrameCount(min(Int64(window), end - position)))
            guard buffer.frameLength > 0, let channels = buffer.floatChannelData else { return segment }
            var energy: Double = 0, peak: Float = 0
            for channel in 0..<Int(format.channelCount) {
                for frame in 0..<Int(buffer.frameLength) {
                    let sample = channels[channel][frame]
                    guard sample.isFinite else { return segment }
                    energy += Double(sample) * Double(sample); peak = max(peak, abs(sample))
                }
            }
            let rms = sqrt(energy / Double(buffer.frameLength * format.channelCount))
            // Deliberately sensitive to quiet sounds: an early noise may leave
            // some silence, but must not make a short or quiet first word vanish.
            if rms >= 0.0001 || peak >= 0.0003 {
                let start = max(segment.start, Double(position) / rate - 0.5)
                guard start - segment.start >= 0.75 else { return segment }
                return RecordingSegment(start: start, end: segment.end) ?? segment
            }
        }
        // A silent, invalid or incomplete recording is never trimmed to nothing.
        return segment
    }
}
