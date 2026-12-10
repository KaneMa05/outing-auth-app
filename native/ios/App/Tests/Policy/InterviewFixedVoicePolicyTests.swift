import XCTest
import AVFoundation
@testable import InterviewNative

final class InterviewFixedVoicePolicyTests: XCTestCase {
    private let capability: InterviewJSON = ["id": "fixed-voice-v1", "minimumSeconds": 900, "maximumSeconds": 1200]
    private let format: InterviewJSON = ["name": "mixed15", "seconds": 1200, "minimumSeconds": 900]
    @MainActor func testModeRequiresCapabilityAndExplicitSelection() async {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        await model.load()
        XCTAssertFalse(model.fixedTestSelected); XCTAssertFalse(model.fixedTestAvailable)
        model.selectFixedTest(true); XCTAssertFalse(model.fixedTestSelected)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "availableTestScenarios": [capability]])
        XCTAssertTrue(model.fixedTestAvailable); XCTAssertFalse(model.fixedTestSelected, "Availability never selects paid test mode automatically")
        model.selectFixedTest(true)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertTrue(model.fixedTestSelected); XCTAssertTrue(model.mixed15); XCTAssertEqual(model.sessionSeconds, 1200)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 9, "availableTestScenarios": [capability], "testScenario": capability, "format": format])
        XCTAssertTrue(model.ready)
        model.screen = .live; model.selectFixedTest(false); XCTAssertTrue(model.fixedTestSelected, "A running interview cannot change its scenario")
        model.screen = .prep; model.selectFixedTest(false)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertFalse(model.fixedTestSelected)
    }
    @MainActor func testChosenModeNeverSilentlyFallsBackToRandomOrWrongDuration() async {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        await model.load()
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "availableTestScenarios": [capability]])
        model.selectFixedTest(true)
        for _ in 0..<10 { await Task.yield() }
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "format": format])
        XCTAssertFalse(model.ready); XCTAssertTrue(model.fixedTestSelected)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10, "testScenario": capability, "format": ["name": "mixed15", "seconds": 600]])
        XCTAssertFalse(model.ready)
        model.applyReadiness(["ready": true, "totalLimit": 10, "remainingTotal": 10])
        XCTAssertFalse(model.ready); XCTAssertFalse(model.fixedTestAvailable)
    }
    func testFeedbackAcronymsUseEnglishWithoutChangingOriginalTranscript() {
        let transcript = "브이패스는 위치를 보냅니다. 에이 아이 에스와 구분합니다."
        XCTAssertEqual(InterviewView.feedbackText(transcript), "V-PASS는 위치를 보냅니다. AIS와 구분합니다.")
        XCTAssertEqual(transcript, "브이패스는 위치를 보냅니다. 에이 아이 에스와 구분합니다.")
        XCTAssertEqual(InterviewView.feedbackQuestion(["heardQuestion": "브이 패스와 에이아이에스의 차이는 무엇입니까?"]), "V-PASS와 AIS의 차이는 무엇입니까?")
        XCTAssertEqual(InterviewView.feedbackText("V-pass, ais, 기본수준면"), "V-PASS, AIS, 기본수준면")
    }

    @MainActor func testSpeakerUsesBundledPlayableVoiceWithoutRuntimeSpeechSynthesis() throws {
        let url = try XCTUnwrap(InterviewPreparationAudio.assetURL)
        let data = try Data(contentsOf: url)
        XCTAssertEqual(String(data: data.prefix(4), encoding: .ascii), "RIFF")
        let player = try AVAudioPlayer(contentsOf: url)
        XCTAssertGreaterThan(player.duration, 3); XCTAssertLessThan(player.duration, 20)
        XCTAssertTrue(player.prepareToPlay())
    }

}
