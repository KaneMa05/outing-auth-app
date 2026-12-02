import SwiftUI
import AVKit

/// Native practice settings, questions and local recordings from the authenticated catalog.
@MainActor public struct InterviewPracticeView: View {
    @StateObject private var model = PracticeModel()
    @StateObject private var recordingCaptions: PracticeRecordingCaptions
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var showExit = false
    @State private var initialLoad = false
    private var recordsOnly = false
    @State private var deleting: PracticeRecord?
    @State private var showQuestionCatalog = false
    @State private var favoritesOnly = false
    @State private var answerFilter = PracticeAnswerFilter.all
    @State private var showPracticeSettings = false
    @State private var editingCaption: PracticeRecordingCaption?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let teal = Color(red: 8/255, green: 125/255, blue: 114/255)
    private let ink = Color(red: 21/255, green: 44/255, blue: 67/255)
    private let onClose: (() -> Void)?
    private let onWebRecords: (() -> Void)?
    public init(mode: String = "job", recordsOnly: Bool = false, loadSession: (() async throws -> [String: Any])? = nil,
                requestAnalysis: ((String, [String: Any]) async throws -> [String: Any])? = nil,
                syncRecords: (([String: Any], [Int: URL]) async throws -> Void)? = nil,
                loadExamples: ((String, [[String: Any]]) async throws -> [String: Any])? = nil,
                loadCaptions: ((String) async throws -> [String: Any])? = nil,
                saveCaptions: ((String, Int, Int, String) async throws -> [String: Any])? = nil,
                onClose: (() -> Void)? = nil, onWebRecords: (() -> Void)? = nil) {
        self.onClose = onClose
        self.recordsOnly = recordsOnly
        self.onWebRecords = onWebRecords
        _recordingCaptions = StateObject(wrappedValue: PracticeRecordingCaptions(request: loadCaptions, save: saveCaptions))
        let model = PracticeModel(); model.sessionLoader = loadSession; model.cliRequest = requestAnalysis
        model.archive.transport = syncRecords
        model.exampleRequest = loadExamples
        if loadSession != nil { model.mode = ["job", "personality", "ai"].contains(mode) ? mode : "job"; model.screen = .prep; model.sessionLoading = true }
        _model = StateObject(wrappedValue: model)
    }
    public var body: some View {
        NavigationStack {
            ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 7) {
                    if model.isPortalPractice { Text("베타").font(.system(size: 11, weight: .bold)).foregroundStyle(teal).padding(.horizontal, 8).padding(.vertical, 3).background(teal.opacity(0.08), in: RoundedRectangle(cornerRadius: 5)) }
                    HStack {
                        Text(model.screen == .menu ? "론박스터디 · 면접반" : model.modeTitle)
                            .font(model.screen == .prep ? .title.bold() : .subheadline)
                            .foregroundStyle(model.screen == .prep ? ink : teal)
                        Spacer()
                        if (model.screen == .menu || model.screen == .prep) && !model.isPortalPractice {
                            Menu {
                                ForEach(InterviewPracticePolicy.tracks, id: \.self) { track in
                                    Button(track) { model.changeTrack(track) }.accessibilityIdentifier("practice.track.\(track)")
                                }
                            } label: { Text(model.track + " ▾").font(.headline).padding(12).background(.white, in: RoundedRectangle(cornerRadius: 12)) }
                            .accessibilityIdentifier("practice.track")
                        } else { Text(model.record?.track ?? model.track).font(.subheadline).foregroundStyle(teal) }
                    }
                    }
                    content
                    if model.screen != .live && !model.sessionLoading && !compactNotice.isEmpty {
                        Text(compactNotice).font(.footnote).foregroundStyle(teal).frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14).background(teal.opacity(0.07), in: RoundedRectangle(cornerRadius: 14))
                    }
                }.padding(24).id("practice.top")
            }
            .background(Color(red: 246/255, green: 248/255, blue: 250/255)).foregroundStyle(ink)
            .navigationTitle("모의면접").navigationBarTitleDisplayMode(.inline).tint(teal)
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button {
                    if model.screen == .live || model.screen == .jobReview { showExit = true }
                    else if model.navigateBack() { if let onClose { onClose() } else { dismiss() } }
                } label: {
                    Label(model.isNavigationRoot ? "닫기" : "뒤로", systemImage: model.isNavigationRoot ? "xmark" : "chevron.left")
                }.accessibilityIdentifier("practice.back")
            } }
            .sheet(isPresented: $model.videoPresented, onDismiss: { model.stopPlayback() }) {
                if let player = model.videoPlayer {
                    NavigationStack {
                        VStack(spacing: 0) {
                            VideoPlayer(player: player).frame(height: 280)
                            ScrollView {
                                VStack(alignment: .leading, spacing: 18) {
                                    Text("질문별 복기").font(.headline)
                                    ForEach(model.record?.turns ?? []) { turn in
                                        videoReviewTurn(turn)
                                    }
                                }.frame(maxWidth: .infinity, alignment: .leading).padding()
                            }
                        }
                            .navigationTitle("면접 영상").navigationBarTitleDisplayMode(.inline)
                            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("닫기") { model.stopPlayback() } } }
                    }
                }
            }
            .navigationDestination(isPresented: $showQuestionCatalog) { questionCatalog }
            .navigationDestination(isPresented: $showPracticeSettings) { practiceSettings }
            .sheet(isPresented: $showQuestionCatalog) { questionCatalog }
            .sheet(isPresented: $showPracticeSettings) { practiceSettings }
            .sheet(item: $editingCaption) { caption in
                if let turn = model.record?.turns.first(where: { $0.id == caption.number }) {
                PracticeRecordingCaptionEditor(caption: caption, player: AnyView(PracticeRecordedAnswerPlayer(model: model, turn: turn, tint: teal))) { text in
                    guard let id = model.record?.id else { return "기록을 다시 열어주세요." }
                    return await recordingCaptions.save(id, caption: caption, text: text) ? nil : recordingCaptions.saveError
                }
                }
            }
            .alert("면접을 마칠까요?", isPresented: $showExit) {
                Button("종료하고 기록 보기", role: .destructive) { model.stop() }
                Button("계속 면접하기", role: .cancel) {}
            } message: { Text("마이크와 카메라를 끄고 지금까지의 답변을 저장합니다.") }
            .alert(model.usesLocalAI ? "로컬 AI 피드백" : "무료 AI 테스트", isPresented: $model.needsConsent) {
                Button("기기에서만 연습") { model.start(allowAI: false) }
                Button("동의하고 테스트") { model.start(allowAI: true) }
                Button("취소", role: .cancel) {}
            } message: { Text(model.usesLocalAI ? "답변을 같은 Wi-Fi의 Mac에서 분석합니다. 외부 AI 서비스로 전송하지 않습니다. 답변 후 전사문과 피드백을 제공합니다." : "답변 음성이 Mac 서버를 거쳐 Google Gemini로 전송됩니다. 무료 서비스의 제품 개선에 이용될 수 있으므로 개인정보 없는 테스트용 답변만 사용해주세요.") }
            .alert("기록을 삭제할까요?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
                Button("삭제", role: .destructive) { if let deleting { model.delete(deleting.id) }; deleting = nil }
                Button("취소", role: .cancel) { deleting = nil }
            } message: { Text(model.archive.transport != nil ? "이 기기에 저장된 답변 음성과 영상이 삭제됩니다. 관리자에게 전송된 연습 기록은 유지됩니다." : "이 기기에 저장된 답변 음성과 영상도 삭제됩니다.") }
            .onChange(of: model.screen) { screen in
                DispatchQueue.main.async { scroll.scrollTo("practice.top", anchor: .top) }
                if screen == .result { model.refreshCLIResults(allowSubmission: model.canAutomaticallySubmitCurrentAnswers, currentOnly: true); model.refreshPracticeExamples() }
            }
            }
        }
        .interactiveDismissDisabled(model.screen == .live || model.screen == .jobReview)
        .task { if !initialLoad { initialLoad = true; await model.load(); if recordsOnly && model.portalAccount != nil { model.showRecords() } } }
        .task(id: captionRecordID) { await recordingCaptions.observe(captionRecordID) }
        .onChange(of: model.record?.adminSyncFingerprint) { _ in
            if let id = captionRecordID { Task { await recordingCaptions.refresh(id) } }
        }
        .onChange(of: phase) { value in if value == .background { model.background() } else if value == .active { model.foreground() } }
        .onDisappear { model.dispose() }
    }
    private var captionRecordID: String? {
        guard phase == .active, model.screen == .result, model.feedbackDeferred,
              let saved = model.record, !saved.turns.isEmpty else { return nil }
        return saved.id
    }
    private func videoReviewTurn(_ turn: PracticeTurn) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(turn.id). " + model.questionTitle(for: turn)).font(.headline)
            Text(turn.answer.isEmpty ? "저장된 답변 텍스트가 없습니다." : turn.answer).font(.subheadline)
            if let summary = turn.feedbackSummary, !summary.isEmpty {
                Text(summary).font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }
    private var compactNotice: String {
        switch model.notice {
        case "무료 AI 테스트 연결됨 · 테스트용 답변만 사용해주세요.": return "AI 연결됨"
        case "기기 내 녹음·재생 · AI 서버 연결 대기": return "AI 연결 대기"
        case "답변 음성은 이 기기에만 저장됩니다.", "음성은 이 기기에 저장되었습니다.": return "녹음은 이 기기에 저장됩니다."
        default: return model.notice
        }
    }
    private func action(_ label: String, primary: Bool = false, enabled: Bool = true, id: String = "", run: @escaping () -> Void) -> some View {
        Button(action: run) { Text(label).font(.body.weight(.semibold)).frame(maxWidth: .infinity).padding(.vertical, 14) }
            .foregroundStyle(primary ? .white : teal)
            .buttonStyle(PracticePressStyle(primary: primary, tint: teal)).disabled(!enabled).opacity(enabled ? 1 : 0.45).accessibilityIdentifier(id)
    }
    private func practiceDropdown<Options: View>(title: String, value: String, id: String, @ViewBuilder options: () -> Options) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Menu { options() } label: {
                HStack(spacing: 6) {
                    Text(value).font(.subheadline).lineLimit(1).minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.down").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                }
                .foregroundStyle(ink).padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 48)
                .background(.white, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.gray.opacity(0.28), lineWidth: 1))
            }
            .buttonStyle(.plain).disabled(model.sessionLoading)
            .accessibilityLabel(title).accessibilityValue(value).accessibilityIdentifier(id)
        }.frame(maxWidth: .infinity)
    }
    @ViewBuilder private var content: some View {
        switch model.screen {
        case .menu:
            Text("모의면접").font(.title.bold())
            action("직무(전공) 연습모드     ›", id: "practice.mode.job") { model.select("job") }
            action("인성 연습모드     ›", id: "practice.mode.personality") { model.select("personality") }
            action("실전 모의면접 (AI)     ›", id: "practice.mode.ai") { model.select("ai") }
                        action("내 면접 기록", id: "practice.records") { model.showRecords() }
            if !model.bridgeReady { action("AI 연결 다시 확인") { Task { await model.load() } } }
        case .prep:
            if model.isPortalPractice && !model.catalogLoaded && !model.sessionLoading {
                Text("문항 목록을 불러오지 못했습니다. 로그인 상태와 연결을 확인한 뒤 다시 시도해주세요.").font(.subheadline).foregroundStyle(.secondary)
                action("문항 목록 다시 불러오기", primary: true) { Task { await model.load() } }
            } else if isBetaPreparation {
                betaPreparation
            } else {
                practiceSelectionControls
            if model.showsInterviewer {
            PracticePreparationMedia(media: model.media, cameraEnabled: true, combined: true)
            Toggle("내 모습과 답변 영상 녹화", isOn: $model.recordVideo).accessibilityIdentifier("practice.video-toggle")
            Text("영상은 기기에만 저장됩니다.").font(.caption).foregroundStyle(.secondary)
            }
            if model.questions.isEmpty && !model.sessionLoading { Text(model.isPortalPractice ? "선택 조건에 맞는 공개 승인 문항이 없습니다. 분야나 지역을 변경해주세요." : "해당 직렬에 준비된 질문이 없습니다.").font(.subheadline) }
            action(model.sessionLoading ? "준비 중…" : "연습 시작", primary: true, enabled: !model.sessionLoading && !model.questions.isEmpty && !model.videoSaving && (!model.usesPC || model.usesOnDemandFeedback || model.bridgeReady), id: "interview.start") { model.start() }
            if model.usesPC && !model.usesOnDemandFeedback && !model.bridgeReady { action("음성 분석 연결 다시 확인") { Task { await model.load() } } }
            action("내 면접 기록", id: "practice.records") { model.showRecords() }
            }
        case .live:
            if !model.feedbackDeferred && !model.usesPC && (model.mode == "job" || model.mode == "personality") {
                Toggle("실시간 자막", isOn: Binding(get: { model.liveCaptionsEnabled }, set: { model.setLiveCaptions($0) }))
                    .accessibilityIdentifier("practice.live-captions")
            }
            HStack {
                Text("질문 \(model.number) / \(model.questions.count)").font(.headline); Spacer()
                Button("다시 듣기") { model.speakQuestion() }.disabled(model.answering || model.countdown != nil).accessibilityIdentifier("practice.replay")
            }
            Text(String(format: "%d:%02d / %d:%02d", model.elapsed / 60, model.elapsed % 60, model.sessionLimitSeconds / 60, model.sessionLimitSeconds % 60)).font(.caption).monospacedDigit().foregroundStyle(.secondary)
            if model.showsInterviewer {
            PracticeConversationStage(media: model.media, meter: model.meter, talking: model.talking, preparing: model.countdown != nil, avatarURL: model.avatarURL, questionPlayer: model.questionPlayer)
            } else {
                VStack(spacing: 16) {
                    Image(systemName: model.talking ? "speaker.wave.2.fill" : "mic.fill")
                        .font(.system(size: 36)).foregroundStyle(teal)
                    PracticeVoiceIndicator(meter: model.meter, talking: model.talking, preparing: model.countdown != nil)
                }.frame(maxWidth: .infinity).padding(28)
                    .background(.white, in: RoundedRectangle(cornerRadius: 20))
                    .accessibilityIdentifier("practice.audio-only")
            }
            PracticeTurnStatus(meter: model.meter, talking: model.talking)
            if let countdown = model.countdown {
                Text("\(countdown)").font(.system(size: 44, weight: .semibold, design: .rounded)).monospacedDigit()
                    .frame(maxWidth: .infinity).accessibilityIdentifier("practice.start-countdown")
            } else {
                Text(model.question).accessibilityIdentifier("practice.question").font(.title2.bold()).multilineTextAlignment(.center).frame(maxWidth: .infinity)
            }
            if !model.questionAudioNotice.isEmpty {
                Text(model.questionAudioNotice).font(.footnote).foregroundStyle(.secondary)
                    .accessibilityIdentifier("practice.question-audio-notice")
            }
            if model.streamsCaptions && !model.transcript.isEmpty {
                Text(model.transcript).font(.subheadline).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(16)
                    .background(.white, in: RoundedRectangle(cornerRadius: 18))
            }
            action(model.countdown != nil ? "면접 준비 중" : model.talking ? "질문 듣는 중" : model.answering ? "답변 확인 중…" : "답변 완료 →", primary: true, enabled: !model.talking && !model.answering && model.recordingReady, id: "interview.answer") { model.answer() }
            action("면접 종료", id: "interview.end") { showExit = true }
        case .jobReview:
            jobReview
        case .result:
            result
        case .records:
            HStack {
                Text("내 면접 기록").font(.title2.bold())
                Spacer()
                Button("연습하기") { model.select(model.mode) }.font(.subheadline).frame(minHeight: 44).accessibilityIdentifier("practice.records-home")
            }
            Text("날짜별로 녹음과 답변을 확인하세요.").font(.footnote).foregroundStyle(.secondary)
            if let onWebRecords { Button("기존 웹 기록 보기") { model.stopPlayback(); onWebRecords() }.font(.caption).accessibilityIdentifier("practice.web-records") }
            if !model.archiveNotice.isEmpty { Text(model.archiveNotice).font(.caption).foregroundStyle(.secondary) }
            if model.visibleRecords.isEmpty { Text("아직 저장된 기록이 없습니다.").font(.subheadline).padding(.vertical, 20) }
            ForEach(model.visibleRecords) { record in
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(InterviewRecordDisplay.name(record.createdAt)).font(.headline)
                            Text(([record.track] + [record.fieldLabel, record.region].compactMap { $0 }.filter { !$0.isEmpty } + ["질문 \(record.turns.count)개"]).joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                        Spacer(minLength: 8)
                        Menu { Button("기록 삭제", role: .destructive) { deleting = record } } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44) }.accessibilityLabel("기록 관리")
                    }
                    Divider()
                    HStack(spacing: 22) {
                        Button { model.showRecord(record) } label: { Text("기록 보기").frame(minHeight: 44).contentShape(Rectangle()) }.accessibilityIdentifier("practice.record-open.\(record.id)")
                        if model.hasVideo(record) { Button { model.playVideo(record) } label: { Label("영상 보기", systemImage: "play.circle").frame(minHeight: 44).contentShape(Rectangle()) }.accessibilityIdentifier("practice.record-video.\(record.id)") }
                        Spacer(minLength: 0)
                    }.font(.subheadline.weight(.semibold)).frame(minHeight: 44).buttonStyle(.plain)
                }.padding(.horizontal, 16).padding(.vertical, 10).background(.white, in: RoundedRectangle(cornerRadius: 16))
            }

        }
    }
    private var isBetaPreparation: Bool { model.isPortalPractice && model.configurableQuestions }
    private var selectedFieldLabel: String { model.contentFields.first { $0.id == model.selectedField }?.label ?? "전체 분야" }
    private var selectionSummary: String {
        selectedFieldLabel + (model.mode == "job" && !model.selectedRegion.isEmpty ? " · " + model.selectedRegion : "")
    }
    private func preparationRow(_ title: String, subtitle: String, icon: String, id: String, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 14) {
                Image(systemName: icon).font(.title3).foregroundStyle(teal).frame(width: 28)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.body.weight(.semibold)).foregroundStyle(ink)
                    Text(subtitle).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            }.frame(maxWidth: .infinity, minHeight: 58, alignment: .leading).padding(.horizontal, 18).padding(.vertical, 8)
                .contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityIdentifier(id)
    }
    private var betaPreparation: some View {
        VStack(alignment: .leading, spacing: 24) {
            practiceSelectionControls.disabled(model.starting || model.sessionLoading)
            Text("연습 시작 시 마이크 권한을 허용해주세요. 허용하기 전에는 면접이 시작되지 않습니다.").font(.footnote).foregroundStyle(.secondary)
            action(model.starting ? "마이크 확인 중…" : model.sessionLoading ? "준비 중…" : "연습 시작", primary: true,
                   enabled: !model.starting && !model.sessionLoading && !model.catalogQuestions.isEmpty && !model.videoSaving,
                   id: "practice.quick-start") { model.start() }
            VStack(spacing: 0) {
                preparationRow("질문 골라 연습", subtitle: "분야별 질문 · 즐겨찾기", icon: "list.bullet", id: "practice.question-catalog") {
                    favoritesOnly = false; showQuestionCatalog = true
                }.disabled(model.starting || model.sessionLoading)
                Divider().padding(.leading, 60)
                preparationRow("내 면접 기록", subtitle: "지난 답변 다시 듣기", icon: "clock.arrow.circlepath", id: "practice.records") { model.showRecords() }
            }.background(.white, in: RoundedRectangle(cornerRadius: 20))
        }
    }
    @ViewBuilder private var practiceSelectionControls: some View {
            if model.configurableQuestions, model.isPortalPractice {
                HStack(alignment: .top, spacing: 12) {
                    practiceDropdown(title: model.mode == "personality" ? "인성 분야" : "내용 분야", value: model.contentFields.first { $0.id == model.selectedField }?.label ?? "전체 분야", id: "practice.content-field") {
                        Button("전체 분야") { model.changeField("") }
                        ForEach(model.contentFields) { field in
                            Button(field.label) { model.changeField(field.id) }
                        }
                    }
                    if model.mode == "job" {
                        practiceDropdown(title: "기출 지역", value: model.selectedRegion.isEmpty ? "전체 지역" : model.selectedRegion, id: "practice.region") {
                            Button("전체 지역") { model.changeRegion("") }
                            ForEach(model.availableRegions, id: \.self) { region in
                                Button(region) { model.changeRegion(region) }
                            }
                        }
                    }
                }
            }
            if model.configurableQuestions {
                practiceDropdown(title: "연습 문항 수", value: "\(model.selectedQuestionCount)문항", id: model.mode == "personality" ? "practice.personality-count" : "practice.job-count") {
                    ForEach([3, 5, 10, 15, 20], id: \.self) { count in
                        Button("\(count)문항") { model.setPracticeQuestionCount(count) }
                    }
                }
            }
    }
    private var practiceSettings: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    practiceSelectionControls
                    if model.questions.isEmpty && !model.sessionLoading {
                        Text("선택한 조건에 맞는 질문이 없습니다. 분야나 지역을 변경해주세요.").font(.subheadline).foregroundStyle(.secondary)
                    }
                    action(model.sessionLoading ? "준비 중…" : "이 설정으로 연습하기", primary: true,
                           enabled: !model.sessionLoading && !model.questions.isEmpty && !model.videoSaving,
                           id: "interview.start") { showPracticeSettings = false; model.start() }
                }.padding(24)
            }
            .background(Color(red: 246/255, green: 248/255, blue: 250/255))
            .navigationTitle("연습 설정").navigationBarTitleDisplayMode(.inline).tint(teal)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("완료") { showPracticeSettings = false } } }
        }
    }
    private var scopedCatalogQuestions: [PracticeQuestion] {
        model.catalogQuestions.filter { !favoritesOnly || model.favoriteQuestionIDs.contains($0.id) }
    }
    private var answeredCatalogCount: Int {
        scopedCatalogQuestions.filter { PracticeAnswerFilter.answered.includes(model.questionProgress[$0.id]) }.count
    }
    private var listedQuestions: [PracticeQuestion] {
        scopedCatalogQuestions.filter { answerFilter.includes(model.questionProgress[$0.id]) }
    }
    private var emptyCatalogMessage: String {
        switch answerFilter {
        case .answered: return "선택한 조건에 답변 완료한 질문이 없습니다."
        case .unanswered: return "선택한 조건에 답변 미완료 질문이 없습니다."
        case .all: return favoritesOnly ? "선택한 조건에 즐겨찾기한 질문이 없습니다. 질문 목록에서 별을 눌러 저장해 보세요." : "선택한 조건에 맞는 질문이 없습니다. 분야나 지역을 변경해주세요."
        }
    }
    private var questionCatalog: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                practiceDropdown(title: "분야", value: model.contentFields.first { $0.id == model.selectedField }?.label ?? "전체 분야", id: "practice.catalog-field") {
                    Button("전체 분야") { model.changeField("") }
                    ForEach(model.contentFields) { field in
                        Button(field.label) { model.changeField(field.id) }
                    }
                }
                Picker("질문 보기", selection: $favoritesOnly) {
                    Text("전체 질문").tag(false)
                    Text("즐겨찾기").tag(true)
                }.pickerStyle(.segmented).accessibilityIdentifier("practice.catalog-favorites-only")
                Picker("답변 상태", selection: $answerFilter) {
                    ForEach(PracticeAnswerFilter.allCases) { filter in Text(filter.label).tag(filter) }
                }.pickerStyle(.segmented).accessibilityIdentifier("practice.catalog-answer-filter")
                Text("질문 \(listedQuestions.count)개 · 완료 \(answeredCatalogCount) · 미완료 \(scopedCatalogQuestions.count - answeredCatalogCount)" + (model.mode == "job" && !model.selectedRegion.isEmpty ? " · \(model.selectedRegion)" : ""))
                    .font(.subheadline).foregroundStyle(.secondary)
                    .accessibilityIdentifier("practice.catalog-counts")
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if listedQuestions.isEmpty {
                            Text(emptyCatalogMessage)
                                .font(.subheadline).foregroundStyle(.secondary).padding(.vertical, 24)
                        }
                        ForEach(listedQuestions, id: \.id) { question in
                            VStack(alignment: .leading, spacing: 12) {
                                HStack(alignment: .top, spacing: 12) {
                                    Text(question.displayPrompt).font(.body).frame(maxWidth: .infinity, alignment: .leading)
                                    Button { model.toggleFavorite(question.id) } label: {
                                        Image(systemName: model.favoriteQuestionIDs.contains(question.id) ? "star.fill" : "star")
                                            .font(.title3).foregroundStyle(teal).frame(width: 44, height: 44)
                                    }
                                    .accessibilityLabel(model.favoriteQuestionIDs.contains(question.id) ? "즐겨찾기 해제" : "즐겨찾기 추가")
                                    .accessibilityIdentifier("practice.favorite.\(question.id)")
                                }
                                let labels = model.contentFields.filter { question.fieldIDs?.contains($0.id) == true }.map(\.label)
                                if !labels.isEmpty { Text(labels.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
                                Text((model.questionProgress[question.id] ?? PracticeQuestionProgress()).label)
                                    .font(.caption).foregroundStyle((model.questionProgress[question.id]?.count ?? 0) > 0 ? teal : .secondary)
                                    .accessibilityIdentifier("practice.question-progress.\(question.id)")
                                action("이 질문 연습하기", enabled: !model.sessionLoading && !model.videoSaving, id: "practice.question-start.\(question.id)") {
                                    showQuestionCatalog = false
                                    model.start(questionIDs: [question.id])
                                }
                            }.padding(16).background(.white, in: RoundedRectangle(cornerRadius: 16))
                        }
                    }
                }
            }
            .padding(20).background(Color(red: 246/255, green: 248/255, blue: 250/255))
            .navigationTitle("질문 골라 연습").navigationBarTitleDisplayMode(.inline)
            .onAppear { model.refreshQuestionProgress() }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("닫기") { showQuestionCatalog = false } } }
            .tint(teal)
        }
    }
    private var jobReview: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("답변 돌아보기").font(.title.bold())
            Text("질문 \(model.number) / \(model.questions.count)").font(.caption).foregroundStyle(teal)
            Text(model.question).font(.title3.weight(.semibold))
            if let turn = model.record?.turns.first(where: { $0.id == model.number }) {
                Text("답변 \(Int(turn.duration))초").font(.caption).foregroundStyle(.secondary)
                PracticeRecordedAnswerPlayer(model: model, turn: turn, tint: teal)
                if !turn.answer.isEmpty { DisclosureGroup("나의 답변") { Text(turn.answer).font(.body) } }
                if !model.feedbackDeferred, let feedback = turn.analysis {
                    Text("AI 연습 피드백").font(.headline)
                    ForEach(["summary", "strength", "improvement"], id: \.self) { key in
                        if let value = key == "summary" ? turn.feedbackSummary : feedback[key], !value.isEmpty { Text(value).accessibilityIdentifier("practice.feedback.\(turn.id).\(key)").font(.subheadline) }
                    }
                } else if model.feedbackDeferred {
                    Text("답변을 저장했습니다. 녹음 자막은 연습 결과에서 확인할 수 있습니다.")
                        .font(.subheadline).foregroundStyle(.secondary)
                } else {
                    Text(model.usesOnDemandFeedback && turn.analysisRequestID == nil ? "답변을 저장했습니다. 연습을 마친 뒤 결과에서 피드백을 요청할 수 있습니다." : turn.analysisPending ? "AI 분석 중 · 결과는 자동 저장됩니다." : turn.analysisError ? "AI 분석 실패 · 녹음은 저장됐습니다." : "AI 미연결 · 녹음을 듣고 점검해 보세요.")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            } else { Text("저장된 답변이 없습니다. 마이크와 저장 공간을 확인해주세요.").foregroundStyle(.secondary) }
            if !model.feedbackDeferred { DisclosureGroup("답변 점검하기") {
                VStack(alignment: .leading, spacing: 8) {
                Text("질문의 핵심에 먼저 답했나요?")
                Text("전공 용어와 근거를 정확하게 설명했나요?")
                Text("실무 상황이나 적용 예시를 덧붙였나요?")
                }
            }.font(.subheadline).padding().frame(maxWidth: .infinity, alignment: .leading)
                .background(teal.opacity(0.06), in: RoundedRectangle(cornerRadius: 16)) }
            action(model.number >= model.questions.count ? "연습 결과 보기" : "다음 질문 →", primary: true, id: "practice.job-next") { model.nextJobQuestion() }
            action("연습 종료") { showExit = true }
        }
    }

    @ViewBuilder private func analysisContent(turn: PracticeTurn, record: PracticeRecord) -> some View {
                        if record.completed, !turn.assessment.isEmpty {
                            let grade = turn.overallAssessment
                            let confirmedCount = turn.assessment.filter { $0.status != "uncertain" }.count
                            let mixed = confirmedCount > 0 && confirmedCount < turn.assessment.count
                            HStack(spacing: 12) {
                                Text(grade == "O" ? "○" : grade == "partial" ? "△" : grade == "X" ? "×" : "—")
                                    .font(.system(size: 40, weight: .semibold))
                                    .foregroundStyle(grade == "O" ? Color.teal : grade == "partial" ? Color.orange : grade == "X" ? Color.red : Color.secondary)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(mixed ? "일부 항목 확인" : grade == "O" ? "충족" : grade == "partial" ? "부분 충족" : grade == "X" ? "미충족" : "판정 보류").font(.headline)
                                    Text(mixed ? "확인된 항목 \(confirmedCount)/\(turn.assessment.count) · 나머지 항목은 녹음 확인 필요" : "답변 전체 · 예시답변 기준").font(.caption).foregroundStyle(.secondary)
                                }
                            }.accessibilityIdentifier("practice.overall-grade.\(turn.id)")
                            DisclosureGroup("판정 근거") {
                                VStack(alignment: .leading, spacing: 12) {
                                    ForEach(turn.assessment) { item in
                                        VStack(alignment: .leading, spacing: 6) {
                                            Text(item.label + " · " + item.statusLabel).font(.subheadline.weight(.medium))
                                            Text(item.reason).font(.subheadline)
                                            Text(item.claim).font(.caption).foregroundStyle(.secondary)
                                            if !item.quote.isEmpty { Text("나의 답변: “" + item.quote + "”").font(.caption).foregroundStyle(.secondary) }
                                        }
                                    }
                                }
                            }
                        } else if record.mode == "job", turn.analysis != nil, !model.usesPC {
                            Text("항목별 판정 기준 미등록").font(.caption).foregroundStyle(.secondary)
                        }
                        if let status = turn.analysisNotice, !status.isEmpty {
                            Text(status).accessibilityIdentifier("practice.analysis-notice.\(turn.id)").font(.caption).foregroundStyle(.secondary)
                        }
                        if turn.analysisPending {
                            HStack(spacing: 8) {
                                ProgressView()
                                Text("답변 분석 중…").font(.subheadline)
                            }.accessibilityIdentifier("practice.analysis-progress.\(turn.id)")
                        }
                        if !model.feedbackDeferred, let feedback = turn.analysis {
                            Text("AI 연습 피드백").font(.caption).foregroundStyle(teal)
                            ForEach(["summary", "strength", "improvement", "nextPractice"], id: \.self) { key in
                                if let value = key == "summary" ? turn.feedbackSummary : feedback[key], !value.isEmpty { Text(value).accessibilityIdentifier("practice.feedback.\(turn.id).\(key)").font(.subheadline) }
                            }
                        } else if !turn.analysisPending && turn.analysisNotice == nil {
                            Text(turn.analysisState == "queued" ? "분석 순서를 기다리고 있습니다. 다른 질문을 연습해도 됩니다." : turn.analysisPending ? "답변을 저장하고 피드백을 준비하고 있습니다." : turn.analysisError ? "분석 상태를 확인해야 합니다. 자동으로 다시 실행하지 않습니다." : (model.usesOnDemandFeedback && turn.analysisRequestID == nil ? "피드백은 요청한 답변에만 제공됩니다." : "AI 평가 미연결")).font(.caption).foregroundStyle(.secondary)
                        }
    }
    private var result: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("면접 결과").font(.title.bold())
            if model.canRepeatJobQuestions {
                action("같은 질문으로 다시 연습", id: "practice.job-repeat") { model.repeatJobQuestions() }
            }
            if let record = model.record {
                Text("질문 \(record.turns.count)개").font(.subheadline).foregroundStyle(teal)
                if model.feedbackDeferred, !record.turns.isEmpty {
                    if recordingCaptions.error {
                        Text("녹음 자막을 불러오지 못했습니다. 연결 상태를 확인하고 기록을 다시 열어주세요.").font(.footnote)
                    } else if recordingCaptions.showsEstimate {
                        Text(recordingCaptions.estimateMessage).font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if model.videoSaving { Text("영상 저장 중…").accessibilityIdentifier("practice.video-saving") }
                if record.video != nil { action("면접 영상 보기", id: "practice.video-play") { model.playVideo() } }
                ForEach(record.turns) { turn in
                    VStack(alignment: .leading, spacing: 10) {
                        Text("\(turn.id). " + model.questionTitle(for: turn)).font(.headline)
                        Text("\(Int(turn.duration))초").font(.caption).foregroundStyle(.secondary)
                        PracticeRecordedAnswerPlayer(model: model, turn: turn, tint: teal)
                        if model.feedbackDeferred {
                            Text("녹음 자막").font(.subheadline.weight(.semibold))
                            Text(recordingCaptions.caption(turn.id)).font(.subheadline).textSelection(.enabled)
                                .accessibilityIdentifier("practice.recording-caption.\(turn.id)")
                            if let caption = recordingCaptions.rows.first(where: { $0.number == turn.id }), caption.status == "completed" {
                                if caption.studentText != nil { Text("직접 수정한 자막").font(.caption).foregroundStyle(.secondary) }
                                if recordingCaptions.canEdit { Button("자막 수정") { editingCaption = caption }.accessibilityIdentifier("practice.caption-edit.\(turn.id)") }
                            }
                        } else {
                            if !turn.answer.isEmpty {
                                DisclosureGroup("나의 답변") { Text(turn.answer).font(.subheadline) }
                            } else if !turn.analysisPending && !model.usesOnDemandFeedback {
                                Text("인식된 답변 없음").font(.caption).foregroundStyle(.secondary)
                            }
                            if model.usesOnDemandFeedback, turn.analysis != nil {
                                DisclosureGroup("피드백 보기") { analysisContent(turn: turn, record: record) }
                                    .accessibilityIdentifier("practice.feedback-view.\(turn.id)")
                            } else {
                                if model.canRequestFeedback(for: turn) {
                                    action("피드백 받기", id: "practice.feedback-request.\(turn.id)") { model.requestFeedback(turn.id) }
                                }
                                analysisContent(turn: turn, record: record)
                            }
                        }
                        if record.completed, record.finished != false, let example = model.exampleAnswer(for: turn) {
                            DisclosureGroup("예시답변") {
                                VStack(alignment: .leading, spacing: 8) {
                                    Text(example).font(.subheadline).textSelection(.enabled)
                                    Text(record.mode == "job" ? "답변의 핵심 내용과 구성을 참고해 연습해보세요." : "학습 참고용 · 공식 정답이 아닙니다.").font(.caption).foregroundStyle(.secondary)
                                }.padding(.top, 6)
                            }.accessibilityIdentifier("practice.example.\(turn.id)")
                        } else if record.completed, record.finished != false, turn.exampleChecked == true {
                            Text("등록된 예시답변이 없습니다.").font(.caption).foregroundStyle(.secondary)
                        }
                    }.padding().background(.white, in: RoundedRectangle(cornerRadius: 18))
                }
                if record.completed, record.finished != false {
                    if model.examplesLoading { Text("예시답변을 불러오는 중…").font(.caption).foregroundStyle(.secondary) }
                    if !model.exampleNotice.isEmpty {
                        Text(model.exampleNotice).font(.caption).foregroundStyle(.secondary)
                        action("예시답변 다시 불러오기", id: "practice.examples-retry") { model.refreshPracticeExamples() }
                    }
                }
            }
            action("재생 중지") { model.stopPlayback() }
            if !model.feedbackDeferred && model.usesPC && model.record?.turns.contains(where: { $0.analysisState == "connection_required" }) == true {
                action("연결 다시 확인") { model.refreshCLIResults(allowSubmission: true, currentOnly: true) }
            }
            action("다시 연습하기", primary: true) { model.select(model.mode) }
            action("내 면접 기록", id: "practice.records") { model.showRecords() }
            action(model.isPortalPractice ? "연습 홈으로" : "모의면접 메뉴", id: "practice.home") { model.stopPlayback(); model.screen = model.isPortalPractice ? .prep : .menu }
        }.disclosureGroupStyle(PracticeDisclosureStyle())
    }
}

