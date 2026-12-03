import AVFoundation
import SwiftUI

/// Vision uses bottom-left coordinates; both capture connections use portrait and mirroring.
/// Match resizeAspectFill so a shoulder cropped out of the visible preview cannot pass.
enum InterviewFramingGeometry {
    static func previewPoint(_ point: CGPoint, image: CGSize, preview: CGSize) -> CGPoint {
        let scale = max(preview.width / image.width, preview.height / image.height)
        return CGPoint(x: (point.x * image.width * scale - (image.width * scale - preview.width) / 2) / preview.width,
                       y: ((1 - point.y) * image.height * scale - (image.height * scale - preview.height) / 2) / preview.height)
    }
    static func previewRect(_ rect: CGRect, image: CGSize, preview: CGSize) -> CGRect {
        let topLeft = previewPoint(CGPoint(x: rect.minX, y: rect.maxY), image: image, preview: preview)
        let bottomRight = previewPoint(CGPoint(x: rect.maxX, y: rect.minY), image: image, preview: preview)
        return CGRect(x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y)
    }
}

struct InterviewBodyFrame {
    let shoulders: [CGPoint]
    let bounds: CGRect?
}

struct InterviewEnvironmentPolicy {
    static let faceGuide = CGRect(x: 0.27, y: 0.06, width: 0.46, height: 0.38)
    static let torsoGuide = CGRect(x: 0.08, y: 0.34, width: 0.84, height: 0.63)
    private(set) var faceSince: TimeInterval?
    private(set) var lastFaceAt: TimeInterval?
    private var lastVoiceAt: TimeInterval?
    private var lastVoiceSampleAt: TimeInterval?
    private var voicedSeconds: TimeInterval = 0
    static let minimumVoiceSeconds: TimeInterval = 2.5
    static let microphoneQuietSeconds: TimeInterval = 2
    var hasReadSentence: Bool { voicedSeconds >= Self.minimumVoiceSeconds }
    private(set) var microphonePassed = false
    private(set) var framingHint = "얼굴과 양쪽 어깨, 허리까지 화면에 보여주세요."
    mutating func face(_ faces: [CGRect], body: InterviewBodyFrame?, at now: TimeInterval) {
        if let lastFaceAt, now - lastFaceAt >= 0.75 { faceSince = nil }
        lastFaceAt = now
        var hint: String?
        if faces.isEmpty { hint = "얼굴이 잘 보이도록 정면을 바라봐주세요." }
        else if faces.count != 1 { hint = "화면에는 본인 한 명만 나오게 해주세요." }
        else if let face = faces.first {
            if face.width < 0.10 || face.height < 0.10 { hint = "카메라에 조금 더 가까이 앉아주세요." }
            else if !Self.faceGuide.contains(face) { hint = "얼굴을 테두리의 머리 부분에 맞춰주세요." }
            else if let body, body.shoulders.count == 2 {
                let shoulders = body.shoulders
                if !shoulders.allSatisfy({ Self.torsoGuide.contains($0) }) || abs(shoulders[0].x - shoulders[1].x) < 0.22 {
                    hint = "양쪽 어깨가 테두리 안에 보이도록 위치를 조정해주세요."
                } else if face.maxY > min(shoulders[0].y, shoulders[1].y) + 0.04 {
                    hint = "카메라를 정면에 두고 얼굴과 어깨가 함께 보이게 해주세요."
                } else if let bounds = body.bounds {
                    if bounds.minX < -0.02 || bounds.maxX > 1.02 || bounds.maxY > 0.98 || bounds.maxY < max(shoulders[0].y, shoulders[1].y) + 0.16 {
                        hint = "기기를 조금 멀리 두어 허리까지 화면에 들어오게 해주세요."
                    }
                } else { hint = "조명을 밝히고 상반신 전체가 보이게 해주세요." }
            } else { hint = "양쪽 어깨와 상반신이 잘 보이도록 기기를 조금 멀리 두세요." }
        }
        if let hint { faceSince = nil; framingHint = hint; return }
        if faceSince == nil { faceSince = now }
        framingHint = "좋습니다. 이 자세를 2초간 유지해주세요."
    }
    func framingProgress(at now: TimeInterval) -> Double {
        guard let faceSince, let lastFaceAt, now - lastFaceAt < 0.75 else { return 0 }
        return min(1, max(0, (now - faceSince) / 2))
    }
    func cameraPassed(at now: TimeInterval) -> Bool {
        guard let faceSince, let lastFaceAt else { return false }
        return now - faceSince >= 2 && now - lastFaceAt < 0.75
    }
    mutating func voice(level: Float, noise: Double, calibrating: Bool, at now: TimeInterval) {
        let delta = lastVoiceSampleAt.map { max(0, min(0.25, now - $0)) } ?? 0
        lastVoiceSampleAt = now
        guard !calibrating, noise < -30 else {
            lastVoiceAt = nil; voicedSeconds = 0; microphonePassed = false; return
        }
        if level >= 0.12 {
            voicedSeconds += delta; lastVoiceAt = now
            microphonePassed = false
        } else if hasReadSentence, let lastVoiceAt, now - lastVoiceAt >= Self.microphoneQuietSeconds {
            microphonePassed = true
        }
    }
}

