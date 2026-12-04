import SwiftUI
import AVFoundation

struct InterviewFeedbackStatus {
    let processing: InterviewJSON?
    var state: String { processing?["state"] as? String ?? "pending" }
    var stage: String { processing?["stage"] as? String ?? "preparing" }
    var hasFeedback: Bool { ((processing?["report"] as? InterviewJSON)?["analysis"] as? InterviewJSON) != nil }
    var hasSavedReport: Bool { processing?["report"] as? InterviewJSON != nil }
    var complete: Bool { state == "completed" && hasFeedback }
    var shouldPoll: Bool { processing == nil || ["queued", "running", "unknown"].contains(state) }
    var needsAttention: Bool { state == "unknown" || !shouldPoll && !complete }
    var retryAvailable: Bool { state == "unknown" && !hasSavedReport && processing?["retryAvailable"] as? Bool == true }
    static func mergingRecord(_ incoming: InterviewJSON, current: InterviewJSON?) -> InterviewJSON {
        guard let current, let incomingID = (incoming["run"] as? InterviewJSON)?["id"] as? String,
              let currentID = (current["run"] as? InterviewJSON)?["id"] as? String, incomingID == currentID,
              let existing = current["processing"] as? InterviewJSON else { return incoming }
        let fresh = incoming["processing"] as? InterviewJSON
        func timestamp(_ processing: InterviewJSON?) -> Date? {
            guard let raw = processing?["updatedAt"] as? String else { return nil }
            let parser = ISO8601DateFormatter(); parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let value = parser.date(from: raw) { return value }
            parser.formatOptions = [.withInternetDateTime]; return parser.date(from: raw)
        }
        let existingTime = timestamp(existing), incomingTime = timestamp(fresh)
        let incomingIsNewer = incomingTime.flatMap { incoming in existingTime.map { incoming > $0 } } ?? false
        let existingIsNewer = existingTime.flatMap { existing in incomingTime.map { existing > $0 } } ?? false
        let wouldDropCompleted = InterviewFeedbackStatus(processing: existing).complete && !InterviewFeedbackStatus(processing: fresh).complete && !incomingIsNewer
        guard fresh == nil || existingIsNewer || wouldDropCompleted else { return incoming }
        var merged = incoming; merged["processing"] = existing; return merged
    }
    func title(monitoring: Bool) -> String {
        if state == "unknown" {
            if retryAvailable { return "피드백을 완료하지 못했어요" }
            return hasSavedReport ? "남은 피드백 준비가 지연되고 있어요" : "피드백 준비가 지연되고 있어요"
        }
        if needsAttention { return "피드백을 아직 불러오지 못했어요" }
        switch stage {
        case "analyzing": return "답변의 흐름을 살펴보고 있어요"
        case "transcribing": return "직무 답변의 녹음을 확인하고 있어요"
        case "grading": return "직무 답변의 내용을 검토하고 있어요"
        case "saving": return "피드백을 정리하고 있어요"
        default: return "피드백을 준비하고 있어요"
        }
    }
    func detail(monitoring: Bool) -> String {
        if state == "unknown" {
            if retryAvailable { return "저장된 녹음과 답변으로 피드백을 다시 만들 수 있어요." }
            if hasSavedReport { return monitoring ? "먼저 준비된 피드백을 확인할 수 있어요. 나머지 결과의 완료 상태를 자동으로 확인하고 있습니다." : "먼저 준비된 피드백을 확인할 수 있어요. 나머지 결과는 ‘결과 다시 확인’을 눌러 확인해주세요." }
            return monitoring ? "완료 상태를 자동으로 확인하고 있어요. 녹음과 자막은 먼저 확인할 수 있습니다." : "결과가 아직 준비되지 않았어요. 잠시 후 ‘결과 다시 확인’을 눌러주세요."
        }
        if needsAttention { return "피드백을 표시할 수 없습니다. 저장된 녹음과 자막은 확인할 수 있어요." }
        if !monitoring { return hasFeedback ? "나머지 피드백은 잠시 후 ‘결과 다시 확인’을 눌러 확인해주세요." : "결과가 아직 준비되지 않았어요. 잠시 후 ‘결과 다시 확인’을 눌러주세요." }
        return hasFeedback ? "먼저 준비된 피드백을 확인할 수 있어요. 나머지 결과도 완료되면 자동으로 표시됩니다." : "완료되면 이 화면에 자동으로 표시됩니다. 녹음과 자막은 먼저 확인할 수 있어요."
    }
}

