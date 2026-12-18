'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {test}=require('node:test');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const {start}=require('../scripts/interview-2026-round3-preview.cjs');
const openTime=new Date('2026-12-20T23:59:00+09:00');

test('interview home, optional answers, review popup and private feedback work through the local app',async t=>{
  const preview=await start({seed:false,now:()=>openTime.getTime()});
  t.after(()=>preview.close());
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  t.after(()=>browser.close());
  const student=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  const adminContext=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const admin=await adminContext.newPage();
  const other=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  const baseline=await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const errors=[];
  for(const page of [student,admin,other,baseline]){
    await page.clock.setFixedTime(openTime);
    page.on('pageerror',error=>errors.push(error.message));
  }
  const url=preview.url;
  const post=(page,action,body={})=>page.request.post(url+'/api/interview-prep',{data:{...body,action},headers:{Origin:url}});
  const snap=async(page,name)=>{
    const dir=process.env.INTERVIEW_ROUND3_SCREENSHOTS;
    if(dir){fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,name+'.png'),fullPage:name==='admin-board'});}
  };
  const question='팀원과 의견이 달랐을 때 어떻게 조율했나요?';
  const questionOnly='해양 사고 현장에서 무엇을 가장 먼저 확인하겠습니까?';
  const answer='먼저 팀원의 의견을 들었습니다. 이후 두 방법의 장단점을 비교하고 일정을 기준으로 합의했습니다.';
  const followups=['마지막으로 결정을 내린 기준은 무엇이었나요?','그 방법에 동의하지 않는 팀원에게는 어떻게 설명했나요?'];
  const personalityQuestion='팀원과 갈등을 해결하며 배운 점은 무엇인가요?';
  const questionnaireQuestion='공직자로서 가장 중요하게 생각하는 가치는 무엇인가요?';
  const secondQuestionnaireQuestion='지원 직렬에 적합한 본인의 경험은 무엇인가요?';
  const feedback='실제 상황에서 어떤 기준으로 의견을 조율했는지 한 가지 예를 덧붙이면 좋겠습니다.';

  await student.goto(url+'/student');
  const banner=student.locator('[data-interview-reports]');
  await banner.waitFor();
  await student.locator('#app-startup').waitFor({state:'hidden'});
  assert.equal(await student.locator('[data-app-notice="preassignments"]').count(),1);
  assert.match(await banner.innerText(),/작성시, 모두에게 작은 선물을 드립니다/);
  assert.equal(await student.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await snap(student,'student-home');
  await student.locator('[data-app-notice="preassignments"]').click();
  await student.locator('#ip-assignment-title').waitFor();
  await student.getByRole('button',{name:'홈으로 돌아가기',exact:true}).click();
  await banner.click();
  const reportPage=student.getByRole('region',{name:'면접 질문 기록'});
  await reportPage.waitFor();
  assert.match(student.url(),/notice=reports/);
  assert.equal(await student.getByRole('dialog').count(),0);
  assert.equal(await student.locator('.ip-app-footer').count(),0);
  const preTab=student.getByRole('button',{name:'사전질문지',exact:true});
  const jobTab=student.getByRole('button',{name:'직무',exact:true});
  const personalityTab=student.getByRole('button',{name:'인성',exact:true});
  assert.deepEqual(await reportPage.locator('nav button:visible').allTextContents(),['사전질문지','직무','인성']);
  assert.equal(await preTab.getAttribute('aria-current'),'page');
  const preFields=student.locator('[data-report-questions="pre_questionnaire"]');
  assert.equal(await preFields.locator('textarea[name=question]').count(),2);
  assert.equal(await preFields.locator('[data-report-followup-add],[name=answer],[data-report-remove]').count(),0);
  assert.equal(await student.locator('[data-report-add]').isVisible(),false);
  const regionInput=student.locator('[name=interviewRegion]');
  const giftPhone=student.getByRole('textbox',{name:'선물 받을 휴대폰 번호',exact:true});
  assert.equal(await giftPhone.isVisible(),true);
  await giftPhone.fill('010-0000-1111');
  assert.equal(await regionInput.inputValue(),'');
  assert.deepEqual(await regionInput.locator('option').allTextContents(),['응시 지역청 선택','본청','중부청','서해청','남해청','동해청','제주청']);
  await regionInput.selectOption('west');
  const datePicker=student.getByRole('group',{name:'면접 날짜 선택'});
  assert.deepEqual(await datePicker.getByRole('button').allTextContents(),['12.14 월','12.15 화','12.16 수','12.17 목']);
  const interviewDate=datePicker.getByRole('button',{name:'12.14 월',exact:true});
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'false');
  await interviewDate.click();
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'true');
  await interviewDate.click();
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'false');
  await interviewDate.click();
  assert.equal(await student.getByText('답변을 입력하면 피드백까지 해드립니다.').isVisible(),false);
  const firstQuestion=student.getByRole('textbox',{name:'질문 1',exact:true});
  const secondQuestion=student.getByRole('textbox',{name:'질문 2',exact:true});
  await student.setViewportSize({width:320,height:700});
  assert.equal(await student.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await snap(student,'student-pre-questionnaire');
  await student.setViewportSize({width:390,height:844});
  await firstQuestion.fill(questionnaireQuestion);
  await secondQuestion.fill(secondQuestionnaireQuestion);
  await jobTab.click();
  assert.equal(await firstQuestion.inputValue(),'');
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'true');
  assert.equal(await regionInput.inputValue(),'west');
  await preTab.click();
  assert.equal(await firstQuestion.inputValue(),questionnaireQuestion);
  assert.equal(await regionInput.inputValue(),'west');
  assert.equal(await secondQuestion.inputValue(),secondQuestionnaireQuestion);
  const submitQuestions=student.getByRole('button',{name:'전체 제출하기',exact:true});
  await submitQuestions.click();
  await student.getByText('직무 탭에 질문을 한 개 이상 입력해주세요.').waitFor();
  assert.equal(await jobTab.getAttribute('aria-current'),'page');
  assert.equal(await giftPhone.isVisible(),true);
  assert.deepEqual(await (await post(student,'interview_report_gift_defaults')).json(),{
    ok:true,interviewRegion:null,interviewDate:null,hasContact:false,hasSubmitted:false,submittedTypes:[]
  });
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'true');
  assert.equal(await regionInput.inputValue(),'west');
  const questionFields=student.locator('[data-report-questions="job"] textarea[name=question]');
  assert.equal(await questionFields.count(),5);
  assert.equal(await student.locator('[data-report-add]').isVisible(),true);
  assert.equal(await student.locator('textarea[name=answer]:visible').count(),0);
  await student.getByText('답변을 입력하면 피드백까지 해드립니다.').waitFor();
  const feedbackToggle=student.getByRole('button',{name:'내 답변 입력하기',exact:true}).first();
  assert((await feedbackToggle.boundingBox()).y<(await firstQuestion.boundingBox()).y);
  assert((await firstQuestion.boundingBox()).height<=84,'Question fields stay compact inside the portal');
  assert((await submitQuestions.boundingBox()).y<844,'Submission stays in reach while the questions scroll');
  await snap(student,'student-form');
  await firstQuestion.fill(question);
  const cancelBack=student.waitForEvent('dialog').then(dialog=>dialog.dismiss());
  await student.evaluate(()=>history.back());
  await cancelBack;
  await student.waitForURL(/notice=reports/);
  assert.equal(await firstQuestion.inputValue(),question);
  const firstCard=student.locator('[data-report-questions="job"] [data-report-id]').first();
  const addFollowup=firstCard.getByRole('button',{name:'꼬리질문 추가'});
  for(const [index,followup] of followups.entries()){
    await addFollowup.click();
    await firstCard.getByRole('textbox',{name:'꼬리질문 '+(index+1),exact:true}).fill(followup);
  }
  await addFollowup.click();
  await firstCard.getByRole('button',{name:'꼬리질문 3 삭제',exact:true}).click();
  assert.equal(await firstCard.locator('[name=followup]').count(),2);
  assert.equal(await student.locator('[data-report-questions="job"] [data-report-id]').nth(1).locator('[name=followup]').count(),0);
  await snap(student,'student-followups');
  await addFollowup.click();
  await feedbackToggle.click();
  await student.getByRole('textbox',{name:'나의 답변'}).fill(answer);
  await snap(student,'student-form-answer');
  await student.getByRole('button',{name:'＋ 질문 추가'}).click();
  assert.equal(await questionFields.count(),6);
  await student.getByRole('button',{name:'질문 6 삭제',exact:true}).click();
  assert.equal(await questionFields.count(),5);
  await student.setViewportSize({width:320,height:700});
  assert.equal(await student.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await student.getByRole('textbox',{name:'질문 4',exact:true}).fill(questionOnly);
  assert((await submitQuestions.boundingBox()).y<700);
  await student.setViewportSize({width:390,height:844});
  assert.equal(await student.locator('textarea[name=answer]:visible').count(),1);
  await submitQuestions.click();
  await student.getByText('인성 탭에 질문을 한 개 이상 입력해주세요.').waitFor();
  assert.equal(await personalityTab.getAttribute('aria-current'),'page');
  assert.equal((await (await post(student,'interview_report_list')).json()).total,0);
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'true');
  assert.equal(await regionInput.inputValue(),'west');
  assert.equal(await student.locator('[data-report-questions="personality"] textarea[name=question]:visible').count(),5);
  assert.equal(await firstQuestion.inputValue(),'');
  await firstQuestion.fill(personalityQuestion);
  await snap(student,'student-personality');
  await jobTab.click();
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'true');
  assert.equal(await firstQuestion.inputValue(),question);
  assert.equal(await firstCard.getByRole('textbox',{name:'꼬리질문 1',exact:true}).inputValue(),followups[0]);
  assert.equal(await firstCard.getByRole('textbox',{name:'나의 답변',exact:true}).inputValue(),answer);
  const submission=student.waitForRequest(req=>req.method()==='POST'&&req.url().endsWith('/api/interview-prep')&&
    req.postDataJSON()?.action==='interview_report_submit_all');
  await submitQuestions.click();
  await student.getByText('면접 질문을 제출했습니다. 내 제출·피드백에서 확인할 수 있어요.').waitFor();
  const retry=(await submission).postDataJSON();
  assert.equal((await post(student,retry.action,retry)).status(),200);
  assert.equal((await (await post(student,'interview_report_list')).json()).total,5);
  assert.equal(await giftPhone.isVisible(),false);
  assert.deepEqual(await (await post(student,'interview_report_gift_defaults')).json(),{
    ok:true,interviewRegion:'west',interviewDate:'2026-12-14',hasContact:true,hasSubmitted:true,
    submittedTypes:['pre_questionnaire','job','personality']
  });
  assert.equal(await interviewDate.getAttribute('aria-pressed'),'true');
  await snap(student,'student-after-submit');
  assert.equal(await questionFields.count(),5);
  assert.equal(await questionFields.first().inputValue(),'');
  const list=await (await post(student,'interview_report_list',{interviewType:'job'})).json();
  assert.deepEqual(list.writings.map(row=>row.prompt_snapshot),[question,questionOnly]);
  const [submitted,shared]=list.writings;
  assert(list.writings.every(row=>row.interview_type==='job'));
  assert(list.writings.every(row=>row.interview_date==='2026-12-14'));
  assert.equal(submitted.submission_status,'submitted');
  assert.deepEqual(submitted.followups,followups);
  assert.equal(shared.submission_status,'question_only');
  assert.deepEqual(shared.followups,[]);
  assert.equal(await student.getByRole('region',{name:'내 제출·피드백'}).count(),0);
  const openRecords=student.getByRole('button',{name:'내 제출·피드백',exact:true});
  assert.equal(await openRecords.evaluate(button=>button===document.activeElement),true);
  await openRecords.click();
  await student.getByText(personalityQuestion,{exact:true}).waitFor();
  await student.getByText(questionnaireQuestion,{exact:true}).waitFor();
  await student.getByText(followups[0],{exact:true}).waitFor();
  assert.equal(await student.getByText('면접일 12.14 월',{exact:true}).count(),5);
  await preTab.click();
  const preRecords=student.getByRole('region',{name:'내 제출 내역',exact:true});
  await preRecords.getByRole('heading',{name:questionnaireQuestion}).waitFor();
  await preRecords.getByRole('heading',{name:secondQuestionnaireQuestion}).waitFor();
  assert.equal(await preRecords.locator('details,textarea').count(),0);
  await personalityTab.click();
  await student.getByText(personalityQuestion,{exact:true}).waitFor();
  assert.equal(await student.getByText(question,{exact:true}).count(),0);
  const personalityRecords=await (await post(student,'interview_report_list',{interviewType:'personality'})).json();
  assert.equal(personalityRecords.total,1);
  assert.equal(personalityRecords.writings[0].interview_date,'2026-12-14');

  await other.goto(url+'/other');
  await other.locator('[data-interview-reports]').waitFor();
  assert.equal((await (await post(other,'interview_report_list',{targetStudentId:'ip-a'})).json()).total,0);
  assert.deepEqual(await (await post(other,'interview_report_defaults',{targetStudentId:'ip-a'})).json(),{ok:true,interviewDate:null,interviewRegion:null});
  assert.equal((await post(other,'interview_report_history',{itemId:submitted.item_id})).status(),404);
  assert.equal((await post(other,'admin_interview_report_board',{status:'submitted'})).status(),401);
  const otherQuestion={id:randomUUID(),question:'기존 제출 연락처 검증',answer:null};
  const blocked=await post(other,'interview_report_submit_with_contact',{items:[otherQuestion],interviewType:'job'});
  assert.equal(blocked.status(),400);
  assert.equal((await blocked.json()).error,'gift_contact_required');
  const incomplete=await post(other,'interview_report_submit_all',{
    groups:[{interviewType:'job',items:[otherQuestion]}],interviewRegion:'central',giftPhone:'010-0000-2222'
  });
  assert.equal(incomplete.status(),400);
  assert.equal((await incomplete.json()).error,'report_types_required');
  const legacyIncomplete=await post(other,'interview_report_submit',{items:[otherQuestion],interviewType:'job'});
  assert.equal(legacyIncomplete.status(),400);
  assert.equal((await legacyIncomplete.json()).error,'report_types_required');
  assert.deepEqual(await (await post(other,'interview_report_gift_defaults')).json(),{
    ok:true,interviewRegion:null,interviewDate:null,hasContact:false,hasSubmitted:false,submittedTypes:[]
  });
  assert.equal((await (await post(other,'interview_report_list')).json()).total,0);
  assert.equal((await post(other,'interview_report_gift_contact_save',{giftPhone:'01000002222'})).status(),400);
  await preview.fixture.report('interview_report_submit',{type:'student',id:'ip-b'},{
    items:[otherQuestion],interviewType:'job',interviewRegion:'central'
  });
  await other.locator('[data-interview-reports]').click();
  await other.getByRole('button',{name:'내 제출 내역',exact:true}).click();
  await other.getByRole('textbox',{name:'선물 받을 휴대폰 번호',exact:true}).fill('010-0000-2222');
  await other.getByRole('button',{name:'연락처만 저장',exact:true}).click();
  await other.getByText('선물 안내 연락처를 등록했습니다.').waitFor();
  assert.equal((await (await post(other,'interview_report_list')).json()).total,1);
  const savedContact=await (await post(other,'interview_report_gift_defaults')).json();
  assert.equal(savedContact.hasContact,true);
  assert.deepEqual(savedContact.submittedTypes,['job']);
  assert.equal(Object.hasOwn(savedContact,'phone'),false);
  await other.getByRole('button',{name:'질문 작성',exact:true}).click();
  await other.getByRole('textbox',{name:'질문 1',exact:true}).fill('기존 제출자의 사전질문지');
  const otherSubmit=other.getByRole('button',{name:'전체 제출하기',exact:true});
  await otherSubmit.click();
  await other.getByText('인성 탭에 질문을 한 개 이상 입력해주세요.').waitFor();
  await other.getByRole('textbox',{name:'질문 1',exact:true}).fill('기존 제출자의 인성 질문');
  await otherSubmit.click();
  await other.getByText('면접 질문을 제출했습니다. 내 제출·피드백에서 확인할 수 있어요.').waitFor();
  assert.deepEqual((await (await post(other,'interview_report_gift_defaults')).json()).submittedTypes,
    ['pre_questionnaire','job','personality']);
  const otherReports=await (await post(other,'interview_report_list')).json();
  assert.equal(otherReports.total,3);
  assert.equal(otherReports.writings.find(row=>row.interview_type==='job').item_id,otherQuestion.id);
  await other.goto(url+'/aptitude');
  await other.getByRole('heading',{name:'나의 적성 모의고사'}).waitFor();
  assert.equal(await other.locator('[data-interview-reports]').count(),0);
  await other.goto(url+'/interview?app=1#interview-prep?tab=home&notice=reports');
  await other.getByRole('heading',{name:'나의 적성 모의고사'}).waitFor();
  assert.equal(await other.getByRole('heading',{name:'면접 질문 기록'}).count(),0);
  assert.equal((await post(other,'interview_report_list')).status(),403);
  await baseline.goto(url+'/student-desktop');
  await baseline.locator('.ip-workspace [data-interview-reports]').waitFor();
  await baseline.locator('[data-interview-reports]').click();
  await baseline.getByRole('region',{name:'면접 질문 기록'}).waitFor();
  assert.deepEqual(await baseline.locator('.ip-report-nav button:visible').allTextContents(),['사전질문지','직무','인성']);
  await baseline.locator('[data-report-date="2026-12-14"][aria-pressed=true]').waitFor();
  assert.equal(await baseline.locator('[name=interviewRegion]').inputValue(),'west');
  assert.equal(await baseline.locator('[name=giftPhone]').isVisible(),false);
  await baseline.getByRole('button',{name:'뒤로',exact:true}).click();
  await baseline.locator('.ip-workspace [data-interview-reports]').waitFor();

  await admin.goto(url+'/admin');
  await admin.getByRole('heading',{name:'2026.3차 면접 제출물'}).waitFor();
  await admin.getByText(question,{exact:true}).waitFor();
  await admin.getByRole('columnheader',{name:'면접일',exact:true}).waitFor();
  await admin.getByRole('columnheader',{name:'제출일',exact:true}).waitFor();
  await admin.getByRole('cell',{name:'12.14 월',exact:true}).waitFor();
  await admin.locator('summary').getByText('꼬리질문 2개',{exact:true}).click();
  await admin.getByText(followups[0],{exact:true}).waitFor();
  const searched=await (await post(admin,'admin_interview_report_board',{status:'submitted',search:followups[1]})).json();
  assert.equal(searched.total,1);
  await snap(admin,'admin-board');
  const adminType=admin.locator('[data-board-filter] [name=interviewType]');
  const adminStatus=admin.locator('[data-board-filter] [name=status]');
  const adminSearch=admin.getByRole('button',{name:'검색',exact:true});
  assert.equal(await adminStatus.locator('option[value=needs_revision]').getAttribute('hidden'),'');
  assert.equal(await admin.getByRole('button',{name:/보완요청/}).count(),0);
  await adminType.selectOption('personality');
  await adminStatus.selectOption('question_only');
  await adminSearch.click();
  await admin.getByText(personalityQuestion,{exact:true}).waitFor();
  await admin.getByRole('cell',{name:'12.14 월',exact:true}).waitFor();
  assert.equal(await admin.getByText(questionOnly,{exact:true}).count(),0);
  await adminType.selectOption('job');
  await adminStatus.selectOption('submitted');
  await adminSearch.click();
  await admin.getByText(question,{exact:true}).waitFor();
  await admin.getByRole('button',{name:'질문만 제출 2건 목록 보기'}).click();
  await admin.getByText(questionOnly,{exact:true}).waitFor();
  assert.equal(await admin.locator('[data-board-open]').count(),0);
  await admin.getByRole('button',{name:'확인 대기 1건 목록 보기'}).click();
  await admin.getByText(question,{exact:true}).waitFor();
  const [popup]=await Promise.all([admin.waitForEvent('popup'),admin.locator('[data-board-open]').click()]);
  popup.on('pageerror',error=>errors.push(error.message));
  await popup.getByRole('heading',{name:question}).waitFor();
  await popup.getByText('면접일 12.14 월',{exact:true}).waitFor();
  await popup.getByText(followups[1],{exact:true}).waitFor();
  const source=popup.locator('[data-mark-source]');
  assert.equal(await source.textContent(),answer);
  await source.evaluate(el=>{
    const range=document.createRange();
    range.setStart(el.querySelector('[data-original-start]').firstChild,0);
    range.collapse(true);
    const selection=getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await source.press('End');
  await source.press('End');
  await source.pressSequentially(feedback);
  assert.equal(await popup.locator('[data-writing-review]').count(),0);
  await popup.locator('[data-writing-save=feedback]').click();
  await popup.getByText('피드백을 저장했습니다.').waitFor();
  assert.equal(await popup.locator('[data-writing-status]').innerText(),'피드백 완료');
  await snap(popup,'admin-feedback');
  await popup.close();
  await admin.locator('[data-board-action=reload]').click();
  await admin.getByRole('button',{name:'피드백 완료 1건 목록 보기'}).click();
  await admin.getByText(question,{exact:true}).waitFor();
  await jobTab.click();
  await student.getByText(feedback,{exact:true}).waitFor();
  const record=student.locator('.ip-report-record').filter({hasText:question});
  assert.equal(await record.locator('.ip-corrections > strong').innerText(),'피드백');
  assert.equal(await record.getByText('피드백 완료',{exact:true}).count(),1);
  assert.equal(await record.getByText('보완 요청',{exact:true}).count(),0);
  assert.equal(await record.getByText('회차별 제출·피드백 기록',{exact:true}).count(),0);
  assert.equal(await record.getByText('답변 보완해서 다시 제출',{exact:true}).count(),0);
  assert.equal(await record.getByText('내 답변 입력하기',{exact:true}).count(),0);
  await snap(student,'student-feedback');
  const sharedRecord=student.locator('.ip-report-record').filter({hasText:questionOnly});
  await sharedRecord.getByText('내 답변 입력하기',{exact:true}).click();
  await sharedRecord.getByRole('textbox',{name:'나의 답변'}).fill('먼저 구조 대상자의 위치와 주변 위험 요인을 확인하겠습니다.');
  await sharedRecord.getByRole('button',{name:'답변 제출',exact:true}).click();
  await student.getByText('답변을 제출했습니다. 선생님의 피드백을 기다려주세요.').waitFor();
  const reviewed=(await (await post(student,'interview_report_list')).json()).writings.find(row=>row.item_id===submitted.item_id);
  assert.equal(reviewed.submission_status,'approved');
  const legacyFeedback=await (await post(admin,'admin_interview_report_feedback',{
    targetStudentId:'ip-a',itemId:reviewed.item_id,revision:reviewed.revision,status:'needs_revision',feedback
  })).json();
  assert.equal(legacyFeedback.writing.submission_status,'needs_revision');
  await admin.locator('[data-board-action=reload]').click();
  await admin.getByRole('button',{name:'기존 피드백 1건 목록 보기'}).click();
  await admin.getByText(question,{exact:true}).waitFor();
  await jobTab.click();
  await record.getByText(feedback,{exact:true}).waitFor();
  assert.equal(await record.getByText('피드백 완료',{exact:true}).count(),1);
  assert.equal((await post(student,'interview_report_answer',{itemId:reviewed.item_id,revision:legacyFeedback.writing.revision,text:'먼저 팀의 일정과 임무를 확인했습니다.'})).status(),200);
  const history=await (await post(student,'interview_report_history',{itemId:submitted.item_id})).json();
  assert.deepEqual(history.rounds.map(row=>row.status),['submitted','needs_revision']);
  assert.equal(history.rounds[0].round,2);
  assert.equal(history.rounds[1].submitted_body,answer);
  const pending=(await (await post(student,'interview_report_list')).json()).writings.find(row=>row.item_id===submitted.item_id);
  assert.equal((await post(student,'interview_report_answer',{itemId:pending.item_id,revision:pending.revision,text:'검토 전 변경'})).status(),409);

  const extra={id:randomUUID(),question:'중복 요청 검증',answer:null};
  for(let i=0;i<2;i++)assert.equal((await post(student,'interview_report_submit',{items:[extra]})).status(),200);
  const unclassified=await (await post(student,'interview_report_list',{interviewType:'unclassified'})).json();
  assert.deepEqual(unclassified.writings.map(row=>row.item_id),[extra.id]);
  assert.equal(unclassified.writings[0].interview_date,null);
  assert.equal((await post(student,'interview_report_submit',{items:[extra],interviewDate:'2026-12-13'})).status(),400);
  assert.equal((await post(student,'interview_report_submit',{items:[extra],interviewDate:'2026-12-18'})).status(),400);
  assert.equal((await post(student,'interview_report_submit',{items:[extra],interviewDate:'2026-12-17'})).status(),409);
  assert.equal((await post(student,'interview_report_submit',{items:[extra],interviewType:'job'})).status(),409);
  assert.equal((await post(student,'interview_report_submit',{items:[extra],interviewType:'invalid'})).status(),400);
  assert.equal((await post(student,'interview_report_submit',{items:[{...extra,question:'다른 내용'}]})).status(),409);
  assert.equal((await post(student,'interview_report_submit',{items:[{...extra,followups:['달라진 꼬리질문']}]})).status(),409);
  assert.equal((await post(student,'interview_report_submit',{items:[{...extra,followups:[null]}]})).status(),400);
  assert.equal((await post(student,'interview_report_submit',{items:[{id:randomUUID(),question:'   ',answer:null}]})).status(),400);

  const preFilter={interviewType:'pre_questionnaire'};
  const questionnaire=(await (await post(student,'interview_report_list',preFilter)).json()).writings[0];
  assert.equal(questionnaire.prompt_snapshot,questionnaireQuestion);
  assert.equal(questionnaire.submission_status,'question_only');
  assert.deepEqual(questionnaire.followups,[]);
  assert.equal(questionnaire.body,null);
  await adminType.selectOption('pre_questionnaire');
  assert.equal(await adminStatus.inputValue(),'question_only');
  assert.equal(await adminStatus.isDisabled(),true);
  await adminSearch.click();
  await admin.getByText(questionnaireQuestion,{exact:true}).waitFor();
  assert.equal(await admin.locator('[data-board-open]').count(),0);
  assert.equal(await admin.getByRole('button',{name:/피드백 완료/}).count(),0);
  assert.equal(await admin.locator('[data-board-message]').innerText(),'');
  await snap(admin,'admin-pre-questionnaire');
  const directReview=await adminContext.newPage();
  await directReview.goto(url+'/interview-writing-review.html?'+new URLSearchParams({kind:'interview_2026_round3',studentId:'ip-a',itemId:questionnaire.item_id}));
  await directReview.getByRole('heading',{name:questionnaireQuestion}).waitFor();
  assert.equal(await directReview.locator('[data-writing-annotations],[data-writing-save]').count(),0);
  await directReview.close();
  const pendingQuestion={id:randomUUID(),question:'사전질문지 유효성 검증'};
  for(const extraFields of [{answer:'답변'},{followups:['꼬리질문']}]){
    const payload={...preFilter,items:[{...pendingQuestion,...extraFields}]};
    assert.equal((await post(student,'interview_report_submit',payload)).status(),400);
    await assert.rejects(preview.fixture.report('interview_report_submit',{type:'student',id:'ip-a'},payload),/invalid_request/);
  }
  const retryBody={...preFilter,items:[pendingQuestion]};
  for(let i=0;i<2;i++)assert.equal((await post(student,'interview_report_submit',retryBody)).status(),200);
  assert.equal((await (await post(student,'interview_report_list',preFilter)).json()).total,3);
  assert.equal((await post(student,'interview_report_answer',{itemId:questionnaire.item_id,revision:questionnaire.revision,text:'답변'})).status(),400);
  assert.equal((await post(admin,'admin_interview_report_feedback',{
    targetStudentId:'ip-a',itemId:questionnaire.item_id,revision:questionnaire.revision,status:'approved',feedback:'피드백'
  })).status(),400);
  const questionnaireHistory=await (await post(student,'interview_report_history',{itemId:questionnaire.item_id})).json();
  assert.deepEqual(questionnaireHistory.rounds,[]);
  await student.getByRole('button',{name:'뒤로',exact:true}).click();
  await banner.waitFor();
  assert.equal(await reportPage.count(),0);
  await student.goto(url+'/interview?app=1#interview-prep?tab=home&notice=reports');
  await reportPage.waitFor();
  assert.equal(await questionFields.count(),5);

  await admin.goto(url+'/admin?readonly=1');
  await admin.getByRole('heading',{name:'2026.3차 면접 제출물'}).waitFor();
  await admin.getByText(question,{exact:true}).waitFor();
  assert.equal(await admin.locator('[data-board-delete]').count(),0);
  assert.equal((await post(admin,'admin_interview_report_feedback',{
    targetStudentId:'ip-a',itemId:pending.item_id,revision:pending.revision,status:'approved',feedback:'읽기 전용 검증'
  })).status(),403);
  await admin.goto(url+'/admin?existing=1');
  await admin.getByRole('heading',{name:'제출물 첨삭 게시판'}).waitFor();
  await admin.getByText('조건에 맞는 제출물이 없습니다.').waitFor();
  await admin.getByRole('button',{name:'보완요청 0건 목록 보기'}).waitFor();
  assert.deepEqual(errors,[]);

  const {db}=preview.fixture;
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role);
    try{
      await assert.rejects(db.query('select * from public.ip_interview_reports'),/permission denied/);
      await assert.rejects(db.query("select public.ip_interview_report_service('interview_report_list','{}','{}')"),/permission denied/);
      await assert.rejects(db.query("select public.ip_interview_report_complete_service('interview_report_gift_defaults','{}','{}')"),/permission denied/);
    }finally{await db.exec('reset role');}
  }
});

