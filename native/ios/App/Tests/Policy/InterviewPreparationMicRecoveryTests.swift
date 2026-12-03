import XCTest
import AVFoundation
@testable import InterviewNative

private struct PreparationPCMFixture {
    var detector = InterviewPreparationMicSignal()
    var policy = InterviewEnvironmentPolicy()
    var now = 0.0
    private var lastPublishAt = 0.0

    mutating func feed(db: Double, seconds: Double) {
        let frames = 1024, sampleRate = 48000.0
        let duration = Double(frames) / sampleRate
        for _ in 0..<Int((seconds / duration).rounded()) {
            let amplitude = sqrt(2) * pow(10, db / 20)
            let samples = (0..<frames).map { Double(Int16((sin(Double($0) * 2 * .pi * 200 / sampleRate) * amplitude * 32767).rounded())) / 32768 }
            let mean = samples.reduce(0, +) / Double(frames)
            let rms = sqrt(max(0, samples.reduce(0) { $0 + $1 * $1 } / Double(frames) - mean * mean))
            detector.sample(rms: rms, seconds: duration)
            now += duration
            guard now - lastPublishAt >= 0.05 else { continue }
            lastPublishAt = now
            policy.voice(level: detector.level, noise: detector.noiseDb, calibrating: detector.calibrating, at: now)
        }
    }
}

private final class PreparationMicrophoneStub: PracticeMicrophoneChecking {
    var inputOnlySelections: [Bool] = []
    var sample: ((Float, Double, Bool) -> Void)?
    func start(sample: @escaping (Float, Double, Bool) -> Void, completion: @escaping (Bool) -> Void) {
        inputOnlySelections.append(false); self.sample = sample; completion(true)
    }
    func start(preparationInputOnly: Bool, sample: @escaping (Float, Double, Bool) -> Void, completion: @escaping (Bool) -> Void) {
        inputOnlySelections.append(preparationInputOnly); self.sample = sample; completion(true)
    }
    func stop() { sample = nil }
}

@MainActor private final class PreparationSpeakerStub: InterviewPreparationAudioPlaying {
    var finish: ((Bool) -> Void)?
    func play(completion: @escaping (Bool) -> Void) throws { finish = completion }
    func stop() {}
}

final class InterviewPreparationMicRecoveryTests: XCTestCase {
    func testFirstInputMovesMeterAndEnablesManualConfirmationWithoutCalibrationDelay() {
        var detector = InterviewPreparationMicSignal()
        var policy = InterviewEnvironmentPolicy()
        XCTAssertFalse(detector.calibrating)
        detector.sample(rms: pow(10, -25 / 20.0), seconds: 0.02)
        XCTAssertGreaterThan(detector.level, 0.3)
        XCTAssertFalse(detector.calibrating)
        policy.voice(level: detector.level, noise: detector.noiseDb, calibrating: false, at: 0)
        XCTAssertTrue(policy.microphonePassed, "A real input sample needs no sentence-length or silence timer")
    }

    func testSilentAndInvalidPCMNeverCreatesAnInputLevel() {
        var detector = InterviewPreparationMicSignal()
        for rms in [0, Double.nan, Double.infinity, -0.1] {
            detector.sample(rms: rms, seconds: 0.02)
            XCTAssertEqual(detector.level, 0)
            XCTAssertFalse(detector.calibrating)
        }
        for seconds in [0, -1, Double.nan, Double.infinity] {
            detector.sample(rms: 0.1, seconds: seconds)
            XCTAssertEqual(detector.level, 0)
        }
        var f = PreparationPCMFixture()
        f.feed(db: -90, seconds: 3)
        XCTAssertFalse(f.policy.microphonePassed)
        detector.sample(rms: 0.1, seconds: 0.1)
        detector.sample(rms: .nan, seconds: 0.02)
        XCTAssertEqual(detector.level, 0, "Invalid audio cannot republish a stale positive level")
    }

    func testQuietMinus36AndMinus50InputCanBeConfirmedWithoutSentenceLengthOrQuietTail() {
        for db in [-36.0, -50.0] {
            var f = PreparationPCMFixture()
            f.feed(db: db, seconds: 0.4)
            XCTAssertGreaterThan(f.detector.level, 0.12)
            XCTAssertTrue(f.policy.microphonePassed)
            XCTAssertFalse(f.detector.calibrating)
        }
    }

    func testNaturalShortWordsAndPausesKeepInputReadyWithoutReturningToCalibration() {
        var f = PreparationPCMFixture()
        for _ in 0..<8 {
            f.feed(db: -36, seconds: 0.2)
            f.feed(db: -75, seconds: 0.15)
            XCTAssertFalse(f.detector.calibrating)
        }
        XCTAssertTrue(f.policy.microphonePassed)
        f.feed(db: -90, seconds: 3)
        XCTAssertTrue(f.policy.microphonePassed, "A pause does not revoke input already confirmed")
    }

