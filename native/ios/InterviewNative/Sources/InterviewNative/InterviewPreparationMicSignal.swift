import Foundation

/// Preparation shows actual incoming microphone volume. The student confirms
/// the check explicitly; this does not classify speech or assess room noise.
struct InterviewPreparationMicSignal {
    private(set) var level: Float = 0
    // Compatibility with the shared monitor callback, not an ambient reading.
    var noiseDb: Double { -90 }
    var calibrating: Bool { false }

    mutating func sample(rms: Double, seconds: Double) {
        guard seconds > 0, seconds.isFinite, rms >= 0, rms.isFinite else {
            level = 0
            return
        }
        let db = 20 * log10(max(0.000001, rms))
        let target = Float(min(1, max(0, (db + 70) / 45)))
        let smoothing = Float(1 - exp(-seconds / (target > level ? 0.04 : 0.12)))
        level += (target - level) * smoothing
        if level < 0.005 { level = 0 }
    }
}