@MainActor final class InterviewEnvironmentCheck: NSObject, ObservableObject {
    enum Stage: Int { case speaker, microphone, camera }
    var stage: Stage { !speakerPassed ? .speaker : !microphonePassed ? .microphone : .camera }
    @Published private(set) var speakerPassed = false
    @Published private(set) var speakerPlayed = false
    @Published private(set) var playing = false
    @Published private(set) var microphonePassed = false
    @Published private(set) var microphoneReady = false
    @Published private(set) var microphoneReadyToRead = false
    private var microphoneCheckStarted = false
    @Published private(set) var cameraPassed = false
    @Published private(set) var framingMessage = "카메라를 켜고 상반신을 테두리에 맞춰주세요."
    @Published private(set) var framingProgress: Double = 0
    @Published private(set) var audioOutput = ""
    @Published private(set) var microphoneStatus = "마이크 권한을 확인하고 있습니다."
    static let speakerExample = "스피커 테스트를 시작합니다. 안내 음성이 잘 들리면 아래 버튼을 눌러 주십시오."
    static let microphoneExample = "안녕하세요. 차분하고 또렷한 목소리로 면접에 참여하겠습니다."
    @Published private(set) var countdown: Int?
    @Published private(set) var message = "소리를 듣고, 목소리와 얼굴·어깨·상반신 위치를 확인해주세요."
    private var policy = InterviewEnvironmentPolicy()
    private let playback: InterviewPreparationAudioPlaying
    private var playbackGeneration: UUID?
    private let uptime: () -> TimeInterval
    init(playback: InterviewPreparationAudioPlaying? = nil, uptime: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.playback = playback ?? InterviewPreparationAudio(); self.uptime = uptime
        super.init()
    }
    private var timer: Timer?
    private var routeObserver: NSObjectProtocol?
    private var interruptionObserver: NSObjectProtocol?
    private var countingSince: TimeInterval?
    private var completion: (() -> Void)?
    private weak var media: InterviewMedia?
    private var running = false
    var ready: Bool { running && speakerPassed && microphonePassed && cameraPassed && media?.cameraReady == true && policy.cameraPassed(at: now) && !playing && AVAudioSession.sharedInstance().outputVolume > 0.05 }
    private var now: TimeInterval { uptime() }

