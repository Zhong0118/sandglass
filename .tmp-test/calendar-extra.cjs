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
 seed.tasks=[task('paper','整理实验图表、校对图号并检查全文引用和校对图号并检查全文引用和校对图号并检查全文引用',15,17,16),task('only','提交申请',null,null,16),task('cite','校对引文',16,null,null,'11:00','11:45'),task('report','核对记录',14,null,14),task('late','调研反馈',17,null,15),task('alone','更新日志',21,null,null),...Array.from({length:7},(_,i)=>task('a'+i,'报告材料'+i,16,null,i<2?16:null))];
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
 const title=await rect(bar.locator('.truncate').first()), flag=await rect(bar.locator('.sg-plan-flag'));
 assert(title.x+title.width<=flag.x,'long title overlaps in-range flag');
 const original=await rect(bar);
 await page.locator('[data-date="2026-12-16"] .sg-day-more').click();
 const overlay=await rect(page.locator('[data-day-panel]'));
 const gp=await rect(bar.locator('[data-start-grip]'));
 await page.mouse.move(gp.x+6,gp.y+8);await page.mouse.down();await page.mouse.move(overlay.x+105,gp.y+8,{steps:8});await page.mouse.up();
 assert.equal((await rect(bar)).width,original.width,'did not date-shift behind panel');
 await btn('关闭这天的安排').click();
 await page.clock.setFixedTime(new Date(+date+2000));await page.waitForTimeout(450);
 await bar.click();
 const anchor=btn(/^安排 ·/);await anchor.focus();await page.keyboard.press('Enter');
 const pop=page.getByRole('dialog',{name:'安排日期与时段'});
 await pop.waitFor();await page.keyboard.press('Tab');assert(await pop.evaluate(n=>n.contains(document.activeElement)),'tab stays inside date pop');
 await pop.locator('[data-day="2026-12-16"] button').click();await page.keyboard.press('Escape');
 await pop.waitFor({state:'hidden'});assert(await anchor.evaluate(n=>document.activeElement===n),'escape returns to anchor');
 const field=page.getByLabel('排期日期',{exact:true});assert.equal(await field.inputValue(),'2026-12-15');
 await page.keyboard.press('Enter');await pop.locator('[data-day="2026-12-17"] button').click();await pop.getByText(/选择另一端/).waitFor();
 await page.mouse.click(50,40);assert.equal(await field.inputValue(),'2026-12-15');
 assert.deepEqual(errors,[]);console.log('PASS 3.25 overlay, keyboard, partial range, long title, '+browser.version());
} catch(e) {
 const p=browser.contexts()[0]?.pages()[0];if(p){await p.screenshot({path:'.tmp-test/extra-error'+(webkitRun?'-wk':'')+'.png'});console.error((await p.locator('body').innerText()).slice(0,280))}console.error(e,errors);process.exitCode=1
} finally {await browser.close()}
})();
