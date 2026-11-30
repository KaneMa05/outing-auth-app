import XCTest
@testable import InterviewNative

@MainActor final class NativePracticeExamplesTests: XCTestCase {
    private func fixture(_ mode: String = "job") async throws -> (PracticeModel, PracticeStore, URL) {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("native-examples-" + UUID().uuidString)
        let store = try PracticeStore(root: root), model = PracticeModel()
        model.mode = mode; model.questionTitleLoader = { _, _ in [:] }
        model.makeAccountStore = { _ in store }
        model.sessionLoader = {
            ["ok": true, "accountId": "native-examples-owner", "mode": mode, "track": "공채", "fields": [],
             "questions": [["id": "q-local", "prompt": "기출 원문", "category": mode, "tracks": ["공채"]]]]
        }
        await model.load()
        var turn = PracticeTurn(id: 1, question: "표시용 질문입니까?", audio: "1.wav", questionID: "q-local")
        turn.analysisQuestionPrompt = "기출 원문"
        var record = PracticeRecord(id: UUID().uuidString, mode: mode, track: "공채")
        record.accountID = model.portalAccount; record.completed = true; record.finished = true
        record.questionCount = 1; record.turns = [turn]
        try store.save(record); model.record = record; model.screen = .result
        return (model, store, root)
    }
    private func reply(_ saved: PracticeRecord, state: String = "ready", status: String = "ready") -> [String: Any] {
        ["ok": true, "accountId": saved.accountID!, "runId": saved.id.lowercased(), "mode": saved.mode, "state": state,
         "references": [["number": 1, "questionId": "q-local", "status": status,
                         "referenceAnswer": status == "ready" ? "관리자에 저장된 예시답변" as Any : NSNull()]]]
    }
    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<100 {
            if condition() { return }
            try? await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTFail("Read-only example request did not settle")
    }
    private func clean(_ model: PracticeModel, _ root: URL) {
        model.dispose(); try? FileManager.default.removeItem(at: root)
    }
    func testCompletedBetaResultsReadExamplesWithoutAnalysisAndPreserveOriginals() async throws {
        for mode in ["job", "personality"] {
            let (model, store, root) = try await fixture(mode); defer { clean(model, root) }
            let saved = model.record!
            var requests = 0
            model.cliRequest = { _, _ in XCTFail("Example lookup must not call analysis"); throw InterviewError.invalidResponse }
            model.exampleRequest = { run, questions in
                requests += 1
                XCTAssertEqual(run, saved.id); XCTAssertEqual(questions.count, 1)
                XCTAssertEqual(questions[0]["questionId"] as? String, "q-local")
                XCTAssertEqual(questions[0]["questionPrompt"] as? String, "기출 원문")
                return self.reply(saved)
            }
            XCTAssertTrue(model.feedbackDeferred); XCTAssertFalse(model.analyzesAnswers)
            model.refreshPracticeExamples()
            await waitUntil { model.record?.turns[0].exampleChecked == true }
            let updated = try store.load(saved.id), turn = updated.turns[0]
            XCTAssertEqual(model.exampleAnswer(for: turn), "관리자에 저장된 예시답변")
            XCTAssertEqual(turn.question, saved.turns[0].question)
            XCTAssertEqual(turn.analysisQuestionPrompt, "기출 원문")
            XCTAssertNil(turn.analysisRequestID); XCTAssertNil(turn.analysis)
            XCTAssertEqual(updated.completed, true); XCTAssertEqual(updated.finished, true)
            model.showRecords(); model.showRecord(updated); model.refreshPracticeExamples()
            XCTAssertEqual(model.exampleAnswer(for: model.record!.turns[0]), "관리자에 저장된 예시답변")
            XCTAssertEqual(requests, 1, "Saved examples stay available without another network read")
        }
    }
    func testInterruptedUnfinishedAndForeignRecordsCannotFetchExamples() async throws {
        let (model, _, root) = try await fixture(); defer { clean(model, root) }
        let saved = model.record!; var requests = 0
        model.exampleRequest = { _, _ in requests += 1; return self.reply(saved) }
        var interrupted = saved; interrupted.completed = false; model.record = interrupted; model.refreshPracticeExamples()
        var unfinished = saved; unfinished.finished = false; model.record = unfinished; model.refreshPracticeExamples()
        var foreign = saved; foreign.accountID = "other"; model.record = foreign; model.refreshPracticeExamples()
        try? await Task.sleep(nanoseconds: 40_000_000)
        XCTAssertEqual(requests, 0)
    }
    func testPendingAndFirstSyncFailureRetryAfterArchiveCompletes() async throws {
        for firstState in ["pending", "not_found"] {
            let (model, _, root) = try await fixture(); defer { clean(model, root) }
            let saved = model.record!; var requests = 0
            model.exampleRequest = { _, _ in
                requests += 1
                if requests == 1 {
                    if firstState == "not_found" { throw URLError(.resourceUnavailable) }
                    return self.reply(saved, state: "pending", status: "pending")
                }
                return self.reply(saved)
            }
            model.refreshPracticeExamples(); await waitUntil { requests == 1 && !model.examplesLoading }
            XCTAssertNil(model.record?.turns[0].exampleAnswer)
            model.archive.onSynced?(saved)
            await waitUntil { model.record?.turns[0].exampleChecked == true }
            XCTAssertEqual(requests, 2); XCTAssertTrue(model.exampleNotice.isEmpty)
        }
    }
    func testPendingBatchReleasesEachReadyExampleWithoutWaitingForOtherUploads() async throws {
        let (model, store, root) = try await fixture(); defer { clean(model, root) }
        var saved = model.record!
        var second = PracticeTurn(id: 2, question: "두 번째 표시 질문", audio: "2.wav", questionID: "q-second")
        second.analysisQuestionPrompt = "두 번째 원문"
        saved.turns.append(second); saved.questionCount = 2
        try store.save(saved); model.record = saved
        model.exampleRequest = { _, _ in
            var result = self.reply(saved, state: "pending")
            var rows = result["references"] as! [[String: Any]]
            rows.append(["number": 2, "questionId": "q-second", "status": "pending", "referenceAnswer": NSNull()])
            result["references"] = rows; return result
        }
        model.refreshPracticeExamples(); await waitUntil { !model.examplesLoading }
        let updated = try store.load(saved.id)
        XCTAssertEqual(updated.turns[0].exampleAnswer, "관리자에 저장된 예시답변")
        XCTAssertEqual(updated.turns[0].exampleChecked, true)
        XCTAssertNil(updated.turns[1].exampleAnswer); XCTAssertNotEqual(updated.turns[1].exampleChecked, true)
        XCTAssertFalse(model.exampleNotice.isEmpty)
        XCTAssertTrue(updated.turns.allSatisfy { $0.analysisRequestID == nil && $0.analysis == nil })
    }
    func testUnavailableExampleStaysRetryableInsteadOfBeingRecordedAsMissing() async throws {
        let (model, store, root) = try await fixture(); defer { clean(model, root) }
        let saved = model.record!; var requests = 0
        model.exampleRequest = { _, _ in
            requests += 1
            return requests == 1 ? self.reply(saved, state: "pending", status: "unavailable") : self.reply(saved)
        }
        model.refreshPracticeExamples(); await waitUntil { !model.examplesLoading }
        XCTAssertNil(try store.load(saved.id).turns[0].exampleAnswer)
        XCTAssertNotEqual(try store.load(saved.id).turns[0].exampleChecked, true)
        XCTAssertFalse(model.exampleNotice.isEmpty)
        model.refreshPracticeExamples(); await waitUntil { model.record?.turns[0].exampleAnswer != nil }
        XCTAssertEqual(requests, 2); XCTAssertTrue(model.exampleNotice.isEmpty)
    }
    func testInvalidIdentityIsRejectedAndExistingSavedExamplesRemainOffline() async throws {
        let (model, store, root) = try await fixture(); defer { clean(model, root) }
        let saved = model.record!
        model.exampleRequest = { _, _ in var response = self.reply(saved); response["accountId"] = "other"; return response }
        model.refreshPracticeExamples(); await waitUntil { !model.exampleNotice.isEmpty }
        XCTAssertNil(try store.load(saved.id).turns[0].exampleAnswer)
        var cached = saved; cached.turns[0].exampleAnswer = "기존에 저장한 예시답변"
        try store.save(cached); model.record = cached
        model.exampleRequest = { _, _ in XCTFail("A saved example must remain available offline"); throw URLError(.notConnectedToInternet) }
        model.refreshPracticeExamples()
        XCTAssertEqual(model.exampleAnswer(for: cached.turns[0]), "기존에 저장한 예시답변")
    }
    func testMissingExamplesDoNotStartAnalysisOrInvalidateAnUploadedRecording() async throws {
        let (model, store, root) = try await fixture(); defer { clean(model, root) }
        var saved = model.record!
        saved.adminSyncFingerprint = try await model.archive.payload(saved).fingerprint
        try store.save(saved); model.record = saved
        XCTAssertTrue(model.archive.isSynced(saved))
        model.exampleRequest = { _, _ in self.reply(saved, status: "missing") }
        model.refreshPracticeExamples(); await waitUntil { model.record?.turns[0].exampleChecked == true }
        let updated = try store.load(saved.id)
        XCTAssertNil(model.exampleAnswer(for: updated.turns[0]))
        XCTAssertNil(updated.turns[0].analysisRequestID); XCTAssertTrue(model.archive.isSynced(updated))
    }
}
