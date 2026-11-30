'use strict';
// Local embedded database, fake worker completion and no external requests.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {start}=require('../scripts/preassignment-preview.cjs');
const {validateReport}=require('../lib/preassignment-diagnosis.cjs');
const {rawReport}=require('./core25-pc-worker.test.cjs');
const {ENGINE_VERSION}=require('../lib/core25-worker-config.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{
 const server=await start({pcMode:true});let browser,page;const errors=[],requests=[];
 try{
  for(const name of ['20261024111313_interview_core25_pc_worker.sql','20261020063234_interview_ai_pipeline.sql','20261026105057_interview_draft_questions_queue.sql','20261026111931_fix_draft_question_owner_reference.sql','20261111024340_interview_draft_questions_limit_40.sql','20261112091145_interview_durable_pc_queues.sql','20261130051042_interview_expected_request_states.sql'])await server.db.exec(fs.readFileSync('supabase/migrations/'+name,'utf8'));
  browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.url().endsWith('/api/interview-preassignments')&&r.method()==='POST')requests.push(r.postDataJSON());});
  await page.route('**/*',route=>route.request().url().startsWith(server.origin)?route.continue():route.abort());
  await page.goto(server.origin);await page.waitForFunction(()=>window.ready);
  await page.locator('.ip-app-footer [data-app-tab=writing]').click();await page.locator('[data-workspace-page=core]').click();
  await page.locator('[data-unit=core-01]').click();await page.locator('[data-field=f1]').waitFor();
  const raw='동료와 역할을 나누었습니다.\u0000\n공백과 한글 😀, 문자 그대로 \\u0000',clean=raw.replace(/\u0000/g,'');
  await page.locator('[data-field=f1]').evaluate((n,value)=>{n.value=value;n.dispatchEvent(new Event('input',{bubbles:true}));},raw);
  await page.request.post(server.origin+'/qa-fail-next',{data:{}});await page.locator('[data-pa=save]').click();
  await page.getByText('처리하지 못했습니다. 입력 내용은 유지됩니다.',{exact:false}).waitFor();
  assert.equal(await page.locator('[data-field=f1]').inputValue(),clean);
  await page.locator('[data-pa=save]').click();await page.getByText('임시저장했습니다.',{exact:false}).waitFor();
  assert.equal((await server.call('detail',{type:'student',id:'ip-a'},{unitId:'core-01'})).draft.fields.f1,clean);
  await page.locator('[data-pa=diagnose]').click();await page.getByRole('heading',{name:'답변 진단 대기 중'}).waitFor();
  assert(await page.locator('[data-pa=diagnose]').isDisabled());assert(await page.locator('[data-pa=save]').isEnabled());assert(await page.locator('[data-field=f1]').isEnabled());
  await page.locator('[data-pa=back]').click();await page.locator('[data-unit=core-02]').click();
  await page.getByRole('heading',{name:'기존 답변 진단 진행 중'}).waitFor();assert(await page.locator('[data-pa=diagnose]').isDisabled());
  await page.locator('[data-field=f1]').fill('다른 문항 답변도 진단 대기 중에 작성하고 저장할 수 있습니다.');
  await page.locator('[data-pa=save]').click();await page.getByText('임시저장했습니다.',{exact:false}).waitFor();
  assert.equal(requests.filter(r=>r.action==='diagnose').length,1,'switching units does not enqueue more AI work');
  fs.mkdirSync('.tmp/supabase-error-handling-20261127/screenshots',{recursive:true});
  for(const width of [320,390,1280]){
   await page.setViewportSize({width,height:844});
   await page.screenshot({path:'.tmp/supabase-error-handling-20261127/screenshots/busy-'+width+'.png',fullPage:true});
   const overflow=await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(n=>n.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(n=>({tag:n.tagName,cls:n.className,width:n.getBoundingClientRect().width,text:n.innerText?.slice(0,50)})));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),JSON.stringify({width,overflow}));
  }
  const worker=async(action,body)=>(await server.db.query('select ip_pa_worker_service($1,$2::jsonb) r',[action,JSON.stringify({...body,engineVersion:ENGINE_VERSION})])).rows[0].r;
  const job=(await worker('poll',{capacity:3})).jobs[0];
  await worker('finish',{id:job.id,lease:job.lease,report:validateReport(rawReport(job.snapshot),job.snapshot)});
  await page.locator('[data-pa=diagnosisRefresh]').click();await page.waitForFunction(()=>!document.querySelector('[data-pa=diagnose]').disabled);
  assert.equal(await page.locator('[data-field=f1]').inputValue(),'다른 문항 답변도 진단 대기 중에 작성하고 저장할 수 있습니다.');
  await page.locator('[data-pa=diagnose]').click();await page.getByRole('heading',{name:'답변 진단 대기 중'}).waitFor();
  assert.equal(requests.filter(r=>r.action==='diagnose').length,2);assert.equal((await server.db.query('select count(*)::int n from ip_pa_diagnoses')).rows[0].n,2);
  assert.deepEqual(errors,[]);console.log('PASS browser: NUL-safe save, failed save preserves input, cross-unit active diagnosis, editing while queued, status-only recovery, explicit next request and 320/390/1280px layout.');
 }catch(e){console.error('Browser state:',await page?.locator('.pa-root').innerText().catch(()=>''),JSON.stringify({requests:requests.map(r=>({action:r.action,unit:r.unitId,revision:r.revision})),errors}),await page?.locator('[data-field=f1]').inputValue().catch(()=>''));throw e;}
 finally{if(browser)await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
