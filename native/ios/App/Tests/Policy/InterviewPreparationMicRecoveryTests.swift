import XCTest
import AVFoundation
@testable import InterviewNative

private struct PreparationPCMFixture {
    var detector = InterviewPreparationMicSignal()
    var policy = InterviewEnvironmentPolicy()
    var now = 0.0

    mutating func feed(db: Double, seconds: Double) {
        for _ in 0..<Int((seconds / 0.02).rounded()) {
            // Real PCM16 blocks: use the same DC-free RMS as the capture tap.
            let amplitude = sqrt(2) * pow(10, db / 20)
            let pcm = (0..<480).map { Int16((sin(Double($0) * 2 * .pi * 200 / 24000) * amplitude * 32767).rounded()) }
            let samples = pcm.map { Double($0) / 32768 }
            let mean = samples.reduce(0, +) / Double(samples.count)
            let rms = sqrt(max(0, samples.reduce(0) { $0 + $1 * $1 } / Double(samples.count) - mean * mean))
            detector.sample(rms: rms, seconds: 0.02)
            now += 0.02
            policy.voice(level: detector.level, noise: detector.noiseDb, calibrating: detector.calibrating, at: now)
        }
    }
}

private final class RecoveryMicrophoneStub: PracticeMicrophoneChecking {
    var recoverySelections: [Bool] = []
    var sample: ((Float, Double, Bool) -> Void)?
    func start(sample: @escaping (Float, Double, Bool) -> Void, completion: @escaping (Bool) -> Void) {
        recoverySelections.append(false); self.sample = sample; completion(true)
    }
    func start(recoverPreparationCalibration: Bool, sample: @escaping (Float, Double, Bool) -> Void, completion: @escaping (Bool) -> Void) {
        recoverySelections.append(recoverPreparationCalibration); self.sample = sample; completion(true)
    }
    func stop() { sample = nil }
}

@MainActor private final class RecoverySpeakerStub: InterviewPreparationAudioPlaying {
    var finish: ((Bool) -> Void)?
    func play(completion: @escaping (Bool) -> Void) throws { finish = completion }
    func stop() {}
}

final class InterviewPreparationMicRecoveryTests: XCTestCase {
    func testEarlySpeechBaselineRecoversAfterQuietWithoutWeakeningSentenceOrQuietGuard() {
        var f = PreparationPCMFixture()
        f.feed(db: -22, seconds: 1.2)
        XCTAssertGreaterThan(f.detector.noiseDb, -30)
        XCTAssertFalse(f.policy.microphonePassed)
        f.feed(db: -65, seconds: 1.2)
        XCTAssertLessThan(f.detector.noiseDb, -60)
        XCTAssertFalse(f.policy.microphonePassed, "Calibration and recovery are never candidate speech")
        f.feed(db: -22, seconds: 3.3)
        XCTAssertTrue(f.policy.hasReadSentence)
        XCTAssertFalse(f.policy.microphonePassed, "Reading itself cannot pass or advance")
        f.feed(db: -65, seconds: 1.9)
        XCTAssertFalse(f.policy.microphonePassed, "The two-second quiet confirmation remains mandatory")
        f.feed(db: -65, seconds: 0.6)
        XCTAssertTrue(f.policy.microphonePassed)
    }

    func testQuietEarlyVoiceContaminationAlsoRecoversBeforeAUsableSentence() {
        var f = PreparationPCMFixture()
        f.feed(db: -40, seconds: 1.2)
        f.feed(db: -70, seconds: 1.2)
        XCTAssertLessThan(f.detector.noiseDb, -65)
        f.feed(db: -36, seconds: 3.3)
        f.feed(db: -70, seconds: 2.5)
        XCTAssertTrue(f.policy.microphonePassed)
    }

    func testContinuousLoudNoiseDoesNotBecomeAConfirmedSentence() {
        var f = PreparationPCMFixture()
        f.feed(db: -22, seconds: 8)
        XCTAssertGreaterThan(f.detector.noiseDb, -30)
        XCTAssertFalse(f.policy.hasReadSentence)
        XCTAssertFalse(f.policy.microphonePassed)
    }

