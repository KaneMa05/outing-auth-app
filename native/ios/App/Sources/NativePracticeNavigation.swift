import SwiftUI
import WebKit
import InterviewNative

/// UIKit owns the horizontal push/pop. The student WKWebView remains underneath.
struct NativePracticeNavigation: UIViewControllerRepresentable {
    let onInterview: (String, Bool) -> Void
    let onAppearance: (WebPageAppearance?) -> Void
    let onFooterExtension: (Bool) -> Void
    func makeCoordinator() -> Coordinator {
        Coordinator(onAppearance: onAppearance, onFooterExtension: onFooterExtension)
    }
    func makeUIViewController(context: Context) -> UINavigationController {
        let navigation = UINavigationController(); navigation.setNavigationBarHidden(true, animated: false)
        navigation.view.backgroundColor = .clear
        navigation.delegate = context.coordinator; navigation.interactivePopGestureRecognizer?.isEnabled = false
        context.coordinator.navigation = navigation
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--native-practice-examples-fixture") {
            navigation.setViewControllers([UIHostingController(rootView: PracticeExamplesScreenFixture())], animated: false)
            return navigation
        }
        if ProcessInfo.processInfo.arguments.contains("--native-caption-editor-fixture") {
            navigation.setViewControllers([UIHostingController(rootView: PracticeCaptionEditorFixture())], animated: false)
            return navigation
        }
        if ProcessInfo.processInfo.arguments.contains("--native-practice-navigation-fixture") {
            let root = UIHostingController(rootView: NativePracticeNavigationFixture(open: context.coordinator.openFixture))
            navigation.setViewControllers([root], animated: false); return navigation
        }
        #endif
        let root = UIHostingController(rootView: StudentBrowserLayout(
            onAppearance: { context.coordinator.updateAppearance($0) }, onInterview: { code, recordsOnly in
                #if INTERVIEW_PRODUCTION
                context.coordinator.openInterview(code: code, recordsOnly: recordsOnly)
                #else
                onInterview(code, recordsOnly)
                #endif
            },
            onPractice: { web, mode, id in context.coordinator.open(web: web, mode: mode, id: id) },
            onFooterExtension: { context.coordinator.updateFooterExtension($0) }))
        root.view.backgroundColor = .clear
        navigation.setViewControllers([root], animated: false); return navigation
    }
    func updateUIViewController(_ controller: UINavigationController, context: Context) {}
    static func dismantleUIViewController(_ controller: UINavigationController, coordinator: Coordinator) { coordinator.session?.close() }
    @MainActor final class Coordinator: NSObject, UINavigationControllerDelegate {
        weak var navigation: UINavigationController?
        var session: PracticePortalSession?
        let onAppearance: (WebPageAppearance?) -> Void
        let onFooterExtension: (Bool) -> Void
        private var webAppearance: WebPageAppearance?
        private var webExtendsFooter = false
        init(onAppearance: @escaping (WebPageAppearance?) -> Void, onFooterExtension: @escaping (Bool) -> Void) {
            self.onAppearance = onAppearance
            self.onFooterExtension = onFooterExtension
        }
        func updateAppearance(_ appearance: WebPageAppearance?) {
            webAppearance = appearance
            if navigation?.viewControllers.count == 1 { onAppearance(appearance) }
        }
        func updateFooterExtension(_ enabled: Bool) {
            webExtendsFooter = enabled
            if navigation?.viewControllers.count == 1 { onFooterExtension(enabled) }
        }
        func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
            navigationController.setNavigationBarHidden(true, animated: false)
            let isWeb = navigationController.viewControllers.first === viewController
            let appearance = isWeb ? webAppearance : nil
            let extend = isWeb && webExtendsFooter
            DispatchQueue.main.async { [weak self] in
                self?.onAppearance(appearance)
                self?.onFooterExtension(extend)
            }
        }
        func open(web: WKWebView, mode: String, id: String) {
            guard session == nil, navigation?.viewControllers.count == 1 else { return }
            let session = PracticePortalSession(webView: web, mode: mode, sessionID: id); self.session = session
            let view = InterviewPracticeView(mode: mode, loadSession: { try await session.load() },
                syncRecords: { body, files in try await session.syncRecords(body, files: files) },
                loadExamples: { try await session.references($0, questions: $1) },
                loadCaptions: { try await session.captions($0) },
                saveCaptions: { try await session.saveCaption($0, number: $1, revision: $2, text: $3) }, onClose: { [weak self] in self?.close() }, onWebRecords: { [weak self] in self?.showWebRecords() })
            navigation?.pushViewController(UIHostingController(rootView: view), animated: true)
        }
        func close() { session?.close(); session = nil; navigation?.popToRootViewController(animated: true) }
        #if INTERVIEW_PRODUCTION
        func openInterview(code: String, recordsOnly: Bool) {
            guard session == nil, let navigation, navigation.viewControllers.count == 1 else { return }
            let view = InterviewView(launchCode: code, recordsOnly: recordsOnly, onClose: { [weak self] in self?.close() })
            navigation.pushViewController(UIHostingController(rootView: view), animated: true)
        }
        #endif
        func showWebRecords() { session?.showWebRecords(); close() }
        #if DEBUG
        func openFixture(_ mode: String) {
            let view = InterviewPracticeView(mode: mode, loadSession: {
                ["ok": true, "accountId": "native-ui-fixture", "mode": mode, "track": "공채",
                 "fields": [["id": mode == "job" ? "coast_guard" : "teamwork", "label": mode == "job" ? "공통 직무" : "협동심·팀워크"]],
                 "questions": [["id": "native-ui-\(mode)", "prompt": "가상 면접 질문입니다.", "category": mode,
                                "tracks": ["공채"], "fieldIds": [mode == "job" ? "coast_guard" : "teamwork"], "regions": ["서해"]]]]
            }, onClose: { [weak self] in self?.close() })
            navigation?.pushViewController(UIHostingController(rootView: view), animated: true)
        }
        #endif
    }
}

private struct StudentBrowserLayout: View {
    let onAppearance: (WebPageAppearance?) -> Void
    let onInterview: (String, Bool) -> Void
    let onPractice: (WKWebView, String, String) -> Void
    let onFooterExtension: (Bool) -> Void
    @State private var extendsFooter = false

    var body: some View {
        StudentWebApp(onAppearance: onAppearance, onInterview: onInterview, onPractice: onPractice,
                      onFooterExtension: { enabled in
            extendsFooter = enabled
            onFooterExtension(enabled)
        })
        .ignoresSafeArea(.container, edges: extendsFooter ? .bottom : [])
    }
}

#if DEBUG
private struct NativePracticeNavigationFixture: View {
    let open: (String) -> Void
    var body: some View { VStack(spacing: 24) {
        Button("직무(전공) 연습모드") { open("job") }.accessibilityIdentifier("native.menu.job")
        Button("인성 연습모드") { open("personality") }.accessibilityIdentifier("native.menu.personality")
    } }
}
#endif