@MainActor final class InterviewModel: ObservableObject {
    enum Screen: Hashable { case auth, prep, connecting, live, closing, result, records, error }
    @Published var localVideos: [InterviewLocalVideo] = []
    @Published var videoNotice = ""
    @Published var videoSavingID: String?
    @Published var localVideoPlayer: AVPlayer?
    private var videoStore: InterviewVideoStore?
    private var captureVideoID: String?
    private var videoStartedAt: Double?
    private var videoJobs = Set<String>()
    var localVideoRecordID: String { runID }
    func refreshLocalVideos() { localVideos = videoStore?.list() ?? [] }
    func localVideo(_ id: String) -> InterviewLocalVideo? { localVideos.first { $0.id == id.lowercased() } }
    func hasLocalVideo(_ id: String) -> Bool { videoStore?.playable(id) != nil }
    func hasOriginalVideo(_ id: String) -> Bool { videoStore?.original(id) != nil }
    func playLocalVideo(_ id: String, original: Bool = false) {
        guard let url = original ? videoStore?.original(id) : videoStore?.playable(id) else { videoNotice = "이 기기에 저장된 영상을 찾지 못했습니다."; return }
        stopPlayback()
        do { try PracticeAudioRouting.configurePlayback(); localVideoPlayer = AVPlayer(url: url); localVideoPlayer?.play() }
        catch { videoNotice = "영상을 재생하지 못했습니다. 다시 눌러주세요." }
    }
    func closeLocalVideo() { localVideoPlayer?.pause(); localVideoPlayer = nil }
    func deleteLocalVideo(_ id: String) {
        guard !videoJobs.contains(id), captureVideoID != id else { return }
        closeLocalVideo()
        do { try videoStore?.delete(id); refreshLocalVideos(); videoNotice = "기기에 저장된 영상만 삭제했습니다." }
        catch { videoNotice = "영상을 삭제하지 못했습니다." }
    }
    func finishLocalVideo(_ id: String) async {
        guard !disposed, videoJobs.isEmpty, let store = videoStore,
              let item = try? store.load(id), item.state == "awaitingAudio" else { return }
        videoJobs.insert(id); videoSavingID = id
        defer { videoJobs.remove(id); if videoSavingID == id { videoSavingID = nil }; refreshLocalVideos() }
        videoNotice = "본인 답변 음성을 영상에 저장하고 있어요."
        do {
            guard item.audioOffset != nil else { videoNotice = "영상의 음성 동기화를 확인하지 못했습니다. 녹화 원본과 본인 녹음 기록을 따로 확인해주세요."; return }
            let audio = try store.file(id, "input.wav")
            if !FileManager.default.fileExists(atPath: audio.path) {
                var signedInput: URL?
                for attempt in 0..<8 {
                    guard !disposed, !Task.isCancelled else { throw CancellationError() }
                    let data = try await api.command("get", ["runId": id])
                    if let files = data["recordings"] as? [String: String], let raw = files["input"], let url = URL(string: raw), InterviewVideoStore.acceptsAudioURL(url, run: id) { signedInput = url; break }
                    if attempt < 7 { try await Task.sleep(nanoseconds: 2_000_000_000) }
                }
                guard !disposed, let url = signedInput else { throw InterviewVideoError.audioPending }
                let (temporary, response) = try await api.session.download(from: url)
                defer { try? FileManager.default.removeItem(at: temporary) }
                guard !disposed, let http = response as? HTTPURLResponse, http.statusCode == 200,
                      let size = try FileManager.default.attributesOfItem(atPath: temporary.path)[.size] as? NSNumber,
                      size.int64Value > 44, size.int64Value <= 60_480_044 else { throw InterviewVideoError.audioPending }
                // Download only the already-authorized input track. Never fetch/mix the AI output track.
                try FileManager.default.moveItem(at: temporary, to: audio)
                try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: audio.path)
            }
            try await store.combine(id)
            if !disposed { videoNotice = "면접 영상과 본인 답변 음성을 이 기기에 저장했습니다." }
        } catch { if !disposed { videoNotice = "영상은 보관 중입니다. 답변 녹음 저장이 끝나면 ‘영상 저장 다시 시도’를 눌러주세요." } }
    }
    private func prepareLocalVideo(_ id: String, completion: @escaping (Bool) -> Void) {
        guard let store = videoStore else { completion(false); return }
        do {
            let url = try store.prepare(id); captureVideoID = id; videoStartedAt = nil
            media.startInterviewVideo(url: url, started: { [weak self] ok, began in
                if ok { self?.videoStartedAt = began }
                completion(ok)
            }, finished: { [weak self, store] ok in
                // Saving the raw movie also works if its view was already dismissed.
                guard (try? store.load(id)) != nil else { self?.captureVideoID = nil; return }
                do { try store.captured(id, success: ok) } catch { self?.videoNotice = "영상 저장을 완료하지 못했습니다." }
                guard let self else { return }; self.captureVideoID = nil; self.refreshLocalVideos()
                if self.screen == .live || self.screen == .connecting { self.videoNotice = "영상 녹화가 종료되어 면접을 마무리합니다."; self.stop() }
                Task { @MainActor [weak self] in await self?.finishLocalVideo(id) }
            })
        } catch { videoNotice = "영상 저장 공간이 부족하거나 녹화를 준비하지 못했습니다. 지난 영상을 확인해주세요."; completion(false) }
    }
    @Published var screen: Screen = .auth
    @Published var ready = false
    @Published var checkingReady = false
    @Published var muted = false
    @Published var answering = false
    @Published var question = ""
    @Published var transcript = ""
    @Published var spoken = ""
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    @Published var notice = "면접 준비 화면을 불러오고 있습니다."
    #else
    @Published var notice = "앱 연결을 확인하고 있습니다."
    #endif
    @Published var questionNumber = 0
    @Published var sessionSeconds = 720
    @Published var interviewerSpeaking = false
    @Published private(set) var firstQuestionReceived = false
    @Published private(set) var startupFailureNotice: String?
    @Published private(set) var deliveryFailureNotice: String?
    @Published var focused12 = false
    @Published private(set) var answerPhase = "listening"
    @Published private(set) var answerSilenceRemaining: Int?
    @Published private(set) var answerSilenceTotal = 2
    var awaitingNextQuestion: Bool { ["processing", "recognizing"].contains(answerPhase) }
    func applyAnswerState(_ event: InterviewJSON) {
        guard screen == .live, !interviewerSpeaking, !muted else { resetAnswerState(); return }
        let phase = event["phase"] as? String ?? "listening"
        guard ["listening", "speaking", "countdown", "processing", "recognizing", "continue", "retry"].contains(phase) else { resetAnswerState(); return }
        let newCountdown = answerPhase != "countdown"
        answerPhase = phase
        answerSilenceRemaining = phase == "countdown" ? (event["remainingSeconds"] as? Int).flatMap { (1...4).contains($0) ? $0 : nil } : nil
        if let remaining = answerSilenceRemaining { answerSilenceTotal = newCountdown ? max(2, remaining) : max(answerSilenceTotal, remaining) }
        else { answerSilenceTotal = 2 }
    }
    private func resetAnswerState() { answerPhase = "listening"; answerSilenceRemaining = nil; answerSilenceTotal = 2 }
    @Published var totalLimit = 10
    @Published var remainingTotal: Int?
    @Published var usedTotal = 0
    @Published var mixed15 = false
    @Published private(set) var completesAfterQuestions = false
    @Published private(set) var fixedTestAvailable = false
    @Published var aiDataConsent = false { didSet { api.aiDataConsent = aiDataConsent } }
    var dataSharingReady: Bool {
        #if INTERVIEW_PRODUCTION
        return aiDataConsent || demo
        #else
        return true
        #endif
    }
    @Published private(set) var fixedTestSelected = false
    @Published private(set) var fixedTestStep = ""
    @Published private(set) var fixedTestCycle = 0
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    @Published private(set) var preparationSkippedForTesting = false
    private var preparationSkippedRunIDs = Set<String>()
    var preparationSkipAvailable: Bool {
        !disposed && screen == .prep && ready && !checkingReady && fixedTestAvailable && !active
    }
    // Only the server-issued fixed-test capability authorizes this explicit QA
    // entry. Selecting it never selects fixed questions or changes the quota.
    func startSkippingPreparationForTesting() {
        guard preparationSkipAvailable else { return }
        startInterview(skippingPreparation: true)
    }
    #endif
    var requestMicrophonePermission: (@escaping (Bool) -> Void) -> Void = {
        AVAudioSession.sharedInstance().requestRecordPermission($0)
    }
    func selectFixedTest(_ selected: Bool) {
        guard screen == .prep, !checkingReady, environmentCheck.countdown == nil, !selected || fixedTestAvailable else { return }
        guard selected != fixedTestSelected else { return }
        fixedTestSelected = selected; api.fixedVoiceTest = selected
        fixedTestStep = ""; fixedTestCycle = 0; ready = false
        environmentCheck.begin(media: media)
        Task { await checkReady() }
    }
    @Published var mainIndex = 1
    @Published var followupIndex = 0
    @Published var supplementIndex = 0
    @Published var questionCategory = ""
    func applyLiveMetadata(_ event: InterviewJSON, reset: Bool = false) {
        if let format = event["format"] as? InterviewJSON {
            focused12 = InterviewSessionPolicy.focused(format)
            mixed15 = InterviewSessionPolicy.mixed(format)
            completesAfterQuestions = (focused12 || mixed15) && InterviewSessionPolicy.completesAfterQuestions(format)
            sessionSeconds = focused12 ? 900 : mixed15 ? 1200 : 600
        } else if reset { focused12 = false; mixed15 = false; completesAfterQuestions = false; sessionSeconds = 600 }
        if let progress = event["progress"] as? InterviewJSON {
            mainIndex = min(5, max(1, progress["mainIndex"] as? Int ?? 1))
            followupIndex = min(2, max(0, progress["followupIndex"] as? Int ?? 0))
            supplementIndex = min(241, max(0, progress["supplementIndex"] as? Int ?? 0))
            questionCategory = progress["category"] as? String ?? ""
            fixedTestStep = progress["testStepId"] as? String ?? ""
            fixedTestCycle = progress["testCycle"] as? Int ?? 0
        }
    }
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    @Published var verificationAudioOutput = ""
    @Published var unlimited = false
    @Published var dailyLimit: Int?
    @Published var usedToday: Int?
    @Published var remainingToday: Int?
    private func refreshVerificationAudioOutput() {
        guard ProcessInfo.processInfo.environment["INTERVIEW_LIVE_VERIFICATION_CODE"] != nil else { return }
        verificationAudioOutput = AVAudioSession.sharedInstance().currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ",")
    }
    #endif
    @Published var record: InterviewJSON?
    @Published var records: [InterviewJSON] = []
    @Published var hasMore = false
    @Published var page = 0
    @Published var recordsLoading = false
    @Published var analysisLoading = false
    @Published private(set) var feedbackMonitoring = false
    @Published private(set) var feedbackRefreshing = false
    @Published private(set) var feedbackRetrying = false
    @Published private(set) var feedbackStatusNotice: String?
    var feedbackCommand: ((String, InterviewJSON) async throws -> InterviewJSON)?
    var feedbackMonitorKey: String { screen == .result ? "result:" + runID : "inactive" }
    let media = InterviewMedia()
    let environmentCheck = InterviewEnvironmentCheck()
    let api = InterviewAPI()
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    let interviewerID: String = {
        let approved = ["interviewer-woman", "interviewer-man-1"]
        let chosen = ProcessInfo.processInfo.environment["INTERVIEW_VERIFICATION_AVATAR"] ?? ""
        return approved.contains(chosen) ? chosen : approved.randomElement()!
    }()
    #endif
    let demo: Bool
    var startedAt = Date()
    private var call: InterviewCall?
    private var runID = "", code: String
    private var loaded = false, disposed = false
    private var requestGeneration = 0
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    let answerPlayback = RemoteAnswerPlayback()
    #endif
    private var playback: AVPlayer?
    private var demoTurns: [InterviewJSON] = []
    private let samples = ["협업 중 의견 차이를 해결한 경험을 말씀해주세요.", "그 과정에서 본인이 직접 맡은 역할은 무엇이었나요?", "그 경험에서 배운 점을 말씀해주세요."]
    var active: Bool { [.connecting, .live, .closing].contains(screen) }
    init(code: String, demo: Bool) {
        self.code = code
        #if INTERVIEW_PRODUCTION
        self.demo = false
        #elseif DEBUG || INTERVIEW_TEST_APP
        self.demo = demo
        #else
        self.demo = false
        #endif
    }
    func load(recordsOnly: Bool = false) async {
        guard !loaded else { return }; loaded = true
        if demo {
            if recordsOnly { await loadRecords(); return }
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            unlimited = false; remainingTotal = 10
            if ProcessInfo.processInfo.arguments.contains("--interview-first-question-failure-fixture") {
                applyCallReady(id: "synthetic-start", question: "첫 질문")
                handleCallEnd(id: "synthetic-start", failed: true, error: InterviewError.server("first_question_unavailable")); return
            }
            if ProcessInfo.processInfo.arguments.contains("--interview-fixed-test-layout-fixture") { fixedTestAvailable = true }
            #endif
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            if ProcessInfo.processInfo.arguments.contains("--interview-video-pending-fixture") || ProcessInfo.processInfo.arguments.contains("--interview-records-list-fixture") {
                let id = "a1111111-1111-4111-8111-111111111111"
                do {
                    let base = FileManager.default.temporaryDirectory.appendingPathComponent("video-ui-" + UUID().uuidString)
                    let store = try InterviewVideoStore(account: "synthetic-video-ui", base: base)
                    let raw = try store.prepare(id); try Data("incomplete-camera-fixture".utf8).write(to: raw)
                    try store.setOffset(id, seconds: 0); try store.captured(id, success: true)
                    videoStore = store; refreshLocalVideos(); runID = id
                    record = InterviewFeedbackFixture.record()
                    if ProcessInfo.processInfo.arguments.contains("--interview-records-list-fixture") {
                        records = [["id": id, "created_at": "2026-12-02T11:30:00.123456+00:00", "state": "completed", "test_scenario_id": "fixed-voice-v1"],
                            ["id": "b2222222-2222-4222-8222-222222222222", "created_at": "2026-12-01T09:05:00Z", "state": "interrupted"]]
                        screen = .records; notice = ""
                    } else { screen = .result }; return
                } catch { notice = "화면 테스트 영상을 준비하지 못했습니다." }
            }
            if ProcessInfo.processInfo.arguments.contains("--interview-delivery-error-fixture") {
                applyCallReady(id: "demo-result", question: "질문")
                applyCallEvent(["type": "interview.voice", "speaking": true])
                applyCallEvent(["type": "interview.delivery_error", "code": InterviewQuestionDeliveryFailure.code])
                handleCallEnd(id: "demo-result", failed: true, error: InterviewError.server(InterviewQuestionDeliveryFailure.code))
                record = InterviewFeedbackFixture.record(); return
            }
            if ProcessInfo.processInfo.arguments.contains("--interview-feedback-layout-fixture") {
                record = ProcessInfo.processInfo.arguments.contains("--interview-feedback-acronym-fixture") ? InterviewFeedbackFixture.acronymRecord() : InterviewFeedbackFixture.record()
                let progressFixture = ProcessInfo.processInfo.arguments.contains("--interview-feedback-progress-fixture")
                let unknownFixture = ProcessInfo.processInfo.arguments.contains("--interview-feedback-unknown-fixture")
                if progressFixture || unknownFixture {
                    runID = "demo-result"
                    let completed = record?["processing"] as? InterviewJSON ?? [:]
                    var report = completed["report"] as? InterviewJSON ?? [:]; report.removeValue(forKey: "jobFeedback")
                    let retryFixture = ProcessInfo.processInfo.arguments.contains("--interview-feedback-retry-fixture")
                    let pending: InterviewJSON = unknownFixture ? ["state": "unknown", "stage": "attention", "retryAvailable": retryFixture, "retryCount": 0] : ["state": "running", "stage": "grading", "report": report]
                    record?["processing"] = pending
                    feedbackCommand = { [weak self] action, _ in
                        if retryFixture, action == "analysis_retry" {
                            var recovered = completed, report = completed["report"] as? InterviewJSON ?? [:], analysis = report["analysis"] as? InterviewJSON ?? [:]
                            analysis["summary"] = "저장된 답변으로 피드백을 다시 만들었습니다."
                            report["analysis"] = analysis; recovered["report"] = report
                            return ["processing": recovered]
                        }
                        guard action == "analysis_get" else { throw InterviewError.invalidResponse }
                        return ["processing": unknownFixture && self?.feedbackRefreshing == true ? completed : pending]
                    }
                }
                screen = .result; return
            }
            #endif
            if ProcessInfo.processInfo.arguments.contains("--interview-connecting-layout-fixture") { screen = .connecting; return }
            if ProcessInfo.processInfo.arguments.contains("--interview-live-layout-fixture") {
                ready = true; beginCall(); question = "화면에 표시되면 안 되는 질문"; transcript = "화면에 표시되면 안 되는 답변 자막"; spoken = "화면에 표시되면 안 되는 면접관 자막"
                if ProcessInfo.processInfo.arguments.contains("--interview-live-countdown-fixture") { applyAnswerState(["phase": "countdown", "remainingSeconds": 2]) }; return
            }
            screen = .prep; ready = true; notice = "무료 화면 테스트입니다. AI 음성과 실제 답변 인식은 사용하지 않습니다."; return
        }
        do {
            try await api.exchange(code); code = ""; guard !disposed else { return }
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            videoStore = try? InterviewVideoStore(account: api.accountID); refreshLocalVideos()
            #endif
            if recordsOnly { await loadRecords(); return }; screen = .prep; await checkReady()
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            // A read-only developer launch can leave the saved result visible after XCTest exits.
            if ProcessInfo.processInfo.environment["INTERVIEW_LIVE_VERIFICATION_CODE"] != nil,
               let savedID = ProcessInfo.processInfo.environment["INTERVIEW_VERIFICATION_RESULT"], UUID(uuidString: savedID) != nil {
                await loadRecord(savedID)
            }
            #endif
        }
        catch { code = ""; guard !disposed else { return }; screen = .error; notice = "앱 연결이 만료되었습니다. 학생앱의 모의면접 메뉴에서 다시 열어주세요." }
    }
    func checkReady() async {
        guard !checkingReady else { return }
        stopPlayback(); screen = .prep
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if preparationSkippedForTesting { videoNotice = "" }
        preparationSkippedForTesting = false
        #endif
        if demo {
            ready = true
            if fixedTestSelected { focused12 = false; mixed15 = true; sessionSeconds = 1200 }
            else { mixed15 = false }
            return
        }
        checkingReady = true; ready = false; notice = "면접 연결을 확인하고 있어요. 환경 점검을 먼저 진행해주세요."
        defer { checkingReady = false }
        do { let result = try await api.command("ready"); guard !disposed, screen == .prep else { return }
            applyReadiness(result)
        } catch { if !disposed { notice = InterviewPreparationStatus.message(for: InterviewStartFailure.code(error) ?? "connection") } }
    }
    func applyReadiness(_ result: InterviewJSON) {
        applyLiveMetadata(result, reset: true)
        #if INTERVIEW_PRODUCTION
        fixedTestAvailable = false
        #else
        fixedTestAvailable = (result["availableTestScenarios"] as? [InterviewJSON] ?? []).contains { InterviewSessionPolicy.fixedScenarioAvailable($0) }
        #endif
        ready = result["ready"] as? Bool == true
        if fixedTestSelected {
            let scenario = result["testScenario"] as? InterviewJSON
            if scenario?["id"] as? String != "fixed-voice-v1" || !mixed15 {
                ready = false; notice = "고정 테스트 연결을 확인하지 못했습니다. 랜덤 면접으로 자동 전환하지 않습니다."; return
            }
        }
        totalLimit = result["totalLimit"] as? Int ?? 10
        remainingTotal = result["remainingTotal"] as? Int
        usedTotal = result["usedTotal"] as? Int ?? 0
        if ready && (totalLimit != 10 || remainingTotal == nil) { ready = false; notice = "이용 가능한 횟수를 확인하지 못했습니다. 다시 확인을 눌러주세요."; return }
        notice = ready ? "스피커, 마이크, 카메라를 차례로 확인해주세요." : InterviewPreparationStatus.message(for: result["reason"] as? String)
    }

    func start() {
        startInterview(skippingPreparation: false)
    }
    private func startInterview(skippingPreparation: Bool) {
        guard !disposed, ready, screen == .prep else { return }
        guard dataSharingReady else { notice = "답변 음성·자막의 AI 분석 동의를 확인해주세요."; return }
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if skippingPreparation { guard preparationSkipAvailable else { return } }
        else { guard environmentCheck.ready else { return } }
        #else
        guard !skippingPreparation, environmentCheck.ready else { return }
        #endif
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if !demo && !skippingPreparation {
            do { guard let videoStore else { throw InterviewVideoError.unavailable }; try videoStore.preflight() }
            catch { videoNotice = "영상 저장 공간이 부족합니다. 지난 영상을 삭제한 뒤 다시 시작해주세요."; return }
        }
        if preparationSkippedForTesting { videoNotice = "" }
        preparationSkippedForTesting = skippingPreparation
        if skippingPreparation {
            videoNotice = "환경점검을 생략한 음성 테스트입니다. 카메라 영상은 저장하지 않습니다."
            media.stopCamera()
        }
        #endif
        environmentCheck.end()
        media.stopMic(); stopPlayback()
        screen = .connecting; notice = "마이크와 AI 면접관을 연결하고 있습니다."
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if demo && ProcessInfo.processInfo.arguments.contains("--interview-start-failure-fixture") {
            handleCallEnd(id: "", failed: true, error: InterviewError.server("queue_full")); return
        }
        #endif
        if demo { beginCall(skippingPreparation: skippingPreparation); return }
        requestMicrophonePermission { [weak self] allowed in DispatchQueue.main.async {
            guard let self, !self.disposed, self.screen == .connecting else { return }
            if allowed { self.beginCall(skippingPreparation: skippingPreparation) }
            else {
                #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
                self.preparationSkippedForTesting = false
                self.videoNotice = skippingPreparation ? "설정에서 마이크 권한을 허용한 뒤 음성 테스트를 시작해주세요." : ""
                #endif
                self.screen = .prep; self.notice = "설정에서 마이크 권한을 허용해주세요."
            }
        }}
    }
    private func beginCall(skippingPreparation: Bool = false) {
        runID = ""; resetAnswerState()
        firstQuestionReceived = false; interviewerSpeaking = false; startupFailureNotice = nil; deliveryFailureNotice = nil
        mainIndex = 1; followupIndex = 0; supplementIndex = 0; questionCategory = "personality"
        questionNumber = 1; transcript = ""; spoken = ""; muted = false; answering = false; record = nil
        UIApplication.shared.isIdleTimerDisabled = true
        if demo { demoTurns = []; question = samples[0]; runID = "demo"; startedAt = Date(); firstQuestionReceived = true; screen = .live; notice = "가상 질문입니다. 답변 완료를 누르면 다음 질문으로 이동합니다."; return }
        let session = InterviewCall(api: api); call = session
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        session.interviewer = interviewerID
        session.prepareRecording = { [weak self] id, completion in
            guard let self, !self.disposed else { completion(false); return }
            if skippingPreparation { completion(true); return }
            self.prepareLocalVideo(id, completion: completion)
        }
        session.onRecordingClock = { [weak self] clock, sent, received in
            guard let self, let id = self.captureVideoID, let start = self.videoStartedAt,
                  clock["sampleRate"] as? Int == 24000, clock["bytesPerSample"] as? Int == 2, let bytes = clock["inputBytes"] as? Int else { return }
            do { let offset = try InterviewVideoStore.offset(inputBytes: bytes, sentAt: sent, receivedAt: received, videoStartedAt: start, processingMilliseconds: clock["processingMilliseconds"] as? Double ?? 0); try self.videoStore?.setOffset(id, seconds: offset) }
            catch { self.videoNotice = "영상과 답변 음성의 시간을 확인하지 못했습니다. 녹음 기록도 함께 확인해주세요." }
        }
        #endif
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        session.canBegin = { [weak self] in
            guard let self, !self.disposed else { return false }
            return skippingPreparation || self.media.cameraReady
        }
        #else
        session.canBegin = { [weak self] in self?.media.cameraReady == true }
        #endif
        session.onReady = { [weak self] id, question in
            self?.applyCallReady(id: id, question: question)
        }
        session.onEvent = { [weak self] event in
            self?.applyCallEvent(event)
        }
        session.onEnd = { [weak self, weak session] id, failed in
            self?.handleCallEnd(id: id, failed: failed, error: session?.failure)
        }
        session.start()
    }
    func applyCallReady(id: String, question: String) {
        guard !disposed else { return }
        runID = id; self.question = question; startedAt = Date(); firstQuestionReceived = false; interviewerSpeaking = false; deliveryFailureNotice = nil; screen = .connecting
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if preparationSkippedForTesting { preparationSkippedRunIDs.insert(id) }
        #endif
        notice = "첫 질문을 준비하고 있습니다."
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        refreshVerificationAudioOutput()
        #endif
    }
    func applyCallEvent(_ event: InterviewJSON) {
            guard !disposed, [.connecting, .live, .closing].contains(screen) else { return }
            let type = event["type"] as? String
            if type == "interview.delivery_error" {
                deliveryFailureNotice = InterviewQuestionDeliveryFailure.message
                notice = InterviewQuestionDeliveryFailure.message
                resetAnswerState(); interviewerSpeaking = false; screen = .closing; return
            }
            let hasQuestionAudio = type == "interview.voice" && event["speaking"] as? Bool == true
            let hasLegacyQuestion = !focused12 && !fixedTestSelected && type == "session.output_transcript.delta" && !(event["delta"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            if screen == .connecting && (hasQuestionAudio || hasLegacyQuestion) {
                firstQuestionReceived = true; screen = .live; notice = "AI 면접관의 질문을 듣고 답해주세요."
            }
            if type == "interview.quota" { self.remainingTotal = event["remainingTotal"] as? Int; self.usedTotal = event["usedTotal"] as? Int ?? self.usedTotal }
            if type == "interview.answer_state" { self.applyAnswerState(event) }
            if type == "interview.voice" { self.interviewerSpeaking = event["speaking"] as? Bool == true; if self.interviewerSpeaking { self.resetAnswerState() } }
            if type == "interview.closing" { self.resetAnswerState(); self.screen = .closing; self.interviewerSpeaking = true }
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            self.refreshVerificationAudioOutput()
            #endif
            if type == "interview.question" { self.resetAnswerState(); self.applyLiveMetadata(event) }
            if type == "interview.question", let question = event["question"] as? String, question != self.question {
                self.question = question; self.questionNumber += 1; self.transcript = ""; self.spoken = ""
            }
            if type == "session.input_transcript.delta" { self.transcript = String((self.transcript + (event["delta"] as? String ?? "")).suffix(4000)) }
            if type == "session.output_transcript.delta" { self.spoken = String((self.spoken + (event["delta"] as? String ?? "")).suffix(2000)) }
    }
    func handleCallEnd(id: String, failed: Bool, error: Error?) {
        let hadStarted = !id.isEmpty && runID == id && firstQuestionReceived
        let errorCode = InterviewStartFailure.code(error) ?? (!hadStarted ? "first_question_unavailable" : nil)
        if errorCode == InterviewQuestionDeliveryFailure.code { deliveryFailureNotice = InterviewQuestionDeliveryFailure.message }
        call = nil; media.stop(); UIApplication.shared.isIdleTimerDisabled = false
        if disposed { api.clear(); return }
        if !hadStarted {
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            if let id = captureVideoID { try? videoStore?.delete(id); captureVideoID = nil }
            if errorCode == "daily_limit" {
                dailyLimit = dailyLimit ?? 3; usedToday = max(usedToday ?? 0, dailyLimit ?? 3); remainingToday = 0
            }
            #endif
            runID = ""; record = nil; questionNumber = 0; answering = false
            screen = .prep; ready = !["attempt_limit", "interview_budget_limit", "interview_budget_unavailable", "daily_limit", "admission_busy", "unauthorized", "session_expired"].contains(errorCode ?? "")
            notice = deliveryFailureNotice ?? InterviewStartFailure.message(errorCode)
            startupFailureNotice = notice
            if !demo { environmentCheck.begin(media: media) }
            return
        }
        runID = id; screen = .result; answering = false
        notice = deliveryFailureNotice != nil ? "" : failed ? "연결이 종료되었습니다. 기록 저장 상태를 다시 확인해주세요." : "면접이 종료되었습니다. 기록을 확인해주세요."
        if !id.isEmpty { Task { @MainActor in await loadRecord(id) } }
    }
    func answer() {
        guard screen == .live, !answering, !muted else { return }; resetAnswerState(); answering = true
        if demo {
            demoTurns.append(["kind": questionNumber == 2 ? "followup" : "initial", "question": question,
                              "answer": "화면 확인용 가상 답변입니다. 의견을 듣고 역할을 조정했습니다.", "complete": true])
            if questionNumber == samples.count { stop(); return }
            question = samples[questionNumber]; questionNumber += 1; spoken = question; transcript = ""; answering = false; return
        }
        call?.answer { [weak self] result in
            guard let self, !self.disposed, self.screen == .live else { return }; self.answering = false
            switch result {
            case .failure: self.notice = "답변 처리 상태를 확인하지 못했습니다. 종료 후 기록을 확인해주세요."
            case .success(let data): self.notice = data["waiting"] as? Bool == true ? "아직 인식한 답변이 없습니다. 마이크를 확인해주세요." : "다음 질문을 듣고 답해주세요."
            }
        }
    }
    func mute() { muted.toggle(); resetAnswerState(); call?.mute(muted) }
    func stop() {
        guard active, screen != .closing else { return }
        media.stop(); screen = .closing; notice = "마이크를 끄고 면접 기록을 저장하고 있습니다."
        if demo {
            record = ["run": ["turns": demoTurns, "state": "completed", "retain_until": "테스트 데이터 · 앱 종료 시 초기화"]]
            screen = .result; answering = false; UIApplication.shared.isIdleTimerDisabled = false
        } else if let call { call.stop() }
        else { screen = .prep; UIApplication.shared.isIdleTimerDisabled = false }
    }
    func loadRecord(_ id: String? = nil) async {
        stopPlayback()
        if let id, id != runID { record = nil; feedbackStatusNotice = nil; runID = id }
        let requestedID = runID
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        preparationSkippedForTesting = preparationSkippedRunIDs.contains(requestedID)
        #endif
        screen = .result
        if demo { return }
        do { let data = try await api.command("get", ["runId": requestedID]); guard !disposed, screen == .result, runID == requestedID else { return }; record = InterviewFeedbackStatus.mergingRecord(data, current: record); refreshLocalVideos(); await finishLocalVideo(requestedID) }
        catch { if !disposed { notice = "기록을 불러오지 못했습니다. 다시 확인해주세요." } }
    }
    func loadRecords(page: Int = 0) async {
        media.stop(); stopPlayback(); screen = .records; notice = ""; self.page = page; records = []; hasMore = false
        guard !demo else { notice = "무료 테스트 기록은 결과 화면에서만 확인할 수 있습니다."; return }
        requestGeneration += 1; let generation = requestGeneration; recordsLoading = true
        defer { if requestGeneration == generation { recordsLoading = false } }
        do { let data = try await api.command("list", ["page": page]); guard !disposed, screen == .records, generation == requestGeneration else { return }
            records = data["runs"] as? [InterviewJSON] ?? []; hasMore = data["hasMore"] as? Bool == true
        } catch { if !disposed { notice = "기록을 불러오지 못했습니다." } }
    }
    private var feedbackMonitorGeneration = 0
    private var automaticFeedbackRequests = Set<String>()
    private var feedbackRetryIntentRunID: String?
    private var feedbackRetryAttempts: [String: (key: String, count: Int?)] = [:]
    private func feedbackRequest(_ action: String, runID: String, requestKey: String? = nil) async throws -> InterviewJSON {
        var fields: InterviewJSON = ["runId": runID]
        if let requestKey { fields["requestKey"] = requestKey }
        if let feedbackCommand { return try await feedbackCommand(action, fields) }
        return try await api.command(action, fields)
    }
    private func currentFeedbackMonitor(_ generation: Int, runID: String) -> Bool {
        !Task.isCancelled && !disposed && screen == .result && self.runID == runID && feedbackMonitorGeneration == generation
    }
    func monitorFeedback(attempts: Int = 120, pause: () async throws -> Void = { try await Task.sleep(nanoseconds: 3_000_000_000) }) async {
        guard !demo || feedbackCommand != nil, !disposed, screen == .result, !runID.isEmpty else { return }
        feedbackMonitorGeneration += 1
        let generation = feedbackMonitorGeneration, requestedID = runID
        feedbackMonitoring = true; feedbackStatusNotice = nil
        defer { if generation == feedbackMonitorGeneration { feedbackMonitoring = false } }
        for _ in 0..<attempts {
            guard currentFeedbackMonitor(generation, runID: requestedID) else { return }
            if let record {
                guard record["analysisEnabled"] as? Bool == true else { return }
                let processing = record["processing"] as? InterviewJSON
                guard InterviewFeedbackStatus(processing: processing).shouldPoll else { return }
                if processing == nil, !analysisLoading, !automaticFeedbackRequests.contains(requestedID) {
                    automaticFeedbackRequests.insert(requestedID); await requestAnalysis()
                }
                guard currentFeedbackMonitor(generation, runID: requestedID) else { return }
                do {
                    let fresh = try await feedbackRequest("analysis_get", runID: requestedID)
                    guard currentFeedbackMonitor(generation, runID: requestedID) else { return }
                    self.record?["processing"] = fresh["processing"]
                    if fresh["processing"] as? InterviewJSON != nil { feedbackStatusNotice = nil }
                    if !InterviewFeedbackStatus(processing: fresh["processing"] as? InterviewJSON).shouldPoll { return }
                } catch {
                    guard currentFeedbackMonitor(generation, runID: requestedID) else { return }
                    feedbackStatusNotice = "연결이 원활하지 않아 피드백 상태를 다시 확인하고 있어요."
                }
            }
            do { try await pause() } catch { return }
        }
        if currentFeedbackMonitor(generation, runID: requestedID) {
            feedbackStatusNotice = "피드백 준비가 지연되고 있어요. 잠시 후 ‘결과 다시 확인’을 눌러주세요."
        }
    }
    func refreshFeedbackStatus() async {
        guard !demo || feedbackCommand != nil, !disposed, screen == .result, !feedbackRefreshing,
              record?["analysisEnabled"] as? Bool == true else { return }
        feedbackMonitorGeneration += 1
        let requestedID = runID, generation = feedbackMonitorGeneration
        feedbackRefreshing = true; feedbackMonitoring = false
        defer { feedbackRefreshing = false }
        do {
            let fresh = try await feedbackRequest("analysis_get", runID: requestedID)
            guard !disposed, screen == .result, runID == requestedID, feedbackMonitorGeneration == generation else { return }
            record?["processing"] = fresh["processing"]; feedbackStatusNotice = nil
        } catch {
            if !disposed, screen == .result, runID == requestedID, feedbackMonitorGeneration == generation {
                feedbackStatusNotice = "피드백을 불러오지 못했어요. 연결 상태를 확인한 뒤 다시 눌러주세요."
            }
        }
    }
    func requestAnalysis() async {
        guard !demo || feedbackCommand != nil, !disposed, !analysisLoading, record?["analysisEnabled"] as? Bool == true,
              record?["processing"] as? InterviewJSON == nil else { return }
        let requestedID = runID, generation = feedbackMonitorGeneration
        automaticFeedbackRequests.insert(requestedID); analysisLoading = true
        defer { analysisLoading = false }
        do {
            let data = try await feedbackRequest("analysis_request", runID: requestedID)
            guard !disposed, runID == requestedID, feedbackMonitorGeneration == generation else { return }
            guard let processing = data["processing"] as? InterviewJSON else { throw InterviewError.invalidResponse }
            record?["processing"] = processing
        } catch { if !disposed, runID == requestedID, feedbackMonitorGeneration == generation { feedbackStatusNotice = "피드백을 불러오지 못했어요. 잠시 후 ‘결과 다시 확인’을 눌러주세요." } }
    }
    func prepareFeedbackRetry() -> Bool {
        guard !disposed, screen == .result, !feedbackRetrying, !analysisLoading, !feedbackRefreshing,
              InterviewFeedbackStatus(processing: record?["processing"] as? InterviewJSON).retryAvailable else { return false }
        feedbackRetryIntentRunID = runID; return true
    }
    func cancelFeedbackRetry() { feedbackRetryIntentRunID = nil }
    func retryFeedback() async {
        guard !demo || feedbackCommand != nil, !disposed, screen == .result, !feedbackRetrying, !analysisLoading,
              feedbackRetryIntentRunID == runID,
              InterviewFeedbackStatus(processing: record?["processing"] as? InterviewJSON).retryAvailable else { return }
        feedbackRetryIntentRunID = nil
        let requestedID = runID, count = (record?["processing"] as? InterviewJSON)?["retryCount"] as? Int
        let saved = feedbackRetryAttempts[requestedID]
        let requestKey = saved?.count == count ? (saved?.key ?? UUID().uuidString) : UUID().uuidString
        feedbackRetryAttempts[requestedID] = (requestKey, count)
        feedbackMonitorGeneration += 1
        let generation = feedbackMonitorGeneration
        feedbackRetrying = true; analysisLoading = true; feedbackMonitoring = false; feedbackStatusNotice = nil
        defer { feedbackRetrying = false; analysisLoading = false }
        do {
            let data = try await feedbackRequest("analysis_retry", runID: requestedID, requestKey: requestKey)
            guard let processing = data["processing"] as? InterviewJSON else { throw InterviewError.invalidResponse }
            feedbackRetryAttempts.removeValue(forKey: requestedID)
            guard !disposed, screen == .result, runID == requestedID, feedbackMonitorGeneration == generation else { return }
            record?["processing"] = processing
        } catch {
            if !disposed, screen == .result, runID == requestedID, feedbackMonitorGeneration == generation {
                feedbackStatusNotice = "피드백을 다시 만들지 못했어요. 잠시 후 결과를 다시 확인해주세요."
            }
        }
    }
    func play(_ key: String) {
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        answerPlayback.pause(); stopOtherPlayback()
        #else
        stopPlayback()
        #endif
        guard let files = record?["recordings"] as? [String: String], let raw = files[key], let url = URL(string: raw), url.scheme == "https" else { notice = "재생 링크를 다시 확인해주세요."; return }
        do { try AVAudioSession.sharedInstance().setCategory(.playback); try AVAudioSession.sharedInstance().setActive(true)
            playback = AVPlayer(url: url); playback?.play()
        } catch { notice = "음성을 재생하지 못했습니다." }
    }
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    func recordingURL(_ channel: String, for requestedID: String) async throws -> String {
        guard !disposed, screen == .result, runID == requestedID else { throw CancellationError() }
        let data = try await api.command("get", ["runId": requestedID])
        guard !disposed, screen == .result, runID == requestedID,
              let files = data["recordings"] as? [String: String], let raw = files[channel] else { throw InterviewError.invalidResponse }
        return raw
    }
    var playbackRecordID: String { runID }
    func stopOtherPlayback() { playback?.pause(); playback = nil }
    func rewindPlayback() { answerPlayback.rewind(); stopOtherPlayback() }
    #endif
    func stopPlayback() {
        closeLocalVideo()
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        answerPlayback.stop()
        #endif
        if playback != nil { playback?.pause(); playback = nil; try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) } }
    func background() {
        environmentCheck.end()
        media.stop()
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if screen == .result { answerPlayback.pause(); stopOtherPlayback() } else { stopPlayback() }
        #else
        stopPlayback()
        #endif
        if active { stop() }
    }
    func dispose() {
        guard !disposed else { return }; disposed = true; environmentCheck.end(); media.stop(); stopPlayback(); UIApplication.shared.isIdleTimerDisabled = false
        if let call {
            let previous = call.onEnd, api = self.api
            call.onEnd = { id, failed in previous?(id, failed); api.clear() }
            call.stop(failed: true)
        } else { api.clear() }
    }
}