    func testSubthresholdSpeechDoesNotLockAnUnusableBaseline() {
        var f = PreparationPCMFixture()
        f.feed(db: -40, seconds: 1.2)
        f.feed(db: -29, seconds: 1)
        XCTAssertLessThan(f.detector.level, 0.12)
        XCTAssertFalse(f.policy.hasReadSentence)
        f.feed(db: -70, seconds: 1.2)
        XCTAssertLessThan(f.detector.noiseDb, -65)
        f.feed(db: -36, seconds: 3.3)
        f.feed(db: -70, seconds: 2.5)
        XCTAssertTrue(f.policy.microphonePassed)
    }

    func testShortTapCannotPassAfterRecalibration() {
        var f = PreparationPCMFixture()
        f.feed(db: -22, seconds: 1.2)
        f.feed(db: -65, seconds: 1.2)
        f.feed(db: -15, seconds: 0.08)
        f.feed(db: -65, seconds: 4)
        XCTAssertFalse(f.policy.hasReadSentence)
        XCTAssertFalse(f.policy.microphonePassed)
    }

    func testSuccessfulCleanSentenceKeepsItsBaselineDuringTheFinalQuietTail() {
        var f = PreparationPCMFixture()
        f.feed(db: -55, seconds: 1.2)
        let baseline = f.detector.noiseDb
        f.feed(db: -22, seconds: 3.3)
        f.feed(db: -75, seconds: 2.5)
        XCTAssertEqual(f.detector.noiseDb, baseline, accuracy: 0.01)
        XCTAssertTrue(f.policy.microphonePassed, "Recovery must not reset a completed sentence during its quiet tail")
    }

    func testExistingSharedPracticeCalibrationRemainsUnchanged() {
        var detector = InterviewMicSignal(); detector.calibrate()
        for _ in 0..<60 { detector.sample(rms: pow(10, -22 / 20.0), seconds: 0.02) }
        let baseline = detector.noiseDb
        for _ in 0..<100 { detector.sample(rms: pow(10, -65 / 20.0), seconds: 0.02) }
        XCTAssertEqual(detector.noiseDb, baseline, accuracy: 0.001, "Practice and recording do not opt into mock preparation recovery")
    }

    @MainActor func testOnlyMockPreparationOptsInAndTimeoutDoesNotImplyDeniedPermission() async {
        let audio = AVAudioSession.sharedInstance()
        let category = audio.category, mode = audio.mode, options = audio.categoryOptions
        defer { try? audio.setActive(false); try? audio.setCategory(category, mode: mode, options: options) }
        let speaker = RecoverySpeakerStub(), microphone = RecoveryMicrophoneStub()
        let media = InterviewMedia(micMonitor: microphone, requestMicrophonePermission: { $0(true) })
        let check = InterviewEnvironmentCheck(playback: speaker)
        check.begin(media: media); defer { check.end() }
        speaker.finish?(true)
        for _ in 0..<10 { await Task.yield() }
        check.confirmSpeaker()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(microphone.recoverySelections, [true])
        XCTAssertFalse(check.microphoneReadyToRead)
        microphone.sample?(0, -60, true)
        XCTAssertFalse(check.microphoneReadyToRead)
        microphone.sample?(0, -60, false)
        XCTAssertTrue(check.microphoneReadyToRead)
        media.stopMic()
        let timeout = check.microphoneInstruction(isOn: false, permission: .granted)
        XCTAssertTrue(timeout.contains("시간이 끝났습니다"))
        XCTAssertFalse(timeout.contains("권한"))
        XCTAssertTrue(check.microphoneInstruction(isOn: false, permission: .denied).contains("권한"))
        XCTAssertTrue(check.microphoneInstruction(isOn: false, permission: .undetermined).contains("허용"))

        let defaultMonitor = RecoveryMicrophoneStub()
        let defaultMedia = InterviewMedia(micMonitor: defaultMonitor, requestMicrophonePermission: { $0(true) })
        defaultMedia.toggleMic()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(defaultMonitor.recoverySelections, [false])
        defaultMedia.stop()
    }
}
