const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,webkit}=require(process.env.PW_LIB || 'playwright-core');
const {createSeedSnapshot}=require('./seed.cjs');
const webkitRun=process.argv.includes('wk');
(async()=>{
const browser=await (webkitRun?webkit:chromium).launch(process.env.PW_BIN ? {executablePath:process.env.PW_BIN} : {channel:'msedge'});
const errors=[];
try {
 const page=await browser.newPage({viewport:{width:980,height:640},reducedMotion:'reduce',locale:'zh-CN'});
 page.setDefaultTimeout(4500);
 const date=new Date(2026,11,16,10,10);
 const seed=createSeedSnapshot(date);
 seed.settings={...seed.settings,themeMode:'dark',motion:'reduce',onboarded:true,homeMode:'active',notificationsEnabled:false};
 const p={...seed.projects[0],title:'学术论文',status:'active',deadline:'2026-12-21'};
 const phase={...p.milestones[0],title:'实验验证',startDate:'2026-12-14',date:'2026-12-18',done:false};p.milestones=[phase];p.deliverables=[{...p.deliverables[0],id:'sample',title:'实验数据包',milestoneId:phase.id,status:'review',targetDate:'2026-12-16'}];
 seed.projects=[p];
 const task=(id,title,d,end,due,start=null,until=null)=>({...seed.tasks[0],title,id,projectId:p.id,milestoneId:phase.id,deliverableId:null,boardStatus:'todo',done:false,completedAt:null,isFocus:false,waitingFor:null,recurrence:'none',personalTodoLane:null,scheduledDate:d?'2026-12-'+d:null,scheduledEndDate:end?'2026-12-'+end:null,dueDate:due?'2026-12-'+due:null,scheduledStart:start,scheduledEnd:until});
 seed.tasks=[task('paper','整理实验图表',15,17,18),task('only','提交申请',null,null,16),task('cite','校对引文',16,null,null,'11:00','11:45'),task('report','核对记录',14,null,14),task('late','调研反馈',17,null,15),task('alone','更新日志',21,null,null),...Array.from({length:7},(_,i)=>task('a'+i,'报告材料'+i,16,null,i<2?16:null))];
 await page.clock.setFixedTime(date);
 await page.addInitScript(s=>localStorage.setItem('sandglass.snapshot.v3',JSON.stringify(s)),seed);
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());if(u.hostname!=='calendar.test')return r.abort();
  const f=path.resolve('dist',u.pathname.slice(1)||'index.html');return f.startsWith(path.resolve('dist')+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404})
 });
 page.on('pageerror',err=>errors.push(err.message));
 await page.goto('https://calendar.test/');
 const btn=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first();
 const shot=async name=>page.screenshot({path:'.tmp-test/'+name+(webkitRun?'-wk':'')+'.png'});
 const item=id=>page.locator('[id="calendar-task-'+id+'"]');
 await btn(/^甘特时间轴/).click();
 await btn('月').click();
 await item('paper').waitFor();
 assert.equal(await page.locator('[data-date="2026-12-16"] .sg-day-line').count(),3);
 const rect=async loc=>{const r=await loc.boundingBox();assert(r);return r};
 const testGrip=async id=>{
  const x=item(id), t=x.locator('.truncate').first();await x.scrollIntoViewIfNeeded();
  await page.mouse.move(5,5);
  const before=await rect(t);await x.hover();const after=await rect(t);const grip=await rect(x.locator('[data-start-grip]'));
  assert(Math.abs(after.x-before.x)<1&&after.x>=grip.x+grip.width-.5,'hover letters');
 };
 await testGrip('alone');await testGrip('paper');await shot('month');
 const bar=item('paper'),grip=bar.locator('[data-end-grip]');
 const a=await rect(grip),b=await rect(page.locator('[data-date="2026-12-19"]'));
 await page.mouse.move(a.x+6,a.y+7);await page.mouse.down();await page.mouse.move(b.x+30,a.y+7,{steps:10});
 await page.locator('[data-plan-band][data-preview=true]').waitFor();
 assert((await rect(bar)).width>b.width*4.6,'continuous preview');await shot('drag');
 await page.mouse.up();
 await bar.getByLabel(/晚于截止/).waitFor();
 await bar.focus();await page.keyboard.press('Space');await page.keyboard.press('End');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Enter');
 await bar.getByLabel('2026-12-18 截止').waitFor();assert.equal(await bar.getByLabel(/晚于截止/).count(),0);
 await page.locator('[data-date="2026-12-16"] .sg-day-more').click();
 const panel=page.getByRole('complementary');await panel.getByText(/当天安排/).first().waitFor();
 await panel.getByText(/实验验证/).first().waitFor();await panel.getByText('看这天的复盘').waitFor();await shot('panel');
 await btn('关闭这天的安排').click();await btn('周').click();
 await item('cite').getByText('11:00',{exact:true}).waitFor();
 const before=await rect(page.locator('.sg-week-top'));
 await shot('week');await btn('下一周').click();assert.equal((await rect(page.locator('.sg-week-top'))).height,before.height);
 await btn('上一周').click();await item('paper').click();
 await btn(/^安排 ·/).click();
 const pop=page.getByRole('dialog',{name:'安排日期与时段'});
 await pop.getByText('跨日').waitFor();
 await page.waitForTimeout(240);await shot('schedule');
 const pr=await rect(pop);assert(pr.x>=0&&pr.y>=0&&pr.x+pr.width<=980&&pr.y+pr.height<=640,'portal fits');
 await pop.getByText('指定时段').click();await pop.getByLabel('开始时间').fill('1115');await pop.getByLabel('结束时间').fill('1200');
 await page.keyboard.press(process.platform==='darwin'?'Meta+Enter':'Control+Enter');
 await page.getByRole('dialog',{name:'编辑任务'}).waitFor({state:'hidden'});
 await item('paper').waitFor();assert.match(await item('paper').getAttribute('aria-label'),/11:15–12:00/);
 await page.setViewportSize({width:1440,height:900});await btn('月').click();assert.equal(await page.locator('[data-date="2026-12-16"] .sg-day-line').count(),4);
 assert.deepEqual(errors,[]);console.log('PASS 3.25 calendar interactions, '+process.platform+' '+browser.version());
} catch(e) {
 const p=browser.contexts()[0]?.pages()[0];if(p){await p.screenshot({path:'.tmp-test/error'+(webkitRun?'-wk':'')+'.png'});console.error((await p.locator('body').innerText()).slice(0,280))}console.error(e,errors);process.exitCode=1
} finally {await browser.close()}
})();
