import {chromium} from 'playwright';
import {mkdtemp,cp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const temp=await mkdtemp(path.join(tmpdir(),'lingo-reading-')), extension=path.join(temp,'extension');
const site='http://127.0.0.1', sentence='The quiet moments are often the ones we remember best.';
const translation='那些安静的时刻，往往最令人难忘。';
const output=process.env.LINGO_QA_OUTPUT;
const requests=[];
let ctx;
try{
  await cp(process.env.LINGO_QA_BUILD||'dist',extension,{recursive:true});
  const manifestPath=path.join(extension,'manifest.json'),manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  const label=manifest.version_name.split('-').at(-1).replace('.','');
  const baseline=label==='dev2';
  manifest.host_permissions.push(site+'/*');await writeFile(manifestPath,JSON.stringify(manifest));
  if(output)await mkdir(output,{recursive:true});
  ctx=await chromium.launchPersistentContext(path.join(temp,'profile'),{channel:'chromium',headless:true,locale:'zh-CN',
    viewport:{width:390,height:520},args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  ctx.setDefaultTimeout(8000);
  await ctx.route(site+'/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:r.request().url().endsWith('nested')?
    '<textarea id="nested">The frist draft.</textarea>':
    '<style>body{margin:18px;font:16px/1.6 system-ui}textarea,iframe{display:block;margin-top:20px}</style><p id="reading">'+sentence+'</p><textarea id="draft">The frist draft.</textarea><textarea id="other">A different draft.</textarea><input type="password"><iframe src="/nested"></iframe>'}));
  await ctx.route('https://api.openai.com/v1/responses',async route=>{
    const request=route.request().postDataJSON();requests.push(JSON.parse(request.input).source_text);
    const text=request.instructions.includes('Translate the source')?translation:JSON.stringify({issues:[{source:'frist',replacement:'first',before:'',after:'',reason:'Spelling.',kind:'spelling'}]});
    const events=[{type:'response.output_text.delta',delta:text},{type:'response.completed',response:{status:'completed'}}];
    await route.fulfill({contentType:'text/event-stream',body:events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')});
  });
  const worker=ctx.serviceWorkers()[0]??await ctx.waitForEvent('serviceworker');
  const base=worker.url().replace(/background\.js$/,'');
  const options=await ctx.newPage();await options.goto(base+'options.html');
  const msg=d=>options.evaluate(d=>chrome.runtime.sendMessage(d),d);
  await msg({type:'completeOnboarding'});
  const config=await msg({type:'config'});
  assert(!(await msg({type:'save',...config.settings,uiLanguage:'zh-CN',storageMode:'session',dataConsent:true,key:'fixture-only'})).error);
  await msg({type:'syncSites'});
  const page=await ctx.newPage();await page.goto(site);
  await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin:site});
  await page.locator('#draft').focus();await page.locator('#lingo-inline-root').waitFor({state:'attached'});
  const selectReading=()=>page.locator('#reading').evaluate(el=>{
    document.activeElement.blur();const range=document.createRange();range.selectNodeContents(el);
    getSelection().removeAllRanges();getSelection().addRange(range);document.dispatchEvent(new KeyboardEvent('keyup',{key:'Shift',bubbles:true}));
  });
  await selectReading();
  const panel=page.locator('#lingo-extension-root'),popupUrl=base+'popup.html';
  await panel.locator('.launcher').click();
  const copy=panel.locator('.translate-actions').getByRole('button',{name:'复制',exact:true});
  await copy.waitFor();
  const geometry=await panel.evaluate(el=>{
    const $=s=>el.shadowRoot.querySelector(s),p=$('.panel').getBoundingClientRect(),body=$('.body');
    const top=s=>Math.round($(s).getBoundingClientRect().top-p.top);
    return {width:innerWidth,height:innerHeight,panelTop:Math.round(p.top),translationTop:top('.translate-text'),
      copyTop:top('.translate-actions button'),copyInView:$('.translate-actions button').getBoundingClientRect().bottom<=body.getBoundingClientRect().bottom,
      sourceExpanded:$('.source').open,scroll:body.scrollTop};
  });
  assert.equal(geometry.scroll,0);assert.deepEqual(requests,[sentence]);
  if(!baseline){
    assert.equal(geometry.sourceExpanded,false);assert(geometry.copyInView);
    assert.equal(await panel.locator('.body > :first-child').getAttribute('class'),'translation');
    assert.equal(await panel.locator('.source-preview').textContent(),sentence);
  }
  if(output){await page.screenshot({path:path.join(output,label+'-narrow.png')});await writeFile(path.join(output,label+'-metrics.json'),JSON.stringify(geometry,null,2));}
  if(!['dev2','dev3'].includes(label)){
    const options=panel.locator('.rewrite-options'), summary=options.locator('summary'), custom=options.locator('.custom input');
    assert.equal(await options.getAttribute('open'),null);
    assert(await custom.isHidden());
    assert.equal(await panel.locator('.writing').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
    await summary.press('Enter');
    await custom.fill('Keep my tone');
    assert(await options.locator('[data-mode=professional]').isVisible());
    if(output)await page.screenshot({path:path.join(output,label+'-expanded.png')});
    await summary.press('Space');
    assert(await custom.isHidden());
    await panel.locator('[data-tool=writing]').click();
    assert.equal(await custom.inputValue(),'Keep my tone');assert(await custom.isVisible());
    await summary.click();assert.deepEqual(requests,[sentence]);
    console.log('PASS rewrite choices start collapsed, expand from either entry, retain drafts, and toggle without requests');
  }
  if(geometry.copyInView){await copy.click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),translation);}
  console.log('PASS narrow window',label,JSON.stringify(geometry));
  if(!baseline){
    await panel.locator('.source summary').press('Enter');
    assert.equal(await panel.locator('.source-editor').inputValue(),sentence);
    assert.deepEqual(requests,[sentence]);
  }
  await panel.locator('[data-action=close]').click();await page.locator('#draft').focus();
  async function openMenu(){
    // The toolbar popup queries the active webpage. Render its extension page in an inactive tab in this harness.
    const opened=ctx.waitForEvent('page');
    await worker.evaluate(url=>chrome.tabs.create({url,active:false}),popupUrl);
    const menu=await opened;await menu.waitForURL(popupUrl);
    await menu.locator('#host').filter({hasText:'127.0.0.1'}).waitFor();
    return menu;
  }
  let menu=await openMenu();
  if(!baseline)await menu.locator('#check-field').waitFor();
  if(output)await menu.locator('body').screenshot({path:path.join(output,label+'-menu.png')});
  assert.equal(requests.length,1);
  if(!baseline){
    async function useEntry(){await menu.locator('#check-field').evaluate(el=>el.click());}
    await useEntry();
    await page.locator('#lingo-inline-root .mark').waitFor();
    assert.deepEqual(requests,[sentence,'The frist draft.']);
    await page.locator('#draft').focus();menu=await openMenu();await menu.locator('#check-field').waitFor();
    await page.locator('#other').focus();await useEntry();await menu.locator('#status.error').waitFor();assert.equal(requests.length,2);await menu.close();
    const nested=page.frameLocator('iframe').locator('#nested');await nested.focus();
    menu=await openMenu();await menu.locator('#check-field').waitFor();await useEntry();
    await page.frameLocator('iframe').locator('#lingo-inline-root .mark').waitFor();assert.equal(requests.length,3);
    await page.locator('input[type=password]').focus();menu=await openMenu();await menu.waitForTimeout(200);
    assert(await menu.locator('#check-field').isHidden());assert.equal(requests.length,3);
    console.log('PASS menu only checks on click; stale field rejected, focused iframe supported, password excluded');
  }
  if(!['dev2','dev3'].includes(label)){
    await menu.close();await page.bringToFront();
    await selectReading();await panel.locator('.launcher').click();await copy.waitFor();
    await panel.locator('.rewrite-options > summary').click();
    await panel.locator('[data-action=close]').click();
    await selectReading();await panel.locator('.launcher').click();await copy.waitFor();
    assert(await panel.locator('.custom input').isHidden());
    await worker.evaluate(()=>chrome.storage.local.set({writingEnabled:false}));
    await panel.locator('.writing').waitFor({state:'hidden'});
    assert.equal(await panel.locator('footer').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
    if(output)await page.screenshot({path:path.join(output,label+'-translation-only.png')});
    console.log('PASS the next translation starts compact, and translation alone has no rewrite row or divider below the tabs');
  }
}finally{await ctx?.close();await rm(temp,{recursive:true,force:true});}
