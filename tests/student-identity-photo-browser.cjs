// Real local app + local API. Synthetic image only; external traffic is blocked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
let base = process.env.PHOTO_PREVIEW_URL;
const output = path.resolve('.tmp/student-identity-photo-qa');
fs.mkdirSync(output, { recursive: true });
(async () => {
  let previewServer;
  if (!base) {
    previewServer = spawn(process.execPath, ['scripts/student-identity-photo-preview.cjs'], {cwd:process.cwd(),windowsHide:true,env:{...process.env,PORT:'0',LOCAL_STUDENT_PHOTO_PREVIEW_NAME:'photo-qa-'+process.pid},stdio:['ignore','pipe','pipe']});
    base = await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Isolated preview did not start')),10000);
      previewServer.once('error',reject);previewServer.once('exit',code=>reject(new Error('Preview exited '+code)));
      previewServer.stdout.on('data',data=>{const match=/http:\/\/localhost:\d+/.exec(String(data));if(match){clearTimeout(timer);resolve(match[0]);}});
    });
  }
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await context.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const waitForSignupState = studentId => page.waitForResponse(response => {
      const request = response.request();
      return response.ok() && response.url() === base + '/api/local-state'
        && request.method() === 'POST' && request.postDataJSON()?.state?.settings?.studentAuthId === studentId;
    });
    const creds = { studentId:'18001', deviceToken:'local-photo-preview-device' };
    const api = async action => (await context.request.post(base+'/api/student-identity-photo', {data:{...creds,action}})).json();
    await api('delete');
    await page.goto(base+'/#mypage');
    await page.getByRole('button', {name:'사진 등록',exact:true}).waitFor();
    assert.equal(await page.locator('.identity-photo-card p, .identity-photo-card small, .identity-photo-status').count(),0);
    assert.equal(await page.locator('.student-profile-card .identity-photo-card').count(),1);
    assert.equal(await page.locator('.offline-mypage-settings').evaluate(node=>node.open),false);
    for(const name of ['외출 내역','상/벌점 내역']) {
      await page.getByRole('button',{name,exact:true}).click();
      assert.equal(await page.locator('.info-modal-panel > strong').innerText(),name);
      await page.getByRole('button',{name:'확인',exact:true}).click();
    }
    await page.locator('.offline-mypage-settings > summary').click();
    await page.getByRole('button',{name:'앱 알림 설정',exact:false}).waitFor();
    await page.getByRole('button',{name:'앱 알림 설정',exact:false}).click();
    await page.waitForURL('**/#push-settings');
    await page.getByRole('button',{name:'‹ 마이페이지',exact:true}).click();
    await page.getByRole('button',{name:'기타 설정',exact:false}).waitFor();
    assert.equal(await page.locator('.offline-mypage-settings').evaluate(node=>node.open),true);
    await page.getByRole('button',{name:'기타 설정',exact:false}).click();
    await page.waitForURL('**/#other-settings');
    await page.getByRole('button',{name:'‹ 마이페이지',exact:true}).click();
    await page.getByRole('button',{name:'기기 등록·관리',exact:false}).waitFor();
    await page.locator('.offline-mypage-settings > summary').click();
    await page.getByRole('button',{name:'앱 알림 설정',exact:false}).waitFor({state:'hidden'});
    for (const width of [320,390,768]) {
      await page.setViewportSize({width,height:844});
      assert.equal(await page.locator('.identity-photo-card img').count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false, 'Page overflow at '+width);
      const spacing = await page.evaluate(()=>{
        const profile=document.querySelector('.offline-student-mypage > .student-profile-card').getBoundingClientRect();
        const records=document.querySelector('.offline-student-mypage > .offline-mypage-group').getBoundingClientRect();
        const settings=document.querySelector('.offline-mypage-settings').getBoundingClientRect();
        return [records.top-profile.bottom,settings.top-records.bottom];
      });
      assert(spacing.every(gap=>gap>=16),'Visible space between My page groups at '+width);
    }
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:path.join(output,'mypage-unregistered.png'),fullPage:true});
    await page.getByRole('button',{name:'사진 등록',exact:true}).click();
    assert.equal(await page.locator('.identity-photo-selection').isVisible(),false);
    const save=page.getByRole('button',{name:'사진 저장',exact:true});
    assert.equal(await save.isDisabled(),true);
    const image=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=240;canvas.height=320;const ctx=canvas.getContext('2d');ctx.fillStyle='#edf3f7';ctx.fillRect(0,0,240,320);ctx.fillStyle='#385c7a';ctx.beginPath();ctx.arc(120,110,45,0,Math.PI*2);ctx.fill();ctx.beginPath();ctx.ellipse(120,260,86,92,0,0,Math.PI*2);ctx.fill();return canvas.toDataURL('image/png').split(',')[1];});
    const compressed = await page.evaluate(async () => {
      const results = [];
      // High-entropy synthetic image exercises the size fallback, not merely a
      // flat-color image that would compress well at any dimensions/quality.
      for (const [width, height, mime] of [[1200, 1600, 'image/png'], [3200, 1800, 'image/jpeg']]) {
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(width, height);
        let seed = 12345;
        for (let i = 0; i < pixels.data.length; i += 4) {
          for (let channel = 0; channel < 3; channel++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; pixels.data[i + channel] = seed >>> 24; }
          pixels.data[i + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, 0.95));
        const prepared = await prepareStudentIdentityPhoto(new File([blob], 'synthetic-image', { type: mime }));
        const output = await (await fetch(prepared)).blob();
        const decoded = new Image(); decoded.src = prepared; await decoded.decode();
        results.push({ input: blob.size, bytes: output.size, type: output.type, width: decoded.naturalWidth, height: decoded.naturalHeight });
      }
      return results;
    });
    for (const result of compressed) {
      assert(result.input > 1024 * 1024);
      assert(result.bytes <= 200 * 1024);
      assert.equal(result.type, 'image/jpeg');
      assert(Math.max(result.width, result.height) <= 800);
      assert(Math.min(result.width, result.height) >= 16);
    }
    const upload = async () => page.getByLabel('본인 사진 선택',{exact:true}).setInputFiles({name:'synthetic-photo.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
    await upload(); await page.locator('.identity-photo-selection').waitFor({state:'visible'});
    assert.equal(await save.isEnabled(),true,'Photo selection enables save directly');
    assert.equal(await page.locator('.identity-photo-editor input[type="checkbox"]').count(),0);
    for(const width of [320,390]) {
      await page.setViewportSize({width,height:667});
      assert.equal(await page.locator('.identity-photo-modal').evaluate(node=>node.scrollWidth>node.clientWidth),false,'Editor overflow at '+width);
    }
    await page.screenshot({path:path.join(output,'photo-selection.png'),fullPage:true});
    await save.click();
    await page.locator('.identity-photo-editor').waitFor({state:'hidden'});
    assert.deepEqual(await api('status'),{ok:true,registered:true});
    await page.getByText('사진 등록이 완료되었습니다.',{exact:true}).waitFor();
    assert.equal(await page.locator('.identity-photo-success-modal img').count(),0);
    for(const width of [320,390]) {
      await page.setViewportSize({width,height:667});
      assert.equal(await page.locator('.identity-photo-success-modal').evaluate(node=>node.scrollWidth>node.clientWidth),false,'Completion dialog overflow at '+width);
    }
    await page.screenshot({path:path.join(output,'photo-complete.png')});
    await page.getByRole('button',{name:'확인',exact:true}).click();
    await page.locator('.identity-photo-success-modal').waitFor({state:'hidden'});
    assert.equal(await page.locator('.identity-photo-card img').count(),0);
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('data:image/jpeg;base64,')),false,'No identity photo in localStorage');
    await page.screenshot({path:path.join(output,'mypage-registered.png'),fullPage:true});
    await page.getByRole('button',{name:'사진 등록',exact:true}).click();
    await page.getByAltText('등록된 본인 사진',{exact:true}).waitFor({state:'visible'});
    assert.equal(await page.locator('.identity-photo-selection').evaluate(n=>n.complete&&n.naturalWidth>0),true,'Owner can see saved image on demand');
    await upload(); await page.locator('.identity-photo-selection').waitFor({state:'visible'});
    const failUpload = async route => {
      if (route.request().postDataJSON().action === 'upload') return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"error":"photo_unavailable"}'});
      return route.continue();
    };
    await page.route('**/api/student-identity-photo', failUpload);
    await save.click();
    await page.getByText('사진을 저장하지 못했습니다. 잠시 후 다시 시도해주세요.',{exact:true}).waitFor();
    assert.equal(await page.locator('.identity-photo-success-modal').count(),0,'Failed save must not show completion');
    assert.deepEqual(await api('status'),{ok:true,registered:true},'Failed replacement keeps prior photo');
    await page.unroute('**/api/student-identity-photo',failUpload);
    await save.click(); await page.getByText('사진 등록이 완료되었습니다.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'확인',exact:true}).click();
    await page.reload(); await page.getByRole('button',{name:'사진 등록',exact:true}).waitFor();
    assert.equal(await page.locator('.identity-photo-card img').count(),0,'Still no picture after reload');
    for(const category of ['online_managed','lecture']) {
      await page.evaluate(category=>{findStudent('18001').studentCategory=category;render();},category);
      assert.equal(await page.locator('.identity-photo-card').count(),0,'No photo UI for '+category);
      assert.equal(await page.locator('.offline-student-mypage').count(),0,'Offline My layout stays scoped to offline students');
      assert.equal(await page.locator('.lecture-student-mypage').count(),category==='lecture'?1:0);
    }
    const lectureMypage=page.locator('.lecture-student-mypage');
    assert.deepEqual(await lectureMypage.locator('.om-my-group').evaluateAll(groups=>groups.map(group=>group.getAttribute('aria-label'))),['학습','설정','기타']);
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'),'#0b2746');
    assert.equal(await lectureMypage.locator('.om-my-profile').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(233, 240, 242)');
    await page.setViewportSize({width:320,height:640});
    assert.ok(await lectureMypage.evaluate(node=>node.scrollWidth<=node.clientWidth && node.getBoundingClientRect().right<=window.innerWidth));
    await page.screenshot({path:path.join(output,'mypage-lecture.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.route('**/api/lecture-applications', async route=>{
      if (route.request().postDataJSON()?.action !== 'online-managed-transfer-status') return route.continue();
      await route.fulfill({json:{ok:true,application:null}});
    });
    await lectureMypage.getByRole('button',{name:/온라인 관리반 신청/}).click();
    await page.getByRole('dialog').getByRole('button',{name:'신청하기',exact:true}).waitFor();
    await page.getByRole('button',{name:'안내 닫기',exact:true}).click({position:{x:5,y:5}});
    await page.unroute('**/api/lecture-applications');
    await lectureMypage.getByRole('button',{name:/기기 등록·관리/}).click();
    assert.equal(await page.locator('.om-device-modal > strong').textContent(),'기기 등록·관리');
    await page.getByRole('dialog').getByRole('button',{name:'확인',exact:true}).click();
    await lectureMypage.getByRole('button',{name:/자주 묻는 질문/}).click();
    await page.waitForURL('**/#faq');
    await page.getByRole('button',{name:'← 마이',exact:true}).click();
    await lectureMypage.getByRole('button',{name:/앱 알림 설정/}).click();
    await page.waitForURL('**/#push-settings');
    await page.getByRole('button',{name:'‹ 마이페이지',exact:true}).click();
    await lectureMypage.waitFor();
    await page.reload(); await page.getByRole('button',{name:'사진 등록',exact:true}).waitFor();
    const admin=await context.newPage(); admin.on('pageerror',error=>errors.push(error.message));
    await admin.setViewportSize({width:1280,height:900});
    await admin.goto(base+'/_local/admin-preview');
    await admin.getByLabel('등록 학생 기수 선택',{exact:true}).selectOption('18');
    const row=admin.locator('tr').filter({has:admin.getByText('미리보기 학생',{exact:true})});
    await row.locator('summary').click();
    await row.getByRole('button',{name:'본인 사진 확인',exact:true}).click();
    await admin.locator('.identity-photo-admin-image').waitFor();
    assert(await admin.locator('.identity-photo-admin-image').evaluate(n=>n.complete&&n.naturalWidth>0));
    await admin.screenshot({path:path.join(output,'admin-photo.png'),fullPage:true});
    await admin.getByRole('button',{name:'닫기',exact:true}).click();
    await admin.evaluate(()=>{teacherAuth.user={role:'teacher',permissions:['*']};render();});
    assert.equal(await admin.getByRole('button',{name:'본인 사진 확인',exact:true}).count(),0);
    await page.getByRole('button',{name:'사진 등록',exact:true}).click();
    await page.getByRole('button',{name:'등록 사진 삭제',exact:true}).click();
    await page.getByRole('button',{name:'사진 삭제',exact:true}).click();
    await page.locator('.info-modal').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'사진 등록',exact:true}).waitFor();
    assert.deepEqual(await api('status'),{ok:true,registered:false});
    // Existing account logins stay photo-optional; a first offline signup does not.
    const fillOfflineSignup = async ({ id, name, phone, password }) => {
      await page.locator('input[name="studentId"]').fill(id);
      await page.getByRole('button',{name:'계속하기',exact:true}).click();
      const signup = page.locator('.lecture-application-form');
      assert.equal(await signup.locator('[name=registrationNumber]').inputValue(), id);
      assert.equal(await signup.locator('[name=registrationNumber]').evaluate(node => node.readOnly), true);
      await signup.locator('[name=name]').fill(name);
      await signup.locator('[name=phone]:enabled').fill(phone);
      assert.equal(await signup.getByRole('button',{name:'인증번호 받기',exact:true}).isVisible(),false);
      await signup.locator('[name=birthDate]').fill('2000-01-01');
      await signup.locator('[name=gender]').selectOption('남');
      await signup.locator('[name=track]').selectOption('경찰직 - 공채(순경)');
      await signup.locator('[name=referralSource]').selectOption('referral');
      await signup.locator('[name=password]').fill(password);
      await signup.locator('[name=privacyConsent]').check();
      await signup.locator('[name=termsConsent]').check();
    };
    await page.evaluate(()=>{state.settings.studentAuthId='';render();});
    await page.locator('input[name="studentId"]').fill('18001');
    await page.getByRole('button',{name:'계속하기',exact:true}).click();
    assert.equal(await page.locator('.identity-photo-signup').isVisible(),false);
    await fillOfflineSignup({ id:'18002', name:'신규 가입 학생', phone:'010-0000-1802', password:'local-test-password' });
    const signup = page.locator('.lecture-application-form');
    await signup.getByRole('button',{name:'등록하기',exact:true}).click();
    await page.getByText('사진을 선택하거나 나중에 등록을 선택해주세요.',{exact:true}).waitFor();
    assert.equal(await page.locator('.student-auth-card').count(),1,'Choose a photo or explicitly defer it');
    await signup.getByLabel('가입 본인 사진 선택',{exact:true}).setInputFiles({name:'synthetic-signup.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
    await signup.locator('.identity-photo-selection').waitFor({state:'visible'});
    await page.screenshot({path:path.join(output,'signup-photo-required.png'),fullPage:true});
    const signupWithPhotoSaved = waitForSignupState('18002');
    await signup.getByRole('button',{name:'등록하기',exact:true}).click();
    await page.getByText('등록 완료되었습니다',{exact:true}).waitFor();
    await page.getByRole('button',{name:'확인',exact:true}).click();
    assert.equal(await page.evaluate(()=>getAuthedStudent()?.id),'18002');
    await page.evaluate(()=>navigate('mypage'));
    await page.getByRole('button',{name:'사진 등록',exact:true}).click();
    await page.getByAltText('등록된 본인 사진',{exact:true}).waitFor({state:'visible'});
    assert.equal(await page.getByRole('button',{name:'등록 사진 삭제',exact:true}).isVisible(),false,'Mandatory signup photo can be replaced but not deleted');
    await page.screenshot({path:path.join(output,'mypage-own-photo.png')});
    await page.keyboard.press('Escape');
    await signupWithPhotoSaved;
    const deferredStudent={id:'18003',name:'나중 등록 학생',phone:'010-0000-1803',studentCategory:'offline',cohort:'18',className:'오프라인반',isActive:true};
    const local=(await(await context.request.get(base+'/api/local-state')).json()).state;
    local.students.push(deferredStudent);
    await context.request.post(base+'/api/local-state',{data:{state:local}});
    await page.evaluate(student=>{state.students.push(student);state.settings.studentAuthId='';render();},deferredStudent);
    await fillOfflineSignup({ ...deferredStudent, password:'local-deferred-password' });
    const deferPhoto = signup.getByRole('checkbox',{name:'나중에 등록',exact:true});
    await deferPhoto.check();
    assert.equal(await deferPhoto.isChecked(),true);
    assert.equal(await signup.getByLabel('가입 본인 사진 선택',{exact:true}).isDisabled(),true);
    await deferPhoto.uncheck();
    assert.equal(await signup.getByLabel('가입 본인 사진 선택',{exact:true}).isEnabled(),true);
    await deferPhoto.check();
    await page.screenshot({path:path.join(output,'signup-photo-later.png'),fullPage:true});
    const signupWithoutPhotoSaved = waitForSignupState('18003');
    await signup.getByRole('button',{name:'등록하기',exact:true}).click();
    await page.getByText('등록 완료되었습니다',{exact:true}).waitFor();
    await page.getByRole('button',{name:'확인',exact:true}).click();
    await page.waitForFunction(()=>getAuthedStudent()?.id==='18003');
    assert.equal(await page.locator('.identity-photo-success-modal').count(),0,'Deferring must not claim a photo was registered');
    const deferredCredentials=await page.evaluate(()=>({studentId:getAuthedStudent().id,deviceToken:getStudentProfile(getAuthedStudent().id).deviceToken}));
    assert.deepEqual(await(await context.request.post(base+'/api/student-identity-photo',{data:{...deferredCredentials,action:'status'}})).json(),{ok:true,registered:false,required:true});
    await page.locator('.identity-photo-reminder').waitFor({state:'visible'});
    assert.equal(await page.locator('.identity-photo-reminder-modal').count(),0,'No popup before first arrival');
    await page.screenshot({path:path.join(output,'home-photo-banner.png'),fullPage:true});
    // Signup saves a full local snapshot after login. Seed attendance after that write.
    await signupWithoutPhotoSaved;
    const arrivalState=(await(await context.request.get(base+'/api/local-state')).json()).state;
    arrivalState.attendanceChecks=[{id:'local-first-arrival',studentId:'18003',status:'present',checkDate:'2026-12-08'}];
    const arrivalSaved=await context.request.post(base+'/api/local-state',{data:{state:arrivalState}});
    assert.equal(arrivalSaved.ok(),true,'First arrival is saved before revisiting Home');
    await page.evaluate(()=>navigate('mypage'));
    await page.getByRole('button',{name:'사진 등록',exact:true}).waitFor();
    await page.evaluate(()=>navigate('home'));
    await page.locator('.identity-photo-reminder-modal').waitFor();
    await page.screenshot({path:path.join(output,'first-arrival-photo-popup.png')});
    await page.getByRole('button',{name:'나중에',exact:true}).click();
    const alreadyClaimed=await(await context.request.post(base+'/api/student-identity-photo',{data:{...deferredCredentials,action:'reminder_claim'}})).json();
    assert.equal(alreadyClaimed.showReminder,false,'Popup receipt persists on the server');
    await page.evaluate(()=>navigate('mypage'));
    await page.getByRole('button',{name:'사진 등록',exact:true}).waitFor();
    await page.evaluate(()=>navigate('home'));
    await page.locator('.identity-photo-reminder').waitFor({state:'visible'});
    assert.equal(await page.locator('.identity-photo-reminder-modal').count(),0,'No repeated popup');
    await admin.reload();
    await admin.getByLabel('등록 학생 기수 선택',{exact:true}).selectOption('18');
    await admin.getByRole('button',{name:'사진 미등록 학생',exact:true}).click();
    const missing=admin.locator('.identity-photo-status-list');
    await missing.getByText('나중 등록 학생',{exact:true}).waitFor();
    assert.equal(await missing.getByText('신규 가입 학생',{exact:true}).count(),0,'Registered photos are excluded from missing list');
    assert.match(await missing.innerText(),/등록 예정/);
    await admin.screenshot({path:path.join(output,'admin-missing-photos.png')});
    await page.locator('.identity-photo-reminder').getByRole('button',{name:'사진 등록',exact:true}).click();
    await upload();await page.locator('.identity-photo-selection').waitFor({state:'visible'});
    await page.getByRole('button',{name:'사진 저장',exact:true}).click();
    await page.getByText('사진 등록이 완료되었습니다.',{exact:true}).waitFor();
    await page.locator('.identity-photo-reminder').waitFor({state:'hidden'});
    await missing.getByRole('button',{name:'새로고침',exact:true}).click();
    await missing.getByText('미등록 1명',{exact:true}).waitFor();
    assert.equal(await missing.getByText('나중 등록 학생',{exact:true}).count(),0);
    await admin.getByRole('button',{name:'닫기',exact:true}).click();
    await admin.locator('[data-route="student-photos"]').click();
    await admin.locator('.student-photo-album-result').getByText('전체 3명 중 3명',{exact:true}).waitFor();
    assert.equal(await admin.locator('.student-photo-album-card').count(),3);
    await admin.locator('.student-photo-album-card[data-student-id="18002"] img').waitFor();
    await admin.locator('.student-photo-album-filter[data-filter="missing"]').click();
    assert.equal(await admin.locator('.student-photo-album-card:visible').count(),1);
    await admin.locator('.student-photo-album-filter[data-filter="all"]').click();
    await admin.getByLabel('학생 사진 검색',{exact:true}).fill('18002');
    assert.equal(await admin.locator('.student-photo-album-card:visible').count(),1);
    await admin.getByLabel('학생 사진 검색',{exact:true}).fill('');
    await admin.getByRole('button',{name:'신규 가입 학생 사진 확대',exact:true}).click();
    await admin.locator('.identity-photo-admin-image').waitFor();
    await admin.getByRole('button',{name:'닫기',exact:true}).click();
    await admin.evaluate(()=>{teacherAuth.user={role:'teacher',permissions:['*']};render();});
    assert.equal(await admin.locator('.student-photo-album').count(),0);
    assert.equal(await admin.locator('[data-route="student-photos"]').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('Passed: upload now or later at signup, no false completion on deferral, admin missing-photo list and removal after later upload, own-photo view, access isolation and mobile layouts.');
  } finally {await browser.close();previewServer?.kill();}
})().catch(error=>{console.error(error);process.exitCode=1;});
