import UIKit
import UserNotifications

/// Native push for the student web pages. WKWebView has no Web Push, so the page's
/// 마이 > 앱 알림 switch asks the app (studentPush bridge) for permission and the APNs device token,
/// and the server sends through APNs. Tapping a notification opens its page in the student web view.
@MainActor final class StudentPushCenter: NSObject {
    static let shared = StudentPushCenter()
    static let openURLNotification = Notification.Name("RonparkStudentPushOpenURL")
    private static let tokenKey = "ronpark.studentPush.apnsToken"
    private var waiting: [(String?) -> Void] = []
    private(set) var pendingPath: String?

    var token: String? { UserDefaults.standard.string(forKey: Self.tokenKey) }

    /// Called at launch: keeps the token fresh when the student already allowed notifications.
    func start() {
        UNUserNotificationCenter.current().delegate = self
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let allowed = Self.permission(settings.authorizationStatus) == "granted"
            Task { @MainActor in if allowed { UIApplication.shared.registerForRemoteNotifications() } }
        }
    }

    func status(_ reply: @escaping ([String: Any]) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let permission = Self.permission(settings.authorizationStatus)
            Task { @MainActor in reply(self.payload(permission: permission, token: permission == "granted" ? self.token : nil)) }
        }
    }

    func register(_ reply: @escaping ([String: Any]) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            Task { @MainActor in
                guard granted else { reply(self.payload(permission: "denied", token: nil)); return }
                self.waitForToken { token in reply(self.payload(permission: "granted", token: token)) }
                UIApplication.shared.registerForRemoteNotifications()
            }
        }
    }

    func didRegister(deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        UserDefaults.standard.set(token, forKey: Self.tokenKey)
        finishWaiting(token)
    }

    func didFailToRegister() { finishWaiting(nil) }

    func takePendingPath() -> String? {
        defer { pendingPath = nil }
        return pendingPath
    }

    private func waitForToken(_ done: @escaping (String?) -> Void) {
        waiting.append(done)
        // APNs normally answers within a second; never leave the page's switch spinning.
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 15_000_000_000)
            self?.finishWaiting(self?.token)
        }
    }

    private func finishWaiting(_ token: String?) {
        let callbacks = waiting
        waiting.removeAll()
        callbacks.forEach { $0(token) }
    }

    private func payload(permission: String, token: String?) -> [String: Any] {
        var result: [String: Any] = ["permission": permission]
        if let token { result["token"] = token }
        return result
    }

    nonisolated static func permission(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .authorized, .provisional, .ephemeral: return "granted"
        case .denied: return "denied"
        default: return "default"
        }
    }

    /// Only same-site paths like "/#notifications" are opened; anything else falls back to home.
    nonisolated static func safePath(_ value: Any?) -> String {
        guard let text = value as? String, text.hasPrefix("/"), !text.hasPrefix("//"), text.count <= 200 else { return "/index.html#home" }
        return text.hasPrefix("/#") ? "/index.html" + text.dropFirst() : text
    }
}

extension StudentPushCenter: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let path = Self.safePath(response.notification.request.content.userInfo["url"])
        Task { @MainActor in
            self.pendingPath = path
            NotificationCenter.default.post(name: Self.openURLNotification, object: nil)
            completionHandler()
        }
    }
}

/// UIKit calls these on the main thread.
@MainActor final class StudentAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        StudentPushCenter.shared.start()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        StudentPushCenter.shared.didRegister(deviceToken: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        StudentPushCenter.shared.didFailToRegister()
    }
}
