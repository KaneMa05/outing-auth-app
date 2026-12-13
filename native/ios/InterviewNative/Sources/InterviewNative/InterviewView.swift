import SwiftUI
import AVKit

/// Present only this view for the mock interview route. The surrounding app keeps its existing screens.
@MainActor public struct InterviewView: View {
    @StateObject private var model: InterviewModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var showExit = false
    @State private var deletingVideo: String?
    @State private var wasBackgrounded = false
    @State private var preparationSheet: PreparationSheet?
    @State private var showFeedbackRetry = false
    private var embedded = false
    private var recordsOnly = false
    private var onClose: (() -> Void)?
    private let teal = Color(red: 0.03, green: 0.49, blue: 0.45)
    private let ink = Color(red: 0.08, green: 0.17, blue: 0.26)
    private enum PreparationSheet: String, Identifiable {
        case information = "면접 안내"
        #if INTERVIEW_PRODUCTION
        case analysisConsent = "AI 분석 안내"
        #endif
        var id: String { rawValue }
    }
    public init(launchCode: String, embedded: Bool = false, recordsOnly: Bool = false, onClose: (() -> Void)? = nil) { self.embedded = embedded; self.recordsOnly = recordsOnly; self.onClose = onClose; _model = StateObject(wrappedValue: InterviewModel(code: launchCode, demo: false)) }
    private func close() { if let onClose { onClose() } else { dismiss() } }
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    public init(preview: Bool, embedded: Bool = false, recordsOnly: Bool = false) { self.embedded = embedded; self.recordsOnly = recordsOnly; _model = StateObject(wrappedValue: InterviewModel(code: "", demo: preview)) }
    #endif

    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    static func retentionDate(_ value: String?) -> String {
        guard let value else { return "확인 중" }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = parser.date(from: value)
        if date == nil {
            parser.formatOptions = [.withInternetDateTime]
            date = parser.date(from: value)
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Seoul")
        formatter.dateFormat = "yyyy-MM-dd"
        if date == nil { date = formatter.date(from: value) }
        guard let date else { return "확인 중" }
        return formatter.string(from: date)
    }
    #endif
    // Display spelling only. Keep the recorded audio and original transcript unchanged.
    nonisolated static func feedbackText(_ value: String) -> String {
        value.replacingOccurrences(of: #"브이\s*패스|(?i)\bV[ -]?PASS\b"#, with: "V-PASS", options: .regularExpression)
            .replacingOccurrences(of: #"에이\s*아이\s*에스|(?i)\bAIS\b"#, with: "AIS", options: .regularExpression)
    }
    nonisolated static func feedbackQuestion(_ turn: InterviewJSON) -> String {
        for field in ["heardQuestion", "spokenQuestion", "question"] {
            guard let value = turn[field] as? String else { continue }
            let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: #"^(?:(?:면접을\s*시작하겠습니다|답변이\s*없으면\s*다음\s*질문으로\s*넘어가겠습니다|(?:네|예)[\s,，.!。]*(?:감사합니다|알겠습니다)|감사합니다|알겠습니다)(?:[\s.!。,，:;…]+|$)|(?:네|예)\s*[,，.!。]+\s*)+"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { return feedbackText(text) }
        }
        return "질문 음성 자막을 확인할 수 없습니다."
    }
    public var body: some View {
        Group {
            if embedded { interviewPage }
            else { NavigationStack { interviewPage } }
        }
        .sheet(isPresented: Binding(get: { model.localVideoPlayer != nil }, set: { if !$0 { model.closeLocalVideo() } })) {
            if let player = model.localVideoPlayer {
                NavigationStack {
                    VideoPlayer(player: player).navigationTitle("면접 영상").navigationBarTitleDisplayMode(.inline)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("닫기") { model.closeLocalVideo() } } }
                }
            }
        }
        .confirmationDialog("저장된 영상을 삭제할까요?", isPresented: Binding(get: { deletingVideo != nil }, set: { if !$0 { deletingVideo = nil } })) {
            Button("영상 삭제", role: .destructive) { if let id = deletingVideo { model.deleteLocalVideo(id) }; deletingVideo = nil }
            Button("취소", role: .cancel) { deletingVideo = nil }
        } message: { Text("이 기기의 영상만 삭제합니다. 서버의 녹음과 피드백은 유지됩니다.") }
        .alert("피드백을 다시 만들까요?", isPresented: $showFeedbackRetry) {
            Button("다시 만들기") { Task { await model.retryFeedback(); await model.monitorFeedback() } }
            Button("취소", role: .cancel) { model.cancelFeedbackRetry() }
        } message: { Text("이 면접의 저장된 녹음과 답변으로 피드백을 다시 만듭니다.") }
        .interactiveDismissDisabled(model.active)
        .task { await model.load(recordsOnly: recordsOnly) }
        .task(id: model.feedbackMonitorKey) { if model.screen == .result { await model.monitorFeedback() } }
        .onChange(of: phase) { value in
            if value == .background { wasBackgrounded = true; model.background() }
            else if value == .active, wasBackgrounded {
                wasBackgrounded = false
                if model.screen == .prep { model.environmentCheck.begin(media: model.media) }
            }
        }
        .onDisappear { model.dispose() }
    }
    private var interviewPage: some View {
            Group {
                if model.screen == .prep { prep }
                else if model.screen == .connecting || model.screen == .live || model.screen == .closing { live }
                else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 20) {
                            if model.demo { Text("무료 테스트 · 가상 질문·답변 / iOS 네이티브 화면").font(.caption).foregroundStyle(teal) }
                            content
                            if !model.notice.isEmpty {
                                Text(model.notice).accessibilityIdentifier("interview.notice").font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
                                    .padding().background(teal.opacity(0.07), in: RoundedRectangle(cornerRadius: 16))
                            }
                        }.padding(24)
                    }
                }
            }
            .id(model.screen)
            .background(Color(red: 0.965, green: 0.973, blue: 0.98))
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if model.screen == .result {
                    Button { close() } label: {
                        Label("모의면접 목록으로", systemImage: "list.bullet")
                            .font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity).padding(.vertical, 15)
                    }.buttonStyle(.plain).foregroundStyle(.white)
                        .background(teal, in: RoundedRectangle(cornerRadius: 14))
                        .accessibilityIdentifier("interview.result.menu")
                        .padding(.horizontal, 24).padding(.vertical, 12).background(.ultraThinMaterial)
                }
            }
            .foregroundStyle(ink).navigationTitle(embedded ? "실전 모의면접 (AI)" : "모의면접").navigationBarTitleDisplayMode(.inline)
            .navigationBarBackButtonHidden(embedded && model.active)
            .toolbar { if !embedded || model.active { ToolbarItem(placement: .cancellationAction) { Button("돌아가기") { if model.active { showExit = true } else { close() } } } } }
            .tint(teal)
            .alert("면접을 마칠까요?", isPresented: $showExit) {
                Button("종료하고 기록 보기", role: .destructive) { model.stop() }
                Button("계속 면접하기", role: .cancel) {}
            } message: { Text("마이크와 카메라를 끄고 지금까지의 답변을 저장합니다.") }
    }
    @ViewBuilder private var content: some View {
        switch model.screen {
        case .auth: ProgressView("앱에 연결하고 있습니다.")
        case .error: Text("학생앱에서 모의면접을 다시 열어주세요.").font(.title2)
        case .connecting: ProgressView("AI 면접관 연결 중")
        case .prep: prep
        case .live, .closing: live
        case .result: result
        case .records: records
        }
    }
    private func action(_ title: String, primary: Bool = false, enabled: Bool = true, run: @escaping () -> Void) -> some View {
        Button(action: run) { Text(title).font(.body.weight(.semibold)).frame(maxWidth: .infinity).padding(.vertical, 13) }
            .buttonStyle(.plain).background(primary ? teal : .white, in: RoundedRectangle(cornerRadius: 16))
            .foregroundStyle(primary ? .white : teal).disabled(!enabled).opacity(enabled ? 1 : 0.5)
    }
    private var prep: some View {
        VStack(spacing: 0) {
            #if INTERVIEW_PRODUCTION
            analysisConsentButton
            #endif
            action("내 면접 기록") { Task { await model.loadRecords() } }.padding(.horizontal, 20)
            if let failure = model.startupFailureNotice {
                Text(failure).font(.subheadline).foregroundStyle(Color(red: 0.64, green: 0.18, blue: 0.14))
                    .frame(maxWidth: .infinity, alignment: .leading).padding(14)
                    .background(Color.red.opacity(0.05), in: RoundedRectangle(cornerRadius: 14))
                    .padding(.horizontal, 20).padding(.vertical, 8)
                    .accessibilityIdentifier("interview.startup.failure")
            }
            if model.fixedTestAvailable || model.fixedTestSelected {
                VStack(alignment: .leading, spacing: 4) {
                    Toggle("고정 질문 음성 테스트", isOn: Binding(get: { model.fixedTestSelected }, set: { model.selectFixedTest($0) }))
                        .font(.subheadline.weight(.semibold))
                        .disabled(model.checkingReady || model.environmentCheck.countdown != nil)
                        .accessibilityIdentifier("interview.fixed-test.selector")
                    if model.fixedTestSelected {
                        Text(model.completesAfterQuestions ? "테스트 전용 · 직무 3개 → 인성 2개 · 마지막 답변 후 종료 · 최대 20분 · 이용 횟수 차감 적용" : "테스트 전용 · 직무 3개 → 인성 2개 · 최소 15분, 최대 20분 · 이용 횟수 차감 적용")
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                }.padding(.horizontal, 20).padding(.vertical, 8)
            }
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if !model.demo { Text("면접 영상과 본인 답변 음성을 이 기기에 저장합니다.").font(.caption).foregroundStyle(.secondary).padding(.horizontal, 20).padding(.vertical, 4) }
        if !model.videoNotice.isEmpty { Text(model.videoNotice).font(.caption).foregroundStyle(.secondary).padding(.horizontal, 20) }
        if model.preparationSkipAvailable {
            VStack(spacing: 4) {
                Button("환경점검 없이 음성 테스트") { model.startSkippingPreparationForTesting() }
                    .font(.subheadline.weight(.semibold)).buttonStyle(.bordered)
                    .accessibilityIdentifier("interview.preparation.skip")
                Text("테스트 계정 전용 · 카메라 영상 없이 진행합니다.")
                    .font(.caption2).foregroundStyle(.secondary)
            }.padding(.horizontal, 20).padding(.vertical, 8)
        }
        #endif
        InterviewEnvironmentPanel(
            check: model.environmentCheck, media: model.media, serverReady: model.ready,
            allowsStart: model.dataSharingReady && preparationSheet == nil,
            serverNotice: model.notice, checkingServer: model.checkingReady,
            retryServer: { Task { await model.checkReady() } }
        ) { model.start() }
        }
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Menu {
                        Button { preparationSheet = .information } label: { Label("면접 안내", systemImage: "info.circle") }
                        Button { Task { await model.loadRecords() } } label: { Label("내 면접 기록", systemImage: "clock.arrow.circlepath") }
                        if !model.ready { Button { Task { await model.checkReady() } } label: { Label("연결 다시 확인", systemImage: "arrow.clockwise") } }
                    } label: { Image(systemName: "ellipsis.circle").accessibilityLabel("면접 안내와 기록") }
                }
            }
            .sheet(item: $preparationSheet) { sheet in
                NavigationStack {
                    ScrollView {
                        Group {
                            switch sheet {
                            case .information: preparationInfo
                            #if INTERVIEW_PRODUCTION
                            case .analysisConsent: analysisConsentInfo
                            #endif
                            }
                        }.padding(24)
                    }
                    .navigationTitle(sheet.rawValue).navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("닫기") { preparationSheet = nil } } }
                }
            }
    }
    #if INTERVIEW_PRODUCTION
    private var analysisConsentButton: some View {
        let status = model.aiDataConsent ? "동의 완료" : "동의 필요"
        return Button { preparationSheet = .analysisConsent } label: {
            HStack(spacing: 8) {
                Label("AI 분석 안내", systemImage: "info.circle").font(.subheadline.weight(.semibold))
                Spacer(minLength: 8)
                Text(status).font(.caption.weight(.semibold)).foregroundStyle(model.aiDataConsent ? teal : .secondary)
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 12).padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(.white, in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal, 20).padding(.bottom, 6)
        .accessibilityLabel("AI 분석 안내")
        .accessibilityValue(status)
        .accessibilityIdentifier("interview.ai-consent.details")
    }
    private var analysisConsentInfo: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("답변 음성과 자막은 녹음·피드백을 위해 서버에 저장되며, AI 분석을 위해 OpenAI에 전송됩니다. 면접 영상은 이 기기에만 저장됩니다.")
                .font(.body).foregroundStyle(.secondary)
            Link("개인정보 처리방침", destination: URL(string: "https://app.ronparkpass.com/app-privacy.html")!)
                .font(.subheadline)
            Toggle("답변 음성·자막의 AI 분석에 동의합니다", isOn: $model.aiDataConsent)
                .font(.subheadline).accessibilityIdentifier("interview.ai-consent")
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
    #endif
    private var preparationInfo: some View {
        VStack(alignment: .leading, spacing: 18) {
            if model.demo { Text("무료 화면 테스트 · AI 음성과 실제 답변 인식은 사용하지 않습니다.").font(.subheadline) }
            if model.fixedTestSelected { Text(model.completesAfterQuestions ? "고정 테스트는 직무 3개 후 인성 2개와 문항별 꼬리질문 2개로 진행합니다. 마지막 답변을 들은 뒤 마무리 인사와 함께 종료합니다. 최대 20분을 적용합니다." : "고정 테스트는 직무 3개 후 인성 2개, 문항별 꼬리질문 2개와 정해진 보충 질문으로 진행합니다. 실제 경과 시간으로 최소 15분·최대 20분을 적용합니다.").font(.subheadline) }
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            Text(model.focused12 || model.demo ? "인성과 직무 질문을 음성으로 진행합니다." : model.mixed15 ? (model.completesAfterQuestions ? "인성 2개 · 직무 3개 · 마지막 답변 후 종료 · 최대 20분" : "인성 2개 · 직무 3개 · 최소 15분, 최대 20분") : "메인 질문 2개 · 질문마다 꼬리질문 2개 · 총 6문답 · 최대 10분").font(.subheadline)
            if model.completesAfterQuestions { Text("예정된 질문을 마치면 마지막 답변을 듣고 ‘수고하셨습니다’라는 인사와 함께 종료합니다.").font(.caption).foregroundStyle(.secondary) }
            else if model.mixed15 { Text("기본 문항을 일찍 마치면 보충 질문을 이어갑니다. 15분 이후에는 진행 중인 답변을 마치고 종료합니다.").font(.caption).foregroundStyle(.secondary) }
            #else
            Text(model.focused12 ? "인성과 직무 질문을 음성으로 진행합니다." : "기본 질문 3개 · 꼬리 질문 최대 2개씩 · 최대 10분").font(.subheadline)
            #endif
            Text("총 \(model.totalLimit)회 · 가능 \(model.remainingTotal.map(String.init) ?? "확인 중")회").font(.headline).accessibilityIdentifier("interview.remaining")
            Text("이어폰 사용을 권장합니다. 음성과 대화 기록은 수강 종료 후 30일까지 보관합니다. 확정 점수는 부여하지 않습니다.").font(.footnote).foregroundStyle(.secondary)
            Text(model.notice).font(.footnote).foregroundStyle(.secondary)
        }
    }
    private var live: some View {
        GeometryReader { geometry in
            VStack(spacing: 16) {
                #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
                if model.preparationSkippedForTesting { preparationSkipNotice }
                #endif
                if model.fixedTestSelected {
                    Text("고정 질문 음성 테스트" + (model.fixedTestStep.isEmpty ? "" : " · " + model.fixedTestStep) + (model.fixedTestCycle > 0 ? " · 보충 \(model.fixedTestCycle)회차" : ""))
                        .font(.caption).foregroundStyle(teal).accessibilityIdentifier("interview.fixed-test.badge")
                }
                Group {
                    if model.screen == .connecting { InterviewInterviewerSkeleton() }
                    else { InterviewVoiceIndicator(speaking: model.interviewerSpeaking) }
                }.frame(height: 44)
                liveCameraContent
                .frame(width: min(geometry.size.width - 40, max(150, geometry.size.height - (model.fixedTestSelected ? 275 : 245)) * 0.75))
                .aspectRatio(3.0 / 4.0, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 24))
                .accessibilityElement(children: .contain).accessibilityLabel(liveCameraAccessibilityLabel)
                .accessibilityIdentifier("interview.live-camera")
                answerStatus
                    .frame(height: 48)
                Spacer(minLength: 0)
                HStack(spacing: 12) {
                    action(model.answering || model.awaitingNextQuestion ? "답변 확인 중…" : "답변 마치기", primary: true,
                           enabled: model.screen == .live && !model.answering && !model.muted && !model.interviewerSpeaking && !model.awaitingNextQuestion) { model.answer() }
                        .accessibilityIdentifier("interview.answer")
                    Button(model.screen == .closing ? "저장 중…" : "면접 종료") { showExit = true }
                        .font(.subheadline).padding(.horizontal, 12).disabled(model.screen != .live)
                        .accessibilityIdentifier("interview.end")
                }
            }.padding(.horizontal, 20).padding(.vertical, 16)
                .frame(width: geometry.size.width, height: geometry.size.height)
        }
    }
    @ViewBuilder private var liveCameraContent: some View {
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        if model.preparationSkippedForTesting {
            VStack(spacing: 16) {
                Image(systemName: "mic").font(.system(size: 48)).foregroundStyle(teal)
                Text("카메라를 사용하지 않는\n음성 테스트입니다.")
                    .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }.frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.white)
        } else { InterviewCenteredCamera(media: model.media) }
        #else
        InterviewCenteredCamera(media: model.media)
        #endif
    }
    private var liveCameraAccessibilityLabel: String {
        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
        return model.preparationSkippedForTesting ? "음성 테스트 · 카메라 미사용" : "내 카메라 미리보기"
        #else
        return "내 카메라 미리보기"
        #endif
    }
    #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
    private var preparationSkipNotice: some View {
        VStack(alignment: .leading, spacing: 3) {
            Label("환경점검 생략 · 테스트용", systemImage: "wrench.and.screwdriver")
                .font(.caption.weight(.semibold))
            Text("실제 음성·녹음·전사를 확인합니다. 카메라 영상은 저장하지 않습니다.")
                .font(.caption2)
        }.foregroundStyle(teal).frame(maxWidth: .infinity, alignment: .leading)
            .padding(10).background(teal.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
            .accessibilityElement(children: .combine).accessibilityIdentifier("interview.preparation.skipped")
    }
    #endif
    @ViewBuilder private var answerStatus: some View {
        if let failure = model.deliveryFailureNotice {
            Text(failure).font(.subheadline).foregroundStyle(Color(red: 0.64, green: 0.18, blue: 0.14))
                .multilineTextAlignment(.center).accessibilityIdentifier("interview.delivery.failure")
        } else if let seconds = model.answerSilenceRemaining, model.screen == .live, !model.interviewerSpeaking {
            VStack(spacing: 5) {
                Text("다음 질문까지 \(seconds)초").font(.subheadline.weight(.semibold)).foregroundStyle(teal)
                ProgressView(value: Double(seconds), total: Double(model.answerSilenceTotal)).tint(teal).frame(maxWidth: 180)
                Text("계속 말씀하시면 카운트다운이 멈춥니다.").font(.caption2).foregroundStyle(.secondary)
            }.accessibilityElement(children: .combine).accessibilityIdentifier("interview.answer-countdown")
        } else if model.screen == .connecting {
            Text("면접이 곧 시작됩니다")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .accessibilityIdentifier("interview.starting-message")
        } else {
            Text(model.screen == .closing ? "면접 기록을 저장하고 있어요." : model.interviewerSpeaking ? "면접관의 질문을 들어주세요." : model.awaitingNextQuestion ? "답변을 확인하고 다음 질문을 준비하고 있어요." : model.answerPhase == "retry" ? "질문을 준비하지 못했어요. 답변 마치기를 눌러 다시 확인해주세요." : "편안하게 답변해주세요.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
    }
    private var result: some View {
        let run = model.record?["run"] as? InterviewJSON ?? [:]
        let turns = run["turns"] as? [InterviewJSON] ?? []
        let report = (model.record?["processing"] as? InterviewJSON)?["report"] as? InterviewJSON
        let feedback = report?["analysis"] as? InterviewJSON
        let jobs = report?["jobFeedback"] as? [InterviewJSON] ?? []
        return VStack(alignment: .leading, spacing: 18) {
            Text(model.deliveryFailureNotice == nil ? "면접 피드백" : "면접이 중단되었어요").font(.largeTitle.bold()).accessibilityIdentifier("interview.feedback.title")
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            if model.preparationSkippedForTesting { preparationSkipNotice }
            #endif
            if let failure = model.deliveryFailureNotice {
                Text(failure).font(.subheadline).foregroundStyle(Color(red: 0.64, green: 0.18, blue: 0.14))
                    .frame(maxWidth: .infinity, alignment: .leading).padding(14)
                    .background(Color.red.opacity(0.05), in: RoundedRectangle(cornerRadius: 14))
                    .accessibilityIdentifier("interview.delivery.failure")
            }
            if run["test_scenario_id"] as? String == "fixed-voice-v1" {
                Text("고정 질문 음성 테스트 기록 · AI 꼬리질문 생성 검증 대상 아님").font(.caption).foregroundStyle(teal)
                    .accessibilityIdentifier("interview.fixed-test.result")
            }
            localVideoControls(model.localVideoRecordID)
            if !model.videoNotice.isEmpty { Text(model.videoNotice).font(.caption).foregroundStyle(.secondary) }
            Text("내 답변을 듣고, 다음 면접을 준비해요.").font(.subheadline).foregroundStyle(.secondary)
            if model.demo { Text("화면 확인용 예시입니다. 실제 수강생의 녹음·평가가 아닙니다.").font(.caption).foregroundStyle(.secondary) }
            if model.record == nil { ProgressView("녹음과 답변을 정리하고 있어요.") }
            else {
                if model.record?["analysisEnabled"] as? Bool == true {
                    VStack(alignment: .leading, spacing: 12) { analysis }.padding().background(.white, in: RoundedRectangle(cornerRadius: 18))
                }
                ForEach(turns.indices, id: \.self) { index in
                    let turn = turns[index], id = String(index + 1)
                    let group = jobs.first { ($0["turnIds"] as? [String] ?? []).contains(id) }
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            Text("질문 \(index + 1)").font(.caption.weight(.semibold)).foregroundStyle(teal)
                            if group != nil { Text("직무").font(.caption).foregroundStyle(.secondary) }
                            if turn["kind"] as? String == "followup" { Text("꼬리질문").font(.caption).foregroundStyle(.secondary) }
                        }
                        Text(Self.feedbackQuestion(turn)).font(.headline)
                        VStack(alignment: .leading, spacing: 12) {
                        Label("내 답변", systemImage: "person.fill").font(.subheadline.bold())
                        Text("본인 녹음").font(.subheadline.weight(.medium))
                        #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
                        if let segment = RecordingSegment(startBytes: turn["audioStartBytes"], endBytes: turn["audioEndBytes"]), model.record?["recordings"] != nil {
                            LiveRecordedAnswerPlayer(model: model, tint: teal, index: index, segment: segment)
                        } else { Text("이 답변의 녹음 파일을 확인할 수 없습니다.").font(.caption).foregroundStyle(.secondary) }
                        #else
                        action("녹음 듣기") { model.play("input") }
                        #endif
                        DisclosureGroup("본인 녹음 자막") {
                            Text(Self.feedbackText(turn["answer"] as? String ?? "인식한 자막 없음")).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                            Text("자동 변환한 글입니다. 녹음과 함께 확인해주세요.").font(.caption).foregroundStyle(.secondary)
                        }.accessibilityIdentifier("interview.feedback.transcript.\(index)")
                        }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.gray.opacity(0.06), in: RoundedRectangle(cornerRadius: 14))
                        DisclosureGroup("AI 면접 피드백") {
                            VStack(alignment: .leading, spacing: 12) {
                                turnFeedback(feedback, id: id)
                                if let group {
                                    if (group["turnIds"] as? [String])?.first == id { jobFeedback(group) }
                                    else { Text("연결된 기본 질문의 직무 피드백에서 꼬리답변까지 함께 확인해주세요.").font(.caption).foregroundStyle(.secondary) }
                                }
                            }.padding(.top, 8)
                        }.accessibilityIdentifier("interview.feedback.turn.\(index)")
                    }.padding(18).frame(maxWidth: .infinity, alignment: .leading).background(.white, in: RoundedRectangle(cornerRadius: 20))
                }
            }
            Text("확정 성적이나 합격 판단이 아닌 학습용 피드백입니다.").font(.caption).foregroundStyle(.secondary)
            if !model.demo { action("결과 새로고침") { Task { await model.loadRecord() } } }
            action("면접 준비로") { Task { await model.checkReady() } }
            action("내 면접 기록") { Task { await model.loadRecords() } }
        }
    }
    @ViewBuilder private func turnFeedback(_ feedback: InterviewJSON?, id: String) -> some View {
        if let feedback {
            let rows = ["strengths", "improvements", "nextPractice"].flatMap { feedback[$0] as? [InterviewJSON] ?? [] }.filter { $0["turnId"] as? String == id }
            if rows.isEmpty { Text("이 답변은 종합 피드백과 함께 확인해주세요.").font(.subheadline).foregroundStyle(.secondary) }
            ForEach(["strengths", "improvements", "nextPractice"], id: \.self) { key in
                let matching = (feedback[key] as? [InterviewJSON] ?? []).filter { $0["turnId"] as? String == id }
                if !matching.isEmpty { feedbackCategory(key, rows: matching) }
            }
        } else { Text("피드백을 준비하고 있어요. 녹음과 자막은 먼저 확인할 수 있습니다.").font(.subheadline).foregroundStyle(.secondary) }
    }
    @ViewBuilder private func jobFeedback(_ group: InterviewJSON) -> some View {
        Text("직무 문장 검토").font(.subheadline.bold())
        Text("기본 질문과 이어진 꼬리답변을 함께 검토합니다.").font(.caption).foregroundStyle(.secondary)
        if let notice = group["notice"] as? String, !notice.isEmpty { Text(Self.feedbackText(notice)).font(.subheadline) }
        let rows = group["assessment"] as? [InterviewJSON] ?? []
        ForEach(rows.indices, id: \.self) { index in
            let row = rows[index], status = row["status"] as? String ?? "uncertain"
            Text((row["label"] as? String ?? "검토 항목") + " · " + (status == "O" ? "충족" : status == "partial" ? "보완 필요" : status == "X" ? "내용 확인 필요" : "판정 보류")).font(.subheadline.weight(.medium))
            feedbackEvidence(["quote": row["quote"] as? String ?? "", "feedback": row["reason"] as? String ?? ""])
        }
        if let transcript = group["transcript"] as? String, !transcript.isEmpty {
            DisclosureGroup("직무 검토에 사용한 녹음 자막") { Text(Self.feedbackText(transcript)).font(.caption) }
        }
    }
    @ViewBuilder private var analysis: some View {
        let processing = model.record?["processing"] as? InterviewJSON
        let report = processing?["report"] as? InterviewJSON
        let feedback = report?["analysis"] as? InterviewJSON
        let status = InterviewFeedbackStatus(processing: processing)
        Text("면접 종합 피드백").font(.headline)
        if let feedback {
            #if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
            Text(Self.feedbackText(feedback["summary"] as? String ?? "")).font(.subheadline)
            DisclosureGroup("상세 피드백 보기") { detailedFeedback(feedback, includeSummary: false) }
                .accessibilityIdentifier("interview.feedback.details")
            #else
            detailedFeedback(feedback)
            #endif
        }
        if !status.complete, processing != nil || model.analysisLoading || model.feedbackMonitoring {
            feedbackProgress(status)
        } else if processing == nil, feedback == nil {
            action("종합 피드백 받기", enabled: !model.analysisLoading) { Task { await model.requestAnalysis(); await model.monitorFeedback() } }
                .accessibilityIdentifier("interview.analysis")
        }
    }
    private func feedbackProgress(_ status: InterviewFeedbackStatus) -> some View {
        let monitoring = model.feedbackMonitoring || model.analysisLoading || model.feedbackRefreshing
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                if monitoring && status.shouldPoll && !status.retryAvailable { ProgressView().tint(teal) }
                else { Image(systemName: status.needsAttention ? "exclamationmark.circle" : "clock").foregroundStyle(.secondary) }
                Text(model.feedbackRetrying ? "피드백을 다시 준비하고 있어요" : status.title(monitoring: monitoring)).font(.subheadline.weight(.semibold))
            }
            Text(model.feedbackStatusNotice ?? status.detail(monitoring: monitoring)).font(.subheadline).foregroundStyle(.secondary)
            action(model.feedbackRefreshing ? "결과 확인 중…" : "결과 다시 확인", enabled: !model.feedbackRefreshing && !model.analysisLoading) {
                Task { await model.refreshFeedbackStatus(); await model.monitorFeedback() }
            }.accessibilityIdentifier("interview.feedback.refresh")
            if status.retryAvailable {
                action(model.feedbackRetrying ? "피드백 요청 중…" : "피드백 다시 만들기", primary: true, enabled: !model.feedbackRetrying && !model.analysisLoading && !model.feedbackRefreshing) {
                    if model.prepareFeedbackRetry() { showFeedbackRetry = true }
                }.accessibilityIdentifier("interview.feedback.retry")
            }
        }.accessibilityElement(children: .contain).accessibilityIdentifier("interview.feedback.progress")
    }
    @ViewBuilder private func detailedFeedback(_ feedback: InterviewJSON, includeSummary: Bool = true) -> some View {
        if includeSummary { Text(Self.feedbackText(feedback["summary"] as? String ?? "")).font(.body).lineSpacing(4) }
        VStack(alignment: .leading, spacing: 18) {
        ForEach(["strengths", "improvements", "nextPractice"], id: \.self) { key in
                let rows = feedback[key] as? [InterviewJSON] ?? []
                if !rows.isEmpty { feedbackCategory(key, rows: rows) }
            }
            Text("저장된 전사에 근거한 연습 피드백이며 확정 성적이 아닙니다.").font(.caption).foregroundStyle(.secondary)
        }.padding(.top, 12)
    }
    private func feedbackCategory(_ key: String, rows: [InterviewJSON]) -> some View {
        let title = key == "strengths" ? "잘한 점" : key == "improvements" ? "보완할 점" : "다음 연습"
        let symbol = key == "strengths" ? "checkmark.circle.fill" : key == "improvements" ? "pencil.circle.fill" : "arrow.right.circle.fill"
        let color: Color = key == "strengths" ? teal : key == "improvements" ? Color(red: 0.64, green: 0.35, blue: 0.07) : .indigo
        return VStack(alignment: .leading, spacing: 14) {
            Label(title, systemImage: symbol).font(.headline).foregroundStyle(color)
            ForEach(rows.indices, id: \.self) { index in
                if index > 0 { Divider().padding(.vertical, 2) }
                feedbackEvidence(rows[index])
            }
        }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(color.opacity(0.05), in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(color.opacity(0.18)))
    }
    private func feedbackEvidence(_ row: InterviewJSON) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let quote = row["quote"] as? String, !quote.isEmpty {
                VStack(alignment: .leading, spacing: 7) {
                    Text("내 답변에서").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    Text("“" + Self.feedbackText(quote) + "”").font(.subheadline).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
                }.padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.gray.opacity(0.07), in: RoundedRectangle(cornerRadius: 12))
            }
            VStack(alignment: .leading, spacing: 7) {
                Text("AI 피드백").font(.caption.weight(.semibold)).foregroundStyle(teal)
                Text(Self.feedbackText(row["feedback"] as? String ?? "")).font(.body).lineSpacing(5).fixedSize(horizontal: false, vertical: true)
            }.padding(12).frame(maxWidth: .infinity, alignment: .leading)
                .background(.white, in: RoundedRectangle(cornerRadius: 12))
        }
    }
    @ViewBuilder private func localVideoControls(_ id: String) -> some View {
        if let item = model.localVideo(id) {
            VStack(alignment: .leading, spacing: 10) {
                Text("면접 영상 · 본인 답변 음성").font(.subheadline.weight(.semibold))
                Text("이 기기에만 저장됩니다.").font(.caption).foregroundStyle(.secondary)
                if model.videoSavingID == id { ProgressView("영상에 음성을 저장하고 있어요.") }
                else if model.hasLocalVideo(id) {
                    action("영상 보기") { model.playLocalVideo(id) }.accessibilityIdentifier("interview.video.play." + id)
                } else if item.state == "awaitingAudio" {
                    if item.audioOffset != nil {
                        action("영상 저장 다시 시도", enabled: model.videoSavingID == nil) { Task { await model.finishLocalVideo(id) } }.accessibilityIdentifier("interview.video.retry." + id)
                    } else { Text("음성 동기화를 확인하지 못했습니다. 본인 녹음은 피드백에서 확인할 수 있습니다.").font(.caption).foregroundStyle(.secondary) }
                    if model.hasOriginalVideo(id) { action("녹화 원본 보기 · 음성 없음") { model.playLocalVideo(id, original: true) } }
                } else { Text("영상 녹화를 마무리하고 있어요.").font(.caption) }
                Button("영상 삭제", role: .destructive) { deletingVideo = id }.font(.caption)
                    .disabled(model.videoSavingID == id || item.state == "recording")
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(.white, in: RoundedRectangle(cornerRadius: 16))
        }
    }
    private func recordTitle(_ item: InterviewRecordListEntry) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                Text(item.title).font(.headline).foregroundStyle(ink)
                Text(item.subtitle).font(.caption).foregroundStyle(item.fixedTest ? teal : .secondary)
            }
            Spacer(minLength: 8)
            if item.hasResult { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.secondary) }
        }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }
    @ViewBuilder private func recordVideoActions(_ id: String) -> some View {
        HStack(spacing: 12) {
            if let video = model.localVideo(id) {
                if model.videoSavingID == id { ProgressView().controlSize(.small); Text("영상 저장 중").font(.caption).foregroundStyle(.secondary) }
                else if model.hasLocalVideo(id) {
                    Button { model.playLocalVideo(id) } label: { Label("영상 보기", systemImage: "play.circle").frame(minHeight: 44).contentShape(Rectangle()) }
                        .accessibilityIdentifier("interview.record.video." + id)
                } else if video.state == "awaitingAudio", video.audioOffset != nil {
                    Button { Task { await model.finishLocalVideo(id) } } label: { Label("영상 저장 다시 시도", systemImage: "arrow.clockwise").frame(minHeight: 44).contentShape(Rectangle()) }
                        .disabled(model.videoSavingID != nil).accessibilityIdentifier("interview.record.retry." + id)
                } else { Label(video.state == "recording" ? "영상 저장 중" : "녹화 원본 보관 중", systemImage: "video").font(.caption).foregroundStyle(.secondary) }
                Spacer(minLength: 0)
                Menu {
                    if model.hasOriginalVideo(id) { Button("녹화 원본 보기 · 음성 없음") { model.playLocalVideo(id, original: true) } }
                    Button("영상 삭제", role: .destructive) { deletingVideo = id }.disabled(model.videoSavingID == id || video.state == "recording")
                } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(Rectangle()) }
                .accessibilityLabel("영상 관리")
            } else {
                Label("이 기기에 저장된 영상 없음", systemImage: "video.slash").font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
        }.font(.subheadline.weight(.semibold)).buttonStyle(.plain).foregroundStyle(teal).frame(minHeight: 44)
    }
    private var records: some View {
        let rows = InterviewRecordDisplay.rows(server: model.records, local: model.localVideos)
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("내 면접 기록").font(.title2.bold())
                Spacer()
                Button { Task { await model.loadRecords(page: model.page) } } label: { Image(systemName: "arrow.clockwise").frame(width: 44, height: 44) }.accessibilityLabel("기록 새로고침")
            }
            Text("날짜를 누르면 질문·답변·피드백을 확인할 수 있습니다.").font(.footnote).foregroundStyle(.secondary)
            if model.recordsLoading { ProgressView() }
            else if rows.isEmpty { Text("저장된 면접 기록이 없습니다.").font(.subheadline).padding(.vertical, 20) }
            ForEach(rows) { item in
                VStack(alignment: .leading, spacing: 6) {
                    if item.hasResult {
                        Button { model.record = nil; Task { await model.loadRecord(item.id) } } label: { recordTitle(item) }
                            .buttonStyle(.plain).accessibilityIdentifier("interview.record.open." + item.id)
                    } else { recordTitle(item) }
                    Divider()
                    recordVideoActions(item.id)
                }.padding(.horizontal, 16).padding(.vertical, 10)
                    .background(.white, in: RoundedRectangle(cornerRadius: 16))
                    .accessibilityElement(children: .contain).accessibilityIdentifier("interview.record.row." + item.id)
            }
            if !model.videoNotice.isEmpty { Text(model.videoNotice).font(.caption).foregroundStyle(.secondary) }
            Text("영상은 녹화한 기기에서만 볼 수 있습니다.").font(.caption).foregroundStyle(.secondary)
            HStack(spacing: 12) {
                if model.page > 0 { Button("이전 기록") { Task { await model.loadRecords(page: model.page - 1) } } }
                if model.hasMore { Button("다음 기록") { Task { await model.loadRecords(page: model.page + 1) } } }
                Spacer()
                Button("면접 준비로") { Task { await model.checkReady() } }
            }.font(.subheadline).buttonStyle(.bordered).frame(minHeight: 44)
        }
    }

}

