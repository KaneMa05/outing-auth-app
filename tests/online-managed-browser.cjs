'use strict';
// 실제 화면 함수와 DOM 도우미를 로컬 fixture에서 검증한다. 운영 API·DB로 연결하지 않는다.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const { chromium } = require('C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const Rules = require('../online-managed-rules.js');
// 확정된 커리큘럼 화면을 검증한다. 준비 중 화면은 끝에서 따로 확인한다.
const Curriculum = {...require('../online-managed-curriculum.js'),confirmed:true};
(async () => {
  const output = path.resolve('.tmp/online-managed-stage3-qa'); fs.mkdirSync(output, {recursive:true});
  const config = Rules.normalizeConfig({startDate:'2026-12-28',weekCount:4,cohort:'99',autoPenaltyEnabled:true});
  const source={id:'11111111-1111-4111-8111-000000000001',kind:'weekly_fitness',week_number:3,title:'3주차 주간 체력 과제',opens_at:'2027-01-10T15:00:00Z',due_at:'2027-01-17T03:00:00Z',targets:{pushup:50,situp:55,squat:50}};
  const daily={id:'22222222-2222-4222-8222-000000000001',kind:'daily_fitness',source_task_id:source.id,student_id:'99001',week_number:4,title:'01/18 일일 체력 과제',task_date:'2027-01-18',opens_at:'2027-01-17T15:00:00Z',due_at:'2027-01-18T15:00:00Z',targets:source.targets};
  const student={id:'99001',name:'온관 테스트',category:'online_managed',student_category:'online_managed',track:'경찰직 - 공채(순경)'};
  const studentData={ok:true,now:'2027-01-18T03:00:00Z',config,tasks:[source,daily],submissions:[],exemptions:[],examStatus:{},studyCheck:{},penalties:{total:13,recent:[]}};
  const adminData={...studentData,students:[student],week:4,isAdmin:true,canWrite:true,dailyTasks:[daily],dailySubmissions:[],penalties:[],exams:[]};
  // 발급형 월간 리포트: 발행된 1회차 리포트 하나(학생)와 회차 현황(관리자).
  const reportId='88888888-8888-4888-8888-000000000001';
  const issued={id:reportId,period_index:1,week_from:1,week_to:4,period_from:'2026-12-28',period_to:'2027-01-24',status:'published',edition:1,published_at:'2027-01-25T01:00:00Z',viewed_at:null,
    comment:'처음 20개였던 틀린 개수가 9개까지 줄었어요. 다음 회차도 법규 회독을 유지해 봅시다.',comment_draft:'자동 초안 문장',
    data:{student:{name:'온관 테스트',group:'공채'},period:{index:1,weekFrom:1,weekTo:4,from:'2026-12-28',to:'2027-01-24'},
      exams:{series:[{week:2,title:'2주차 주간평가',score:60,wrongCount:20,rank:40,total:150,inPeriod:true},{week:3,title:'3주차 주간평가',score:70,wrongCount:14,rank:25,total:150,inPeriod:true},{week:4,title:'4주차 주간평가',score:80,wrongCount:9,rank:12,total:150,inPeriod:true}]},
      tasks:{submitted:9,late:1,missing:1,excused:0,total:11,rate:91},study:{completed:30,planned:36,seconds:198000},
      fitness:{week:4,items:[{key:'pushup',label:'팔굽혀펴기',target:50,count:52},{key:'situp',label:'윗몸일으키기',target:55,count:48},{key:'squat',label:'스쿼트',target:50,count:50}]},
      penalties:{periodPoints:1,total:13,items:[],consultThreshold:10}}};
  studentData.reports=[{id:reportId,period_index:1,week_from:1,week_to:4,period_from:'2026-12-28',period_to:'2027-01-24',status:'published',edition:1,published_at:issued.published_at,viewed_at:null}];
  const adminReportRow={...issued,status:'draft',edition:0,published_at:null,comment:null,studentName:'온관 테스트'};
  const reportBoard={ok:true,today:'2027-01-25',ended:true,periods:[{index:1,weekFrom:1,weekTo:4,from:'2026-12-28',to:'2027-01-24'},{index:2,weekFrom:5,weekTo:8,from:'2027-01-25',to:'2027-02-21'}],
    period:{index:1,weekFrom:1,weekTo:4,from:'2026-12-28',to:'2027-01-24'},counts:{students:1,drafted:1,reviewed:0,published:0},
    students:[{student:{id:'99001',name:'온관 테스트',track:'경찰직 - 공채(순경)'},report:{id:reportId,status:'draft',edition:0,reviewed:false},summary:{avgWrong:14,rank:12,total:150,rate:91,penaltyTotal:13},priority:2}]};
  const requests=[];
  let teacherSessionExpired=false;
  const studyCalls=[];
  const photoUploads={active:0,max:0,done:0};
  const consultations=[];
  const studyTime={monthSeconds:13800,studiedDays:4,subjects:[{subject:'헌법',seconds:9000},{subject:'형사법',seconds:4800}],previousWeekSeconds:5400,
    week:[7200,0,0,0,0,0,1200].map((seconds,i)=>({date:'2027-01-'+(12+i),seconds}))};
  const monthReport={ok:true,month:'2027-01',firstMonth:'2026-12',lastMonth:'2027-01',progress:{completed:7,planned:9},
    records:[{date:'2027-01-18',title:daily.title,kind:daily.kind,status:'submitted'}],
    rankHistory:[{rank:3,total:20,score:83,title:'2주차 주간평가'}],penalties:[],penaltyTotal:13,consultThreshold:10};
  const shared=fs.readFileSync('shared.js','utf8');
  const app=fs.readFileSync('app.js','utf8');
  const helpers=[
    shared.slice(shared.indexOf('function el(tag,')),
    shared.slice(shared.indexOf('function button(text,'),shared.indexOf('\nfunction table(',shared.indexOf('function button(text,'))),
    shared.slice(shared.indexOf('function openInfoModal('),shared.indexOf('\nfunction openLoadingModal(')),
    shared.slice(shared.indexOf('function closeInfoModal('),shared.indexOf('\nfunction closePhotoModal(')),
    app.slice(app.indexOf('function formatStudyCafeCompactDuration('),app.indexOf('\nfunction formatStudyTimerChartDuration(')),
    app.slice(app.indexOf('function renderStudyCafeHomeCard('),app.indexOf('\nfunction getFinalScopePlanData(')),
  ].join('\n');
  const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/online-managed.css"><body class="student-online-managed-tasks-mode"><aside class="sidebar"><div class="brand"><div class="brand-mark">R</div><div class="brand-copy"><strong>론박스터디</strong><span>관리반 학생 전용</span></div></div></aside><main id="fixture"></main><footer class="student-footer-menu normal-student-footer"><a href="#home" data-route="home"><span>홈</span></a><a href="#online-tasks" data-route="online-tasks" onclick="event.preventDefault()"><span>과제</span></a><a href="#study-cafe" data-route="study-cafe"><span>스터디카페</span></a><a href="#attendance" data-route="attendance" hidden><span>출석</span></a></footer><script>
    window.OUTING_APP_CONFIG={onlineManagedTasksEnabled:false,supabaseUrl:'local-fixture'};
    let qaStudent=${JSON.stringify(student)}, qaAdmin=true, currentRoute='online-tasks';
    function getAuthedStudent(){return qaStudent;} function getStudentCategory(s){return s?.category;}
    function getStudentProfile(){return {deviceToken:'local-device'};} function isStandaloneStudentApp(){return false;}
    function isLocalStudentPreview(){return false;} function isTeacherAdmin(){return qaAdmin;}
    function notify(s){window.lastNotice=s;} function closeLoadingModal(){} function resetStudentPullRefresh(){}
    function panel(title,children){return el('section',{},[el('h2',{},title),...children]);}
    function getAdminStudentDday(){return {label:'필기시험',date:'2027-03-13'};} function formatDday(){return 'D-54';} function formatExamDate(date){return date;}
    function renderStudentHome(){return el('p',{},'기존 학생 화면');}
    const studyCafeRemoteState={summary:{focusedCount:4}};
    function ensureStudyCafeRemoteLoaded(){}
    function navigate(route){currentRoute=route;render();} function render(){document.querySelector('#fixture').replaceChildren(currentRoute==='online-managed-admin'?renderOnlineManagedAdmin():currentRoute==='notifications'?renderOnlineManagedNotificationsPage():currentRoute==='mypage'?renderOnlineManagedMypage(qaStudent):renderOnlineManagedTasks());}
  </script><script>${helpers}</script><script src="/online-managed-rules.js"></script><script src="/online-managed-curriculum.js"></script><script>window.ONLINE_MANAGED_CURRICULUM={...window.ONLINE_MANAGED_CURRICULUM,confirmed:true};</script><script src="/online-managed-report.js"></script><script src="/online-managed.js"></script><script src="/online-managed-admin.js"></script><script>
    window.isOnlineManagedStudyCafeEnabled=()=>true;
    omNow=()=>new Date('2027-01-18T03:00:00Z');
    Object.assign(omState,{data:${JSON.stringify(studentData)},studentId:'99001',loadedAt:Date.now()});
    Object.assign(omAdmin,{data:${JSON.stringify(adminData)},week:4});render();
  </script></body></html>`;
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/api/online-managed') {
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);requests.push(body);res.setHeader('Content-Type','application/json');
      let result={ok:true};
      if(teacherSessionExpired&&body.action.startsWith('admin-')){res.statusCode=401;return res.end(JSON.stringify({ok:false,error:'unauthorized'}));}
      if(body.action==='overview')result=studentData;
      if(body.action==='study-check') {
        // 앞선 요청일수록 늦게 응답해 도착 순서가 뒤바뀌는 상황을 만든다.
        studyCalls.push({items:{...body.items},start:Date.now()});
        const delay=Math.max(0,3-studyCalls.length)*250;
        await new Promise(r=>setTimeout(r,delay));
        studyCalls[studyCalls.length-1].end=Date.now();
        result={ok:true,items:body.items};
      }
      if(body.action==='upload-photo') {
        // 사진 업로드는 느린 망을 흉내 내 동시에 몇 장이 올라가는지 센다.
        photoUploads.active++;photoUploads.max=Math.max(photoUploads.max,photoUploads.active);
        await new Promise(r=>setTimeout(r,300));
        photoUploads.active--;photoUploads.done++;
        result={ok:true,path:`${body.purpose==='exemption'?'exemptions':body.taskId}/99001/p${photoUploads.done}.jpg`};
      }
      if(body.action==='admin-board')result=adminData;
      if(body.action==='admin-photo-urls'&&body.exemptionId)result={ok:true,urls:['/evidence-1.png']};
      if(body.action==='admin-config-save') {
        await new Promise(r=>setTimeout(r,600));
        Object.assign(config,Rules.normalizeConfig(body.config));result={ok:true,config,created:0,updated:13};
      }
      if(body.action==='study-week') {
        const week=body.week||4;
        result={ok:true,week,weekCount:4,today:'2027-01-18',days:Rules.studyWeek(Curriculum,config,week,student.track,[],'2027-01-18')};
      }
      if(body.action==='monthly-report')result={...monthReport,month:body.month||monthReport.month};
      if(body.action==='report-get'){studentData.reports[0].viewed_at='2027-01-25T02:00:00Z';result={ok:true,report:{...issued,viewed_at:'2027-01-25T02:00:00Z'}};}
      if(body.action==='admin-report-board')result=reportBoard;
      if(body.action==='admin-report-get')result={ok:true,report:adminReportRow};
      if(body.action==='admin-report-save'){adminReportRow.comment=body.comment;result={ok:true,report:{...adminReportRow,reviewed_at:'2027-01-25T02:00:00Z'}};}
      if(body.action==='admin-report-publish'){reportBoard.counts.published=1;reportBoard.students[0].report={id:reportId,status:'published',edition:1,reviewed:true,publishedAt:'2027-01-25T02:00:00Z',viewedAt:null};adminReportRow.status='published';adminReportRow.edition=1;adminReportRow.published_at='2027-01-25T02:00:00Z';result={ok:true,published:1,push:{sent:1,failed:0,students:1}};}
      if(body.action==='admin-report-draft')result={ok:true,created:0,updated:1,skipped:0};
      if(body.action==='admin-student-detail')result={ok:true,student,report:monthReport,study:studyTime,studyGoal:{dailyMinutes:390,weeklyMinutes:2100},consultations,today:'2027-01-18'};
      if(body.action==='admin-consultation-add') {
        const row={id:body.requestId,consulted_on:body.date,consulted_at:`${body.date}T${body.time}:00+09:00`,method:body.method,summary:body.summary,follow_up:body.followUp,created_by:'admin',created_at:studentData.now};
        consultations.unshift(row);result={ok:true,consultation:row};
      }
      if(body.action==='daily-submit') {
        const row={id:'33333333-3333-4333-8333-000000000001',task_id:body.taskId,student_id:student.id,submitted_at:studentData.now,is_late:false,payload:body.payload,review_status:'unchecked'};
        studentData.submissions=[row];adminData.dailySubmissions=[row];result={ok:true,submission:row};
      }
      if(body.action==='exemption-request') {
        const row={id:'44444444-4444-4444-8444-000000000001',student_id:student.id,task_id:body.daily?null:body.taskId,daily_task_id:body.daily?body.taskId:null,kind:body.kind,reason:body.reason,evidence_photos:body.photos,status:'pending',created_at:studentData.now};
        studentData.exemptions=[row];adminData.exemptions=[row];result={ok:true,exemption:row};
      }
      if(body.action==='admin-exemption-decide') {
        const row=adminData.exemptions.find(e=>e.id===body.id);Object.assign(row,{status:body.decision,decision_note:body.note,decided_by:'admin',decided_at:studentData.now});result={ok:true,exemption:row,canceled:0};
      }
      return res.end(JSON.stringify(result));
    }
    if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html);}
    const file=path.resolve('.'+req.url);
    if(!file.startsWith(process.cwd()+path.sep)||!fs.existsSync(file)){res.statusCode=404;return res.end();}
    res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript': 'text/css');res.end(fs.readFileSync(file));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    // 시안: 과제 탭에는 경고 카드·버튼 묶음·면제 카드가 없고, 시간표 카드 한 줄과 아래 글자 링크만 있다.
    assert.equal(await page.getByText('최종 경고 · 누적 13점',{exact:true}).count(),0);
    // 일일 체력은 오늘 것 한 줄: 진행(낸 날/전체), 오늘 23:59 마감 · 목표, 올리기.
    assert.ok(await page.getByText(/^오늘 23:59 마감 · 팔굽 50개/).isVisible());
    assert.equal(await page.locator('.om-task-row.om-daily').count(),1);
    assert.equal(await page.locator('.om-task-row.om-daily .om-task-icon').textContent(),'0/1');
    assert.ok(await page.getByRole('button',{name:/이번 주 시간표·진도/}).isVisible());
    assert.ok(await page.getByRole('button',{name:'지난 기록',exact:true}).isVisible());
    assert.equal(await page.locator('.om-stage3-links, .om-exemption-head').count(),0);
    await page.screenshot({path:path.join(output,'student-tasks.png'),fullPage:true});
    await page.getByRole('button',{name:'올리기',exact:true}).click();
    assert.ok(await page.getByText('오늘 23:59 마감',{exact:true}).isVisible());
    assert.ok(await page.getByText('오늘 목표 · 1/18(월)',{exact:true}).isVisible());
    assert.ok(await page.getByText('3주차 주간 체력에서 목표에 미달해 받은 과제예요.',{exact:true}).isVisible());
    assert.equal(await page.getByRole('link',{name:'카페 개인게시판에 영상 올리기'}).getAttribute('href'),'https://cafe.naver.com/2027ronpark1');
    await page.getByLabel('팔굽혀펴기 한 개수').fill('50');await page.getByLabel('윗몸일으키기 한 개수').fill('55');await page.getByLabel('스쿼트 한 개수').fill('50');
    await page.getByText('오늘 영상을 카페에 올렸어요',{exact:true}).click();
    await page.screenshot({path:path.join(output,'student-daily.png'),fullPage:true});
    await page.getByRole('button',{name:'오늘 일일 체력 제출',exact:true}).click();
    await page.waitForFunction(()=>window.lastNotice==='제출했어요.');
    assert.ok(requests.some(r=>r.action==='daily-submit'&&r.payload.counts.pushup==='50'));
    // 병가·경조사 신청서(별도 화면): 기간에 걸린 과제를 고르고, 과제마다 신청한다.
    await page.getByRole('button',{name:'병가·경조사 신청',exact:true}).click();
    await page.getByRole('heading',{name:'병가·경조사 신청',exact:true}).waitFor();
    // 길어진 신청서에서 버튼이 탭바에 가리지 않도록 실제 앱의 본문 여백(main-shell)을 이 구간에만 쓴다.
    await page.evaluate(()=>{document.querySelector('#fixture').className='main-shell';});
    await page.getByRole('button',{name:'예외 신청하기',exact:true}).click();
    await page.getByText('사유를 2자 이상 적어주세요.',{exact:true}).waitFor();
    await page.getByLabel('시작일').fill('2027-01-17');
    await page.getByText(/1\/17\(일\) 3주차 주간 체력 과제/).waitFor();
    // 방금 제때 낸 1/18 일일 체력은 신청할 필요가 없어 목록에 나오지 않는다.
    assert.equal(await page.getByText(/1\/18\(월\) 01\/18 일일 체력 과제/).count(),0);
    // 증빙 사진: 올리는 동안 사유를 써도 입력이 끊기지 않고, 경조사에는 사진 칸이 없다.
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
    await page.evaluate(()=>{window.preparePhotoBlobForUpload=async(file)=>file;});
    const reasonBox=page.getByRole('textbox',{name:'사유',exact:true});
    await page.locator('.om-evidence input[type=file]').setInputFiles({name:'진단서.png',mimeType:'image/png',buffer:png});
    await reasonBox.fill('병원 진료로 면제를 신청합니다.');
    await page.locator('.om-evidence .om-photo:not(.is-uploading)').waitFor();
    assert.equal(await reasonBox.evaluate(n=>n===document.activeElement&&n.value),'병원 진료로 면제를 신청합니다.');
    await page.screenshot({path:path.join(output,'student-exception-evidence.png'),fullPage:true});
    await page.getByRole('radio',{name:'경조사'}).check();
    assert.equal(await page.locator('.om-evidence').count(),0);
    await page.getByRole('radio',{name:'병가'}).check();
    assert.equal(await page.locator('.om-evidence .om-photo').count(),1);
    await page.getByRole('button',{name:'예외 신청하기',exact:true}).click();
    await page.getByText('예외 신청이 접수됐어요',{exact:true}).waitFor();
    await page.evaluate(()=>{document.querySelector('#fixture').className='';});
    const exemptionRequests=requests.filter(r=>r.action==='exemption-request');
    assert.deepEqual(exemptionRequests.map(r=>[r.taskId,r.daily,r.kind,r.photos]),[[source.id,false,'sick',['exemptions/99001/p1.jpg']]]);
    await page.screenshot({path:path.join(output,'student-exception-done.png'),fullPage:true});
    await page.getByRole('button',{name:'과제 탭으로',exact:true}).click();
    // 벌점 칩 → 과제 기록: 13점 최종 경고, 신청 내역, 월간 리포트 진입.
    await page.getByRole('button',{name:/벌점 13 \/ 10점/}).click();
    await page.getByRole('heading',{name:'과제 기록',exact:true}).waitFor();
    assert.ok(await page.getByText('최종 경고 · 누적 13점',{exact:true}).isVisible());
    await page.getByText('검토 중',{exact:true}).waitFor();
    await page.screenshot({path:path.join(output,'student-records.png'),fullPage:true});
    // 월간 리포트(발급형): 발행된 리포트가 도착하면 NEW 카드, 누르면 시안 모양의 발행본.
    assert.match(await page.locator('.om-report-link').textContent(),/^NEW1~4주차 리포트가 도착했어요/);
    await page.locator('.om-report-link').click();
    await page.getByText('론박 온관반 월간 개인 리포트',{exact:true}).waitFor();
    assert.ok(await page.getByText('공채 · 1~4주차',{exact:true}).isVisible());
    assert.ok(await page.getByText(/제1회 · 2027\.01\.25.* 발행|제1회 · .*발행/).first().isVisible());
    assert.equal(await page.locator('.om-issued-chart svg').count(),2,'틀린 개수·전체 석차 꺾은선');
    assert.ok(await page.getByText('평균 14개',{exact:true}).isVisible());
    assert.ok(await page.locator('.om-issued-block-head strong',{hasText:'12위'}).isVisible());
    assert.ok(await page.getByText('55시간',{exact:true}).isVisible(),'순공시간 누적');
    assert.ok(await page.getByText('48 / 55',{exact:true}).isVisible(),'체력 · 마지막 주');
    assert.ok(await page.getByText(/처음 20개였던 틀린 개수가 9개까지/).isVisible());
    assert.ok(await page.getByRole('button',{name:'이미지로 저장',exact:true}).isVisible());
    await page.screenshot({path:path.join(output,'student-monthly.png'),fullPage:true});
    await page.getByRole('button',{name:'뒤로',exact:true}).click();
    await page.getByRole('heading',{name:'과제 기록',exact:true}).waitFor();
    assert.equal(await page.getByText('NEW',{exact:true}).count(),0,'열어 본 리포트는 NEW가 사라진다');
    await page.getByRole('button',{name:'뒤로',exact:true}).click();
    // 시간표·진도(별도 화면): 오늘 강조, 주차 이동.
    await page.getByRole('button',{name:/이번 주 시간표·진도/}).click();
    await page.getByText('4주차',{exact:true}).waitFor();
    assert.equal(await page.locator('.om-tt-date.today').count(),1);
    await page.getByRole('button',{name:'이전 주',exact:true}).click();
    await page.getByText('3주차',{exact:true}).waitFor();
    await page.screenshot({path:path.join(output,'student-study-week.png'),fullPage:true});
    await page.getByRole('button',{name:'뒤로',exact:true}).click();
    // 시안의 상단은 앱 공통 상단 하나뿐이다. 화면 안에 헤더를 또 그리지 않고, 공통 상단에 알림 종만 붙인다.
    const header = await page.evaluate(()=>({brands:[...document.querySelectorAll('strong')].filter(n=>n.textContent==='론박스터디').length,
      inner:document.querySelectorAll('#fixture .om-app-header, #fixture .om-app-title').length,
      bells:document.querySelectorAll('.sidebar .brand .om-brand-bell').length,
      dday:document.querySelector('.om-brand-dday').textContent,ddayBeforeBell:document.querySelector('.om-brand-dday').getBoundingClientRect().right<=document.querySelector('.om-brand-bell').getBoundingClientRect().left,
      label:document.querySelector('.om-brand-bell')?.getAttribute('aria-label'),
      dot:!document.querySelector('.om-brand-bell .om-bell-dot').hidden,
      visible:getComputedStyle(document.querySelector('.om-brand-bell')).display!=='none'}));
    assert.deepEqual(header,{brands:1,inner:0,bells:1,dday:'D-54',ddayBeforeBell:true,label:'새 알림 1건',dot:true,visible:true});
    // 알림은 과제 탭 안이 아니라 별도 알림 화면(notifications 경로)으로 열리고, 보고 나면 빨간 점이 사라진다.
    await page.locator('.om-brand-bell').click();
    await page.getByRole('heading',{name:'알림',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>currentRoute),'notifications');
    await page.getByText('과제 알림',{exact:true}).waitFor();
    await page.getByText('최종 경고',{exact:true}).waitFor();
    assert.equal(await page.locator('.om-notice-new').count(),1,'처음 보는 알림은 파란 점으로 표시');
    await page.getByRole('button',{name:'뒤로',exact:true}).click();
    assert.equal(await page.evaluate(()=>currentRoute),'online-tasks');
    const afterSeen = await page.evaluate(()=>({dot:!document.querySelector('.om-brand-bell .om-bell-dot').hidden,label:document.querySelector('.om-brand-bell').getAttribute('aria-label')}));
    assert.deepEqual(afterSeen,{dot:false,label:'알림'});
    await page.locator('.om-brand-bell').click();
    await page.getByText('최종 경고',{exact:true}).waitFor();
    assert.equal(await page.locator('.om-notice-new').count(),0,'이미 본 알림은 새 알림이 아니다');
    await page.getByRole('button',{name:'뒤로',exact:true}).click();
    // 스터디카페 헤더의 알림 버튼처럼 다른 경로로 알림을 열어도 뒤로 가기는 연 화면으로 돌아간다.
    const notifyBack = await page.evaluate(()=>{window.dispatchEvent(new HashChangeEvent('hashchange',{oldURL:location.origin+'/#study-cafe',newURL:location.origin+'/#notifications'}));return omState.notifyBack;});
    assert.equal(notifyBack,'study-cafe');
    await page.evaluate(()=>{omState.notifyBack='online-tasks';});
    // 하단 '과제' 탭을 누르면 마지막에 보던 화면(과제 기록)이 아니라 과제 목록부터 보인다.
    await page.getByRole('button',{name:/벌점 13 \/ 10점/}).click();
    await page.getByRole('heading',{name:'과제 기록',exact:true}).waitFor();
    await page.locator('.normal-student-footer [data-route="online-tasks"]').click();
    await page.evaluate(()=>render());
    await page.getByRole('heading',{name:'4주차 과제',exact:true}).waitFor();
    // 마이 탭: 학습·설정·기타 묶음. 과제 기록은 마이에서 열면 뒤로 가기가 마이로 돌아온다.
    await page.evaluate(()=>navigate('mypage'));
    const groups = await page.locator('.om-my-group > .om-eyebrow').allTextContents();
    assert.deepEqual(groups,['학습','설정']);
    assert.ok(await page.getByText('온관 테스트',{exact:true}).isVisible());
    await page.getByRole('button',{name:/과제 기록·벌점/}).click();
    await page.getByRole('heading',{name:'과제 기록',exact:true}).waitFor();
    await page.getByRole('button',{name:'뒤로',exact:true}).click();
    assert.equal(await page.evaluate(()=>currentRoute),'mypage');
    await page.screenshot({path:path.join(output,'student-mypage.png'),fullPage:true});
    // 마이 탭 내 정보: 반 · 직렬 · 등록번호를 한 줄에 하나씩.
    assert.deepEqual(await page.locator('.om-my-profile .om-my-profile-line').allTextContents(),['온라인 관리반','경찰직 - 공채(순경)','99001']);
    // 작은 터치 화면에서도 기기 관리 창의 마지막 항목까지 스크롤할 수 있다.
    await page.evaluate(()=>{
      window.deviceActions=[];
      window.mountStudentDeviceManagement=async content=>{
        const {mountDeviceManager}=await import('/student-device-manager.js');
        return mountDeviceManager(content,{request:async(action,body)=>{
          if(action==='device_replace'){window.deviceActions.push({action,body});window.newDevice=false;}
          return {
            devices:[{id:'d1',label:'iPhone',current:!window.newDevice,registeredAt:'2027-01-02T00:00:00Z'},{id:'d2',label:'Galaxy Tab',current:false,registeredAt:'2027-01-05T00:00:00Z'}],
            registered:!window.newDevice,canReplace:true,
          };
        }});
      };
      omOpenDeviceManagement();
    });
    await page.locator('.om-device-sheet .ox-device-list li').first().waitFor();
    await page.waitForFunction(()=>document.querySelector('.om-device-sheet .ox-device-panel')?.dataset.omCompact==='1');
    assert.equal(await page.locator('.om-device-sheet h3').count(),0);
    const deviceSheet=page.locator('.om-device-sheet');
    assert.equal(await deviceSheet.getByText('최대 2대 등록',{exact:true}).count(),1);
    assert.equal(await page.locator('.om-device-sheet li.om-device-current').count(),1);
    assert.deepEqual(await page.locator('.om-device-sheet .ox-device-list li small').allTextContents(),['2027.1.2 등록','2027.1.5 등록']);
    assert.equal(await page.locator('.om-device-sheet li.om-device-current strong').textContent(),'iPhone이 기기');
    assert.ok(await page.getByRole('button',{name:'새 기기를 위해 해제'}).isVisible());
    await page.screenshot({path:path.join(output,'student-device-sheet.png'),fullPage:true});
    await page.setViewportSize({width:390,height:300});
    assert.equal(await deviceSheet.evaluate(sheet=>sheet.scrollHeight>sheet.clientHeight),true);
    const scrollBefore=await deviceSheet.evaluate(sheet=>sheet.scrollTop);
    const pageScrollBefore=await page.evaluate(()=>window.scrollY);
    const touch=await page.context().newCDPSession(page);
    await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    const box=await deviceSheet.boundingBox();
    const x=Math.round(box.x+box.width/2), y=Math.round(box.y+box.height-12);
    for(let gesture=0;gesture<2;gesture++){
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      for(let offset=24;offset<box.height-16;offset+=24){
        await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-offset}]});
      }
      await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }
    await page.waitForFunction(scrollBefore=>{
      const sheet=document.querySelector('.om-device-sheet');
      const lastButton=sheet.querySelector('[data-device-check]');
      return sheet.scrollTop>scrollBefore&&lastButton.getBoundingClientRect().bottom<=sheet.getBoundingClientRect().bottom;
    },scrollBefore);
    assert.equal(await page.evaluate(()=>window.scrollY),pageScrollBefore);
    await touch.send('Emulation.setTouchEmulationEnabled',{enabled:false});
    await touch.detach();
    await page.locator('.om-device-modal').getByRole('button',{name:'확인',exact:true}).click();
    await deviceSheet.waitFor({state:'detached'});
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.mouse.move(170,140);
    await page.mouse.wheel(0,240);
    await page.waitForFunction(()=>window.scrollY>0);
    await page.setViewportSize({width:390,height:844});
    // 새 기기에서는 교체할 기기를 고르는 것으로 충분하다.
    await page.evaluate(()=>{
      window.newDevice=true;
      const content=el('div',{className:'student-device-manager-content'});
      openInfoModal({title:'기기 등록·관리',className:'student-device-registration-modal',content});
      window.mountStudentDeviceManagement(content);
    });
    const replacementDialog=page.locator('.student-device-registration-modal');
    const replaceDevice=replacementDialog.getByRole('button',{name:'이 기기로 교체',exact:true});
    await replaceDevice.click();
    assert.deepEqual(await page.evaluate(()=>window.deviceActions),[]);
    assert.equal(await replacementDialog.locator('textarea').count(),0);
    assert.equal(await replacementDialog.getByText(/관리자|추가 교체 신청|30일/).count(),0);
    await replacementDialog.getByLabel('교체할 기존 기기').selectOption('d2');
    await replaceDevice.click();
    await replacementDialog.locator('[data-device-registered]').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.deviceActions),[{action:'device_replace',body:{targetDeviceId:'d2',reason:'새 기기에서 직접 교체'}}]);
    await page.evaluate(()=>{closeInfoModal();delete window.mountStudentDeviceManagement;});
    // 과제 안내 문구: 오늘 마감은 한 줄("15:00 마감 · N시간 남음"), 넘치면 말줄임.
    const metaLine = await page.evaluate(()=>{
      const task={id:'t-today',kind:'wrong_note',week_number:4,title:'4주차 오답노트',opens_at:'2027-01-17T15:00:00Z',due_at:'2027-01-18T06:00:00Z'};
      const row=renderOmTaskRow(task);document.body.appendChild(row);const small=row.querySelector('small');
      const out={text:small.textContent,cls:small.className,ws:getComputedStyle(small).whiteSpace};row.remove();return out;});
    assert.deepEqual(metaLine,{text:'15:00 마감 · 3시간 남음',cls:'om-urgent om-meta-line',ws:'nowrap'});
    // 오답노트 사진: 고르는 즉시 미리보기가 뜨고 여러 장을 동시에 올리며, 다 올라가기 전에는 제출 버튼이 잠긴다.
    const photoFlow = await page.evaluate(async()=>{
      const task={id:'t-note-photo',kind:'wrong_note',week_number:4,title:'4주차 오답노트',opens_at:'2027-01-17T15:00:00Z',due_at:'2027-01-18T06:00:00Z'};
      window.preparePhotoBlobForUpload=async(file)=>file;
      const draw=()=>document.querySelector('#fixture').replaceChildren(renderOmWrongNote(task));
      const savedRender=render;render=draw;
      Object.assign(omState,{photos:[],uploading:false,confirmed:true});draw();
      const files=[1,2,3,4].map(i=>new File([new Uint8Array([255,216,255,i])],`n${i}.jpg`,{type:'image/jpeg'}));
      const running=omAddPhotos(task,files);
      const btn=()=>[...document.querySelectorAll('#fixture button.om-primary')].pop();
      const during={tiles:document.querySelectorAll('.om-photo').length,uploading:document.querySelectorAll('.om-photo.is-uploading').length,
        label:btn().textContent,disabled:btn().disabled};
      document.querySelectorAll('.om-photo-remove')[1].click();
      await running;
      const after={tiles:document.querySelectorAll('.om-photo').length,uploading:document.querySelectorAll('.om-photo.is-uploading').length,
        paths:omState.photos.filter(p=>p.path).length,label:btn().textContent,disabled:btn().disabled};
      Object.assign(omState,{photos:[],uploading:false,confirmed:false});render=savedRender;render();
      return {during,after};
    });
    assert.deepEqual(photoFlow.during,{tiles:4,uploading:4,label:'사진 올리는 중…',disabled:true});
    assert.deepEqual(photoFlow.after,{tiles:3,uploading:0,paths:3,label:'제출하기',disabled:false});
    assert.equal(photoUploads.max,3,'사진은 세 장씩 동시에 올린다');
    // 주간 체력: 아직 내지 않았으면 이번 주 목표 개수가 기본으로 들어가 있다.
    const prefill = await page.evaluate(()=>{
      const task={id:'t-fit',kind:'weekly_fitness',week_number:4,title:'4주차 주간 체력 과제',opens_at:'2027-01-17T15:00:00Z',due_at:'2027-01-24T03:00:00Z',targets:{pushup:52,situp:57,squat:51}};
      omState.counts={};const node=renderOmFitness(task,{...omState.data,tasks:[...omState.data.tasks,task]});
      const values=[...node.querySelectorAll('input[type=number]')].map(i=>i.value);omState.counts={};return values;});
    assert.deepEqual(prefill,['52','57','51']);
    // 개수 칸: 종목 아래에 목표·시간, 오른쪽에 '개'. 목표보다 적게 적어도 ✓·부족 개수·미달 경고가 뜨지 않는다.
    const rowsView = await page.evaluate(()=>{
      const task={id:'t-fit',kind:'weekly_fitness',week_number:4,title:'4주차 주간 체력 과제',opens_at:'2027-01-17T15:00:00Z',due_at:'2027-01-24T03:00:00Z',targets:{pushup:52,situp:57,squat:51}};
      omState.counts={};const node=renderOmFitness(task,{...omState.data,tasks:[...omState.data.tasks,task]});document.body.appendChild(node);
      const input=node.querySelector('input[type=number]');input.value='10';input.dispatchEvent(new Event('input'));
      const out={labels:[...node.querySelectorAll('.om-count-label small')].map(n=>n.textContent),units:node.querySelectorAll('.om-count-unit').length,
        marks:node.querySelectorAll('.om-count-mark').length,warn:node.querySelectorAll('.om-warn-box').length,text:node.textContent.includes('목표보다'),
        note:node.querySelector('.om-count-note')?.textContent,aria:input.getAttribute('aria-label')};
      node.remove();omState.counts={};return out;});
    assert.deepEqual(rowsView,{labels:['목표 52개 · 1분','목표 57개 · 2분','목표 51개 · 3분'],units:3,marks:0,warn:0,text:false,
      note:'목표에 못 미쳐도 벌점은 없어요. 실제로 한 개수를 그대로 적어 주세요.',aria:'팔굽혀펴기 한 개수'});
    // 월간 체력평가: 팔굽·윗몸 필수, 악력 선택, 낸 뒤 종목별 내 위치.
    const monthlyView = await page.evaluate(()=>{
      const now=omNow();const task={id:'t-month',kind:'monthly_fitness',week_number:5,title:'1월 월간 체력평가',opens_at:new Date(now.getTime()-86400000).toISOString(),due_at:new Date(now.getTime()+86400000).toISOString(),targets:{}};
      const base={...omState.data,tasks:[...omState.data.tasks,task]};
      omState.records={};omState.cafeUploaded=false;omState.monthlyEdit='';
      let node=renderOmMonthlyFitness(task,{...base,submissions:[]});document.body.appendChild(node);
      const inputs=[...node.querySelectorAll('input[type=number]')];
      const submit=[...node.querySelectorAll('button')].find(b=>b.textContent==='기록 제출하기');
      const before=submit.disabled;
      inputs[0].value='50';inputs[0].dispatchEvent(new Event('input'));inputs[1].value='46';inputs[1].dispatchEvent(new Event('input'));
      const cafe=node.querySelector('.om-confirm input');cafe.checked=true;cafe.dispatchEvent(new Event('change'));
      const out={aria:inputs.map(i=>i.getAttribute('aria-label')),units:[...node.querySelectorAll('.om-count-unit')].map(n=>n.textContent),before,after:submit.disabled,step:inputs[2].step};
      node.remove();
      omState.records={};omState.cafeUploaded=false;
      const sub={id:'s-month',task_id:'t-month',submitted_at:now.toISOString(),is_late:false,review_status:'unchecked',payload:{records:{push_up_count:50,sit_up_count:46,grip_strength:null},cafeUploaded:true,recorded:'saved'}};
      const saved=omState.data;omState.data={...base,submissions:[sub],monthlyFitness:{'t-month':{month:'2027-01',recorded:true,ranks:{push_up_count:{value:50,rank:2,total:4},sit_up_count:{value:46,rank:2,total:4},grip_strength:{value:null,rank:0,total:2}}}}};
      node=renderOmMonthlyFitness(task,omState.data);omState.data=saved;
      document.body.appendChild(node);
      out.rank=[...node.querySelectorAll('.om-monthly-rank-row')].map(r=>r.textContent);
      out.locked=node.querySelectorAll('input[type=number]').length===0;
      out.edit=[...node.querySelectorAll('button')].some(b=>b.textContent==='기록 고치기');
      node.remove();omState.records={};return out;});
    assert.deepEqual(monthlyView,{aria:['팔굽혀펴기 기록','윗몸일으키기 기록','악력 기록'],units:['개','개','kg'],before:true,after:false,step:'0.1',
      rank:['팔굽혀펴기50개2위/ 4명','윗몸일으키기46개2위/ 4명','악력기록 없음–'],locked:true,edit:true});
    // 주간 체력 입력 화면(목표보다 적게 적은 상태) 스크린샷.
    await page.evaluate(()=>{
      const now=omNow();const task={id:'t-fit-shot',kind:'weekly_fitness',week_number:4,title:'4주차 주간 체력 과제',opens_at:new Date(now.getTime()-86400000).toISOString(),due_at:new Date(now.getTime()+3*86400000).toISOString(),targets:{pushup:52,situp:57,squat:51}};
      omState.counts={pushup:'40',situp:'57',squat:'51'};omState.cafeUploaded=false;
      const node=renderOmFitness(task,{...omState.data,tasks:[...omState.data.tasks,task]});
      const wrap=document.createElement('div');wrap.id='om-fit-shot';wrap.style.cssText='width:390px;background:#f3f6fa;padding:8px';wrap.appendChild(node);document.body.prepend(wrap);
    });
    await page.locator('#om-fit-shot').screenshot({path:path.join(output,'student-weekly-fitness.png')});
    await page.evaluate(()=>{document.getElementById('om-fit-shot').remove();omState.counts={};});
    for (const [name,submitted] of [['student-monthly-fitness.png',false],['student-monthly-rank.png',true]]) {
      await page.evaluate((submitted)=>{
        const now=omNow();const task={id:'t-month',kind:'monthly_fitness',week_number:5,title:'1월 월간 체력평가',opens_at:new Date(now.getTime()-86400000).toISOString(),due_at:new Date(now.getTime()+86400000).toISOString(),targets:{}};
        const sub={id:'s-month',task_id:'t-month',submitted_at:now.toISOString(),is_late:false,review_status:'unchecked',payload:{records:{push_up_count:50,sit_up_count:46,grip_strength:null},cafeUploaded:true,recorded:'saved'}};
        const saved=omState.data;omState.data={...saved,tasks:[...saved.tasks,task],submissions:submitted?[sub]:[],monthlyFitness:{'t-month':{month:'2027-01',recorded:true,ranks:{push_up_count:{value:50,rank:2,total:4},sit_up_count:{value:46,rank:2,total:4},grip_strength:{value:null,rank:0,total:2}}}}};
        omState.records={};const node=renderOmMonthlyFitness(task,omState.data);omState.data=saved;
        const wrap=document.createElement('div');wrap.id='om-month-shot';wrap.style.cssText='width:390px;background:#f3f6fa;padding:8px';wrap.appendChild(node);document.body.prepend(wrap);
      },submitted);
      await page.locator('#om-month-shot').screenshot({path:path.join(output,name)});
      await page.evaluate(()=>{document.getElementById('om-month-shot').remove();omState.records={};});
    }
    // 홈이 늦게 뜨지 않게: 받은 과제 정보를 기기에 남겨 두고 다음에 먼저 보여 준다(날짜가 바뀌면 공부 체크는 비움).
    const cache = await page.evaluate(()=>{
      omWriteOverviewCache('99001',{ok:true,today:'2027-01-18',studyCheck:{lecture:true},tasks:[]});
      const same=omReadOverviewCache('99001');const other=omReadOverviewCache('99002');
      omWriteOverviewCache('99001',{ok:true,today:'2027-01-17',studyCheck:{lecture:true},tasks:[]});
      const yesterday=omReadOverviewCache('99001');localStorage.removeItem(OM_OVERVIEW_CACHE_KEY);
      return {same:same?.studyCheck,other,yesterday:yesterday?.studyCheck};});
    assert.deepEqual(cache,{same:{lecture:true},other:null,yesterday:{}});
    // 홈 > 주간평가 답안 입력: 성적 탭 이동이 화면을 메뉴로 되돌려도 답안 입력 화면이 열린다.
    const gradeView = await page.evaluate(()=>{
      window.studentGradesView='';window.selectedStudentExamId='';window.createStudentExamDraft=()=>({});
      const realNavigate=navigate;window.navigate=(route)=>{if(route==='grades'){window.studentGradesView='';window.selectedStudentExamId='';}currentRoute=route;};
      omOpenWeeklyExam({id:'t-exam',kind:'weekly_exam',week_number:4,title:'4주차 주간평가',exam_id:'exam-4',opens_at:'2027-01-17T15:00:00Z',due_at:'2027-01-18T06:00:00Z'});
      const out={route:currentRoute,view:studentGradesView,exam:selectedStudentExamId};
      window.navigate=realNavigate;delete window.studentGradesView;delete window.selectedStudentExamId;delete window.createStudentExamDraft;currentRoute='mypage';return out;});
    assert.deepEqual(gradeView,{route:'grades',view:'entry',exam:'exam-4'});
    await page.evaluate(()=>navigate('online-tasks'));
    const badges = await page.evaluate(()=>[
      renderOnlineManagedCafeBadge({isMine:true})?.getAttribute('aria-label'),
      renderOnlineManagedCafeBadge({isMine:true},true)?.textContent,
      renderOnlineManagedCafeBadge({isMine:false})===null,
    ]);
    assert.deepEqual(badges,['온라인 관리반','온관반',true]);
    // 하단 스터디카페 탭: 과제 기능 온관반 화이트 테마에서도 허용되면 보이고, 숨김(hidden)이면 계속 숨는다.
    const footer = await page.evaluate(()=>{const cafe=document.querySelector('.normal-student-footer [data-route="study-cafe"]');const shown=getComputedStyle(cafe).display;cafe.hidden=true;const hidden=getComputedStyle(cafe).display;cafe.hidden=false;
      document.body.classList.remove('student-online-managed-tasks-mode');const other=getComputedStyle(cafe).display;document.body.classList.add('student-online-managed-tasks-mode');
      return {shown,hidden,other};});
    assert.deepEqual(footer,{shown:'grid',hidden:'none',other:'none'},'다른 학생 유형의 하단 탭 표시는 그대로');
    // 스터디카페(네이비) 화면에서도 과제 기능 온관반의 하단 메뉴는 흰색을 유지하고, 다른 학생은 기존 네이비 그대로.
    const footerTone = await page.evaluate(()=>{const f=document.querySelector('.normal-student-footer');document.body.classList.add('student-online-mode');const om=getComputedStyle(f).backgroundColor;
      document.body.classList.remove('student-online-managed-tasks-mode');const other=getComputedStyle(f).backgroundColor;document.body.classList.add('student-online-managed-tasks-mode');document.body.classList.remove('student-online-mode');return {om,other};});
    assert.equal(footerTone.om,'rgba(255, 255, 255, 0.96)');
    assert.equal(footerTone.other,'rgba(14, 42, 67, 0.96)');
    // 해야 할 과제: 지금 낼 수 있는 과제가 먼저, 아직 안 열린 과제는 마지막.
    const order = await page.evaluate(()=>{
      const t=(id,kind,opens,due,title)=>({id,kind,week_number:4,title,opens_at:opens,due_at:due,targets:{},is_active:true,exam_id:kind==='weekly_exam'?'e':null});
      const data={...omState.data,submissions:[],exemptions:[],examStatus:{},tasks:[
        t('u1','wrong_note','2027-01-18T15:00:00Z','2027-01-19T04:00:00Z','4주차 오답노트'),
        t('o1','weekly_fitness','2027-01-17T15:00:00Z','2027-01-24T03:00:00Z','4주차 주간 체력 과제'),
        t('u0','weekly_exam','2027-01-18T05:00:00Z','2027-01-18T06:00:00Z','4주차 주간평가'),
        {...t('o0','daily_fitness','2027-01-17T15:00:00Z','2027-01-18T15:00:00Z','01/18 일일 체력 과제'),task_date:'2027-01-18',source_task_id:'s3'},
        {...t('o2','daily_fitness','2027-01-18T15:00:00Z','2027-01-19T15:00:00Z','01/19 일일 체력 과제'),task_date:'2027-01-19',source_task_id:'s3'}]};
      return [...renderOmTaskList(data).querySelectorAll('.om-task-row strong')].map(n=>n.firstChild.textContent);
    });
    // 내일 일일 체력(1/19)은 목록에 나오지 않는다.
    assert.deepEqual(order,['일일 체력 과제','주간 체력 과제','4주차 주간평가 답안','4주차 오답노트']);
    // 홈: 오늘 마감을 낸 뒤에는 완료 카드와 다음 마감 카드, 홈에서 연 과제는 뒤로 가기·제출 후 홈으로 돌아간다.
    const home = await page.evaluate(()=>{
      window.COAST_GUARD_EXAM_LABEL='해양경찰 필기시험';window.COAST_GUARD_EXAM_DATE='2027-03-14';window.formatDday=()=>'D-55';window.formatExamDate=d=>d;
      const saved={data:omState.data,loadedAt:omState.loadedAt};
      const t=(id,kind,week,opens,due,title,extra={})=>({id,kind,week_number:week,title,opens_at:opens,due_at:due,targets:{pushup:50},is_active:true,exam_id:kind==='weekly_exam'?'e':null,...extra});
      const note=t('n4','wrong_note',4,'2027-01-17T15:00:00Z','2027-01-18T04:00:00Z','3주차 오답노트');
      const fit=t('f4','weekly_fitness',4,'2027-01-17T15:00:00Z','2027-01-24T03:00:00Z','4주차 주간 체력 과제');
      const unlinked=t('x4','weekly_exam',4,'2027-01-17T15:00:00Z','2027-01-18T06:00:00Z','4주차 주간평가',{exam_id:null});
      const base={...saved.data,exemptions:[],examStatus:{},penalties:{total:0,recent:[]},tasks:[note,fit,unlinked],submissions:[{id:'s1',task_id:'n4',submitted_at:'2027-01-18T02:02:00Z',is_late:false,review_status:'unchecked'}]};
      Object.assign(omState,{data:base,loadedAt:Date.now(),homeToast:{text:'3주차 오답노트를 제출했어요.',until:Date.now()+5000}});
      const h=renderOnlineManagedHome(qaStudent);
      document.querySelector('#fixture').replaceChildren(h);
      const nc=h.querySelector('.om-next-card');const nextButtonRatio=nc?nc.querySelector('button').getBoundingClientRect().width/nc.getBoundingClientRect().width:1;
      const list=renderOmTaskList(base);
      const unlinkedRow=[...list.querySelectorAll('.om-task-row')].find(r=>r.textContent.includes('주간평가'));
      // 모두 낸 주: 다음 과제 안내와 완료 목록.
      const allDone={...base,tasks:[note,fit,t('e5','weekly_exam',5,'2027-01-24T15:00:00Z','2027-01-25T06:00:00Z','5주차 주간평가')],submissions:[...base.submissions,{id:'s2',task_id:'f4',submitted_at:'2027-01-18T02:30:00Z',is_late:false,review_status:'ok'}]};
      omState.data=allDone;const doneList=renderOmTaskList(allDone);
      const completionFor=(data)=>{
        omState.data=data;
        return renderOnlineManagedHome(qaStudent).querySelector('.om-all-done strong')?.textContent ?? null;
      };
      // 1주차 홈: 적응 주간 안내.
      const weekOne={...base,config:{...base.config,startDate:'2027-01-18'},tasks:[t('e2','weekly_exam',2,'2027-01-24T15:00:00Z','2027-01-25T06:00:00Z','2주차 주간평가')],submissions:[]};
      Object.assign(omState,{data:weekOne});
      const h1=renderOnlineManagedHome(qaStudent);
      const completion={
        beforeStart:completionFor({...weekOne,config:{...weekOne.config,startDate:'2027-01-19'}}),
        noAssignments:h1.querySelector('.om-all-done')?.textContent ?? null,
        upcoming:completionFor({...base,tasks:[note,{...fit,opens_at:'2027-01-20T15:00:00Z'}]}),
        missed:completionFor({...base,tasks:[note,{...fit,due_at:'2027-01-18T02:00:00Z'}]}),
        unlinked:completionFor({...base,tasks:[note,unlinked]}),
        completed:completionFor(allDone),
      };
      // 홈에서 연 과제의 뒤로 가기는 홈으로.
      omState.data=base;currentRoute='home';omOpenTask(fit);const openedView=omState.view;omLeaveTask();const backRoute=currentRoute;
      Object.assign(omState,{data:saved.data,loadedAt:saved.loadedAt,homeToast:null});currentRoute='online-tasks';render();
      return {nextButtonRatio,toast:h.querySelector('.om-toast')?.textContent, done:h.querySelector('.om-today-done')?.textContent, next:h.querySelector('.om-next-card')?.textContent,
        unlinked:unlinkedRow?.textContent, unlinkedButton:!!unlinkedRow?.querySelector('button'),
        allDone:doneList.querySelector('.om-all-done-card')?.textContent, doneChips:[...doneList.querySelectorAll('.om-done-full-row .om-chip')].map(n=>n.textContent),
        weekOne:h1.querySelector('.om-week-one')?.textContent, completion, openedView, backRoute};
    });
    assert.equal(home.toast,'3주차 오답노트를 제출했어요.');
    assert.match(home.done,/오늘 마감 과제 완료3주차 오답노트 · 11:02 제출/);
    assert.match(home.next,/다음 마감 · 6일 남음주간 체력 과제일 12:00입력하기/);
    assert.ok(home.nextButtonRatio<0.5,'다음 마감 버튼이 카드 폭을 덮지 않는다');
    assert.match(home.unlinked,/시험 준비 중이에요/);
    assert.equal(home.unlinkedButton,false,'시험이 연결되지 않은 주간평가는 답안 입력 버튼이 없다');
    assert.match(home.allDone,/이번 주 과제를 모두 끝냈어요다음 과제는 5주차 주간평가예요\.1\/25\(월\) 15:00 마감/);
    assert.deepEqual(home.doneChips,['제출 완료','확인 완료']);
    assert.match(home.weekOne,/이번 주는 적응 주간이에요.*첫 주간평가: 1\/25\(월\) 15:00 마감/);
    assert.deepEqual(home.completion,{
      beforeStart:null,
      noAssignments:null,
      upcoming:null,
      missed:null,
      unlinked:null,
      completed:'이번 주 과제를 모두 냈어요',
    });
    assert.deepEqual([home.openedView,home.backRoute],['weekly_fitness','home']);
    // 개강 전과 과제를 불러오는 중에도 열린 스터디카페로 들어갈 수 있다.
    const cafeHomeState = await page.evaluate(()=>{
      const savedData=omState.data;
      const fixture=document.querySelector('#fixture');
      currentRoute='home';
      omState.data=null;
      omState.loading=true;
      const cafeWhileLoading=!!renderOnlineManagedHome(qaStudent).querySelector('.student-study-cafe-card');
      omState.loading=false;
      omState.data={...savedData,config:{...savedData.config,startDate:'2027-01-19'}};
      window.isOnlineManagedStudyCafeEnabled=()=>false;
      const cafeWhenClosed=!!renderOnlineManagedHome(qaStudent).querySelector('.student-study-cafe-card');
      window.isOnlineManagedStudyCafeEnabled=()=>true;
      fixture.replaceChildren(renderOnlineManagedHome(qaStudent));
      omState.data=savedData;
      return {cafeWhileLoading,cafeWhenClosed};
    });
    assert.deepEqual(cafeHomeState,{cafeWhileLoading:true,cafeWhenClosed:false});
    const cafeCard=page.locator('.om-home .student-study-cafe-card');
    assert.ok(await cafeCard.isVisible());
    assert.match(await cafeCard.textContent(),/현재 4명 함께 공부 중/);
    await page.setViewportSize({width:320,height:740});
    const cafeFits=await cafeCard.evaluate(card=>{
      const copy=card.querySelector('.student-study-cafe-card-copy');
      const action=card.querySelector('button').getBoundingClientRect();
      const bounds=card.getBoundingClientRect();
      return copy.scrollWidth<=copy.clientWidth && action.top>=copy.getBoundingClientRect().bottom
        && action.left>=bounds.left && action.right<=bounds.right && action.height>=44;
    });
    assert.ok(cafeFits,'좁은 화면에서도 스터디카페 카드가 넘치지 않는다');
    await page.setViewportSize({width:390,height:844});
    await cafeCard.screenshot({path:path.join(output,'home-study-cafe.png')});
    await cafeCard.getByRole('button',{name:'스터디카페 입장'}).click();
    assert.equal(await page.evaluate(()=>currentRoute),'study-cafe');
    await page.evaluate(()=>{currentRoute='online-tasks';render();});
    // 오늘의 공부 3개를 빠르게 체크해도 하나도 풀리지 않고, 저장은 겹치지 않게 최신 상태로 나간다.
    // 1/19(화)는 월요일 현장 강의(해경학개론)를 보는 날이라 체크리스트 3개가 나온다.
    await page.evaluate(()=>{omNow=()=>new Date('2027-01-19T03:00:00Z');render=()=>document.querySelector('#fixture').replaceChildren(renderOmStudyChecklist(qaStudent,omState.data));omState.data.studyCheck={};render();});
    const boxes=page.locator('.om-checklist input[type="checkbox"]');
    assert.equal(await boxes.count(),3);
    for(let i=0;i<3;i++) await boxes.nth(i).click();
    await page.waitForFunction(()=>omStudySave.savedVersion===omStudySave.version&&!omStudySave.inflight,null,{timeout:5000});
    assert.deepEqual(await page.evaluate(()=>omState.data.studyCheck),{lecture:true,analysis:true,mbt:true});
    assert.equal(await page.locator('.om-checklist input:checked').count(),3);
    assert.deepEqual(studyCalls[studyCalls.length-1].items,{lecture:true,analysis:true,mbt:true});
    for(let i=1;i<studyCalls.length;i++) assert.ok(studyCalls[i].start>=studyCalls[i-1].end,'저장 요청이 겹치지 않는다');
    // 순공시간 카드: 스터디카페 기록으로만 채워지는 오늘·주간 막대. 주말에는 하루 기준이 없어 오늘 막대가 없다.
    const studyGoal=(now,studyTime,open=true,goal=null)=>page.evaluate(([now,studyTime,open,goal])=>{if(goal==='unknown')delete omState.data.studyGoal;else omState.data.studyGoal=goal;window.isOnlineManagedStudyCafeEnabled=()=>open;omNow=()=>new Date(now);omState.data.studyTime=studyTime;
      document.querySelector('#fixture').replaceChildren(...[renderOmStudyTime(omState.data)].filter(Boolean));
      const card=document.querySelector('.om-study-time');return card&&{text:card.textContent,bars:[...card.querySelectorAll('progress')].map(bar=>bar.value/bar.max)};},[now,studyTime,open,goal]);
    const tuesday='2027-01-19T03:00:00Z',sunday='2027-01-24T03:00:00Z';
    const short=await studyGoal(tuesday,{date:'2027-01-19',todaySeconds:17999,weekSeconds:54000});
    assert.equal(short.text,'순공 챌린지스터디카페 →오늘 순공4시간 59분 / 5시간주간 순공15시간 / 30시간내 목표 정하기');
    assert.deepEqual(short.bars,[17999/18000,0.5]);
    const full=await studyGoal(tuesday,{date:'2027-01-19',todaySeconds:20000,weekSeconds:108000});
    assert.equal(full.text,'순공 챌린지스터디카페 →오늘 순공✓ 5시간 33분 / 5시간주간 순공✓ 30시간 / 30시간내 목표 정하기');
    assert.deepEqual(full.bars,[1,1]);
    const weekend=await studyGoal(sunday,{date:'2027-01-24',todaySeconds:0,weekSeconds:54000});
    assert.equal(weekend.text,'순공 챌린지스터디카페 →오늘 순공0분주간 순공15시간 / 30시간내 목표 정하기');
    assert.deepEqual(weekend.bars,[0.5]);
    const own=await studyGoal(sunday,{date:'2027-01-24',todaySeconds:10800,weekSeconds:63000},true,{dailyMinutes:360,weeklyMinutes:2100});
    assert.equal(own.text,'순공 챌린지스터디카페 →오늘 순공3시간 / 6시간주간 순공17시간 30분 / 35시간목표 수정','직접 정한 하루 목표는 주말에도 적용한다');
    assert.deepEqual(own.bars,[0.5,0.5]);
    const unknown=await studyGoal(tuesday,{date:'2027-01-19',todaySeconds:3600,weekSeconds:3600},true,'unknown');
    assert.equal(unknown.text,'순공 챌린지스터디카페 →오늘 순공1시간주간 순공1시간','목표를 못 읽으면 시간만 보인다');
    // 목표 설정 창: 주간이 하루보다 작으면 막고, 저장하면 카드에 바로 반영한다.
    await studyGoal(tuesday,{date:'2027-01-19',todaySeconds:3600,weekSeconds:3600});
    await page.evaluate(()=>{render=()=>document.querySelector('#fixture').replaceChildren(renderOmStudyTime(omState.data));});
    await page.getByRole('button',{name:'내 목표 정하기'}).click();
    assert.equal(await page.getByLabel('하루 목표').inputValue(),'300');
    assert.equal(await page.getByLabel('주간 목표').inputValue(),'1800');
    await page.screenshot({path:path.join(output,'study-challenge-goal.png')});
    await page.getByLabel('하루 목표').selectOption('390');
    await page.getByLabel('주간 목표').selectOption('360');
    await page.getByRole('button',{name:'저장',exact:true}).click();
    await page.getByText('주간 목표는 하루 목표보다 작을 수 없어요.').waitFor();
    assert.equal(requests.filter(r=>r.action==='study-goal').length,0);
    await page.getByLabel('주간 목표').selectOption('2100');
    await page.getByRole('button',{name:'저장',exact:true}).click();
    await page.getByRole('button',{name:'목표 수정'}).waitFor();
    const sent=requests.filter(r=>r.action==='study-goal');
    assert.deepEqual(sent.map(r=>[r.dailyMinutes,r.weeklyMinutes]),[[390,2100]]);
    assert.equal(await page.locator('.info-modal').count(),0);
    assert.match(await page.locator('.om-study-time').textContent(),/1시간 \/ 6시간 30분.*1시간 \/ 35시간/);
    await page.screenshot({path:path.join(output,'study-challenge-card.png')});
    assert.equal(await studyGoal(tuesday,{date:'2027-01-18',todaySeconds:18000,weekSeconds:18000}),null,'어제 기록은 오늘 것으로 보이지 않는다');
    assert.equal(await studyGoal(tuesday,null),null,'기록을 못 읽으면 0시간으로 보이지 않는다');
    assert.equal(await studyGoal(tuesday,{date:'2027-01-19',todaySeconds:0,weekSeconds:0},false),null,'스터디카페가 닫혀 있으면 숨긴다');
    await page.evaluate(()=>{omNow=()=>new Date('2027-01-18T03:00:00Z');render=()=>document.querySelector('#fixture').replaceChildren(currentRoute==='online-managed-admin'?renderOnlineManagedAdmin():renderOnlineManagedTasks());});
    await page.setViewportSize({width:1280,height:900});
    await page.evaluate(()=>{currentRoute='online-managed-admin';omAdmin.data=null;omAdmin.error='';render();});
    await page.getByRole('button',{name:'면제·예외 신청'}).waitFor();
    await page.getByRole('button',{name:'면제·예외 신청'}).click();
    await page.getByRole('button',{name:'증빙 사진 1장 보기',exact:true}).click();
    await page.getByAltText('온관 테스트 증빙 사진 1').waitFor({state:'attached'});
    assert.ok(requests.some(r=>r.action==='admin-photo-urls'&&r.exemptionId==='44444444-4444-4444-8444-000000000001'));
    await page.screenshot({path:path.join(output,'admin-exemptions.png'),fullPage:true});
    await page.getByRole('button',{name:'반려',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.lastNotice),'반려 사유를 적어주세요.');
    await page.getByRole('button',{name:'승인',exact:true}).click();
    await page.waitForFunction(()=>window.lastNotice?.startsWith('면제를 승인했어요.'));
    // 관리자 월간 리포트 탭: 회차 현황 → 학생 선택(미리보기) → 코멘트 저장 → 이 학생만 발행.
    await page.getByRole('button',{name:'월간 리포트',exact:true}).click();
    await page.getByText('학생별 리포트',{exact:false}).first().waitFor();
    assert.ok(await page.getByRole('button',{name:'학생 앱에 일괄 발행 (1명)',exact:true}).isVisible());
    assert.match(await page.locator('.om-report-priority').textContent(),/우선 확인 \(벌점 8점 이상·제출률 80% 미만\)1명1명 남음/);
    await page.locator('.om-report-admin-layout').getByRole('button',{name:'온관 테스트',exact:true}).click();
    await page.getByText('미리보기 · 아직 학생에게 보이지 않아요',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'이전 학생',exact:true}).isDisabled(),true);
    await page.getByRole('textbox',{name:'담당 코멘트'}).fill('관리자가 고친 코멘트예요.');
    await page.getByRole('button',{name:'저장',exact:true}).click();
    await page.waitForFunction(()=>window.lastNotice==='코멘트를 저장했어요.');
    assert.ok(requests.some(r=>r.action==='admin-report-save'&&r.comment==='관리자가 고친 코멘트예요.'));
    page.once('dialog',d=>d.accept());
    await page.getByRole('button',{name:'이 학생만 발행',exact:true}).click();
    await page.waitForFunction(()=>window.lastNotice==='발행했어요. 1명에게 푸시 알림을 보냈어요.');
    assert.ok(requests.some(r=>r.action==='admin-report-publish'&&r.ids?.[0]===reportId));
    // 열람 현황: 발행했지만 아직 안 연 학생 수와 필터, 편집 화면의 발행·열람 상태.
    await page.locator('.om-report-viewed').getByText('미열람 1명',{exact:true}).waitFor();
    assert.match(await page.locator('.om-report-viewed strong').textContent(),/^0 \/ 1명$/);
    await page.getByText('학생이 아직 열어 보지 않았어요',{exact:false}).waitFor();
    await page.getByRole('combobox',{name:'리포트 상태'}).selectOption('viewed');
    await page.getByText('조건에 맞는 학생이 없어요.',{exact:true}).waitFor();
    await page.getByRole('combobox',{name:'리포트 상태'}).selectOption('unviewed');
    assert.ok(await page.locator('.om-report-admin-layout table').getByText('발행 · 미열람',{exact:true}).isVisible());
    await page.getByRole('combobox',{name:'리포트 상태'}).selectOption('');
    await page.screenshot({path:path.join(output,'admin-reports.png'),fullPage:true});
    await page.getByRole('button',{name:'일일 체력',exact:true}).click();
    await page.screenshot({path:path.join(output,'admin-daily.png'),fullPage:true});
    assert.ok(await page.getByText('면제',{exact:true}).isVisible());
    await page.getByRole('button',{name:'과제 현황',exact:true}).click();
    // 시안 AdminBoard: 일일 체력 칸·요약 카드·엑셀 다운로드(admin).
    assert.deepEqual(await page.locator('.om-table thead th').allTextContents(),['이름','직렬','주간평가','오답노트','주간 체력','일일 체력','누적 벌점','상태']);
    const dailyCell=(await page.locator('.om-table tbody td.om-cell-daily').textContent()).trim();
    assert.match(dailyCell,/^오늘 (✓|면제|미제출)$/);
    // 면제된 날은 일일 체력 대상에서 빠진다.
    assert.match(await page.locator('.om-summary-daily').textContent(),dailyCell==='오늘 면제'?/일일 체력 과제 \(매일 23:59\)/:/일일 체력 과제 \(매일 23:59\).*\/ 1명.*오늘 대상 1명/);
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'엑셀 다운로드',exact:true}).click()]);
    assert.equal(download.suggestedFilename(),'온관반_과제현황_4주차.csv');
    const csv=fs.readFileSync(await download.path(),'utf8');
    assert.ok(csv.startsWith('\ufeff이름,직렬,주간평가,오답노트,주간 체력,일일 체력,누적 벌점,상태\r\n'));
    assert.ok(csv.includes(`온관 테스트,공채,`) && csv.includes(`,${dailyCell},`));
    await page.screenshot({path:path.join(output,'admin-board.png'),fullPage:true});
    // 직렬 필터: 다른 직렬을 고르면 학생이 빠지고 다운로드도 막힌다.
    await page.getByRole('combobox',{name:'직렬'}).selectOption('간부');
    await page.getByText('조건에 맞는 학생이 없어요.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'엑셀 다운로드',exact:true}).isDisabled(),true);
    await page.getByRole('combobox',{name:'직렬'}).selectOption('');
    await page.getByRole('button',{name:student.name,exact:true}).click();
    await page.getByRole('heading',{name:'관리자 상담 기록',exact:true}).waitFor();
    await page.getByRole('heading',{name:'스터디카페 순공시간',exact:true}).waitFor();
    await page.getByText('1월 합계 3시간 50분',{exact:true}).waitFor();
    await page.getByText('그 전 7일 1시간 30분 · 50분 늘었어요',{exact:true}).waitFor();
    await page.getByLabel('상담 내용').fill('주간 학습 계획을 상담했습니다.');
    await page.getByLabel('후속 조치').fill('다음 주 완료 여부 확인');
    // 방식·시각 없이 저장하면 막힌다.
    await page.getByRole('button',{name:'상담 기록 저장',exact:true}).click();
    await page.getByText('상담 일시·방식·내용을 확인해 주세요.',{exact:true}).waitFor();
    assert.equal(consultations.length,0);
    await page.getByLabel('상담 시각').fill('10:30');
    await page.getByLabel('상담 방식').selectOption('zoom');
    await page.getByRole('button',{name:'상담 기록 저장',exact:true}).click();
    await page.getByText('상담 기록을 저장했어요.',{exact:true}).waitFor();
    assert.equal(consultations[0].method,'zoom');
    await page.getByText(/ZOOM · admin/).first().waitFor();
    assert.equal(consultations[0].summary,'주간 학습 계획을 상담했습니다.');
    await page.screenshot({path:path.join(output,'admin-student-detail.png'),fullPage:true});
    await page.evaluate(()=>closeInfoModal());
    await page.getByRole('button',{name:'마감·과제 설정',exact:true}).click();
    const cafe = page.getByLabel('체력 과제 카페 주소');
    assert.equal(await cafe.inputValue(),'https://cafe.naver.com/2027ronpark1');
    const nextCafe = 'https://cafe.naver.com/next-cohort';
    await cafe.fill(nextCafe);
    // 설정 저장: 끝날 때까지 "저장하는 중…"으로 잠기고, 과제에 반영한 수를 알려 준다. 따로 누를 버튼은 없다.
    assert.equal(await page.getByRole('button',{name:/맞추기/}).count(),0);
    await page.getByLabel('4주차 팔굽 남',{exact:true}).fill('40');await page.getByLabel('4주차 팔굽 여',{exact:true}).fill('13');await page.getByLabel('4주차 팔굽 시간(초)',{exact:true}).fill('100');
    await page.getByRole('button',{name:'설정 저장',exact:true}).click();
    const busy = page.getByRole('button',{name:'저장하는 중…',exact:true});
    await busy.waitFor();
    assert.equal(await busy.isDisabled(),true);
    await page.waitForFunction(()=>window.lastNotice==='설정을 저장하고 과제 13개에 반영했어요.');
    assert.equal(requests.find(r=>r.action==='admin-config-save').config.fitnessCafeUrl,nextCafe);
    {const saved=requests.find(r=>r.action==='admin-config-save').config.fitnessTargets[4];assert.deepEqual([saved.pushup,saved.pushup_female,saved.pushup_seconds],[40,13,100]);}
    await page.getByRole('button',{name:'설정 저장',exact:true}).waitFor();
    await page.screenshot({path:path.join(output,'admin-settings.png'),fullPage:true});
    // 교사 로그인이 만료되면 일반 실패 대신 다시 로그인하라고 알린다.
    teacherSessionExpired=true;
    await page.getByRole('button',{name:'설정 저장',exact:true}).click();
    await page.waitForFunction(()=>window.lastNotice==='교사 로그인 세션이 만료되었습니다. 다시 로그인해주세요.');
    teacherSessionExpired=false;
    const cafeLinks = await page.evaluate(async ({source,daily,student})=>{
      const data = {...await omRequest('overview'),submissions:[]};
      const task = {...daily,opens_at:'2027-01-18T00:00:00Z',due_at:'2027-01-22T00:00:00Z'};
      const weekly = {...task,id:'cafe-weekly',kind:'weekly_fitness'};
      const monthly = {...task,id:'cafe-monthly',kind:'monthly_fitness'};
      const record = {id:'cafe-review',submitted_at:data.now,payload:{}};
      const review = renderOmAdminReviewDetail({row:record,task:source,student},omAdmin.data);
      return [
        ...[renderOmFitness(weekly,data),renderOmDailyFitness(task,data),renderOmMonthlyFitness(monthly,data)]
          .map(node=>node.querySelector('.om-cafe-link')?.getAttribute('href')),
        review.querySelector('a')?.getAttribute('href'),
      ];
    },{source,daily,student});
    assert.deepEqual(cafeLinks,Array(4).fill(nextCafe));
    for(const s of [{id:'99002',category:'online_managed'},{id:'99001',category:'offline'},{id:'99001',category:'lecture'}]) {
      await page.evaluate(s=>{qaStudent=s;currentRoute='online-tasks';render();},s);
      assert.ok(await page.getByText('기존 학생 화면',{exact:true}).isVisible());
      assert.ok(await page.evaluate(()=>renderOnlineManagedCafeBadge({isMine:true})===null));
    }
    await page.evaluate(()=>{qaAdmin=false;currentRoute='online-managed-admin';render();});
    assert.equal(await page.getByRole('button',{name:'면제·예외 신청'}).count(),0);
    // 조교 화면(일일 체력 데이터 없음)에는 일일 체력 칸·카드가 없다.
    await page.evaluate(()=>{omAdmin.data={...omAdmin.data,isAdmin:false,dailyTasks:[],dailySubmissions:[]};omAdmin.tab='board';render();});
    assert.equal(await page.locator('.om-table thead th',{hasText:'일일 체력'}).count(),0);
    assert.equal(await page.locator('.om-summary-daily').count(),0);
    // 커리큘럼 확정 전: 홈 카드와 시간표가 준비 중으로 보이고 강의는 나오지 않는다.
    const pending=await page.evaluate(student=>{qaStudent=student;window.ONLINE_MANAGED_CURRICULUM={...window.ONLINE_MANAGED_CURRICULUM,confirmed:false};
      return [renderOmStudyChecklist(student,omState.data).textContent,renderOmTimetable(omState.data).textContent];},student);
    for(const text of pending) assert.match(text,/커리큘럼을 준비하고 있어요/);
    assert.doesNotMatch(pending[1],/형사법|해사법규|해양경찰학개론|진도 없음/);
    assert.deepEqual(errors,[]);console.log('online-managed browser: stage 2 and 3 flows and hidden-mode regression passed');
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
