#if INTERVIEW_PRODUCTION
import XCTest
import Foundation
@testable import InterviewNative

private final class PublicInterviewURLProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var stored: [URLRequest] = []
    static func reset() { lock.lock(); stored = []; lock.unlock() }
    static func last() -> URLRequest? { lock.lock(); defer { lock.unlock() }; return stored.last }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lock.lock(); Self.stored.append(request); Self.lock.unlock()
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type":"application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("{\"ok\":true}".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class InterviewPublicReleasePolicyTests: XCTestCase {
    @MainActor private func api() -> InterviewAPI {
        PublicInterviewURLProtocol.reset()
        let api = InterviewAPI(), configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PublicInterviewURLProtocol.self]
        api.session = URLSession(configuration: configuration)
        return api
    }
    private func body(_ request: URLRequest) throws -> [String: Any] {
        let data: Data
        if let value = request.httpBody { data = value }
        else if let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }; var value = Data(), bytes = [UInt8](repeating: 0, count: 1024)
            while stream.hasBytesAvailable { let count = stream.read(&bytes, maxLength: bytes.count); if count <= 0 { break }; value.append(bytes, count: count) }
            data = value
        } else { throw InterviewError.invalidResponse }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
    @MainActor func testProductionUsesApprovedPlaybackAndItsOwnHeader() async throws {
        let api = api(); XCTAssertTrue(api.requestsApprovedPlayback)
        _ = try await api.command("ready")
        let request = try XCTUnwrap(PublicInterviewURLProtocol.last())
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Interview-Live-App"), "1")
        XCTAssertNil(request.value(forHTTPHeaderField: "X-Interview-Test-App"))
        XCTAssertEqual(request.url?.path, "/api/interview-native")
    }
    @MainActor func testProductionCannotSelectFixedQuestionsEvenIfLegacyPropertyWasSet() async throws {
        let api = api(); api.fixedVoiceTest = true
        _ = try await api.command("ready")
        let command = try XCTUnwrap(body(XCTUnwrap(PublicInterviewURLProtocol.last()))["command"] as? [String: Any])
        XCTAssertEqual(command["clientFormat"] as? String, "focused12")
        XCTAssertNil(command["testScenario"])
    }
    @MainActor func testConsentDefaultsFalseAndOnlyExplicitConsentIsSentOnStart() async throws {
        let api = api(); XCTAssertFalse(api.aiDataConsent)
        _ = try await api.command("start", ["requestKey":"synthetic", "sdp":"synthetic"])
        var command = try XCTUnwrap(body(XCTUnwrap(PublicInterviewURLProtocol.last()))["command"] as? [String: Any])
        XCTAssertEqual(command["aiDataConsent"] as? Bool, false)
        api.aiDataConsent = true
        _ = try await api.command("start", ["requestKey":"synthetic", "sdp":"synthetic"])
        command = try XCTUnwrap(body(XCTUnwrap(PublicInterviewURLProtocol.last()))["command"] as? [String: Any])
        XCTAssertEqual(command["aiDataConsent"] as? Bool, true)
        XCTAssertEqual(command["playbackProtocol"] as? String, "approved-pcm-v1")
    }
    @MainActor func testNoConsentCannotOpenTheMicrophoneOrStartAnInterview() {
        let model = InterviewModel(code: "", demo: false); defer { model.dispose() }
        model.screen = .prep; model.applyReadiness(["ready":true,"totalLimit":10,"remainingTotal":10,"format":["name":"focused12","seconds":900,"answerSeconds":90]])
        var permissionRequests = 0; model.requestMicrophonePermission = { _ in permissionRequests += 1 }
        XCTAssertFalse(model.dataSharingReady); model.start()
        XCTAssertEqual(model.screen,.prep); XCTAssertEqual(permissionRequests,0)
        XCTAssertTrue(model.notice.contains("동의"))
        model.aiDataConsent = true; XCTAssertTrue(model.dataSharingReady); XCTAssertTrue(model.api.aiDataConsent)
    }
    @MainActor func testProductionNeverExposesFixedOrPreparationSkipCapabilities() {
        let model = InterviewModel(code: "", demo: false); defer { model.dispose() }
        model.screen = .prep
        model.applyReadiness(["ready":true,"availableTestScenarios":[["id":"fixed-voice-v1","minimumSeconds":900,"maximumSeconds":1200]]])
        XCTAssertFalse(model.fixedTestAvailable); XCTAssertFalse(model.preparationSkipAvailable)
        model.selectFixedTest(true); XCTAssertFalse(model.fixedTestSelected)
        model.startSkippingPreparationForTesting(); XCTAssertEqual(model.screen,.prep)
    }
    @MainActor func testProductionCannotEnableTheDemoConstructor() {
        let model = InterviewModel(code: "", demo: true); defer { model.dispose() }
        XCTAssertFalse(model.demo)
    }
}
#endif
