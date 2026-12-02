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

struct InterviewEnvironmentPolicy {
    static let faceGuide = CGRect(x: 0.32, y: 0.10, width: 0.36, height: 0.28)
    static let torsoGuide = CGRect(x: 0.14, y: 0.37, width: 0.72, height: 0.54)
    private(set) var faceSince: TimeInterval?
    private(set) var lastFaceAt: TimeInterval?
    private(set) var voiceSince: TimeInterval?
    private(set) var microphonePassed = false
    mutating func face(_ faces: [CGRect], body: [CGPoint]?, at now: TimeInterval) {
        if let lastFaceAt, now - lastFaceAt >= 0.75 { faceSince = nil }
        lastFaceAt = now
        guard faces.count == 1, let face = faces.first,
              face.width >= 0.12, face.height >= 0.12, Self.faceGuide.contains(face),
              let body, body.count == 4, body.allSatisfy({ Self.torsoGuide.contains($0) }),
              abs(body[0].x - body[1].x) >= 0.24,
              max(body[0].y, body[1].y) + 0.16 < min(body[2].y, body[3].y),
              face.maxY <= min(body[0].y, body[1].y) else { faceSince = nil; return }
        if faceSince == nil { faceSince = now }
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
        media.stop(); speech.delegate = self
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
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
            try session.setActive(true)
            guard session.outputVolume > 0.05 else { message = "기기 음량을 올린 뒤 다시 재생해주세요."; return }
            playing = true
            let utterance = AVSpeechUtterance(string: "스피커 테스트입니다. 이 안내가 선명하게 들리면 잘 들립니다 버튼을 눌러주세요.")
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
    let start: () -> Void
    private let teal = Color(red: 0.03, green: 0.49, blue: 0.45)
    private var step: Int { !check.speakerPassed ? 0 : !check.microphonePassed ? 1 : 2 }

    var body: some View {
        GeometryReader { geometry in
            let cameraHeight = min(350.0, max(130.0, geometry.size.height - 365))
            ViewThatFits(in: .vertical) {
                layout(cameraHeight: cameraHeight)
                ScrollView { layout(cameraHeight: 180) }
            }
            .padding(.horizontal, 20).padding(.vertical, 12)
            .frame(width: geometry.size.width, height: geometry.size.height)
        }
        .onAppear { check.begin(media: media) }
        .onDisappear { check.end() }
    }
    private func layout(cameraHeight: CGFloat) -> some View {
        VStack(spacing: 12) {
            VStack(spacing: 4) {
                Text("면접 준비").font(.title2.bold())
                Text("소리부터 화면까지, 차례로 확인해요.").font(.subheadline).foregroundStyle(.secondary)
            }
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
            VStack(spacing: 8) {
                Button {
                    if check.countdown != nil { check.cancelCountdown() }
                    else { check.startCountdown(start) }
                } label: {
                    HStack(spacing: 8) {
                        Text(check.countdown.map { "시작 취소 · \($0)" } ?? "면접 시작하기")
                        if check.countdown == nil { Image(systemName: "arrow.right") }
                    }.font(.headline).frame(maxWidth: .infinity).frame(height: 50)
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
            }
            if let countdown = check.countdown {
                Text("\(countdown)").font(.system(size: 64, weight: .semibold, design: .rounded)).foregroundStyle(.white)
                    .padding(18).background(.black.opacity(0.45), in: Circle())
            }
        }.frame(width: height * 0.75, height: height).clipShape(RoundedRectangle(cornerRadius: 22))
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore).accessibilityLabel("얼굴·어깨·상반신 카메라 가이드")
            .accessibilityIdentifier("interview.check.camera").accessibilityValue(check.cameraPassed ? "ready" : "pending")
    }
    private var instruction: String {
        if !serverReady { return serverNotice }
        if let problem { return problem }
        if step == 0 { return check.playing ? "안내 음성이 끝나면 확인을 눌러주세요." : "이어폰이나 스피커로 소리가 잘 들리는지 확인해요." }
        if step == 1 { return media.micOn ? "‘면접을 시작하겠습니다’라고 말해주세요." : "조용한 곳에서 마이크를 켜고 한 문장을 말해요." }
        if check.cameraPassed { return "이 자세를 유지하고 면접을 시작해주세요." }
        #if targetEnvironment(simulator)
        return "카메라 점검은 실제 아이폰에서 할 수 있어요."
        #else
        return "얼굴부터 양쪽 어깨, 허리까지 테두리 안에 맞춰 2초간 유지해주세요."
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
        }.padding(14).frame(maxWidth: .infinity).frame(minHeight: 116)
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
