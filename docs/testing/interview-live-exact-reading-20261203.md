# 질문 낭독 지시와 모델 입력 차단

이 변경은 `completion_policy=questions_complete`인 기존 focused12 및 고정 시험 경로에만 적용한다. 해당 provider 구성의 `quietDelegation` 표식으로 음성 지시도 같은 범위를 유지한다. 표식 없는 세션의 commentary 운송과 기존 VOICE/TEST_VOICE 상수는 유지한다. 모델·4초 답변 시작 대기·2초 답변 종료 대기·90초 상한·질문 수·면접 종료·녹음·저장·이용 횟수는 변경하지 않는다.

앱이 정한 발화는 `session.instructions.append`의 `<say>` 구간으로 보내 한 번의 정확한 낭독을 요청한다. 질문을 보내기 전에 `session.input_audio.mute`를 요청하고 해당 요청을 가리키는 `session.input_audio.muted.client_event_id`를 확인한다. 응답 `event_id`는 서버 고유 ID이며 요청 ID와 비교하지 않는다. 질문 낭독 전 도착한 오디오는 원시 녹음에는 남지만 새 질문의 전달 증거로 쓰지 않는다.

현재 질문 전체의 텍스트 증거와 최신 반사 PCM의 음성 종료 시각을 확인한 뒤 unmute를 요청한다. 기존 600ms 조용한 꼬리 구간의 답변 시계와 실제 음성 종료 직후의 짧은 답변 보존은 유지한다. 이후 질문 PCM이 이어지면 미답변 질문을 다시 mute하고 종료 경계를 연장한다. 이미 인식한 진짜 답변은 무관한 추가 출력 때문에 지우거나 다시 막지 않는다. 새 질문·재-mute 뒤의 오래된 응답은 입력을 열 수 없다.

`unmuted` 응답을 받기 전 입력은 녹음에만 남기고 답변으로 승격하지 않는다. 응답 지연 중 학생의 4초 시작 대기를 소모하지 않는다. 입력 제어 응답이 10초 동안 없거나 오류가 오면 불확실한 상태로 계속 진행하지 않고 음성 연결 준비 오류로 종료한다. 이는 장치 마이크의 고장 진단이 아니다. 이 응답 계약은 공식 문서에 근거하지만 실제 운영 Live 연결로 검증한 결과는 아니다.

음성 모델의 backchannel·클릭음·허밍·추임새·코칭·자율 반복·추가 질문을 금지하는 지시도 같은 표식 범위에 적용한다. 이는 관찰된 문제를 줄이려는 변경이며, 원인 확정이나 실제 음질 해결 판정이 아니다.

## 보장하지 않는 부분

지시와 input mute는 출력 음소거가 아니다. `instructions.appended`도 문장을 말했거나 재생이 끝났다는 증거가 아니다. GPT-Live에는 이 흐름에서 사용할 일반적인 output-audio-done 이벤트가 없으며, 현재 경계는 검증한 질문 텍스트와 최신 반사 PCM을 사용한다. 뒤늦은 분할 PCM 전에 잠시 열린 입력을 이미 전송한 시점까지 되돌릴 수는 없다. 이 변경은 모델 출력의 완전한 침묵, 임의의 추가 발화 차단, 기기 재생 버퍼 비우기를 보장하지 않는다. 그런 보장은 별도의 클라이언트/미디어 relay 출력 제어와 실제 오디오 검증이 필요하다. Realtime의 취소 이벤트를 Live에 가져오지 않는다.

## 확인한 공식 OpenAI 문서

- [정확한 표현과 낭독 지시](https://developers.openai.com/api/docs/guides/live-prompting#context-and-exact-wording)
- [Live 마이크 입력 제어와 응답 확인](https://developers.openai.com/api/docs/guides/live-conversations#control-microphone-input)
- [Live sideband 입력 mute/unmute 이벤트](https://developers.openai.com/api/reference/resources/live/sideband-websocket#session-input-audio-muted)
- [출력 재생 제어의 범위](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live#control-playback-when-needed)

검증은 네트워크 차단 synthetic transport와 로컬 DB 회귀만 실행한다. 유료 Live·실제 기기·운영 DB·푸시·배포는 실행하지 않는다.
