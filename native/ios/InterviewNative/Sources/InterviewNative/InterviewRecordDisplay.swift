import Foundation

struct InterviewRecordListEntry: Identifiable {
    let id: String
    let createdAt: Date?
    let hasResult: Bool
    let fixedTest: Bool
    let state: String
    var title: String { InterviewRecordDisplay.name(createdAt) }
    var subtitle: String {
        guard hasResult else { return "이 기기에 저장된 영상" }
        let status: String
        switch state { case "completed": status = "면접 완료"; case "interrupted": status = "중간 종료"; case "active", "starting", "closing", "unknown": status = "저장 확인 중"; default: status = "면접 기록" }
        return (fixedTest ? "고정 질문 테스트 · " : "실전 모의면접 · ") + status
    }
}

enum InterviewRecordDisplay {
    static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = iso.date(from: value) { return date }
        iso.formatOptions = [.withInternetDateTime]; return iso.date(from: value)
    }
    static func name(_ date: Date?) -> String {
        guard let date else { return "날짜 확인 필요" }
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian); formatter.timeZone = TimeZone(identifier: "Asia/Seoul")
        formatter.dateFormat = "yyyy.MM.dd HH:mm"; return formatter.string(from: date)
    }
    /// One row per run, including a local video whose server result is no longer on this page.
    static func rows(server: [InterviewJSON], local: [InterviewLocalVideo]) -> [InterviewRecordListEntry] {
        var entries: [String: InterviewRecordListEntry] = [:]
        for video in local { entries[video.id.lowercased()] = InterviewRecordListEntry(id: video.id, createdAt: video.createdAt, hasResult: false, fixedTest: false, state: "") }
        for record in server {
            guard let id = record["id"] as? String, !id.isEmpty else { continue }
            let key = id.lowercased(), fallback = entries[key]?.createdAt
            entries[key] = InterviewRecordListEntry(id: id, createdAt: date(record["created_at"] as? String) ?? fallback, hasResult: true,
                fixedTest: record["test_scenario_id"] as? String == "fixed-voice-v1", state: record["state"] as? String ?? "")
        }
        return entries.values.sorted { a, b in
            let left = a.createdAt ?? .distantPast, right = b.createdAt ?? .distantPast
            return left == right ? a.id < b.id : left > right
        }
    }
}
