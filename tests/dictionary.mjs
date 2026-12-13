import {useVisibleTrigger} from './visible-trigger.mjs';
import {chromium} from 'playwright';
import {mkdtemp,cp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';
const temp=await mkdtemp(path.join(tmpdir(),'lingo-dictionary-')),ext=path.join(temp,'extension'),evidence=path.resolve('../evidence/quiet-accept/dictionary');await mkdir(evidence,{recursive:true});await cp('dist',ext,{recursive:true});
const manifest=JSON.parse(await readFile(path.join(ext,'manifest.json'),'utf8'));manifest.host_permissions.push('http://127.0.0.1/*','http://localhost/*');await writeFile(path.join(ext,'manifest.json'),JSON.stringify(manifest));
const source='Noredge has a plan. Noredge goes home.';
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<style>body{padding:50px;font:18px Arial}textarea,[contenteditable]{display:block;width:600px;min-height:130px;font:24px/36px Arial;margin-bottom:40px;padding:15px;border:1px solid #ccc}</style><textarea id="a">${source}</textarea><textarea id="b"></textarea><div id="rich" contenteditable><b>Noredge</b> has a plan. <i>Noredge</i> goes home.</div>`);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
const item=(source,replacement,kind='spelling',after='')=>({source,replacement,kind,reason:'Fixture suggestion.',before:'',after});
const diagnostics=()=>[item('Noredge','Knowledge','spelling',' has a plan.'),item('has','have','grammar'),item('Noredge','Knowledge','spelling',' goes home.')];
let ctx,worker,settings,output=diagnostics(),held=false,release;const calls=[],checks=[],errors=[];
const pause=ms=>new Promise(r=>setTimeout(r,ms));const until=async fn=>{const deadline=Date.now()+12000;while(!await fn()){if(Date.now()>deadline)throw Error('Dictionary test timed out');await pause(40);}};
const check=name=>{checks.push(name);console.log('PASS',name)};
const message=data=>settings.evaluate(data=>chrome.runtime.sendMessage(data),data),state=()=>message({type:'dictionaryState'});
const mutate=async(action,word)=>{const s=await state(),result=await message({type:'dictionaryAction',action,word,revision:s.revision});assert(!result.error,result.error);return result;};
async function boot(){
 ctx=await chromium.launchPersistentContext(path.join(temp,'profile'),{channel:'chromium',locale:'zh-CN',headless:true,args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`],viewport:{width:1200,height:900}});ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await ctx.route('https://api.openai.com/v1/responses',async route=>{calls.push(route.request().postDataJSON());const text=JSON.stringify({issues:output});if(held)await new Promise(r=>release=r);
  await route.fulfill({contentType:'text/event-stream',body:[{type:'response.output_text.delta',delta:text},{type:'response.completed',response:{status:'completed'}}].map(event=>'data: '+JSON.stringify(event)+'\n\n').join('')}).catch(()=>{});
 });
 worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker');await useVisibleTrigger(worker);settings=await ctx.newPage();await settings.goto(`chrome-extension://${worker.url().split('/')[2]}/options.html#writing`);
}
const addUI=async word=>{await settings.locator('#dictionary-word').fill(word);await settings.getByRole('button',{name:'添加词条',exact:true}).click();await until(async()=>(await state()).words.some(w=>w.toLowerCase()===word.trim().toLowerCase()));await until(async()=>await settings.locator('#dictionary-word').inputValue()==='');};
const marks=async(host,count)=>until(async()=>await host.locator('.mark').count()===count);
const open=async host=>{if(!await host.locator('.popover').isVisible())await host.locator('.trigger').click();if(await host.locator('.detail').isVisible())await host.locator('.back').click();};
const run=async(page,field='a')=>{const host=page.locator('#lingo-inline-root');await page.locator('#'+field).focus();await host.locator('.trigger').waitFor();await open(host);await host.locator('.run').click();await host.locator('.trigger[aria-busy=false]').waitFor();return host;};
const select=async(host,source,kind)=>{await open(host);await host.locator('.issue'+(kind?`[data-kind=${kind}]`:'')).filter({hasText:source}).first().click();};
try{
 await boot();await message({type:'completeOnboarding'});await settings.reload();await settings.locator('#dictionary-form:not([inert])').waitFor();assert.deepEqual((await state()).words,[]);
 await addUI('PrivateUnrelated');await addUI('has');await addUI('Noredge');await addUI('NOREDGE');assert.deepEqual((await state()).words,['PrivateUnrelated','has','Noredge']);
 await settings.locator('#dictionary-search').fill('nOr');assert.equal(await settings.locator('.dictionary-row').count(),1);assert.equal(await settings.locator('.dictionary-row span').textContent(),'Noredge');
 await settings.locator('#dictionary-search').fill('missing');assert.equal(await settings.locator('.dictionary-row').count(),0);await settings.locator('#dictionary-search').fill('');
 await settings.locator('#dictionary-word').fill('<b>unsafe</b>');await settings.getByRole('button',{name:'添加词条',exact:true}).click();await settings.locator('#dictionary-status.error').waitFor();assert.equal(await settings.locator('#dictionary-word').inputValue(),'<b>unsafe</b>');assert.equal((await state()).words.length,3);await settings.locator('#dictionary-word').fill('');await settings.locator('#dictionary-refresh').click();
 assert.equal(calls.length,0);assert(!(await message({type:'config'})).hasKey);check('dictionary add, duplicate matching, search and invalid-input recovery work without credentials or API usage');
 for(const [locale,heading] of [['en','Personal dictionary'],['zh-TW','個人詞典'],['zh-CN','个人词典']]){
  await settings.locator('#ui-language').selectOption(locale);await settings.getByRole('heading',{name:heading,exact:true}).waitFor();assert.equal(await settings.locator('.dictionary-row span').filter({hasText:'Noredge'}).textContent(),'Noredge');
  await settings.setViewportSize({width:390,height:844});await settings.locator('#personal-dictionary').scrollIntoViewIfNeeded();assert(await settings.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await settings.locator('#personal-dictionary').screenshot({path:path.join(evidence,`dictionary-${locale}.png`)});
 }
 await settings.setViewportSize({width:1200,height:900});await settings.locator('#personal-dictionary').scrollIntoViewIfNeeded();await pause(100);await settings.locator('#personal-dictionary').screenshot({path:path.join(evidence,'dictionary-settings.png')});check('dictionary management localizes in three languages and fits narrow layouts without translating saved words');
 await settings.locator('.dictionary-row').filter({hasText:'Noredge'}).getByRole('button').click();await until(async()=>!(await state()).words.includes('Noredge'));assert.equal(calls.length,0);
 const c=await message({type:'config'});assert(!(await message({type:'save',...c.settings,storageMode:'device',dataConsent:true,key:'fixture-dictionary-only-key'})).error);
 const page=await ctx.newPage();await page.goto(origin);let host=await run(page);await marks(host,3);
 const other=await ctx.newPage();await other.goto(origin.replace('127.0.0.1','localhost'));const otherHost=await run(other);await marks(otherHost,3);assert.equal(calls.length,2);
 assert.deepEqual(JSON.parse(calls[0].input).accepted_spellings,['has']);assert(!JSON.stringify(calls[0]).includes('PrivateUnrelated'));check('checks send only words present in the current source, while keeping grammar for a registered word');
 await select(host,'Noredge','spelling');await host.locator('.add-word').waitFor();await page.screenshot({path:path.join(evidence,'dictionary-suggestion.png')});
 const selection=await page.locator('#a').evaluate(e=>({start:e.selectionStart,end:e.selectionEnd}));await host.locator('.add-word').evaluate(e=>e.click());await pause(100);assert(!(await state()).words.includes('Noredge'));
 await host.locator('.add-word').click();await until(async()=>(await state()).words.includes('Noredge'));await marks(host,1);await marks(otherHost,1);assert.equal(await page.locator('#a').inputValue(),source);assert.deepEqual(await page.locator('#a').evaluate(e=>({start:e.selectionStart,end:e.selectionEnd})),selection);assert.equal(calls.length,2);check('a real Add to dictionary click hides repeated spelling marks across websites without changing text, selection or making a request');
 await select(host,'has','grammar');assert(!await host.locator('.add-word').isVisible());await host.locator('.accept').click();assert.equal(await page.locator('#a').inputValue(),source.replace('has','have'));await open(host);await host.locator('.undo').click();await marks(host,1);assert.equal(await page.locator('#a').inputValue(),source);check('grammar retains its correction action; acceptance and undo never resurrect dictionary spelling marks');
 await mutate('delete','Noredge');await marks(host,3);await marks(otherHost,3);
 await page.bringToFront();
 await host.locator('.close').click();
 const spellingMark=await host.locator('.mark').first().boundingBox();
 await page.mouse.click(spellingMark.x+spellingMark.width/2,spellingMark.y-6);
 await host.locator('.popover.compact .add-word').waitFor({timeout:2000});
 await host.locator('.add-word').press('Enter');
 await marks(host,1);await marks(otherHost,1);
 await page.locator('#a:focus').waitFor({timeout:2000});
 assert.equal(await page.locator('#a').inputValue(),source);
 assert.equal(calls.length,2);
 check('keyboard Add to dictionary returns to the original field from the compact card without losing other marks');
 await mutate('delete','Noredge');await marks(host,3);await marks(otherHost,3);await select(host,'Noredge','spelling');await host.locator('.ignore').click();await marks(host,2);
 await mutate('add','Noredge');await marks(host,1);await mutate('delete','Noredge');await marks(host,2);assert.equal(calls.length,2);check('dictionary updates re-filter current diagnostics locally and do not undo Ignore once');
 // A new dictionary entry during an API request filters the response when it arrives.
 held=true;await open(host);await host.locator('.run').click();await until(()=>calls.length===3);const releasePending=release;await addUI('Noredge');assert.equal(await host.locator('.trigger').getAttribute('aria-busy'),'true');assert.equal(calls.length,3);releasePending();held=false;await host.locator('.trigger[aria-busy=false]').waitFor();await marks(host,1);check('editing the dictionary does not abort a running check and late results use the latest dictionary');
 // The same spelling safety applies to simple rich text, preserving markup and native undo.
 host=await run(page,'rich');await marks(host,1);const rich=page.locator('#rich'),before=await rich.innerHTML();await select(host,'has','grammar');await host.locator('.accept').click();assert.equal(await rich.locator('b').textContent(),'Noredge');assert.equal(await rich.locator('i').textContent(),'Noredge');await open(host);await host.locator('.undo').click();assert.equal(await rich.innerHTML(),before);await marks(host,1);check('registered words stay unmarked in rich text while grammar accepts and undoes with formatting intact');
 output=[item('Noredge','Developer','style',' has a plan.'),item('has','have','grammar')];await open(host);await host.locator('.include-style').check();await host.locator('.include-style:not(:disabled)').waitFor();host=await run(page);await marks(host,2);await select(host,'Noredge','style');assert(!await host.locator('.add-word').isVisible());assert.equal(await host.locator('.mark.style').count(),1);check('style suggestions are not suppressed or offered dictionary actions merely because a word is registered');
 output=[item(source,'Knowledge have a plan. Noredge goes home.','spelling')];host=await run(page);await open(host);await host.locator('.issue').click();assert(!await host.locator('.add-word').isVisible());assert.equal(await host.locator('.mark').count(),2);check('mixed repairs cannot be hidden or registered as a single spelling word even if mislabeled by the model');
 await mutate('add','Café');output=[item('Cafe\u0301','Coffee','spelling'),item('has','have','grammar')];await page.locator('#a').fill('Cafe\u0301 has a plan.');host=await run(page);await marks(host,1);assert(JSON.parse(calls.at(-1).input).accepted_spellings.includes('Café'));check('canonically equivalent accented spellings match in real browser text without suppressing grammar');
 await page.locator('#a').fill(source);
 await other.close();output=diagnostics();host=await run(page);await marks(host,1);let count=calls.length;
 await open(host);await host.locator('.auto-check').check();await host.locator('.auto-check:not(:disabled)').waitFor();await host.locator('.close').click();await until(()=>calls.length===count+1);await marks(host,1);count=calls.length;
 await page.locator('#b').focus();await mutate('delete','Noredge');await pause(150);await page.locator('#a').focus();await marks(host,3);await pause(1400);assert.equal(calls.length,count);
 await page.locator('#b').focus();await mutate('add','Noredge');await pause(150);await page.locator('#a').focus();await marks(host,1);await pause(1400);assert.equal(calls.length,count);check('cached results use the latest dictionary on refocus without sending unchanged text again');
 await page.locator('#a').evaluate(e=>e.setSelectionRange(e.value.length,e.value.length));await page.locator('#a').pressSequentially(' Today.');await until(()=>calls.length===count+1);await marks(host,1);assert(!await host.locator('.popover').isVisible());assert.deepEqual(JSON.parse(calls.at(-1).input).accepted_spellings,['has','Noredge']);check('automatic typing checks apply the same dictionary and preserve grammar without opening a popup');
 count=calls.length;
 const rejected=await worker.evaluate(async url=>{const tab=(await chrome.tabs.query({})).find(t=>t.url===url);return(await chrome.scripting.executeScript({target:{tabId:tab.id},func:async()=>{const s=await chrome.runtime.sendMessage({type:'dictionaryState'});return chrome.runtime.sendMessage({type:'dictionaryAction',action:'delete',word:'Noredge',revision:s.revision});}}))[0].result;},origin+'/');assert.match(rejected.error,/设置页/);assert((await state()).words.includes('Noredge'));check('webpage content cannot use the dictionary management delete operation');
 const revision=(await state()).revision;const raced=await Promise.all(['FirstWord','SecondWord'].map(word=>message({type:'dictionaryAction',action:'add',revision,word})));assert.equal(raced.filter(r=>!r.error).length,1);assert.equal(raced.filter(r=>r.error).length,1);assert((await state()).words.includes('Noredge'));check('concurrent dictionary edits reject stale revisions rather than overwriting another window');
 const saved=await state();await worker.evaluate(async()=>{await chrome.storage.local.set({personalDictionary:{version:99,words:['Corrupt']}});await chrome.runtime.sendMessage({type:'dictionaryChanged'});const tabs=await chrome.tabs.query({});await Promise.all(tabs.filter(t=>t.id).map(t=>chrome.tabs.sendMessage(t.id,{type:'dictionaryChanged'}).catch(()=>{})));});
 await settings.locator('#dictionary-status.error').waitFor();await open(host);await host.locator('.run:disabled').waitFor();assert((await message({type:'dictionaryAction',action:'add',revision:0,word:'Overwrite'})).error);assert.equal(calls.length,count);
 await worker.evaluate(async saved=>{await chrome.storage.local.set({personalDictionary:saved});await chrome.runtime.sendMessage({type:'dictionaryChanged'});const tabs=await chrome.tabs.query({});await Promise.all(tabs.filter(t=>t.id).map(t=>chrome.tabs.sendMessage(t.id,{type:'dictionaryChanged'}).catch(()=>{})));},saved);await settings.locator('#dictionary-refresh').click();await host.locator('.run:not(:disabled)').waitFor();await page.close();check('corrupt dictionary data disables mutations/checking without overwriting words or triggering requests; restoring data recovers');
 const stored=await worker.evaluate(()=>chrome.storage.local.get('personalDictionary'));assert(!JSON.stringify(stored).includes(source));assert.equal(calls.length,count);
 await ctx.close();await boot();await settings.locator('#dictionary-form:not([inert])').waitFor();assert.deepEqual(await state(),saved);assert((await message({type:'config'})).hasKey);assert.deepEqual(errors,[]);check('dictionary words persist across browser restart; source text and diagnostic history are never stored');
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({version:manifest.version_name,checks,pageErrors:errors,requests:calls.length,mockedAPI:true,providerClassification:'Spelling/grammar are mocked here; live model classification requires a real-service smoke test.'},null,2));
}finally{release?.();await ctx?.close();await new Promise(r=>server.close(r));await rm(temp,{recursive:true,force:true});}