private struct PracticeDisclosureStyle: DisclosureGroupStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func makeBody(configuration: Configuration) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) {
                    configuration.isExpanded.toggle()
                }
            } label: {
                HStack {
                    configuration.label
                    Spacer(minLength: 12)
                    Image(systemName: configuration.isExpanded ? "chevron.up" : "chevron.down")
                        .font(.caption.weight(.semibold)).accessibilityHidden(true)
                }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }.buttonStyle(.plain)
                .accessibilityValue(configuration.isExpanded ? "펼쳐짐" : "접힘")
                .accessibilityHint(configuration.isExpanded ? "접기" : "펼치기")
            if configuration.isExpanded { configuration.content }
        }
    }
}

private struct PracticePressStyle: ButtonStyle {
    let primary: Bool
    let tint: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(primary ? tint : Color.white, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).fill(Color.black.opacity(configuration.isPressed ? 0.055 : 0)))
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.955 : 1)
            .offset(y: configuration.isPressed && !reduceMotion ? 1.5 : 0)
            .shadow(color: .black.opacity(configuration.isPressed ? 0.025 : 0.06), radius: configuration.isPressed ? 2 : 7, y: configuration.isPressed ? 1 : 3)
            .animation(reduceMotion ? nil : .spring(response: configuration.isPressed ? 0.2 : 0.3, dampingFraction: 0.76), value: configuration.isPressed)
            .contentShape(RoundedRectangle(cornerRadius: 16))
    }
}

