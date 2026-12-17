// Album preview uses fictional students and synthetic photos in an isolated server.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const {chromium}=require('C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output=path.resolve('.tmp/student-photo-album-qa');fs.mkdirSync(output,{recursive:true});
(async()=>{
  const server=spawn(process.execPath,['scripts/student-photo-album-preview.cjs'],{windowsHide:true,env:{...process.env,PORT:'0',LOCAL_STUDENT_PHOTO_PREVIEW_NAME:'album-qa-'+process.pid},stdio:['ignore','pipe','pipe']});
  let browser;
  try{
    const base=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Preview did not start')),10000);server.once('error',reject);server.stdout.on('data',data=>{const match=/http:\/\/localhost:\d+/.exec(String(data));if(match){clearTimeout(timer);resolve(match[0]);}});});
    browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    const context=await browser.newContext({viewport:{width:1440,height:1050},serviceWorkers:'block'}),page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await context.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
    await page.goto(base+'/_local/admin-preview?route=student-photos');
    await page.getByText('전체 12명 중 12명',{exact:true}).waitFor();
    assert.equal(await page.locator('.student-photo-album-card').count(),12);
    await page.waitForFunction(()=>document.querySelectorAll('.student-photo-album-image').length===8);
    assert.equal(await page.locator('.student-photo-album-metric.registered strong').innerText(),'8명');
    assert.equal(await page.locator('.student-photo-album-metric.missing strong').innerText(),'4명');
    assert.equal(await page.locator('.student-photo-album-image').evaluateAll(images=>images.every(image=>image.src.startsWith('data:image/jpeg;base64,'))),true);
    const details = (id) => page.locator(`[data-student-id="${id}"] .student-photo-album-details`);
    assert.deepEqual(await details('18001').locator('dt, dd').allTextContents(), ['성별', '미입력', '직렬', '경찰직 - 공채(순경)']);
    assert.deepEqual(await details('18004').locator('dd').allTextContents(), ['남', '경찰직 - 공채(순경)']);
    await page.evaluate(() => {
      findStudent('18001').gender = '여';
      findStudent('18004').track = '';
      findStudent('18008').track = '';
      render();
    });
    await details('18001').getByText('여', { exact: true }).waitFor();
    assert.deepEqual(await details('18004').locator('dd').allTextContents(), ['남', '경찰직 - 공채(순경)']);
    assert.deepEqual(await details('18008').locator('dd').allTextContents(), ['미입력', '미입력']);
    await page.screenshot({path:path.join(output,'album-desktop.png'),fullPage:true});
    await page.locator('[data-filter="missing"]').click();assert.equal(await page.locator('.student-photo-album-card:visible').count(),4);
    await page.locator('[data-filter="registered"]').click();assert.equal(await page.locator('.student-photo-album-card:visible').count(),8);
    await page.locator('[data-filter="all"]').click();
    await page.getByLabel('학생 사진 검색',{exact:true}).fill('김도윤');assert.equal(await page.locator('.student-photo-album-card:visible').count(),1);
    await page.getByLabel('학생 사진 검색',{exact:true}).fill('');
    await page.getByLabel('학생 사진 기수',{exact:true}).selectOption('19');assert.equal(await page.locator('.student-photo-album-card:visible').count(),4);
    await page.getByLabel('학생 사진 반',{exact:true}).selectOption('오프라인 B반');assert.equal(await page.locator('.student-photo-album-card:visible').count(),2);
    await page.getByLabel('학생 사진 기수',{exact:true}).selectOption('');await page.getByLabel('학생 사진 반',{exact:true}).selectOption('');
    await page.getByRole('button',{name:'김도윤 사진 확대',exact:true}).click();await page.locator('.identity-photo-admin-image').waitFor();
    await page.getByRole('button',{name:'닫기',exact:true}).click();
    for(const width of [390,768]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Album overflow at '+width);}
    await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(output,'album-mobile.png'),fullPage:true});
    await page.route('**/api/student-identity-photo', async route => {
      if (route.request().postDataJSON()?.action !== 'admin_status') return route.fallback();
      const response = await route.fetch();
      const data = await response.json();
      const staleStudent = data.statuses.find(status => !status.registered);
      await route.fulfill({ response, json: { ...data, statuses: data.statuses.filter(status => status !== staleStudent) } });
    });
    await page.getByRole('button',{name:'새로고침',exact:true}).click();
    await page.getByText('전체 11명 중 11명',{exact:true}).waitFor();
    assert.equal(await page.locator('.student-photo-album-metric.total strong').innerText(),'11명');
    assert.equal(await page.locator('.student-photo-album-metric.registered strong').innerText(),'8명');
    assert.equal(await page.locator('.student-photo-album-metric.missing strong').innerText(),'3명');
    assert.equal(await page.getByText('사진 등록 현황을 불러오지 못했습니다.').count(),0);
    await page.evaluate(()=>{teacherAuth.user={role:'teacher',permissions:['*']};render();});
    assert.equal(await page.locator('.student-photo-album').count(),0);assert.equal(await page.locator('[data-route="student-photos"]').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('Passed: album shows 12 students, 8 private photos and 4 missing states; name/cohort/class/status filters, enlargement, mobile layout, role isolation and photo cleanup.');
  }finally{await browser?.close();server.kill();}
})().catch(error=>{console.error(error);process.exitCode=1;});
