'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const fixed=require(root+'/lib/interview-fixed-voice.cjs');
const source=require(root+'/docs/testing/interview-fixed-voice-v1-script.json');
function generate(){
 const lines=[
 '론박스터디 고정 질문 음성 테스트 — 그대로 읽는 답변 대본',
 `시나리오 ${fixed.plan.id} / ${fixed.plan.version} / ${fixed.versionHash}`,
 '', '사용 범위와 조작 안내 — 이 부분은 소리 내어 읽지 않습니다.',
 '이 대본은 고정 질문 음성 테스트 전용입니다. 모든 인성 경험과 인물은 가상입니다.',source.persona,
 '랜덤 면접의 무작위 출제와 답변 기반 AI 꼬리질문 생성은 별도 검증합니다.',
 '고정 모드의 순서는 직무 J1→J2→J3, 인성 P1→P2입니다. 직무는 기본 질문 뒤 F1만, 인성은 F1→F2가 붙습니다.',
 '대본을 읽는 데 걸리는 시간만으로 전체 시간을 보장하지 않습니다.',
 '정상 고정 면접은 기본 질문 5개, 직무 꼬리질문 3개, 인성 꼬리질문 4개로 총 12문답입니다.',
 '마지막 꼬리질문의 답변을 들은 뒤 수고하셨습니다.라고 마무리하고 종료합니다. 15분을 채우기 위한 질문은 추가하지 않습니다.',
 '아래 보충 5문답은 별도 음성 실험을 위한 참고 낭독문입니다. 정상 고정 면접에서 자동 출제하거나 반복하지 않습니다.',
 '완료 전 20분에 도달하면 입력 수집을 종료하고 완료한 부분과 현재 답변을 저장합니다.',
 '', '실행 준비 — 소리 내어 읽지 않습니다.',
 '배포 전에는 이 기능을 실제 서버에서 실행할 수 없습니다. 승인 후 migration과 서버·테스트 앱 반영이 필요합니다.',
 '서버 INTERVIEW_FIXED_VOICE_TEST_ENABLED=true, Vercel Live runtime 1350초 이상이 필요합니다(현재 계획 1500초 유지).',
 '기존 서버 허용 목록의 테스트 계정이며 모의면접 권한이 켜져 있는 공채 계정으로 내부 테스트 앱에 로그인합니다.',
 '일반 계정에는 고정 모드 선택지가 나오지 않습니다. 새 계정을 만들거나 수강생 권한을 바꾸지 않습니다.',
 '실전 모의면접 메뉴의 진행 팝업을 확인한 뒤 준비 화면에서 고정 질문 음성 테스트를 명시적으로 켭니다.',
 '기본 선택은 랜덤 면접입니다. 고정 테스트 선택 시 총 12문답 후 종료 안내를 확인합니다. 안전상 최대 20분 제한은 유지합니다.',
 '스피커·마이크·카메라 점검 후 시작합니다. 카메라·마이크 권한이 없으면 허용합니다.',
 '실제 면접이 시작되면 기존 10회 한도에서 1회 차감되며 중도 종료해도 복구되지 않습니다. API 비용 보호도 유지됩니다.',
 '각 질문 음성이 끝난 뒤 아래 낭독문만 읽습니다. 질문과 조작 안내는 읽지 않습니다.',
 '새 면접은 질문을 다 들은 뒤 4초 안에 답변을 시작합니다. 기존 2초 정책으로 이미 시작한 면접은 바뀌지 않습니다. 정상 낭독 중에는 2초 이상 끊지 않습니다. 답변 후 2초 무음 확인으로 다음 질문을 준비하고, 다시 말하면 카운트다운이 취소됩니다.',
 '처음부터 답변하지 않으면 4초 후 무응답 안내와 다음 기본 질문을 한 발화로 읽습니다. 해당 질문의 남은 꼬리질문은 생략하며 마지막 질문이면 마무리합니다.',
 '화면의 고정 단계 ID로 대응하는 답변을 찾습니다. 답변 작성이나 빈칸 채우기는 없습니다.',
 '', '정상 시나리오 — 기본 질문과 고정 꼬리질문'
 ];
 const append=(step)=>{
  const answer=source.answers[step.id];if(typeof answer!=='string'||answer.trim().length<20)throw Error('Missing complete script: '+step.id);
  lines.push('',`[${step.id}] ${step.kind==='initial'?'기본 질문':step.kind==='supplement'?'보충 질문':'꼬리질문'}`,`면접관 질문: ${step.question}`,'낭독문 시작',answer,'낭독문 끝');
 };
 fixed.basics.forEach(append);
 lines.push('','별도 참고 낭독문 — 정상 12문답 면접에서는 출제하지 않음','조작 안내: 아래 J1-S·J2-S·J3-S·P1-S·P2-S는 독립 음성 실험용 참고입니다. 정상 면접에서 기다리거나 반복해 읽지 않습니다.');
 fixed.plan.questions.forEach(q=>append({...q.supplement,kind:'supplement'}));
 lines.push('','예외 시나리오 — 정상 실행과 구분해 한 가지씩 검증','조작 안내: 매번 고정 모드로 새 면접을 시작합니다. 첫 기본 질문 J1-M에서 아래 대체 낭독문을 사용합니다.',
 '답변한 예외는 J1-F1부터 정상 대본으로 이어갑니다. 처음부터 무응답인 E6은 J1의 꼬리질문을 건너뛰고 J2-M부터 이어갑니다.',
 '예외 동작 관찰 후 중도 종료하면 interrupted 기록으로 확인합니다. 1회가 차감됩니다.',
 '12문답 정상 완료와 마지막 인사, 전체 저장 흐름은 별도의 정상 시나리오에서 확인합니다.');
 for(const test of source.edgeCases){
  lines.push('',`[${test.id}] ${test.name} / 대체 단계 ${test.step}`);
  for(const segment of test.segments){if(segment.read)lines.push('낭독문 시작',segment.read,'낭독문 끝');else lines.push('조작 안내: '+segment.instruction);}
 }
 lines.push('','검증 체크리스트 — 소리 내어 읽지 않습니다.',
 '1. 시작·목록·결과 화면의 고정 질문 음성 테스트 표시와 저장된 test_scenario_id/version을 확인합니다.',
 '2. 기본 질문과 꼬리질문 12개의 순서·문장을 확인하고 보충 질문이 자동 추가되지 않는지 확인합니다. 표현이 다르면 expectedQuestion과 실제 spokenQuestion을 비교합니다.',
 '3. 실제 시간을 별도로 재되 12문답이 끝나면 15분 미만이어도 마무리되는지 확인합니다. 비정상적으로 길어지면 최대 20분에 입력 수집이 종료되어야 합니다. testElapsedSeconds는 실제 관찰 시각입니다.',
 '4. 각 답변의 녹음 재생·자막·질문 경계가 맞는지, 정정과 침묵 구간이 해당 녹음에 남는지 확인합니다.',
 '5. 면접 종료 후 결과를 다시 조회하고 앱을 다시 열어 같은 기록과 고정 모드 표시를 확인합니다.',
 '6. 마지막 음성 수고하셨습니다.와 결과 처리 상태를 확인합니다. 저장·전사 처리 시간은 면접 시간과 구분합니다.',
 '7. 고정 모드는 답변 적합성이나 AI 꼬리질문 생성 품질을 판정하지 않습니다. 짧거나 모른다는 실제 답변 뒤에는 같은 고정 순서가 이어집니다. 각 실제 질문 음성이 끝난 뒤 4초 무응답이면 안내 후 다음 기본 질문으로 이동합니다. 질문이 들리기 전에 넘어가거나 안내 없이 넘기는 것은 오류입니다.',
 '', 'AI 꼬리질문 생성 검증은 랜덤 모드에서 별도 수행',
 '준비 화면에서 고정 질문 음성 테스트를 끄고 새 랜덤 면접을 시작합니다.',
 '답변에 언급한 행동·이유·결과를 근거로 새 꼬리질문이 생성되는지 확인합니다. 고정 대본과 질문 문장·순서가 일치할 것을 기대하지 않습니다.',
 '고정 기록의 성공만으로 AI가 답변에 맞는 꼬리질문을 잘 생성한다고 결론 내리지 않습니다.',
 '', '직무 답변 기준 — 낭독하지 않는 검토 자료',
 '아래는 앱 등록 예시답변을 조회한 원문입니다. 대본은 이 내용의 범위 안에서 낭독하기 쉽게 풀어 썼습니다.',
 '질문 revision 및 예시답변 해시가 검토 기준 practice-rubric-0.5와 일치하는 3문항만 선정했습니다.',
 '문항이나 예시답변이 바뀌면 고정 모드는 사용 불가로 처리합니다. 새 답변을 만들어 대신 읽거나 랜덤 모드로 자동 전환하지 않습니다.'
 );
 for(const q of fixed.plan.questions.filter(q=>q.category==='job')){const ref=source.references[q.key];lines.push('',`${q.key} | ${q.sourcePrompt}`,`문항 ${q.id} revision ${q.revision}`,`예시답변 SHA256 ${q.reference.answerSha256}`,`출처 ${ref.reference.sourceId||ref.reference.source} / ${ref.reference.occurrenceId||ref.reference.revision}`,ref.reference.answer);}
 return lines.join('\n')+'\n';
}
if(require.main===module){const output=path.join(root,'docs/testing/interview-fixed-voice-v1-script.txt');const content=generate();if(process.argv.includes('--check')){if(fs.readFileSync(output,'utf8')!==content)throw Error('Generated script is stale');console.log('PASS fixed voice script matches the runtime question plan');}else{fs.writeFileSync(output,content);console.log(output);}}
module.exports={generate};