struct PracticePreparationMedia: View {
    @ObservedObject var media: InterviewMedia
    let cameraEnabled: Bool
    var combined = false
    var stopCameraWithMic = true
    @State private var detectedInput = false
    @State private var attempted = false
    @State private var permissionDenied = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    private var status: String {
        if permissionDenied { return "마이크 권한 필요" }
        if detectedInput { return "마이크 입력 확인됨" }
        if media.micOn { return "말해보세요" }
        return attempted ? "입력이 감지되지 않았습니다" : "마이크 테스트"
    }
    var body: some View {
        VStack(spacing: 12) {
            if cameraEnabled {
                ZStack {
                    RoundedRectangle(cornerRadius: 23).fill(Color(red: 220/255, green: 229/255, blue: 233/255))
                    if media.cameraOn { InterviewCameraPreview(media: media) }
                    else { Text("카메라 미리보기").font(.subheadline).foregroundStyle(.secondary) }
                }.frame(width: 216, height: 288).clipShape(RoundedRectangle(cornerRadius: 23)).frame(maxWidth: .infinity)
                    .accessibilityIdentifier("practice.prep-camera")
                    .accessibilityValue(media.cameraReady ? "camera-ready" : "camera-pending")
                if combined {
                    Button(media.cameraOn || media.micOn ? "카메라·마이크 끄기" : "카메라·마이크 켜기") {
                        if media.cameraOn || media.micOn { media.stop() }
                        else { detectedInput = false; attempted = true; media.startCamera(); media.toggleMic() }
                    }.buttonStyle(.bordered).accessibilityIdentifier("practice.camera-mic-test")
                    if !media.message.isEmpty { Text(media.message).font(.caption).foregroundStyle(.secondary) }
                } else {
                    Button(media.cameraOn ? "카메라 끄기" : "카메라 켜기") { media.toggleCamera() }
                        .buttonStyle(.bordered).accessibilityIdentifier("practice.camera-test")
                }
            }
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Label(status, systemImage: permissionDenied ? "mic.slash" : detectedInput ? "checkmark.circle.fill" : "mic")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(detectedInput && !permissionDenied ? Color.teal : Color.primary)
                        .accessibilityIdentifier("practice.mic-status")
                    Spacer()
                    if permissionDenied {
                        Button("설정 열기") {
                            if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                        }.accessibilityIdentifier("practice.mic-settings")
                    } else if !combined || !cameraEnabled {
                        Button(media.micOn ? "종료" : "테스트하기") {
                            if media.micOn { media.stopMic() }
                            else { detectedInput = false; attempted = true; media.toggleMic() }
                        }.accessibilityIdentifier("practice.media")
                    }
                }.buttonStyle(.bordered).controlSize(.small)
                if media.micOn {
                    ProgressView(value: media.level)
                        .animation(.linear(duration: 0.05), value: media.level)
                        .accessibilityLabel("마이크 입력 음량")
                }
                if !permissionDenied && media.message.contains("못했습니다") {
                    Text(media.message).font(.caption).foregroundStyle(.secondary)
                }
            }.padding(16).background(.white, in: RoundedRectangle(cornerRadius: 16))
        }
        .onAppear { permissionDenied = AVAudioSession.sharedInstance().recordPermission == .denied }
        .onChange(of: phase) { value in
            if value == .active { permissionDenied = AVAudioSession.sharedInstance().recordPermission == .denied }
        }
        .onChange(of: media.micOn) { enabled in
            permissionDenied = AVAudioSession.sharedInstance().recordPermission == .denied
            if !enabled && combined && cameraEnabled && stopCameraWithMic { media.stopCamera() }
        }
        .onChange(of: media.level) { value in
            if media.micOn && value > 0.05 && media.message != "주변 소음 확인 중…" { detectedInput = true }
        }
    }
}
private struct PracticeConversationStage: View {
    @ObservedObject var media: InterviewMedia
    let meter: PracticeMeter
    let talking: Bool
    let preparing: Bool
    let avatarURL: URL?
    let questionPlayer: AVPlayer?
    @Environment(\.scenePhase) private var phase
    var body: some View {
        if let url = avatarURL {
            GeometryReader { geometry in
                HStack(spacing: 0) {
                    ZStack(alignment: .bottomLeading) {
                        if let questionPlayer {
                            InterviewQuestionVideo(player: questionPlayer)
                        } else {
                            InterviewAvatarVideo(url: url, paused: phase != .active)
                        }
                        VStack(alignment: .leading) {
                            Text("AI 면접관").font(.caption2.weight(.medium))
                                .padding(7).background(.ultraThinMaterial, in: Capsule())
                            Spacer()
                            if talking && !preparing {
                                PracticeVoiceIndicator(meter: meter, talking: true, preparing: false)
                                    .padding(8).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                            }
                        }.padding(8)
                    }.frame(width: geometry.size.width * 0.5, height: geometry.size.height)
                        .clipped()
                        .overlay(Rectangle().strokeBorder(Color.teal.opacity(talking && !preparing ? 0.8 : 0), lineWidth: 2))
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("AI 면접관 동작 영상").accessibilityIdentifier("practice.avatar")
                        .accessibilityValue(url.lastPathComponent)
                    PracticeLiveCamera(media: media, meter: meter, talking: talking, preparing: preparing,
                                       height: geometry.size.height, showIndicator: !talking || preparing, joined: true)
                        .frame(width: geometry.size.width * 0.5)
                        .overlay(alignment: .topLeading) {
                            Text("내 모습").font(.caption2.weight(.medium)).padding(7)
                                .background(.ultraThinMaterial, in: Capsule()).padding(8)
                        }
                        .overlay(Rectangle().strokeBorder(Color.teal.opacity(!talking && !preparing ? 0.8 : 0), lineWidth: 2))
                }.clipShape(RoundedRectangle(cornerRadius: 20))
            }.aspectRatio(8.0/7.0, contentMode: .fit)
        } else {
            // Preserve the working full-size camera until the actual video asset is available.
            PracticeLiveCamera(media: media, meter: meter, talking: talking, preparing: preparing)
        }
    }
}

