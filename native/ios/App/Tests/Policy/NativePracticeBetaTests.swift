import XCTest
@testable import InterviewNative

final class NativePracticeBetaTests: XCTestCase {
    func testSpecialtyPracticeKeepsNamedTrackAndLegacyOtherScope() {
        let tracks = InterviewPracticePolicy.tracks
        let specialties = Set(tracks.dropFirst(5).dropLast())
        XCTAssertEqual(tracks.count, 19)
        for selected in tracks {
            for assigned in tracks {
                let expected = selected == assigned || (selected == "기타" && specialties.contains(assigned)) || (assigned == "기타" && specialties.contains(selected))
                XCTAssertEqual(InterviewPracticePolicy.eligible(category: "job", tracks: [assigned], mode: "job", track: selected), expected)
            }
        }
        XCTAssertTrue(InterviewPracticePolicy.contentFieldAllowed("special_operations", track: "수사"))
        XCTAssertTrue(InterviewPracticePolicy.contentFieldAllowed("special_operations", track: "간부"))
        XCTAssertTrue(InterviewPracticePolicy.contentFieldAllowed("criminal_law_investigation", track: "중국어"))
        XCTAssertTrue(InterviewPracticePolicy.contentFieldAllowed("navigation", track: "공채"))
        XCTAssertFalse(InterviewPracticePolicy.eligible(category: "job", tracks: [], mode: "job", track: "forged"))
    }
    func testEveryRelatedFieldIsAvailableAcrossRegisteredTracks() {
        let fields = ["coast_guard", "navigation", "domestic_maritime_law", "criminal_law_investigation", "engineering_maintenance", "international_maritime_law", "marine_environment", "vts_communications", "rescue_diving", "emergency_care", "special_operations", "it_security", "future_catalog_field"]
        for track in InterviewPracticePolicy.tracks {
            for field in fields {
                XCTAssertTrue(InterviewPracticePolicy.contentFieldAllowed(field, track: track), "\(track)/\(field)")
                XCTAssertTrue(InterviewPracticePolicy.matchesSelection(fields: ["coast_guard", field], regions: [], field: field, region: ""))
                XCTAssertFalse(InterviewPracticePolicy.matchesSelection(fields: ["coast_guard", field], regions: [], field: "unrelated_field", region: ""))
            }
        }
        XCTAssertFalse(InterviewPracticePolicy.contentFieldAllowed("", track: "공채"))
        XCTAssertFalse(InterviewPracticePolicy.contentFieldAllowed("coast_guard", track: "forged"))
    }
    func testNativePracticeRequiresOwnTopLevelPageAndTwoModes() {
        for host in [InterviewLaunchPolicy.host, "app.ronparkpass.com"] {
            let page = URL(string: "https://" + host + "/index.html")!
            let body = ["mode": "job", "sessionId": UUID().uuidString]
            XCTAssertTrue(InterviewLaunchPolicy.acceptsPractice(scheme: "https", host: host, port: 443, isMainFrame: true, topLevelURL: page, payload: body))
            XCTAssertFalse(InterviewLaunchPolicy.acceptsPractice(scheme: "https", host: host, port: 443, isMainFrame: false, topLevelURL: page, payload: body))
            XCTAssertFalse(InterviewLaunchPolicy.acceptsPractice(scheme: "https", host: host, port: 443, isMainFrame: true, topLevelURL: page, payload: ["mode": "ai", "sessionId": UUID().uuidString]))
            XCTAssertFalse(InterviewLaunchPolicy.acceptsPractice(scheme: "https", host: host, port: 443, isMainFrame: true, topLevelURL: URL(string: "https://evil.example"), payload: body))
        }
    }
    func testSilenceAndShortTapsNeverComplete() {
        var gate = InterviewAnswerGate(now: 0)
        for index in 1...200 { XCTAssertNotEqual(gate.sample(now: Double(index) / 10, speaking: false), .complete) }
        XCTAssertFalse(gate.hasInput)
        gate = InterviewAnswerGate(now: 0)
        _ = gate.sample(now: 0.1, speaking: true)
        XCTAssertNotEqual(gate.sample(now: 8, speaking: false), .complete)
        XCTAssertFalse(gate.hasInput)
    }
    func testConfirmedInputThenFourSecondsSilenceCompletesOnce() {
        var gate = InterviewAnswerGate(now: 0)
        for index in 1...5 { _ = gate.sample(now: Double(index) / 10, speaking: true) }
        XCTAssertTrue(gate.hasInput)
        XCTAssertNotEqual(gate.sample(now: 4.49, speaking: false), .complete)
        XCTAssertEqual(gate.sample(now: 4.5, speaking: false), .complete)
    }
}

final class NativePracticeAnswerStatusTests: XCTestCase {
    func testSavedAudioControlsCompletionAndScopesToAccountAndMode() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try PracticeStore(root: root)
        for (account, mode) in [("owner", "job"), ("another", "job"), ("owner", "personality")] {
            var record = PracticeRecord(id: UUID().uuidString, mode: mode, track: "공채")
            record.accountID = account
            record.turns = [PracticeTurn(id: 1, question: "저장한 답변", audio: "1.wav", questionID: "done"),
                            PracticeTurn(id: 2, question: "같은 회차의 같은 질문", audio: "1.wav", questionID: "done"),
                            PracticeTurn(id: 3, question: "빈 녹음", audio: "3.wav", questionID: "empty"),
                            PracticeTurn(id: 4, question: "파일 없음", audio: "4.wav", questionID: "missing")]
            try store.save(record)
            try Data(repeating: 0, count: 128).write(to: store.audio(record.id, "1.wav"))
            try Data(repeating: 0, count: 44).write(to: store.audio(record.id, "3.wav"))
        }
        let progress = try store.questionProgress(account: "owner", mode: "job")
        XCTAssertEqual(progress["done"]?.count, 1)
        XCTAssertNil(progress["empty"]); XCTAssertNil(progress["missing"])
        XCTAssertTrue(PracticeAnswerFilter.answered.includes(progress["done"]))
        XCTAssertFalse(PracticeAnswerFilter.unanswered.includes(progress["done"]))
        XCTAssertTrue(PracticeAnswerFilter.unanswered.includes(progress["empty"]))
        XCTAssertFalse(PracticeAnswerFilter.answered.includes(progress["missing"]))
        XCTAssertTrue(PracticeAnswerFilter.all.includes(nil))
        XCTAssertTrue(try store.questionProgress(account: "unknown", mode: "job").isEmpty)
    }
    func testCompletionRefreshesAfterAnswerAndRecordDeletion() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try PracticeStore(root: root)
        var record = PracticeRecord(id: UUID().uuidString, mode: "personality", track: "공채")
        record.accountID = "owner"
        XCTAssertTrue(try store.questionProgress(account: "owner", mode: "personality").isEmpty)
        record.turns = [PracticeTurn(id: 1, question: "경험 질문", audio: "1.wav", questionID: "experience")]
        try store.save(record)
        try Data(repeating: 0, count: 128).write(to: store.audio(record.id, "1.wav"))
        XCTAssertEqual(try store.questionProgress(account: "owner", mode: "personality")["experience"]?.count, 1)
        try store.delete(record.id)
        XCTAssertTrue(try store.questionProgress(account: "owner", mode: "personality").isEmpty)
    }
}
