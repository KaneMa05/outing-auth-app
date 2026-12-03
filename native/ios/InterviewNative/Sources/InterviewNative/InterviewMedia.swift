import AVFoundation
import SwiftUI
import Vision

// Camera capture is local. Live movies use no microphone input and are never uploaded.
final class InterviewMedia: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    // Opt-in for AI preparation only. Frames are analyzed locally and never retained.
    var framingObservation: (([CGRect], InterviewBodyFrame?) -> Void)?
    var micObservation: ((Float, Double, Bool) -> Void)?
    private let framingOutput = AVCaptureVideoDataOutput()
    private let framingQueue = DispatchQueue(label: "interview.framing", qos: .userInitiated)
    private var lastFramingAt = 0.0 // framingQueue only
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let sampledAt = ProcessInfo.processInfo.systemUptime
        guard sampledAt - lastFramingAt >= 0.2, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lastFramingAt = sampledAt
        let faceRequest = VNDetectFaceRectanglesRequest()
        let bodyRequest = VNDetectHumanBodyPoseRequest()
        let upperBodyRequest = VNDetectHumanRectanglesRequest()
        upperBodyRequest.upperBodyOnly = true
        do {
            // The data connection supplies portrait, mirrored frames, exactly like the preview.
            try VNImageRequestHandler(cvPixelBuffer: buffer, orientation: .up).perform([faceRequest, bodyRequest, upperBodyRequest])
            let faces = (faceRequest.results ?? []).filter { $0.confidence >= 0.6 }.map(\.boundingBox)
            var joints: [CGPoint] = []
            if let bodies = bodyRequest.results, bodies.count == 1,
               let points = try? bodies[0].recognizedPoints(.all) {
                let names: [VNHumanBodyPoseObservation.JointName] = [.leftShoulder, .rightShoulder]
                let confident = names.compactMap { name -> CGPoint? in
                    guard let point = points[name], point.confidence >= 0.25 else { return nil }
                    return point.location
                }
                joints = confident
            }
            let imageSize = CGSize(width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer))
            let detectedJoints = joints
            let rectangles = (upperBodyRequest.results ?? []).filter { $0.confidence >= 0.5 }
            let upperBody = rectangles.count == 1 ? rectangles.first?.boundingBox : nil
            DispatchQueue.main.async { [weak self] in
                guard let self, let observe = self.framingObservation else { return }
                guard ProcessInfo.processInfo.systemUptime - sampledAt < 0.75 else { observe([], nil); return }
                let size = self.previewLayer.bounds.size
                guard size.width > 0, size.height > 0 else { observe([], nil); return }
                let convertedFaces = faces.map { InterviewFramingGeometry.previewRect($0, image: imageSize, preview: size) }
                let convertedJoints = detectedJoints.map { InterviewFramingGeometry.previewPoint($0, image: imageSize, preview: size) }
                // An upper-body check must not require the hip joints (usually outside
                // the outline). Detect the torso extent independently of the skeleton.
                let bounds = upperBody.map { InterviewFramingGeometry.previewRect($0, image: imageSize, preview: size) }
                observe(convertedFaces, InterviewBodyFrame(shoulders: convertedJoints, bounds: bounds))
            }
        } catch {
            DispatchQueue.main.async { [weak self] in self?.framingObservation?([], nil) }
        }
    }
    func stopFaceCheck() {
        framingObservation = nil
        queue.async { self.framingOutput.setSampleBufferDelegate(nil, queue: nil) }
    }
    @Published var cameraOn = false
    @Published private(set) var cameraReady = false
    private var cameraStarting = false
    @Published var micOn = false
    @Published var level: Float = 0
    @Published var message = ""
    private(set) var noiseDb = -60.0
    private let capture = AVCaptureSession()
    private let movie = AVCaptureMovieFileOutput()
    private var movieDelegate: PracticeMovieDelegate?
    @Published private(set) var videoRecording = false
    func startPracticeVideo(url: URL, started: @escaping (Bool) -> Void, finished: @escaping (Bool) -> Void) {
        queue.async {
            do {
                guard self.capture.isRunning, self.movieDelegate == nil else { throw InterviewError.connection }
                let audioSession = AVAudioSession.sharedInstance()
                try audioSession.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
                try audioSession.setActive(true)
                if !self.capture.outputs.contains(self.movie) {
                    self.capture.beginConfiguration()
                    defer { self.capture.commitConfiguration() }
                    guard let microphone = AVCaptureDevice.default(for: .audio) else { throw InterviewError.connection }
                    let input = try AVCaptureDeviceInput(device: microphone)
                    guard self.capture.canAddInput(input), self.capture.canAddOutput(self.movie) else { throw InterviewError.connection }
                    self.capture.addInput(input); self.capture.addOutput(self.movie)
                }
                if let connection = self.movie.connection(with: .video) {
                    if connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
                    if connection.isVideoMirroringSupported {
                        connection.automaticallyAdjustsVideoMirroring = false; connection.isVideoMirrored = true
                    }
                }
                self.movie.maxRecordedDuration = CMTime(seconds: 610, preferredTimescale: 600)
                self.movie.minFreeDiskSpaceLimit = 100 * 1024 * 1024
                let delegate = PracticeMovieDelegate(started: { [weak self] ok in
                    self?.videoRecording = ok; started(ok)
                }, finished: { [weak self] ok in
                    self?.videoRecording = false
                    self?.queue.async { self?.movieDelegate = nil }
                    finished(ok)
                })
                self.movieDelegate = delegate
                self.movie.startRecording(to: url, recordingDelegate: delegate)
            } catch { print("Practice video start failed: \(error)"); DispatchQueue.main.async { started(false); finished(false) } }
        }
    }
    // The live WebRTC call remains the sole microphone owner. Record camera frames only.
    func startInterviewVideo(url: URL, started: @escaping (Bool, Double?) -> Void, finished: @escaping (Bool) -> Void) {
        queue.async {
            do {
                guard self.capture.isRunning, self.movieDelegate == nil,
                      !self.capture.inputs.contains(where: { ($0 as? AVCaptureDeviceInput)?.device.hasMediaType(.audio) == true }) else { throw InterviewVideoError.recording }
                if !self.capture.outputs.contains(self.movie) {
                    self.capture.beginConfiguration()
                    self.framingOutput.setSampleBufferDelegate(nil, queue: nil)
                    if self.capture.outputs.contains(self.framingOutput) { self.capture.removeOutput(self.framingOutput) }
                    guard self.capture.canAddOutput(self.movie) else { self.capture.commitConfiguration(); throw InterviewVideoError.recording }
                    self.capture.addOutput(self.movie); self.capture.commitConfiguration()
                }
                if let connection = self.movie.connection(with: .video) {
                    if connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
                    if connection.isVideoMirroringSupported { connection.automaticallyAdjustsVideoMirroring = false; connection.isVideoMirrored = true }
                    if self.movie.availableVideoCodecTypes.contains(.h264) { self.movie.setOutputSettings([AVVideoCodecKey: AVVideoCodecType.h264], for: connection) }
                }
                self.movie.maxRecordedDuration = CMTime(seconds: 1260, preferredTimescale: 600)
                self.movie.maxRecordedFileSize = InterviewVideoStore.reservation
                self.movie.minFreeDiskSpaceLimit = 128 * 1024 * 1024
                self.movie.movieFragmentInterval = CMTime(seconds: 5, preferredTimescale: 600)
                let delegate = PracticeMovieDelegate(audioRequired: false, started: { [weak self] ok in
                    self?.videoRecording = ok
                    let elapsed = self?.movie.recordedDuration.seconds ?? 0
                    let began = ProcessInfo.processInfo.systemUptime - (elapsed.isFinite ? max(0, elapsed) : 0)
                    started(ok, ok ? began : nil)
                }, finished: { [weak self] ok in
                    self?.videoRecording = false
                    self?.queue.async {
                        guard let self else { return }; self.movieDelegate = nil
                        if self.capture.outputs.contains(self.movie) { self.capture.beginConfiguration(); self.capture.removeOutput(self.movie); self.capture.commitConfiguration() }
                    }
                    finished(ok)
                })
                self.movieDelegate = delegate; self.movie.startRecording(to: url, recordingDelegate: delegate)
            } catch { DispatchQueue.main.async { started(false, nil); finished(false) } }
        }
    }
    func stopPracticeVideo() { queue.async { if self.movie.isRecording { self.movie.stopRecording() } } }
    // A single preview stays connected for the lifetime of this media controller.
    // Moving it between view hosts must never reconfigure a running capture graph.
    let previewLayer: AVCaptureVideoPreviewLayer
    private var previewObservation: NSKeyValueObservation?
    private var cameraRequestedAt: TimeInterval?
    private var cameraConfigured = false // accessed only on the camera queue
    private let queue = DispatchQueue(label: "interview.camera", qos: .userInitiated)
    private var cameraGeneration = 0, micGeneration = 0
    private let micMonitor: PracticeMicrophoneChecking
    private let requestMicrophonePermission: (@escaping (Bool) -> Void) -> Void
    init(micMonitor: PracticeMicrophoneChecking = InterviewMicMonitor(),
         requestMicrophonePermission: @escaping (@escaping (Bool) -> Void) -> Void = { AVAudioSession.sharedInstance().requestRecordPermission($0) }) {
        self.micMonitor = micMonitor
        self.requestMicrophonePermission = requestMicrophonePermission
        previewLayer = AVCaptureVideoPreviewLayer()
        super.init()
        // Bind while the session is empty and idle, before any startRunning call.
        previewLayer.videoGravity = .resizeAspectFill
        previewLayer.session = capture
        previewObservation = previewLayer.observe(\.isPreviewing, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.cameraReady = self.cameraOn && self.previewLayer.isPreviewing
                if self.cameraReady, let requestedAt = self.cameraRequestedAt {
                    self.cameraRequestedAt = nil
                    print(String(format: "Interview camera first preview: %.3f s", ProcessInfo.processInfo.systemUptime - requestedAt))
                }
            }
        }
    }
    func toggleCamera() {
        #if targetEnvironment(simulator)
        message = "시뮬레이터에서는 카메라를 사용할 수 없습니다. 실제 아이폰에서 확인해주세요."
        return
        #endif
        if cameraOn { stopCamera(); return }
        startCamera()
    }
    func startCamera() {
        #if targetEnvironment(simulator)
        message = "시뮬레이터에서는 카메라를 사용할 수 없습니다. 실제 아이폰에서 확인해주세요."
        return
        #endif
        guard !cameraOn, !cameraStarting else { return }
        cameraStarting = true; cameraReady = false; cameraRequestedAt = ProcessInfo.processInfo.systemUptime
        cameraGeneration += 1; let generation = cameraGeneration
        let checkFraming = framingObservation != nil
        AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in DispatchQueue.main.async {
            guard let self, generation == self.cameraGeneration else { return }
            guard granted else { self.cameraStarting = false; self.message = "카메라 권한을 허용해주세요. 카메라 없이도 면접할 수 있습니다."; return }
            self.cameraOn = true
            self.queue.async {
                do {
                    if !self.cameraConfigured {
                        self.capture.beginConfiguration()
                        // Always balance configuration even if device input creation fails.
                        do {
                            defer { self.capture.commitConfiguration() }
                            self.capture.sessionPreset = .medium
                            self.capture.automaticallyConfiguresApplicationAudioSession = false
                            guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) else { throw InterviewError.connection }
                            let input = try AVCaptureDeviceInput(device: camera)
                            guard self.capture.canAddInput(input) else { throw InterviewError.connection }
                            self.capture.addInput(input)
                            if let connection = self.previewLayer.connection {
                                if connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
                                if connection.isVideoMirroringSupported {
                                    connection.automaticallyAdjustsVideoMirroring = false
                                    connection.isVideoMirrored = true
                                }
                            }
                            self.cameraConfigured = true
                        }
                    }
                    if checkFraming {
                        self.capture.beginConfiguration()
                        if !self.capture.outputs.contains(self.framingOutput), self.capture.canAddOutput(self.framingOutput) {
                            self.framingOutput.alwaysDiscardsLateVideoFrames = true
                            self.capture.addOutput(self.framingOutput)
                        }
                        self.capture.commitConfiguration()
                        if let connection = self.framingOutput.connection(with: .video) {
                            if connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
                            if connection.isVideoMirroringSupported { connection.automaticallyAdjustsVideoMirroring = false; connection.isVideoMirrored = true }
                            self.framingOutput.setSampleBufferDelegate(self, queue: self.framingQueue)
                        } else {
                            DispatchQueue.main.async { self.message = "상반신 위치를 확인하지 못했습니다. 카메라를 다시 켜주세요." }
                        }
                    }
                    if !self.capture.isRunning { self.capture.startRunning() }
                    DispatchQueue.main.async {
                        guard self.cameraGeneration == generation else { return }
                        self.cameraStarting = false; self.cameraReady = self.cameraOn && self.previewLayer.isPreviewing
                    }
                } catch {
                    DispatchQueue.main.async {
                        guard generation == self.cameraGeneration else { return }
                        self.cameraOn = false; self.cameraReady = false; self.cameraStarting = false; self.message = "카메라를 열지 못했습니다. 카메라 없이 계속할 수 있습니다."
                    }
                }
            }
        }}
    }
    func stopCamera() {
        framingObservation?([], nil)
        cameraGeneration += 1; cameraOn = false; cameraReady = false; cameraStarting = false; cameraRequestedAt = nil
        queue.async {
            if self.movie.isRecording { self.movie.stopRecording() }
            self.capture.stopRunning()
        }
    }
    func toggleMic(checkDuration: TimeInterval = 10, preparationInputOnly: Bool = false) {
        if micOn { stopMic(); return }
        micGeneration += 1; let generation = micGeneration
        micOn = true; level = 0; message = "마이크를 준비하고 있습니다."
        requestMicrophonePermission { [weak self] granted in DispatchQueue.main.async {
            guard let self, generation == self.micGeneration else { return }
            guard granted else { self.micOn = false; self.message = "설정에서 마이크 권한을 허용해주세요."; return }
            self.micMonitor.start(preparationInputOnly: preparationInputOnly, sample: { [weak self] value, floor, calibrating in
                guard let self, self.micGeneration == generation else { return }
                self.level = value; self.noiseDb = floor
                let text = calibrating ? "주변 소음 확인 중…" : ""
                if self.message != text { self.message = text }
                // A completed check can start the camera. Preserve the camera's
                // permission/error message instead of overwriting it afterwards.
                self.micObservation?(value, floor, calibrating)
            }, completion: { [weak self] success in
                guard let self, self.micGeneration == generation else { return }
                if !success { self.stopMic(); self.message = "마이크를 확인하지 못했습니다."; return }
                // Preparation is a live input check until explicit confirmation
                // or leaving the screen. Practice keeps its existing timeout.
                guard !preparationInputOnly else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + checkDuration) { [weak self] in
                    if self?.micGeneration == generation { self?.stopMic() }
                }
            })
        }}
    }
    func stopMic() {
        micGeneration += 1; micOn = false; level = 0
        micMonitor.stop()
    }
    func stop() { stopCamera(); stopMic() }
}