test('the banner and form close at midnight in Korea and the API rejects every student write',async t=>{
  const closesAt=Date.parse('2026-12-21T00:00:00+09:00');
  let now=closesAt-1;
  const preview=await start({now:()=>now});
  t.after(()=>preview.close());
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  t.after(()=>browser.close());
  const form=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  const home=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  const post=(action,body={})=>form.request.post(preview.url+'/api/interview-prep',{data:{action,...body},headers:{Origin:preview.url}});
  for(const page of [form,home]){
    await page.clock.install({time:openTime});
    await page.goto(preview.url+'/student');
    await page.locator('[data-interview-reports]').getByText('12월 20일 오후 11시 59분 마감 (한국시간)').waitFor();
    await page.clock.pauseAt(new Date(closesAt-10_000));
  }
  await form.locator('[data-interview-reports]').click();
  await form.getByRole('textbox',{name:'질문 1',exact:true}).fill('마감 직전에 입력 중인 질문');
  assert.equal(await form.locator('[data-report-submit]').isEnabled(),true);

  const item=()=>({id:randomUUID(),question:'기억나는 면접 질문',answer:null});
  const groups=['pre_questionnaire','job','personality'].map(interviewType=>({interviewType,items:[item()]}));
  const batch={groups,interviewRegion:'west',giftPhone:'010-0000-1111'};
  assert.equal((await post('interview_report_submit_all',batch)).status(),200);
  const before=await (await post('interview_report_list')).json();
  const job=before.writings.find(writing=>writing.interview_type==='job');
  assert.ok(job);

  now=closesAt;
  for(const [action,payload] of [
    ['interview_report_submit_all',{...batch,groups:[{interviewType:'job',items:[item()]}]}],
    ['interview_report_submit',{interviewType:'job',items:[item()]}],
    ['interview_report_submit_with_contact',{interviewType:'job',items:[item()],giftPhone:'010-0000-2222'}],
    ['interview_report_answer',{itemId:job.item_id,revision:job.revision,text:'마감 뒤 답변'}],
    ['interview_report_gift_contact_save',{giftPhone:'010-0000-2222'}]
  ]){
    const response=await post(action,payload);
    assert.equal(response.status(),409,action);
    assert.equal((await response.json()).error,'interview_report_closed',action);
  }
  assert.deepEqual(await (await post('interview_report_list')).json(),before);

  await Promise.all([form.clock.fastForward(10_000),home.clock.fastForward(10_000)]);
  await form.getByText('면접 질문 취합이 마감되었습니다.').waitFor();
  await form.locator('[data-report-form]').waitFor({state:'hidden'});
  await form.getByText(job.prompt_snapshot,{exact:true}).first().waitFor();
  assert.equal(await form.locator('[data-report-answer-editor]:visible,[data-report-gift-contact]:visible').count(),0);

  const closedBanner=home.getByRole('button',{name:/면접 질문 취합 마감/});
  await closedBanner.getByText('내 제출·피드백 보기').waitFor();
  await closedBanner.click();
  await home.getByText('면접 질문 취합이 마감되었습니다.').waitFor();
  await home.getByText(job.prompt_snapshot,{exact:true}).first().waitFor();
  assert.equal(await home.locator('[data-report-form]:visible').count(),0);
});
