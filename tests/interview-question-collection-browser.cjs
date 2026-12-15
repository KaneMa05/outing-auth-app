'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {test}=require('node:test');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const {start}=require('../scripts/interview-2026-round3-preview.cjs');

function sheetXml(bytes){
  for(let offset=0;bytes.readUInt32LE(offset)===0x04034b50;){
    const size=bytes.readUInt32LE(offset+18),nameLength=bytes.readUInt16LE(offset+26);
    const start=offset+30+nameLength+bytes.readUInt16LE(offset+28);
    if(bytes.toString('utf8',offset+30,offset+30+nameLength)==='xl/worksheets/sheet1.xml')return bytes.toString('utf8',start,start+size);
    offset=start+size;
  }
  assert.fail('The downloaded workbook is missing its question sheet.');
}

test('admin collection combines all question types per student and exports all filtered rows',async t=>{
  const preview=await start();t.after(()=>preview.close());
  const {db,report,rpc}=preview.fixture;
  const actor={type:'student',id:'ip-a'};
  const action='admin_interview_collection_roster';
  const saveAction='admin_interview_collection_region_save';
  const initialDate='2026-12-14';
  const preQuestion='사전질문지 가상 질문';
  const legacyQuestion='날짜와 지역청을 입력하지 않은 기존 질문';
  const personalityQuestion='같은 날 받은 인성 질문';
  const specialQuestion='=1+1 & <원문>\n둘째 줄\n현장에 도착했을 때 여러 팀의 요청이 동시에 들어오고 사용할 수 있는 인력과 장비가 제한된 상황이라면, 어떤 정보를 먼저 확인하고 어떤 기준으로 업무의 우선순위를 정할지 구체적으로 설명해 주세요.';
  const followups=['꼬리질문 첫째','꼬리질문 둘째'];
  const submit=(student,meta,question,extras={})=>report('interview_report_submit',student,{
    ...meta,items:[{id:randomUUID(),question,answer:null,...extras}]
  });
  await db.exec("insert into ip_owners(id,name) select 'roster-'||n,'가상 수강생 '||n from generate_series(1,33) n;" +
    "insert into ip_members(student_id,track,exam_number,access_product,enabled) select 'roster-'||n,'공채','000'||n,'interview_package',true from generate_series(1,33) n;" +
    "insert into ip_interview_report_regions(student_id,region) select 'roster-'||n,'west' from generate_series(1,32) n;" +
    "insert into ip_interview_reports(id,student_id,interview_type,interview_date,question,position,hidden_at) " +
    "select md5('collection-'||n)::uuid,'roster-'||n,'job',date '2026-12-14','가상 직무 질문 '||n,1," +
    "case when n=33 then now() end from generate_series(1,33) n;" +
    "insert into ip_admin_contacts(student_id,phone,updated_by) values('ip-a','01000001234','qa');");
  await submit(actor,{interviewDate:initialDate,interviewType:'pre_questionnaire',interviewRegion:'west'},preQuestion);
  await submit({type:'student',id:'ip-b'},{},legacyQuestion);
  await submit(actor,{interviewDate:initialDate,interviewType:'personality'},personalityQuestion);
  await submit(actor,{interviewDate:initialDate,interviewType:'job'},specialQuestion,{followups,answer:'취합에는 들어가지 않는 답변'});
  await report('interview_report_submit',actor,{interviewDate:initialDate,interviewType:'job',items:[
    {id:randomUUID(),question:'자기소개',answer:null},{id:randomUUID(),question:'자기소개',answer:null}
  ]});
  await rpc('ip_interview_report_gift_service','interview_report_gift_contact_save',
    {type:'student',id:'roster-1'},{giftPhone:'01000001235'});

  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true,serviceWorkers:'block'});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const call=(client,body,requestedAction=action)=>client.request.post(preview.url+'/api/interview-prep',{
    data:{action:requestedAction,...body},headers:{Origin:preview.url}
  });
  const teacher=await (await page.request.get(preview.url+'/teacher.html')).text();
  assert.match(teacher,/<button type="button" data-interview-section="question_collection">취합 질문 관리<\/button>/);
  assert.equal((await call(page,{})).status(),401);
  await page.goto(preview.url+'/admin?collection=1&readonly=1');
  await page.getByRole('heading',{name:'취합 질문 관리'}).waitFor();
  const cards=page.getByRole('article');
  const dates=page.getByRole('group',{name:'면접 날짜'}),types=page.getByRole('group',{name:'질문 유형'});
  const regions=page.getByLabel('지역청',{exact:true});
  const excel=page.getByRole('button',{name:'엑셀 다운로드'});
  const date=name=>dates.getByRole('button',{name,exact:true});
  const type=name=>types.getByRole('button',{name,exact:true});
  await date('12.14 월').click();
  const studentCard=page.getByRole('article',{name:'면접학생 A',exact:true});
  await studentCard.waitFor();
  assert.deepEqual(await studentCard.locator('dt').allTextContents(),['시험 회차','제출일시','면접일','연락처','응시번호','지역','직렬']);
  assert.deepEqual((await studentCard.locator('dd').allTextContents()).slice(2),[initialDate,'010-0000-1234','QA-A','서해청','공채']);
  assert.deepEqual(await studentCard.getByRole('heading',{level:4}).allTextContents(),['사전 질문지','직무 질문','인성 질문']);
  assert.equal(await studentCard.getByText(preQuestion,{exact:true}).count(),1);
  assert.equal(await studentCard.getByText(personalityQuestion,{exact:true}).count(),1);
  assert.equal(await studentCard.getByText('자기소개',{exact:true}).count(),1);
  assert.equal(await studentCard.getByText('꼬리질문 2. 꼬리질문 둘째',{exact:true}).count(),1);
  const question=studentCard.locator('.ip-collection-question-text').filter({hasText:'<원문>'});
  assert.equal(await question.innerText(),specialQuestion);
  const desktopWidth=(await question.boundingBox()).width;
  assert.ok(desktopWidth>=600);
  assert.equal(await studentCard.getByRole('button',{name:'저장'}).count(),0);
  const out=process.env.INTERVIEW_COLLECTION_OUTPUT;
  if(out){fs.mkdirSync(out,{recursive:true});await studentCard.screenshot({path:path.join(out,'qa-admin-collection.png')});}
  await page.setViewportSize({width:390,height:844});
  const mobileQuestion=await question.boundingBox();
  assert.ok(mobileQuestion.width>=260&&mobileQuestion.x+mobileQuestion.width<=390);
  assert.equal(await question.evaluate(element=>element.scrollWidth<=element.clientWidth),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(out)await studentCard.screenshot({path:path.join(out,'qa-admin-collection-mobile.png')});
  await page.setViewportSize({width:1440,height:900});

  await date('12.17 목').click();
  await page.getByText('수강생 1명',{exact:true}).waitFor();
  assert.equal(await cards.getByText(personalityQuestion,{exact:false}).count(),0);
  await date('날짜 미입력').click();
  await regions.selectOption('unassigned');
  await cards.getByText(legacyQuestion,{exact:false}).waitFor();
  assert.equal(await cards.getByRole('heading',{name:'미분류 질문'}).count(),1);
  await date('12.15 화').click();
  await page.getByText('선택한 조건에 해당하는 질문이 없습니다.').waitFor();
  assert.equal(await excel.isDisabled(),true);
  await date('12.14 월').click();
  await regions.selectOption('west');
  await type('직무').click();
  await page.getByText('수강생 33명',{exact:true}).waitFor();
  await page.getByRole('button',{name:'다음',exact:true}).click();
  await page.getByText('2 / 2 페이지',{exact:true}).waitFor();
  assert.equal(await cards.count(),3);
  assert.equal(await cards.getByText('가상 직무 질문 33',{exact:false}).count(),0);

  const exportRequests=[];
  page.on('request',req=>{
    if(req.url().endsWith('/api/interview-prep')&&req.method()==='POST'&&req.postDataJSON().action===action)exportRequests.push(req.postDataJSON());
  });
  const [download]=await Promise.all([page.waitForEvent('download'),excel.click()]);
  assert.equal(download.suggestedFilename(),'취합 질문_2026-12-14_서해청_직무.xlsx');
  assert.deepEqual(exportRequests.map(({page,interviewDate,interviewRegion,interviewType})=>[page,interviewDate,interviewRegion,interviewType]),
    [[0,initialDate,'west','job'],[1,initialDate,'west','job']]);
  assert.equal(await download.failure(),null);
  if(out)await download.saveAs(path.join(out,'qa-collected-questions.xlsx'));
  const xml=sheetXml(fs.readFileSync(await download.path()));
  assert.equal((xml.match(/<row /g)||[]).length,34);
  assert.match(xml,/autoFilter ref="A1:K34"/);
  assert.match(xml,/<pane ySplit="1"/);
  assert.match(xml,/=1\+1 &amp; &lt;원문&gt;\n둘째 줄/);
  assert.match(xml,/꼬리질문 1\. 꼬리질문 첫째\n   꼬리질문 2\. 꼬리질문 둘째/);
  assert.match(xml,/010-0000-1234/);
  assert.match(xml,/010-0000-1235/);
  assert.equal((xml.match(/자기소개/g)||[]).length,1);
  assert.match(xml,/>0001</);
  assert.doesNotMatch(xml,/<f[ >]|가상 직무 질문 33|취합에는 들어가지 않는 답변|roster-1|사전질문지 가상 질문/);
  await page.getByText('수강생 33명의 취합 내용을 엑셀로 다운로드했습니다.').waitFor();
  const missingContact=page.getByRole('checkbox',{name:'연락처 미입력만 보기'});
  await missingContact.check();
  await page.getByText('수강생 31명',{exact:true}).waitFor();
  assert.equal(await cards.getByText('010-0000-1234',{exact:true}).count(),0);
  assert.equal(await cards.getByText('010-0000-1235',{exact:true}).count(),0);

  const update={targetStudentId:'ip-b',expectedRegion:null,interviewRegion:'central'};
  assert.equal((await call(page,update,saveAction)).status(),403);
  for(const invalid of [{interviewDate:'2026-12-18'},{interviewType:'other'},{interviewRegion:'other'},{missingContact:'true'},{page:-1}])
    assert.equal((await call(page,invalid)).status(),400);
  await assert.rejects(rpc('ip_interview_collection_roster',action,actor,{}),/forbidden/);
  const grants=(await db.query("select has_function_privilege(role,'public.ip_interview_collection_roster(text,jsonb,jsonb)','EXECUTE') as allowed " +
    "from unnest(array['anon','authenticated','service_role']) as roles(role)")).rows;
  assert.deepEqual(grants.map(row=>row.allowed),[false,false,true]);

  await page.goto(preview.url+'/admin?collection=1');
  await date('날짜 미입력').click();
  const legacyCard=cards.filter({hasText:legacyQuestion});
  await legacyCard.getByRole('combobox').selectOption('central');
  await legacyCard.getByRole('button',{name:'저장'}).click();
  await page.getByText('지역청을 저장했습니다.').waitFor();
  await regions.selectOption('central');
  await legacyCard.waitFor();
  assert.equal(await legacyCard.getByRole('combobox').inputValue(),'central');
  assert.equal((await call(page,{...update,interviewRegion:'east'},saveAction)).status(),409);
  const legacyApi=await (await call(page,{status:'question_only'},'admin_interview_question_collection')).json();
  assert.ok(legacyApi.questions.some(question=>question.question===legacyQuestion));
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
});
