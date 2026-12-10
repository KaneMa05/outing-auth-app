#if DEBUG || INTERVIEW_TEST_APP || INTERVIEW_PRODUCTION
import Foundation
// UI-only example. No recorded student voice and no external inference.
enum InterviewFeedbackFixture {
    static func acronymRecord() -> InterviewJSON {
        let turn: InterviewJSON = ["question": "브이패스와 에이아이에스의 차이를 말씀해 주시겠습니까?", "spokenQuestion": "브이패스와 에이아이에스의 차이를 말씀해 주시겠습니까?", "answer": "브이패스는 위치 확인을 돕습니다. 에이아이에스와 목적이 다릅니다.", "kind": "initial", "complete": true]
        let feedback: InterviewJSON = ["summary": "브이패스와 에이아이에스의 목적을 구분했습니다.", "strengths": [], "improvements": [], "nextPractice": []]
        return ["run": ["id": "acronym-display-fixture", "turns": [turn]], "analysisEnabled": true, "processing": ["state": "completed", "report": ["analysis": feedback]]]
    }
    static func record() -> InterviewJSON {
        let turns: [InterviewJSON] = [
            ["question":"동료와 의견이 달랐던 경험을 말해보라","heardQuestion":"네.감사합니다. 동료와 의견이 달랐던 경험을 말씀해 주시겠습니까?","spokenQuestion":"면접을 시작하겠습니다. 동료와 의견이 달랐던 경험을 말씀해 주시겠습니까?","answer":"서로의 근거를 확인한 뒤 역할을 나누었습니다.","kind":"initial","complete":true,"fixedQuestionMatched":false],
            ["question":"현장 안전을 확보하는 순서를 설명해주세요.","answer":"현장 위험을 확인하고 안전을 확보한 뒤 보고하겠습니다.","kind":"initial","complete":true]
        ]
        let analysis: InterviewJSON = ["summary":"판단의 이유와 행동 순서를 설명했습니다.","strengths":[["turnId":"1","quote":"서로의 근거를 확인","feedback":"상대의 판단 근거를 먼저 확인한 행동이 드러납니다."]],"improvements":[["turnId":"1","quote":"역할을 나누었습니다.","feedback":"역할을 나눈 기준과 본인의 구체적인 기여를 덧붙여 주세요."]],"nextPractice":[["turnId":"1","quote":"서로의 근거를 확인","feedback":"판단 근거와 결과를 연결해 한 번 더 답변해 보세요."]]]
        let job: InterviewJSON = ["turnIds":["2"],"notice":"등록된 기준에 근거한 직무 문장 검토입니다.","assessment":[["label":"안전 확보","status":"O","quote":"현장 위험을 확인하고 안전을 확보","reason":"위험 확인과 안전 확보 순서를 함께 설명했습니다."]]]
        return ["run":["id":"demo-result","turns":turns,"test_scenario_id":"fixed-voice-v1"],"analysisEnabled":true,"processing":["state":"completed","report":["analysis":analysis,"jobFeedback":[job]]]]
    }
}
#endif
