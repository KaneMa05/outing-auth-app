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
    private(set) var voiceSince: TimeInterval?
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
        guard !calibrating, noise < -30, level >= 0.12 else { voiceSince = nil; return }
        if let voiceSince, now - voiceSince >= 0.6 { microphonePassed = true }
        else if voiceSince == nil { voiceSince = now }
    }
}

@MainActor final class InterviewEnvironmentCheck: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    @Published private(set) var speakerPassed = false
    @Published private(set) var speakerPlayed = false
    @Published private(set) var playing = false
    @Published private(set) var microphonePassed = false
    @Published private(set) var cameraPassed = false
    @Published private(set) var framingMessage = "카메라를 켜고 상반신을 테두리에 맞춰주세요."
    @Published private(set) var framingProgress: Double = 0
    @Published private(set) var audioOutput = ""
    static let microphoneExample = "안녕하세요. 차분하고 또렷한 목소리로 면접에 참여하겠습니다."
    @Published private(set) var countdown: Int?
    @Published private(set) var message = "소리를 듣고, 목소리와 얼굴·어깨·상반신 위치를 확인해주세요."
    private var policy = InterviewEnvironmentPolicy()
    private let speech = AVSpeechSynthesizer()
    private var timer: Timer?
    private var routeObserver: NSObjectProtocol?
    private var interruptionObserver: NSObjectProtocol?
    private var countingSince: TimeInterval?
    private var completion: (() -> Void)?
    private weak var media: InterviewMedia?
    private var running = false
    var ready: Bool { running && speakerPassed && microphonePassed && cameraPassed && media?.cameraReady == true && policy.cameraPassed(at: now) && !playing && AVAudioSession.sharedInstance().outputVolume > 0.05 }
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    func begin(media: InterviewMedia) {
        end(); self.media = media; running = true
        policy = InterviewEnvironmentPolicy(); speakerPassed = false; speakerPlayed = false
        microphonePassed = false; cameraPassed = false
        media.stop(); speech.delegate = self; speech.usesApplicationAudioSession = true
        media.framingObservation = { [weak self] faces, body in
            guard let self, self.running else { return }; self.policy.face(faces, body: body, at: self.now)
        }
        media.micObservation = { [weak self] level, noise, calibrating in
            guard let self, self.running, self.speakerPassed, !self.playing else { return }
            self.policy.voice(level: level, noise: noise, calibrating: calibrating, at: self.now)
            self.microphonePassed = self.policy.microphonePassed
            if self.microphonePassed { self.message = "마이크 확인을 마쳤습니다. 얼굴과 상반신을 가이드 안에 맞추고 시작해주세요." }
            else if !calibrating && noise >= -30 { self.message = "주변 소음이 큽니다. 더 조용한 곳에서 마이크를 다시 테스트해주세요." }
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
    }
    private func invalidateAudio(_ text: String) {
        guard running else { return }
        speech.stopSpeaking(at: .immediate); playing = false; speakerPlayed = false; speakerPassed = false
        microphonePassed = false; policy = InterviewEnvironmentPolicy(); cameraPassed = false
        media?.stopMic(); cancelCountdown(); message = text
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
            let utterance = AVSpeechUtterance(string: "스피커 테스트입니다. 이 안내가 선명하게 들리면 잘 들립니다 버튼을 눌러주세요.")
            utterance.volume = 1.0
            utterance.voice = AVSpeechSynthesisVoice(language: "ko-KR")
            speech.speak(utterance)
        } catch { playing = false; message = "소리를 재생하지 못했습니다. 오디오 장치를 확인해주세요." }
    }
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor [weak self] in
            guard let self, self.running, self.playing else { return }
            self.playing = false; self.speakerPlayed = true
        }
    }
    func confirmSpeaker() {
        guard speakerPlayed, !playing else { return }; speakerPassed = true
        message = "마이크 테스트를 누르고 조용한 곳에서 ‘면접을 시작하겠습니다’라고 말해주세요."
    }
    func testMicrophone() {
        guard speakerPassed, !playing, countdown == nil, let media else { return }
        media.stopMic(); microphonePassed = false
        policy = InterviewEnvironmentPolicy(); cameraPassed = false
        media.toggleMic()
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
        speech.stopSpeaking(at: .immediate); playing = false
        media?.micObservation = nil; media?.stopFaceCheck(); media?.stopMic()
        if let routeObserver { NotificationCenter.default.removeObserver(routeObserver) }; routeObserver = nil
        if let interruptionObserver { NotificationCenter.default.removeObserver(interruptionObserver) }; interruptionObserver = nil
    }
}