struct InterviewCameraPreview: UIViewRepresentable {
    let media: InterviewMedia
    final class Preview: UIView {
        private var preview: AVCaptureVideoPreviewLayer?
        func mount(_ preview: AVCaptureVideoPreviewLayer) {
            self.preview = preview
            if preview.superlayer !== layer {
                preview.removeFromSuperlayer()
                layer.addSublayer(preview)
            }
            setNeedsLayout()
        }
        override func layoutSubviews() {
            super.layoutSubviews()
            guard let preview, preview.superlayer === layer else { return }
            CATransaction.begin(); CATransaction.setDisableActions(true)
            preview.frame = bounds
            CATransaction.commit()
        }
        func unmount() {
            // SwiftUI can dismantle the old host after mounting the new one.
            // Never detach a preview that already belongs to the live screen.
            if preview?.superlayer === layer { preview?.removeFromSuperlayer() }
            preview = nil
        }
    }
    func makeUIView(context: Context) -> Preview {
        let view = Preview()
        view.mount(media.previewLayer)
        return view
    }
    func updateUIView(_ uiView: Preview, context: Context) {}
    static func dismantleUIView(_ uiView: Preview, coordinator: ()) { uiView.unmount() }
}

private final class PracticeMovieDelegate: NSObject, AVCaptureFileOutputRecordingDelegate {
    let started: (Bool) -> Void
    let finished: (Bool) -> Void
    private var didStart = false
    private let audioRequired: Bool
    init(audioRequired: Bool = true, started: @escaping (Bool) -> Void, finished: @escaping (Bool) -> Void) {
        self.audioRequired = audioRequired; self.started = started; self.finished = finished
    }
    func fileOutput(_ output: AVCaptureFileOutput, didStartRecordingTo fileURL: URL, from connections: [AVCaptureConnection]) {
        didStart = true; DispatchQueue.main.async { self.started(true) }
    }
    func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo url: URL, from connections: [AVCaptureConnection], error: Error?) {
        if let error { print("Practice video finish: \(error)") }
        let completed = error == nil || (error as NSError?)?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool == true
        let asset = AVURLAsset(url: url)
        let success = completed && !asset.tracks(withMediaType: .video).isEmpty && (!audioRequired || !asset.tracks(withMediaType: .audio).isEmpty)
        if success { try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: url.path) }
        else { try? FileManager.default.removeItem(at: url) }
        DispatchQueue.main.async {
            if !self.didStart { self.started(false) }
            self.finished(success)
        }
    }
}