private struct InterviewCenteredCamera: View {
    @ObservedObject var media: InterviewMedia
    var body: some View {
        ZStack {
            Color(red: 0.13, green: 0.20, blue: 0.24)
            if media.cameraOn { InterviewCameraPreview(media: media) }
            else {
                VStack(spacing: 12) {
                    Image(systemName: "person.crop.rectangle").font(.largeTitle)
                    Text("내 모습 미리보기").font(.subheadline)
                    Text("카메라 연결이 중단되었습니다. 면접을 종료한 뒤 환경 점검에서 다시 확인해주세요.").font(.caption).multilineTextAlignment(.center).padding(.horizontal)
                }.foregroundStyle(.white.opacity(0.8))
            }
        }
    }
}

private struct InterviewInterviewerSkeleton: View {
    @State private var faded = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(Color.gray.opacity(0.18)).frame(width: 24, height: 24)
            Capsule().fill(Color.gray.opacity(0.18)).frame(width: 42, height: 18)
            Capsule().fill(Color.gray.opacity(0.18)).frame(width: 66, height: 14)
        }.padding(.horizontal, 16).padding(.vertical, 10).background(.white, in: Capsule())
            .opacity(faded ? 0.45 : 1)
            .onAppear { if !reduceMotion { withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { faded = true } } }
            .accessibilityElement(children: .ignore).accessibilityLabel("AI 면접관 준비 중")
            .accessibilityIdentifier("interview.interviewer.loading")
    }
}