    func testInputStillRegistersAfterThirtySecondsOfSilence() {
        var f = PreparationPCMFixture()
        f.feed(db: -90, seconds: 31)
        XCTAssertFalse(f.policy.microphonePassed)
        f.feed(db: -50, seconds: 0.4)
        XCTAssertTrue(f.policy.microphonePassed)
        XCTAssertFalse(f.detector.calibrating)
    }

    func testAmbientNoiseValueDoesNotGateAStudentConfirmedInputCheck() {
        for noise in [-20.0, -30.0, -60.0] {
            var policy = InterviewEnvironmentPolicy()
            for time in stride(from: 0.0, through: 0.4, by: 0.05) {
                policy.voice(level: 0.4, noise: noise, calibrating: false, at: time)
            }
            XCTAssertTrue(policy.microphonePassed)
        }
    }

    func testMeterHasFastAttackAndReleasesBackToSilence() {
        var detector = InterviewPreparationMicSignal()
        detector.sample(rms: pow(10, -25 / 20.0), seconds: 0.04)
        let peak = detector.level
        XCTAssertGreaterThan(peak, 0.6)
        detector.sample(rms: 0, seconds: 0.04)
        XCTAssertLessThan(detector.level, peak)
        XCTAssertGreaterThan(detector.level, 0)
        detector.sample(rms: 0, seconds: 1)
        XCTAssertEqual(detector.level, 0)
    }

    func testExistingSharedPracticeCalibrationRemainsUnchanged() {
        var detector = InterviewMicSignal(); detector.calibrate()
        for _ in 0..<60 { detector.sample(rms: pow(10, -22 / 20.0), seconds: 0.02) }
        let baseline = detector.noiseDb
        for _ in 0..<100 { detector.sample(rms: pow(10, -65 / 20.0), seconds: 0.02) }
        XCTAssertEqual(detector.noiseDb, baseline, accuracy: 0.001)
    }

    @MainActor func testOnlyPreparationOptsIntoInputMeterAndWaitsForManualConfirmation() async {
        let audio = AVAudioSession.sharedInstance()
        let category = audio.category, mode = audio.mode, options = audio.categoryOptions
        defer { try? audio.setActive(false); try? audio.setCategory(category, mode: mode, options: options) }
        let speaker = PreparationSpeakerStub(), microphone = PreparationMicrophoneStub()
        let media = InterviewMedia(micMonitor: microphone, requestMicrophonePermission: { $0(true) })
        var now = 0.0
        let check = InterviewEnvironmentCheck(playback: speaker, uptime: { now })
        check.begin(media: media); defer { check.end() }
        speaker.finish?(true)
        for _ in 0..<10 { await Task.yield() }
        check.confirmSpeaker()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(microphone.inputOnlySelections, [true])
        microphone.sample?(0.4, -20, false)
        XCTAssertTrue(check.microphoneReady)
        XCTAssertEqual(check.stage, .microphone)
        for time in stride(from: 0.0, through: 0.4, by: 0.05) {
            now = time; microphone.sample?(0.4, -20, false)
        }
        XCTAssertTrue(check.microphoneReady)
        XCTAssertFalse(check.microphonePassed)
        XCTAssertEqual(check.stage, .microphone)
        XCTAssertTrue(media.micOn, "Keep showing actual input until the student confirms")
        now = 4; microphone.sample?(0, -20, false)
        XCTAssertTrue(check.microphoneReady)
        XCTAssertTrue(media.micOn)
        XCTAssertEqual(check.stage, .microphone)

        let defaultMonitor = PreparationMicrophoneStub()
        let defaultMedia = InterviewMedia(micMonitor: defaultMonitor, requestMicrophonePermission: { $0(true) })
        defaultMedia.toggleMic()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(defaultMonitor.inputOnlySelections, [false])
        defaultMedia.stop()
    }

    @MainActor func testDeniedPermissionKeepsConfirmationDisabledAndProvidesPermissionHint() async {
        let audio = AVAudioSession.sharedInstance()
        let category = audio.category, mode = audio.mode, options = audio.categoryOptions
        defer { try? audio.setActive(false); try? audio.setCategory(category, mode: mode, options: options) }
        let speaker = PreparationSpeakerStub(), microphone = PreparationMicrophoneStub()
        let media = InterviewMedia(micMonitor: microphone, requestMicrophonePermission: { $0(false) })
        let check = InterviewEnvironmentCheck(playback: speaker)
        check.begin(media: media); defer { check.end() }
        speaker.finish?(true)
        for _ in 0..<10 { await Task.yield() }
        check.confirmSpeaker()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertFalse(media.micOn)
        XCTAssertTrue(microphone.inputOnlySelections.isEmpty)
        XCTAssertFalse(check.microphoneReady)
        check.confirmMicrophone()
        XCTAssertEqual(check.stage, .microphone)
        XCTAssertTrue(check.microphoneInstruction(isOn: false, permission: .denied).contains("권한"))
        XCTAssertTrue(check.microphoneInstruction(isOn: false, permission: .undetermined).contains("허용"))
    }
}