    func begin(media: InterviewMedia) {
        end(); self.media = media; running = true
        policy = InterviewEnvironmentPolicy(); speakerPassed = false; speakerPlayed = false
        microphonePassed = false; microphoneReady = false; cameraPassed = false
        microphoneReadyToRead = false; microphoneCheckStarted = false
        media.stop()
        media.framingObservation = { [weak self] faces, body in
            guard let self, self.running else { return }; self.policy.face(faces, body: body, at: self.now)
        }
        media.micObservation = { [weak self] level, noise, calibrating in
            guard let self, self.running, self.stage == .microphone, !self.playing else { return }
            self.policy.voice(level: level, noise: noise, calibrating: calibrating, at: self.now)
            self.microphoneReadyToRead = !calibrating && noise < -30
            self.microphoneReady = self.policy.microphonePassed
            if self.microphoneReady {
                self.media?.stopMic()
                self.microphoneStatus = "목소리를 확인했습니다. ‘마이크 확인’을 눌러 다음 단계로 이동해주세요."
            }
            else if calibrating { self.microphoneStatus = "1초간 조용히 기다려주세요. 준비되면 문장을 읽어주세요." }
            else if noise >= -30 { self.microphoneStatus = "주변 소음이 큽니다. 잠시 조용히 기다리면 다시 측정합니다." }
            else if self.policy.hasReadSentence { self.microphoneStatus = level >= 0.12 ? "잘 들리고 있어요. 문장을 끝까지 읽어주세요." : "말씀을 마치셨는지 확인하고 있어요. 잠시 기다려주세요." }
            else { self.microphoneStatus = "아래 문장을 처음부터 끝까지 읽어주세요." }
        }
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        routeObserver = NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue
            guard reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue || reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            Task { @MainActor in self?.invalidateAudio("오디오 장치가 바뀌었습니다. 스피커와 마이크를 다시 확인해주세요.") }
        }
        interruptionObserver = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.invalidateAudio("오디오가 중단되었습니다. 스피커와 마이크를 다시 확인해주세요.") }
        }
        // This is invoked once on entry (or on return from the background),
        // independently of readiness requests and SwiftUI rendering updates.
        playSpeaker()
        #if DEBUG || INTERVIEW_TEST_APP
        // Local UI fixture only: no microphone capture or paid interview.
        if ProcessInfo.processInfo.arguments.contains("--interview-microphone-layout-fixture") {
            playback.stop(); playbackGeneration = nil; playing = false
            speakerPlayed = true; speakerPassed = true
            microphoneReadyToRead = true
            if ProcessInfo.processInfo.arguments.contains("--interview-microphone-ready-fixture") {
                for time in stride(from: 0.0, through: 3.0, by: 0.1) { policy.voice(level: 0.8, noise: -50, calibrating: false, at: time) }
                policy.voice(level: 0, noise: -50, calibrating: false, at: 5.1)
                microphoneReady = policy.microphonePassed
                microphoneStatus = "목소리를 확인했습니다. ‘마이크 확인’을 눌러 다음 단계로 이동해주세요."
            }
        }
        #endif
    }
    private func invalidateAudio(_ text: String) {
        guard running else { return }
        playbackGeneration = nil; playback.stop(); playing = false; speakerPlayed = false; speakerPassed = false
        microphonePassed = false; microphoneReady = false; policy = InterviewEnvironmentPolicy(); cameraPassed = false
        microphoneReadyToRead = false; microphoneCheckStarted = false
        media?.stopMic(); media?.stopCamera(); cancelCountdown(); message = text
    }
    func playSpeaker() {
        guard running, countdown == nil else { return }
        invalidateAudio("테스트 음성이 들리면 ‘잘 들립니다’를 눌러주세요.")
        do {
            let session = AVAudioSession.sharedInstance()
            // This is media playback, not a telephone call. Keep the normal media volume
            // and respect an attached headset; the built-in route uses the loudspeaker.
            try session.setCategory(.playback, mode: .spokenAudio)
            try session.setActive(true)
            guard session.outputVolume > 0.05 else { message = "기기 음량을 올린 뒤 다시 재생해주세요."; return }
            audioOutput = session.currentRoute.outputs.map { $0.portType == .builtInSpeaker ? "아이폰 스피커" : $0.portName }.joined(separator: ", ")
            playing = true
            let generation = UUID(); playbackGeneration = generation
            try playback.play { [weak self] success in
                guard let self, self.running, self.playing, self.playbackGeneration == generation else { return }
                self.playbackGeneration = nil; self.playing = false; self.speakerPlayed = success
                if !success { self.message = "안내 음성을 재생하지 못했습니다. 다시 재생해주세요." }
            }
        } catch { playing = false; message = "소리를 재생하지 못했습니다. 오디오 장치를 확인해주세요." }
    }
    func confirmSpeaker() {
        guard running, stage == .speaker, speakerPlayed, !playing else { return }; speakerPassed = true
        message = "화면의 예시 문장을 끝까지 읽어주세요."
        testMicrophone()
    }
    func testMicrophone() {
        guard running, speakerPassed, !playing, countdown == nil, let media else { return }
        media.stopMic(); media.stopCamera(); microphonePassed = false; microphoneReady = false
        policy = InterviewEnvironmentPolicy(); cameraPassed = false
        microphoneReadyToRead = false; microphoneCheckStarted = true
        microphoneStatus = "1초간 조용히 기다려주세요. 준비되면 문장을 읽어주세요."
        media.toggleMic(checkDuration: 30, recoverPreparationCalibration: true)
    }
    func microphoneInstruction(isOn: Bool, permission: AVAudioSession.RecordPermission) -> String {
        if microphoneReady || isOn { return microphoneStatus }
        switch permission {
        case .denied: return "설정에서 마이크 권한을 허용해주세요."
        case .undetermined: return "마이크 접근을 허용하면 자동으로 점검합니다."
        case .granted: return microphoneCheckStarted ? "점검 시간이 끝났습니다. ‘다시 읽기’를 눌러 확인해주세요." : "마이크를 준비하고 있습니다."
        @unknown default: return "마이크 상태를 확인하지 못했습니다. 다시 확인해주세요."
        }
    }
    func confirmMicrophone() {
        guard running, stage == .microphone, microphoneReady, policy.microphonePassed, !playing, countdown == nil else { return }
        microphonePassed = true; media?.stopMic()
        message = "마이크 확인을 마쳤습니다. 얼굴과 상반신을 가이드 안에 맞춰주세요."
        media?.startCamera()
    }
    func toggleCamera() {
        guard running, stage == .camera, countdown == nil else { return }
        media?.toggleCamera()
    }
    func startCountdown(_ completion: @escaping () -> Void) {
        guard ready, countdown == nil else { return }
        self.completion = completion; countingSince = now; countdown = 3
        message = "얼굴·어깨·상반신 위치를 유지해주세요. 잠시 후 면접이 시작됩니다."
    }
    func cancelCountdown() { countingSince = nil; countdown = nil; completion = nil }
    private func tick() {
        guard running else { return }
        cameraPassed = media?.cameraReady == true && policy.cameraPassed(at: now)
        framingProgress = media?.cameraReady == true ? policy.framingProgress(at: now) : 0
        if media?.cameraOn != true { framingMessage = "카메라를 켜고 상반신을 테두리에 맞춰주세요." }
        else if media?.cameraReady != true { framingMessage = "카메라 화면을 준비하고 있어요." }
        else if policy.lastFaceAt == nil || now - (policy.lastFaceAt ?? 0) >= 0.75 { framingMessage = "화면을 확인하고 있어요. 기기를 고정하고 조명을 밝혀주세요." }
        else { framingMessage = cameraPassed ? "자세 확인 완료 · 잠시 그대로 있어주세요." : policy.framingHint }
        if AVAudioSession.sharedInstance().outputVolume <= 0.05, speakerPassed { invalidateAudio("기기 음량을 올리고 소리를 다시 확인해주세요.") }
        guard let since = countingSince else { return }
        guard ready else { cancelCountdown(); message = "환경이 달라져 시작을 멈췄습니다. 점검 후 다시 시작해주세요."; return }
        let remaining = 3 - Int(now - since)
        if remaining > 0 { countdown = remaining }
        else { let action = completion; cancelCountdown(); action?() }
    }
    func end() {
        running = false; cancelCountdown(); timer?.invalidate(); timer = nil
        playbackGeneration = nil; playback.stop(); playing = false
        media?.micObservation = nil; media?.stopFaceCheck(); media?.stopMic()
        if let routeObserver { NotificationCenter.default.removeObserver(routeObserver) }; routeObserver = nil
        if let interruptionObserver { NotificationCenter.default.removeObserver(interruptionObserver) }; interruptionObserver = nil
    }
}

