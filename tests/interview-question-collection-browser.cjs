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

test('admin collection filters by date and type, and Excel includes every matching page',async t=>{
  const preview=await start();t.after(()=>preview.close());
  const {db,report,rpc}=preview.fixture;
  const actor={type:'student',id:'ip-a'};
  const action='admin_interview_question_collection';
  const initialDate='2026-12-14';
  const preQuestion='사전질문지 가상 질문';
  const legacyQuestion='면접일을 입력하지 않은 기존 질문';
  const specialQuestion='=1+1 & <원문>\n둘째 줄';
  const followups=['꼬리질문 첫째','꼬리질문 둘째'];
  const submit=(meta,question,extras={})=>report('interview_report_submit',actor,{
    ...meta,items:[{id:randomUUID(),question,answer:null,...extras}]
  });
  await submit({interviewDate:initialDate,interviewType:'pre_questionnaire'},preQuestion);
  await submit({},legacyQuestion);
  await submit({interviewDate:initialDate,interviewType:'job'},specialQuestion,{followups,answer:'엑셀과 질문 목록에서 제외할 답변'});
  await db.exec(`insert into ip_interview_reports(id,student_id,interview_type,interview_date,question,position,hidden_at)
    select md5('collection-'||n)::uuid,'ip-a','job',date '2026-12-14','가상 직무 질문 '||n,1,
      case when n=53 then now() end from generate_series(1,53) n`);

  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true,serviceWorkers:'block'});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const call=(client,body)=>client.request.post(preview.url+'/api/interview-prep',{data:{action,...body},headers:{Origin:preview.url}});
  const teacher=await (await page.request.get(preview.url+'/teacher.html')).text();
  assert.match(teacher,/<button type="button" data-interview-section="question_collection">취합 질문 관리<\/button>/);
  assert.equal((await call(page,{})).status(),401);
  await page.goto(preview.url+'/admin?collection=1&readonly=1');
  await page.getByRole('heading',{name:'취합 질문 관리'}).waitFor();
  const dates=page.getByRole('group',{name:'면접 날짜'}),types=page.getByRole('group',{name:'질문 유형'});
  const excel=page.getByRole('button',{name:'엑셀 다운로드'});
  await page.getByRole('heading',{name:'사전질문지',exact:true}).waitFor();
  assert.equal(await excel.isEnabled(),true);
  assert.deepEqual(await dates.getByRole('button').allTextContents(),['전체 날짜','12.14 월','12.15 화','12.16 수','12.17 목','날짜 미입력']);
  assert.deepEqual(await types.getByRole('button').allTextContents(),['전체 유형','사전질문지','직무','인성','미분류']);

  await dates.getByRole('button',{name:'12.17 목',exact:true}).click();
  await page.getByRole('heading',{name:'인성',exact:true}).waitFor();
  assert.equal(await page.getByText(followups[0],{exact:true}).count(),0);
  await dates.getByRole('button',{name:'날짜 미입력',exact:true}).click();
  await page.getByText(legacyQuestion,{exact:true}).waitFor();
  await dates.getByRole('button',{name:'12.15 화',exact:true}).click();
  await page.getByText('선택한 조건에 해당하는 질문이 없습니다.').waitFor();
  assert.equal(await excel.isDisabled(),true);
  await dates.getByRole('button',{name:'12.14 월',exact:true}).click();
  await types.getByRole('button',{name:'사전질문지',exact:true}).click();
  await page.getByText(preQuestion,{exact:true}).waitFor();
  assert.equal(await page.locator('.ip-collection-type').count(),1);
  await types.getByRole('button',{name:'직무',exact:true}).click();
  await page.getByText('질문 54건',{exact:true}).waitFor();
  await page.getByRole('button',{name:'다음',exact:true}).click();
  await page.getByText('2 / 2 페이지',{exact:true}).waitFor();
  assert.equal(await page.locator('.ip-collection-type > ul > li').count(),4);
  assert.equal(await page.getByText('가상 직무 질문 53',{exact:true}).count(),0);

  const exportRequests=[];
  page.on('request',req=>{
    if(req.url().endsWith('/api/interview-prep')&&req.method()==='POST'&&req.postDataJSON().action===action)exportRequests.push(req.postDataJSON());
  });
  const [download]=await Promise.all([page.waitForEvent('download'),excel.click()]);
  assert.equal(download.suggestedFilename(),'취합 질문_2026-12-14_직무.xlsx');
  assert.deepEqual(exportRequests.map(({page,interviewDate,interviewType})=>[page,interviewDate,interviewType]),[[0,initialDate,'job'],[1,initialDate,'job']]);
  assert.equal(await download.failure(),null);
  const out=process.env.INTERVIEW_COLLECTION_OUTPUT;
  if(out){fs.mkdirSync(out,{recursive:true});await download.saveAs(path.join(out,'qa-collected-questions.xlsx'));}
  const xml=sheetXml(fs.readFileSync(await download.path()));
  assert.equal((xml.match(/<row /g)||[]).length,55);
  assert.match(xml,/autoFilter ref="A1:E55"/);
  assert.match(xml,/<pane ySplit="1"/);
  assert.match(xml,/=1\+1 &amp; &lt;원문&gt;\n둘째 줄/);
  assert.match(xml,/1\. 꼬리질문 첫째\n2\. 꼬리질문 둘째/);
  assert.doesNotMatch(xml,/<f[ >]|가상 직무 질문 53|엑셀과 질문 목록에서 제외할 답변|면접학생 A|QA-A|사전질문지 가상 질문/);
  await page.getByText('질문 54건을 엑셀로 다운로드했습니다.').waitFor();

  for(const invalid of [{interviewDate:'2026-12-18'},{interviewType:'other'},{page:-1}])assert.equal((await call(page,invalid)).status(),400);
  await assert.rejects(rpc('ip_interview_question_collection',action,actor,{}),/forbidden/);
  const grants=(await db.query(`select role,has_function_privilege(role,'public.ip_interview_question_collection(text,jsonb,jsonb)','EXECUTE') as allowed
    from unnest(array['anon','authenticated','service_role']) as roles(role)`)).rows;
  assert.deepEqual(grants.map(row=>row.allowed),[false,false,true]);
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(out)await page.screenshot({path:path.join(out,'qa-admin-collection.png')});
  assert.deepEqual(errors,[]);
});
