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
 '운영 랜덤 면접의 질문·순서·AI 꼬리질문 생성 방식은 바꾸지 않습니다.',
 '고정 모드의 순서는 직무 J1→J2→J3, 인성 P1→P2입니다. 각 기본 질문 뒤에 F1→F2가 붙습니다.',
 '대본을 읽는 데 걸리는 시간만으로 전체 시간을 보장하지 않습니다.',
 '서버의 실제 면접 시작 시각부터 최소 15분·최대 20분을 적용합니다. 준비와 결과 처리 시간은 별도입니다.',
 '기본 15문답이 15분 전에 끝나면 아래 보충 5문답을 같은 순서로 반복합니다.',
 '반복 횟수와 종료 지점은 실제 경과 시간에 따라 달라집니다. 새 답변을 만들지 말고 해당 보충 대본을 다시 읽습니다.',
 '완료 전 20분에 도달하면 입력 수집을 종료하고 완료한 부분과 현재 답변을 저장합니다.',
 '', '실행 준비 — 소리 내어 읽지 않습니다.',
 '배포 전에는 이 기능을 실제 서버에서 실행할 수 없습니다. 승인 후 migration과 서버·테스트 앱 반영이 필요합니다.',
 '서버 INTERVIEW_FIXED_VOICE_TEST_ENABLED=true, Vercel Live runtime 1350초 이상이 필요합니다(현재 계획 1500초 유지).',
 '기존 서버 허용 목록의 테스트 계정이며 모의면접 권한이 켜져 있는 공채 계정으로 내부 테스트 앱에 로그인합니다.',
 '일반 계정에는 고정 모드 선택지가 나오지 않습니다. 새 계정을 만들거나 수강생 권한을 바꾸지 않습니다.',
 '실전 모의면접 메뉴의 진행 팝업을 확인한 뒤 준비 화면에서 고정 질문 음성 테스트를 명시적으로 켭니다.',
 '기본 선택은 랜덤 면접입니다. 고정 테스트 선택 시 최소 15분·최대 20분 표시를 확인합니다.',
 '스피커·마이크·카메라 점검 후 시작합니다. 카메라·마이크 권한이 없으면 허용합니다.',
 '실제 면접이 시작되면 기존 10회 한도에서 1회 차감되며 중도 종료해도 복구되지 않습니다. API 비용 보호도 유지됩니다.',
 '각 질문 음성이 끝난 뒤 아래 낭독문만 읽습니다. 질문과 조작 안내는 읽지 않습니다.',
 '문장을 다 읽었으면 말을 멈춥니다. 4초 무음 확인 후 다음 질문을 준비합니다. 다시 말하면 카운트다운이 취소됩니다.',
 '화면의 고정 단계 ID와 보충 회차를 보고 대응하는 답변을 찾습니다. 답변 작성이나 빈칸 채우기는 없습니다.',
 '', '정상 시나리오 — 기본 질문과 고정 꼬리질문'
 ];
 const append=(step)=>{
  const answer=source.answers[step.id];if(typeof answer!=='string'||answer.trim().length<20)throw Error('Missing complete script: '+step.id);
  lines.push('',`[${step.id}] ${step.kind==='initial'?'기본 질문':step.kind==='supplement'?'보충 질문':'꼬리질문'}`,`면접관 질문: ${step.question}`,'낭독문 시작',answer,'낭독문 끝');
 };
 fixed.basics.forEach(append);
 lines.push('','보충 시나리오 — 기본 문답 후 15분 미만일 때만 진행','조작 안내: J1-S→J2-S→J3-S→P1-S→P2-S 순서입니다. 15분 미만이면 같은 세트를 다시 반복합니다.');
 fixed.plan.questions.forEach(q=>append({...q.supplement,kind:'supplement'}));
 lines.push('','예외 시나리오 — 정상 실행과 구분해 한 가지씩 검증','조작 안내: 매번 고정 모드로 새 면접을 시작합니다. 첫 기본 질문 J1-M에서 아래 대체 낭독문을 사용합니다.',
 '예외 구간 뒤에는 J1-F1부터 정상 대본으로 이어갑니다. 모든 질문은 동일한 고정 순서입니다.',
 '예외 동작 관찰 후 중도 종료하면 interrupted 기록으로 확인합니다. 1회가 차감됩니다.',
 '최소 15분 정상 완료와 전체 저장 흐름은 별도의 정상 시나리오에서 확인합니다.');
 for(const test of source.edgeCases){
  lines.push('',`[${test.id}] ${test.name} / 대체 단계 ${test.step}`);
  for(const segment of test.segments){if(segment.read)lines.push('낭독문 시작',segment.read,'낭독문 끝');else lines.push('조작 안내: '+segment.instruction);}
 }
 lines.push('','검증 체크리스트 — 소리 내어 읽지 않습니다.',
 '1. 시작·목록·결과 화면의 고정 질문 음성 테스트 표시와 저장된 test_scenario_id/version을 확인합니다.',
 '2. 기본 질문·꼬리질문·보충 질문의 순서와 문장이 대본과 같은지 확인합니다. 표현이 다르면 expectedQuestion과 실제 spokenQuestion을 비교합니다.',
 '3. 실제 경과 시간을 별도로 재고 15분 전에 정상 완료되지 않는지, 20분에 입력 수집이 종료되는지 확인합니다. 서버 testElapsedSeconds는 관찰 시각이며 대본 길이 추정치가 아닙니다.',
 '4. 각 답변의 녹음 재생·자막·질문 경계가 맞는지, 정정과 침묵 구간이 해당 녹음에 남는지 확인합니다.',
 '5. 면접 종료 후 결과를 다시 조회하고 앱을 다시 열어 같은 기록과 고정 모드 표시를 확인합니다.',
 '6. 마지막 음성 수고하셨습니다.와 결과 처리 상태를 확인합니다. 저장·전사 처리 시간은 면접 시간과 구분합니다.',
 '7. 고정 모드는 답변 적합성이나 AI 꼬리질문 생성 품질을 판정하지 않습니다. 짧거나 모른다는 답변에도 같은 고정 질문이 이어지는 것이 정상입니다.',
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