private struct PracticeLiveCamera: View {
    @ObservedObject var media: InterviewMedia
    let meter: PracticeMeter
    let talking: Bool
    let preparing: Bool
    var height: CGFloat? = nil
    var showIndicator = true
    var joined = false
    var body: some View {
        Group {
            if let height { surface.frame(height: height) }
            else { surface.aspectRatio(3/4, contentMode: .fit).frame(maxWidth: 260).frame(maxWidth: .infinity) }
        }.accessibilityIdentifier("practice.live-camera")
            .accessibilityValue(media.cameraReady ? "camera-ready" : "camera-pending")
    }
    private var surface: some View {
        ZStack(alignment: .bottomTrailing) {
            ZStack {
                RoundedRectangle(cornerRadius: 24).fill(Color(red: 220/255, green: 229/255, blue: 233/255))
                if media.cameraOn { InterviewCameraPreview(media: media) }
                else {
                    VStack(spacing: 12) {
                        Image(systemName: "person.crop.rectangle").font(.system(size: 34))
                        Text("내 모습 미리보기").font(.subheadline)
                        Button("카메라 켜기") { media.toggleCamera() }.buttonStyle(.bordered)
                        if !media.message.isEmpty { Text(media.message).font(.caption).multilineTextAlignment(.center) }
                    }.padding().foregroundStyle(.secondary)
                }
            }.clipShape(RoundedRectangle(cornerRadius: joined ? 0 : 24))
                .overlay(alignment: .topTrailing) {
                    PracticeRecordingStatus(media: media).padding(8)
                }
            if showIndicator {
                PracticeVoiceIndicator(meter: meter, talking: talking, preparing: preparing)
                    .padding(.horizontal, 10).padding(.vertical, 8)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14)).padding(8)
            }
        }
    }
}
private struct PracticeTurnStatus: View {
    @ObservedObject var meter: PracticeMeter
    let talking: Bool
    var body: some View {
        VStack {
            Text(meter.hint).font(.title3.weight(.semibold)).foregroundStyle(talking ? Color.secondary : Color.teal).frame(maxWidth: .infinity)
            ProgressView(value: meter.remaining, total: InterviewAnswerGate.silenceSeconds).tint(.teal).opacity(!talking && meter.remaining < InterviewAnswerGate.silenceSeconds ? 1 : 0)
        }
    }
}
private struct PracticeVoiceIndicator: View {
    @ObservedObject var meter: PracticeMeter
    let talking: Bool
    let preparing: Bool
    private let weights: [CGFloat] = [0.45, 0.75, 1, 0.65, 0.4]
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: preparing ? "timer" : talking ? "speaker.wave.2.fill" : "mic.fill").font(.caption)
            HStack(alignment: .center, spacing: 3) {
                ForEach(weights.indices, id: \.self) { index in
                    Capsule().fill(Color.teal).frame(width: 3, height: 4 + CGFloat(meter.level) * 19 * weights[index])
                }
            }.frame(height: 24).animation(.easeOut(duration: 0.1), value: meter.level)
            Text(preparing ? "준비" : talking ? "질문" : "답변").font(.caption2.weight(.medium))
        }.foregroundStyle(.teal).accessibilityLabel(preparing ? "면접 준비" : talking ? "면접관 질문 음성" : "내 답변 음성")
    }
}
private struct PracticeRecordingStatus: View {
    @ObservedObject var media: InterviewMedia
    var body: some View {
        if media.videoRecording {
            HStack(spacing: 4) {
                Circle().fill(.red).frame(width: 6, height: 6)
                Text("녹화 중").font(.caption2.weight(.semibold))
            }.padding(.horizontal, 7).padding(.vertical, 5)
                .background(.ultraThinMaterial, in: Capsule())
                .accessibilityElement(children: .combine).accessibilityIdentifier("practice.video-recording")
        }
    }
}