@MainActor struct InterviewEnvironmentPanel: View {
    @ObservedObject var check: InterviewEnvironmentCheck
    @ObservedObject var media: InterviewMedia
    @State private var showPermissionAlert = false
    let serverReady: Bool
    let serverNotice: String
    var checkingServer = false
    var retryServer: () -> Void = {}
    let start: () -> Void
    private let teal = Color(red: 0.03, green: 0.49, blue: 0.45)
    private var step: Int { check.stage.rawValue }

    var body: some View {
        GeometryReader { geometry in
            let controlsHeight: CGFloat = step == 1 ? 365 : 310
            let cameraHeight = min((geometry.size.width - 32) / 0.75, max(240, geometry.size.height - controlsHeight - (serverReady || checkingServer ? 0 : 70)))
            ViewThatFits(in: .vertical) {
                layout(cameraHeight: cameraHeight)
                ScrollView { layout(cameraHeight: max(300, cameraHeight)) }
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            .frame(width: geometry.size.width, height: geometry.size.height)
        }
        .onAppear { check.begin(media: media) }
        .onDisappear { check.end() }
        .onChange(of: check.ready) { value in if value && serverReady { check.startCountdown(start) } }
        .onChange(of: serverReady) { value in if value && check.ready { check.startCountdown(start) } }
        .onChange(of: check.stage) { value in if value != .speaker && needsPermissionSettings { showPermissionAlert = true } }
        .alert(check.stage == .camera ? "카메라 권한이 필요합니다" : "마이크 권한이 필요합니다", isPresented: $showPermissionAlert) {
            Button("설정 열기", action: openPermissionSettings)
            Button("닫기", role: .cancel) {}
        } message: {
            Text("설정에서 접근을 허용하면 환경 점검을 계속할 수 있습니다.")
        }
    }
    private func layout(cameraHeight: CGFloat) -> some View {
        VStack(spacing: 8) {
            Text("면접 준비 · \(step + 1)/3").font(.headline)
            HStack(spacing: 8) {
                stepButton("스피커", icon: "speaker.wave.2", index: 0, passed: check.speakerPassed) { check.playSpeaker() }
                    .disabled(check.playing || check.countdown != nil)
                stepButton("마이크", icon: "mic", index: 1, passed: check.microphonePassed) { check.testMicrophone() }
                    .disabled(!check.speakerPassed || check.playing || check.countdown != nil)
                    .accessibilityIdentifier("interview.check.microphone")
                stepButton("카메라", icon: "video", index: 2, passed: check.cameraPassed) { check.toggleCamera() }
                    .disabled(check.stage != .camera || check.countdown != nil)
                    .accessibilityIdentifier("interview.check.camera.step")
            }
            if check.stage == .camera {
                camera(height: cameraHeight)
                Spacer(minLength: 0)
                currentStep
            } else {
                audioStage
            }
            VStack(spacing: 6) {
                if !serverReady && !checkingServer {
                    HStack(spacing: 8) {
                        Text(serverNotice).font(.caption).fixedSize(horizontal: false, vertical: true)
                        Button("다시 확인", action: retryServer).font(.caption.bold()).fixedSize()
                    }.padding(10).frame(maxWidth: .infinity).background(Color.orange.opacity(0.09), in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("interview.check.connection")
                }
                if check.stage == .camera {
                Button {
                    if check.countdown != nil { check.cancelCountdown() }
                    else { check.startCountdown(start) }
                } label: {
                    HStack(spacing: 8) {
                        Text(check.countdown.map { "시작 취소 · \($0)" } ?? "면접 시작하기")
                        if check.countdown == nil { Image(systemName: "arrow.right") }
                    }.font(.headline).frame(maxWidth: .infinity).frame(height: 46)
                }
                .buttonStyle(.plain).background(teal, in: RoundedRectangle(cornerRadius: 16))
                .foregroundStyle(.white)
                .disabled(check.countdown == nil && (!serverReady || !check.ready))
                .opacity(check.countdown != nil || (serverReady && check.ready) ? 1 : 0.4)
                .accessibilityIdentifier("interview.start")
                Text("점검 영상은 저장·전송되지 않습니다.").font(.caption2).foregroundStyle(.secondary)
                } else {
                    Text(step == 0 ? "소리를 확인하면 마이크 점검으로 이어집니다." : "문장을 읽고 ‘마이크 확인’을 누르면 카메라 점검으로 이어집니다.")
                        .font(.caption).foregroundStyle(.secondary).padding(.vertical, 8)
                }
            }
        }.frame(maxWidth: .infinity)
    }
    private var audioStage: some View {
        VStack(spacing: 24) {
            Spacer(minLength: 16)
            Image(systemName: step == 0 ? "speaker.wave.3.fill" : "mic.fill")
                .font(.system(size: 60, weight: .light)).foregroundStyle(teal)
                .frame(width: 128, height: 128)
                .background(teal.opacity(0.08), in: Circle())
            currentStep
            Spacer(minLength: 16)
        }.padding(20).frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.white, in: RoundedRectangle(cornerRadius: 24))

    }
    private func stepButton(_ title: String, icon: String, index: Int, passed: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: passed ? "checkmark.circle.fill" : icon)
                Text(title).fontWeight(step == index ? .semibold : .regular)
            }.font(.subheadline).frame(maxWidth: .infinity).frame(height: 40)
                .foregroundStyle(passed || step == index ? teal : .secondary)
                .background(passed || step == index ? teal.opacity(0.09) : Color.white.opacity(0.7), in: Capsule())
        }.buttonStyle(.plain)
            .accessibilityLabel(title + (passed ? " · 완료" : " · 확인 필요"))
    }
    private func camera(height: CGFloat) -> some View {
        ZStack {
            Color(red: 0.13, green: 0.20, blue: 0.24)
            if media.cameraOn { InterviewCameraPreview(media: media) }
            InterviewUpperBodyGuide()
                .stroke(check.cameraPassed ? Color.green.opacity(0.9) : Color.white.opacity(0.65), style: StrokeStyle(lineWidth: 2, dash: [7, 5]))
            if !media.cameraOn {
                VStack(spacing: 8) {
                    Image(systemName: "video.slash").font(.title2)
                    Text("내 모습 미리보기").font(.caption)
                }.foregroundStyle(.white.opacity(0.75)).offset(y: height * 0.12)
            }
            VStack {
                HStack(spacing: 5) {
                    Circle().fill(check.cameraPassed ? .green : .white.opacity(0.55)).frame(width: 5, height: 5)
                    Text(check.cameraPassed ? "자세 확인 완료" : "얼굴 · 어깨 · 상반신").font(.caption2.weight(.medium))
                }.foregroundStyle(.white).padding(.horizontal, 10).padding(.vertical, 6)
                    .background(.black.opacity(0.3), in: Capsule()).padding(.top, 10)
                Spacer()
                if media.cameraOn {
                    VStack(spacing: 5) {
                        Text(check.framingMessage).font(.caption.weight(.semibold)).multilineTextAlignment(.center)
                            .accessibilityIdentifier("interview.check.framing-feedback")
                        if check.framingProgress > 0 { ProgressView(value: check.framingProgress).tint(.green) }
                    }.foregroundStyle(.white).padding(10).frame(maxWidth: .infinity)
                        .background(.black.opacity(0.55)).padding(8)
                }
            }
            if let countdown = check.countdown {
                Text("\(countdown)").font(.system(size: 64, weight: .semibold, design: .rounded)).foregroundStyle(.white)
                    .padding(18).background(.black.opacity(0.45), in: Circle())
            }
        }.frame(width: height * 0.75, height: height).clipShape(RoundedRectangle(cornerRadius: 22))
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore).accessibilityLabel("얼굴·어깨·상반신 카메라 가이드")
            .accessibilityIdentifier("interview.check.camera").accessibilityValue(check.cameraPassed ? "ready" : media.cameraOn ? check.framingMessage : "pending")
    }
    private var instruction: String {
        if let problem { return problem }
        if step == 0 { return check.playing ? "AI 안내 음성이 자동으로 재생됩니다. 끝까지 듣고 ‘잘 들립니다’를 눌러주세요." : (check.audioOutput.isEmpty ? "소리가 작으면 아이폰 옆면의 음량 버튼으로 높여주세요." : "출력: \(check.audioOutput) · 음량 버튼으로 소리를 조절하세요.") }
        if step == 1 { return check.microphoneInstruction(isOn: media.micOn, permission: AVAudioSession.sharedInstance().recordPermission) }
        if check.cameraPassed { return "이 자세를 유지하고 면접을 시작해주세요." }
        #if targetEnvironment(simulator)
        return "카메라 점검은 실제 아이폰에서 할 수 있어요."
        #else
        return "자세 확인이 끝나면 3초 뒤 면접이 시작됩니다."
        #endif
    }
    private var problem: String? {
        if ["권한", "못했", "수 없"].contains(where: { media.message.contains($0) }) {
            return media.message.contains("카메라 없이") ? "카메라 권한과 설정을 확인해주세요." : media.message
        }
        if ["음량", "바뀌", "중단", "달라", "소음이", "재생하지"].contains(where: { check.message.contains($0) }) { return check.message }
        return nil
    }
    private var currentStep: some View {
        VStack(spacing: 8) {
            Text(check.ready ? "준비가 끝났어요" : ["스피커 소리를 확인해주세요", "목소리를 확인해주세요", "상반신을 테두리에 맞춰주세요"][step])
                .font(step == 2 ? .subheadline.weight(.semibold) : .title2.bold())
            Text(instruction).font(step == 2 ? .caption : .subheadline).foregroundStyle(problem == nil ? Color.secondary : Color.orange)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("interview.check.notice")
            if step == 1 {
                ProgressView(value: media.level).tint(teal).accessibilityLabel("마이크 입력 크기")
                Text(check.microphoneReadyToRead ? "“" + InterviewEnvironmentCheck.microphoneExample + "”" : "주변 소음을 확인한 뒤\n읽을 문장이 표시됩니다.").font(.title3.weight(.semibold))
                    .padding(12).frame(maxWidth: .infinity).background(teal.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                    .multilineTextAlignment(.center).accessibilityIdentifier("interview.check.microphone.example")
            }
            Group {
                if step == 0 {
                    HStack(spacing: 8) {
                        smallAction(check.playing ? "자동 재생 중…" : "다시 듣기", icon: "play.fill") { check.playSpeaker() }
                            .disabled(check.playing || check.countdown != nil).accessibilityIdentifier("interview.check.speaker.play")
                        smallAction("잘 들립니다", icon: "checkmark") { check.confirmSpeaker() }
                            .disabled(!check.speakerPlayed || check.playing).accessibilityIdentifier("interview.check.speaker.confirm")
                    }
                } else if step == 1 {
                    HStack(spacing: 8) {
                        smallAction("다시 읽기", icon: "mic") { check.testMicrophone() }
                            .accessibilityIdentifier("interview.check.microphone.start")
                        smallAction("마이크 확인", icon: "checkmark") { check.confirmMicrophone() }
                            .disabled(!check.microphoneReady).accessibilityIdentifier("interview.check.microphone.confirm")
                    }
                } else {
                    smallAction(media.cameraOn ? "카메라 끄기" : "카메라 켜기", icon: "video") { check.toggleCamera() }
                        .disabled(check.countdown != nil).accessibilityIdentifier("interview.check.camera.toggle")
                }
            }.frame(height: 40)
            if needsPermissionSettings {
                Button("설정에서 권한 허용", action: openPermissionSettings)
                    .font(.subheadline.weight(.semibold)).padding(.vertical, 6)
                    .accessibilityIdentifier("interview.check.permission.settings")
            }
        }.padding(10).frame(maxWidth: .infinity)
            .background(.white, in: RoundedRectangle(cornerRadius: 18))
    }
    private func openPermissionSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
    private var needsPermissionSettings: Bool {
        if check.stage == .microphone { return AVAudioSession.sharedInstance().recordPermission == .denied }
        if check.stage == .camera { return [.denied, .restricted].contains(AVCaptureDevice.authorizationStatus(for: .video)) }
        return false
    }
    private func smallAction(_ title: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon).font(.subheadline.weight(.medium))
                .frame(maxWidth: .infinity).frame(height: 40)
        }.buttonStyle(.plain).foregroundStyle(teal).background(teal.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
    }
}

