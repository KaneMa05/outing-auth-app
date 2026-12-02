import XCTest
@testable import InterviewNative

final class InterviewRecordDisplayTests: XCTestCase {
    func testKoreanDateNamesHandleFractionalSecondsOffsetsAndYearRollover() throws {
        for raw in ["2026-12-02T11:30:00Z", "2026-12-02T11:30:00.123456+00:00", "2026-12-02T20:30:00+09:00"] {
            XCTAssertEqual(InterviewRecordDisplay.name(try XCTUnwrap(InterviewRecordDisplay.date(raw))), "2026.12.02 20:30")
        }
        XCTAssertEqual(InterviewRecordDisplay.name(InterviewRecordDisplay.date("2026-12-31T15:01:00Z")), "2027.01.01 00:01")
        XCTAssertEqual(InterviewRecordDisplay.name(nil), "날짜 확인 필요")
        XCTAssertNil(InterviewRecordDisplay.date("not-a-date"))
    }
    func testServerAndDeviceVideoMergeWithoutDuplicateRowsOrChangingRunIdentity() throws {
        let id = "a1111111-1111-4111-8111-111111111111", other = "b2222222-2222-4222-8222-222222222222"
        let local = [InterviewLocalVideo(id: id, createdAt: try XCTUnwrap(InterviewRecordDisplay.date("2026-12-02T11:31:00Z"))), InterviewLocalVideo(id: other, createdAt: try XCTUnwrap(InterviewRecordDisplay.date("2026-12-01T11:31:00Z")))]
        let rows = InterviewRecordDisplay.rows(server: [["id": id, "created_at": "2026-12-02T11:30:00Z", "state": "completed", "test_scenario_id": "fixed-voice-v1"]], local: local)
        XCTAssertEqual(rows.map(\.id), [id, other]); XCTAssertEqual(rows[0].title, "2026.12.02 20:30")
        XCTAssertTrue(rows[0].hasResult); XCTAssertTrue(rows[0].fixedTest); XCTAssertEqual(rows[0].subtitle, "고정 질문 테스트 · 면접 완료")
        XCTAssertFalse(rows[1].hasResult); XCTAssertEqual(rows[1].subtitle, "이 기기에 저장된 영상")
    }
    func testSortingRetainsUnknownDateRecordsAndUsesLocalDateAsFallback() throws {
        let a = "a1111111-1111-4111-8111-111111111111", b = "b2222222-2222-4222-8222-222222222222", c = "c3333333-3333-4333-8333-333333333333"
        let rows = InterviewRecordDisplay.rows(server: [["id": a, "created_at": "bad", "state": "interrupted"], ["id": c, "created_at": "bad"], ["id": b, "created_at": "2026-12-03T11:00:00Z"], ["created_at": "2026-12-04T11:00:00Z"]], local: [InterviewLocalVideo(id: a, createdAt: try XCTUnwrap(InterviewRecordDisplay.date("2026-12-02T11:30:00Z")))])
        XCTAssertEqual(rows.map(\.id), [b, a, c]); XCTAssertEqual(rows[1].title, "2026.12.02 20:30"); XCTAssertEqual(rows[2].title, "날짜 확인 필요")
    }
}