private struct PracticeRecordedAnswerPlayer: View {
    let model: PracticeModel
    let turn: PracticeTurn
    let tint: Color
    @ObservedObject var playback: PracticeAnswerPlayback
    init(model: PracticeModel, turn: PracticeTurn, tint: Color) {
        self.model = model; self.turn = turn; self.tint = tint
        self.playback = model.answerPlayback
    }
    var body: some View {
        RecordedAnswerPlayer(playback: playback, key: model.answerPlaybackKey(turn),
                             fallbackDuration: turn.duration, tint: tint, identifier: "practice.playback", suffix: String(turn.id),
                             toggle: { model.play(turn) }, prepare: { model.prepareAnswerPlayback(turn) })
    }
}

struct RecordedAnswerPlayer: View {
    @ObservedObject var playback: PracticeAnswerPlayback
    let key: String
    var fallbackDuration: TimeInterval = 0
    let tint: Color
    let identifier: String
    let suffix: String
    var canSeekBeforePrepare = true
    var loading = false
    var loadError: String? = nil
    let toggle: () -> Void
    let prepare: () -> Void
    private func time(_ seconds: TimeInterval) -> String {
        let value = seconds.isFinite ? Int(max(0, seconds)) : 0
        return String(format: "%d:%02d", value / 60, value % 60)
    }
    var body: some View {
        let active = playback.key == key
        let total = active ? playback.duration : max(0, fallbackDuration)
        let playing = active && playback.isPlaying
        let finished = active && total > 0 && playback.position >= total
        VStack(spacing: 10) {
            Button(action: toggle) {
                HStack(spacing: 9) {
                    Image(systemName: playing ? "pause.fill" : "play.fill")
                    Text(loading ? "음성 불러오는 중…" : playing ? "일시정지" : finished ? "다시 듣기" : active && playback.position > 0 ? "이어 듣기" : "내 답변 듣기")
                }.font(.body.weight(.semibold)).frame(maxWidth: .infinity).padding(.vertical, 12)
            }.foregroundStyle(tint).buttonStyle(PracticePressStyle(primary: false, tint: tint))
                .disabled(loading || (active && playback.isSeeking))
                .accessibilityIdentifier("\(identifier).toggle.\(suffix)")
                .accessibilityValue(playing ? "재생 중" : finished ? "재생 완료" : active && playback.position > 0 ? "일시정지" : "재생 대기")
            Slider(value: Binding(get: { active ? min(total, max(0, playback.position)) : 0 },
                                  set: { prepare(); playback.seek(to: $0) }),
                   in: 0...max(0.01, total), onEditingChanged: { editing in
                if editing { prepare(); playback.beginSeeking() }
                else { playback.endSeeking() }
            }).tint(tint).disabled(total <= 0 || (!active && !canSeekBeforePrepare))
                .accessibilityLabel("답변 재생 위치")
                .accessibilityIdentifier("\(identifier).seek.\(suffix)")
            HStack {
                Text(time(active ? playback.position : 0)); Spacer(); Text(time(total))
            }.font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("\(identifier).time.\(suffix)")
            if let error = loadError ?? (active ? playback.error : nil) {
                Text(error).font(.caption).foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("\(identifier).error.\(suffix)")
            }
        }
    }
}