@MainActor struct InterviewEnvironmentPanel: View {
    @ObservedObject var check: InterviewEnvironmentCheck
    @ObservedObject var media: InterviewMedia
    let serverReady: Bool
    let serverNotice: String
    var checkingServer = false
    var retryServer: () -> Void = {}
    let start: () -> Void
    private let teal = Color(red: 0.03, green: 0.49, blue: 0.45)
    private var step: Int { !check.speakerPassed ? 0 : !check.microphonePassed ? 1 : 2 }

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
    }
    private func layout(cameraHeight: CGFloat) -> some View {
        VStack(spacing: 8) {
            Text("면접 준비").font(.headline)
            HStack(spacing: 8) {
                stepButton("스피커", icon: "speaker.wave.2", index: 0, passed: check.speakerPassed) { check.playSpeaker() }
                    .disabled(check.playing || check.countdown != nil)
                stepButton("마이크", icon: "mic", index: 1, passed: check.microphonePassed) { check.testMicrophone() }
                    .disabled(!check.speakerPassed || check.playing || check.countdown != nil)
                    .accessibilityIdentifier("interview.check.microphone")
                stepButton("카메라", icon: "video", index: 2, passed: check.cameraPassed) { media.toggleCamera() }
                    .disabled(check.countdown != nil)
            }
            camera(height: cameraHeight)
            Spacer(minLength: 0)
            currentStep
            VStack(spacing: 6) {
                if !serverReady && !checkingServer {
                    HStack(spacing: 8) {
                        Text(serverNotice).font(.caption).fixedSize(horizontal: false, vertical: true)
                        Button("다시 확인", action: retryServer).font(.caption.bold()).fixedSize()
                    }.padding(10).frame(maxWidth: .infinity).background(Color.orange.opacity(0.09), in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("interview.check.connection")
                }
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
            }
        }.frame(maxWidth: .infinity)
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
        if step == 0 { return check.playing ? "안내 음성이 끝나면 확인을 눌러주세요." : (check.audioOutput.isEmpty ? "소리가 작으면 아이폰 옆면의 음량 버튼으로 높여주세요." : "출력: \(check.audioOutput) · 음량 버튼으로 소리를 조절하세요.") }
        if step == 1 { return media.micOn ? "아래 예시 문장을 소리 내어 읽어주세요." : "마이크를 켜고 아래 예시 문장을 읽어주세요." }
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
                .font(.subheadline.weight(.semibold))
            Text(instruction).font(.caption).foregroundStyle(problem == nil ? Color.secondary : Color.orange)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("interview.check.notice")
            if step == 1 {
                Text("“" + InterviewEnvironmentCheck.microphoneExample + "”").font(.subheadline.weight(.semibold))
                    .multilineTextAlignment(.center).accessibilityIdentifier("interview.check.microphone.example")
            }
            Group {
                if step == 0 {
                    HStack(spacing: 8) {
                        smallAction(check.playing ? "재생 중…" : "음성 듣기", icon: "play.fill") { check.playSpeaker() }
                            .disabled(check.playing || check.countdown != nil).accessibilityIdentifier("interview.check.speaker.play")
                        smallAction("잘 들립니다", icon: "checkmark") { check.confirmSpeaker() }
                            .disabled(!check.speakerPlayed || check.playing).accessibilityIdentifier("interview.check.speaker.confirm")
                    }
                } else if step == 1 {
                    HStack(spacing: 12) {
                        ProgressView(value: media.level).tint(teal).accessibilityLabel("마이크 입력 크기")
                        smallAction(media.micOn ? "다시 확인" : "마이크 켜기", icon: "mic") { check.testMicrophone() }
                            .frame(maxWidth: 148).accessibilityIdentifier("interview.check.microphone.start")
                    }
                } else {
                    smallAction(media.cameraOn ? "카메라 끄기" : "카메라 켜기", icon: "video") { media.toggleCamera() }
                        .disabled(check.countdown != nil).accessibilityIdentifier("interview.check.camera.toggle")
                }
            }.frame(height: 40)
        }.padding(10).frame(maxWidth: .infinity)
            .background(.white, in: RoundedRectangle(cornerRadius: 18))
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
