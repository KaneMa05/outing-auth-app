import Foundation

/// Preparation-only detector. Practice and recording keep their existing detector.
/// An early spoken word must not permanently become the ambient-noise baseline.
struct InterviewPreparationMicSignal {
    private var ambient = InterviewMicSignal()
    private var quietSamples: [Double] = []
    private var quietSeconds = 0.0
    private var sustainedVoice = 0.0
    private var voiceConfirmed = false
    private var aboveNoiseSeconds = 0.0
    private(set) var level: Float = 0

    init() { ambient.calibrate() }
    var noiseDb: Double { ambient.noiseDb }
    var calibrating: Bool { ambient.calibrating || quietSeconds > 0 }

    mutating func sample(rms: Double, seconds: Double) {
        guard seconds > 0, seconds.isFinite, rms.isFinite else { return }
        let db = 20 * log10(max(0.000001, rms))
        if ambient.calibrating {
            ambient.sample(rms: rms, seconds: seconds)
            level = 0
            return
        }

        // Recover only before sustained usable speech, or when the measured
        // baseline itself cannot pass the preparation's existing noise guard.
        // Once a sentence starts, its final two quiet seconds must not recalibrate.
        if noiseDb >= -30 || !voiceConfirmed {
            if db <= min(-36, noiseDb - 10) {
                quietSeconds += seconds; quietSamples.append(db)
                aboveNoiseSeconds = 0; sustainedVoice = 0; level = 0
                if quietSeconds >= 1 {
                    let values = quietSamples.sorted()
                    ambient = InterviewMicSignal(noiseDb: values[(values.count - 1) / 3])
                    quietSeconds = 0; quietSamples.removeAll(keepingCapacity: true)
                }
                return
            }
            quietSeconds = 0; quietSamples.removeAll(keepingCapacity: true)
        }

        let threshold = max(-48, noiseDb + 10)
        if db >= threshold {
            aboveNoiseSeconds += seconds
        } else {
            aboveNoiseSeconds = 0
        }
        let raw: Float = aboveNoiseSeconds >= 0.06 ? Float(min(1, max(0, (db - threshold) / max(18, -12 - threshold)))) : 0
        let factor = Float(1 - exp(-seconds / (raw > level ? 0.025 : 0.12)))
        level += (raw - level) * factor
        // Match the preparation policy's usable-voice boundary. Audio merely
        // above the noise threshold must not lock an unusable baseline.
        sustainedVoice = level >= 0.12 && noiseDb < -30 ? sustainedVoice + seconds : 0
        if sustainedVoice >= 0.4 { voiceConfirmed = true }
    }
}