#if DEBUG || INTERVIEW_TEST_APP
/// Isolated saved-answer catalog; no microphone, website, upload or paid API.
@MainActor public struct PracticeCatalogStatusFixture: View {
    private let mode: String
    public init(mode: String) { self.mode = mode }
    public var body: some View { InterviewPracticeView(catalogFixtureMode: mode) }
}
private extension InterviewPracticeView {
    init(catalogFixtureMode mode: String) {
        onClose = nil; onWebRecords = nil
        _recordingCaptions = StateObject(wrappedValue: PracticeRecordingCaptions(request: nil, save: nil))
        let model = PracticeModel()
        model.mode = mode; model.screen = .prep; model.sessionLoading = true
        model.questionTitleLoader = { _, _ in [:] }
        let account = "catalog-status-" + mode + "-" + UUID().uuidString
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(account)
        model.makeAccountStore = { _ in
            let store = try PracticeStore(root: root)
            var saved = PracticeRecord(id: "11111111-1111-4111-8111-111111111111", mode: mode, track: "공채")
            saved.accountID = account; saved.completed = true; saved.finished = true
            saved.turns = [PracticeTurn(id: 1, question: "저장한 답변 질문", audio: "1.wav", questionID: "status-done")]
            try store.save(saved)
            try Data(repeating: 0, count: 128).write(to: store.audio(saved.id, "1.wav"))
            return store
        }
        model.sessionLoader = {
            let first = mode == "job" ? "criminal_law_investigation" : "teamwork"
            let second = mode == "job" ? "domestic_maritime_law" : "failure"
            let rows: [[String: Any]] = [
                ["id": "status-done", "prompt": "저장한 답변 질문", "category": mode, "tracks": ["공채"], "fieldIds": [first]],
                ["id": "status-todo", "prompt": "아직 답변하지 않은 질문", "category": mode, "tracks": ["공채"], "fieldIds": [first]],
                ["id": "status-other", "prompt": "다른 분야의 질문", "category": mode, "tracks": ["공채"], "fieldIds": [second]]
            ]
            return ["accountId": account, "mode": mode, "track": "공채",
                    "fields": [["id": first, "label": "첫 번째 분야"], ["id": second, "label": "두 번째 분야"]], "questions": rows]
        }
        _model = StateObject(wrappedValue: model)
    }
}
#endif