/// A single closed outline from the top of the head through shoulders to the waist.
private struct InterviewUpperBodyGuide: Shape {
    func path(in rect: CGRect) -> Path {
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.width * x, y: rect.height * y) }
        var path = Path()
        path.move(to: point(0.50, 0.10))
        path.addCurve(to: point(0.67, 0.23), control1: point(0.63, 0.10), control2: point(0.67, 0.14))
        path.addCurve(to: point(0.61, 0.36), control1: point(0.67, 0.30), control2: point(0.66, 0.33))
        path.addLine(to: point(0.61, 0.39))
        path.addCurve(to: point(0.85, 0.48), control1: point(0.72, 0.40), control2: point(0.84, 0.42))
        path.addLine(to: point(0.89, 0.91))
        path.addLine(to: point(0.11, 0.91))
        path.addLine(to: point(0.15, 0.48))
        path.addCurve(to: point(0.39, 0.39), control1: point(0.16, 0.42), control2: point(0.28, 0.40))
        path.addLine(to: point(0.39, 0.36))
        path.addCurve(to: point(0.33, 0.23), control1: point(0.34, 0.33), control2: point(0.33, 0.30))
        path.addCurve(to: point(0.50, 0.10), control1: point(0.33, 0.14), control2: point(0.37, 0.10))
        path.closeSubpath()
        return path
    }
}