private struct InterviewVoiceIndicator: View {
    let speaking: Bool
    private let weights: [CGFloat] = [0.45, 0.75, 1, 0.65, 0.4]
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "speaker.wave.2.fill").font(.subheadline)
            TimelineView(.animation(minimumInterval: 0.15, paused: !speaking)) { context in
                let wave = speaking ? 0.35 + abs(sin(context.date.timeIntervalSinceReferenceDate * 5)) * 0.65 : 0.10
                HStack(alignment: .center, spacing: 3) {
                    ForEach(weights.indices, id: \.self) { index in
                        Capsule().fill(Color.teal).frame(width: 3, height: 4 + wave * 19 * weights[index])
                    }
                }.frame(height: 24)
            }
            Text("AI 면접관").font(.subheadline.weight(.medium))
        }.foregroundStyle(.teal).padding(.horizontal, 16).padding(.vertical, 10)
            .background(.white, in: Capsule()).accessibilityElement(children: .ignore)
            .accessibilityLabel(speaking ? "AI 면접관 질문 음성" : "AI 면접관 경청 중")
            .accessibilityIdentifier("interview.voice-indicator")
    }
}

#if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
private struct LiveRecordedAnswerPlayer: View {
    let model: InterviewModel
    let tint: Color
    let index: Int
    let segment: RecordingSegment
    @ObservedObject private var remote: RemoteAnswerPlayback
    init(model: InterviewModel, tint: Color, index: Int, segment: RecordingSegment) {
        self.model = model; self.tint = tint; self.index = index; self.segment = segment; self.remote = model.answerPlayback
    }
    var body: some View {
        let runID = model.playbackRecordID
        let fileKey = runID + "/input"
        let key = fileKey + "/" + String(index)
        RecordedAnswerPlayer(playback: remote.playback, key: key, fallbackDuration: segment.duration, tint: tint,
                             identifier: "interview.playback", suffix: String(index), canSeekBeforePrepare: false,
                             loading: remote.loading && remote.requestedKey == key, loadError: remote.requestedKey == key ? remote.error : nil,
                             toggle: {
            let files = model.record?["recordings"] as? [String: String] ?? [:]
            remote.toggle(key: key, rawURL: files["input"], fileKey: fileKey, segment: segment, skipLeadingSilence: true, refreshURL: {
                try await model.recordingURL("input", for: runID)
            }) { model.stopOtherPlayback() }
        }, prepare: {})
    }
}
#endif
