import assert from 'node:assert/strict';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright';
import {useVisibleTrigger} from './visible-trigger.mjs';

const dir = await mkdtemp(path.join(tmpdir(), 'lingo-local-check-'));
const extension = path.join(dir, 'extension');
const origin = 'http://127.0.0.1';
const live = process.argv.includes('--translate');
const site = live ? 'https://translate.google.com' : origin;
const filler = Array.from({length: 16}, (_, i) => `The team recorded sample ${i + 1} at the station. `).join('');
const draft = 'The frist page is ready. ' + filler + 'The middle sample is green. The next page is neat. ' + filler + 'The lasst page is ready.';
const corrections = [['frist','first'],['lasst','last'],['bluu','blue'],['bluishh','bluish']];
const calls = [];
let context, hold, release, fail = false;

try {
  await cp('dist', extension, {recursive:true});
  const manifestPath = path.join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.host_permissions.push(site+'/*');
  await writeFile(manifestPath, JSON.stringify(manifest));
  context = await chromium.launchPersistentContext(path.join(dir,'profile'), {
    channel:'chromium', headless:true, locale:'en-US', viewport:{width:1280,height:900},
    args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]
  });
  await context.route('https://api.openai.com/v1/responses', async route => {
    const text = JSON.parse(route.request().postDataJSON().input).source_text;
    calls.push(text);
    const gate = hold;
    hold = undefined;
    if (gate) await gate;
    const issues = corrections.filter(([word])=>text.includes(word)).map(([source,replacement])=>({
      source,replacement,before:'',after:'',reason:'Spelling.',kind:'spelling'
    }));
    const output = fail ? 'invalid' : JSON.stringify({issues});
    const events = [{type:'response.output_text.delta',delta:output},{type:'response.completed',response:{status:'completed'}}];
    await route.fulfill({contentType:'text/event-stream', body:events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')}).catch(()=>{});
  });
  if (!live) await context.route(origin+'/**', route=>route.fulfill({
    contentType:'text/html; charset=utf-8',
    body:'<style>textarea,[contenteditable]{display:block;margin:32px;width:880px;height:290px;font:17px/24px Arial;overflow:auto}</style><textarea></textarea><div contenteditable="true"><b>Rich </b><span></span></div>'
  }));
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await useVisibleTrigger(worker);
  const options = await context.newPage();
  await options.goto(new URL('options.html', worker.url()).href);
  const message = data=>options.evaluate(data=>chrome.runtime.sendMessage(data),data);
  await message({type:'completeOnboarding'});
  const config = await message({type:'config'});
  const saved = await message({type:'save',...config.settings,uiLanguage:'en',storageMode:'session',dataConsent:true,key:'fixture-only'});
  assert.ok(!saved.error);
  const page = await context.newPage();
  await page.goto(live ? site+'/?sl=en&tl=es&op=translate' : origin);
  const field = page.locator('textarea:visible').first();
  const host = page.locator('#lingo-inline-root');
  const rows = host.locator('.issue');
  const open = async()=>{if(!await host.locator('.popover').isVisible())await host.locator('.trigger').click()};
  const waitCall = async n=>{
    const expires=Date.now()+18000;
    while(calls.length<n && Date.now()<expires) await new Promise(r=>setTimeout(r,40));
    assert.equal(calls.length,n);
  };
  const done = async n=>{await waitCall(n);await host.locator('.trigger[aria-busy=false]').waitFor({state:'attached'});};
  const edit = async (from,to)=>{
    await field.focus();
    await field.evaluate((el,word)=>{const at=el.value.indexOf(word);if(at<0)throw Error('Missing word');el.setSelectionRange(at,at+word.length);},from);
    await page.keyboard.insertText(to);
  };
  await field.fill(draft);await open();
  await host.locator('.auto-check').check();
  await host.locator('.auto-check:enabled').waitFor();
  await host.locator('.close').click();
  await done(1);
  assert.equal(calls[0],draft);assert.equal(await rows.count(),2);
  const originalIds=await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.id));
  const initialMark=await host.locator('.mark').first().elementHandle();
  const stableRows=await rows.elementHandles();
  hold=new Promise(resolve=>{release=resolve});
  await edit('green','bluu');
  await waitCall(2);
  assert.ok(calls[1].includes('bluu') && !calls[1].includes('frist') && !calls[1].includes('lasst'));
  assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),originalIds);
  if(!live) assert.ok(await initialMark.evaluate(el=>el.isConnected));
  for(const row of stableRows)assert.ok(await row.evaluate(el=>el.isConnected));
  release();await done(2);
  assert.equal(await rows.count(),3);
  const middle=rows.filter({hasText:'bluu'});
  const first=rows.filter({hasText:'frist'});
  const last=rows.filter({hasText:'lasst'});
  assert.equal(await first.getAttribute('data-id'),originalIds[0]);assert.equal(await last.getAttribute('data-id'),originalIds[1]);
  await open();await middle.click();
  for(const row of stableRows)assert.ok(await row.evaluate(el=>el.isConnected));
  await host.locator('.accept').click();
  for(const row of stableRows)assert.ok(await row.evaluate(el=>el.isConnected));
  console.log('PASS unaffected review buttons survive pending edits, accepting another row and opening details');
  assert.equal(await field.inputValue(),draft.replace('green','blue'));
  await last.click();await host.locator('.accept').click();
  assert.equal(await field.inputValue(),draft.replace('green','blue').replace('lasst','last'));
  await host.locator('.undo').click();
  assert.equal(await field.inputValue(),draft.replace('green','blue'));
  await host.locator('.close').click();
  console.log('PASS',live?'Google Translate':'Textarea','full / partial characters',calls[0].length,calls[1].length,'stable IDs, sequential accept and native undo');
  if(!live){
    await open();await first.click();await host.locator('.ignore').click();await host.locator('.close').click();
    hold=new Promise(resolve=>{release=resolve});
    await edit('blue','bluu');await waitCall(3);
    await edit('bluu','bluishh');release();await done(4);
    assert.equal(await first.count(),0);assert.equal(await middle.count(),0);
    assert.equal(await rows.filter({hasText:'bluishh'}).count(),1);
    fail=true;await edit('bluishh','orange');await done(5);
    assert.equal(await last.getAttribute('data-id'),originalIds[1]);assert.equal(await rows.count(),1);
    fail=false;await open();await host.locator('.run').click();await done(6);
    assert.equal(calls[5],await field.inputValue());
    await edit('orange','red\nSecond paragraph');await done(7);
    assert.equal(calls[6],await field.inputValue());
    console.log('PASS ignored suggestions, stale response, failure continuity, manual retry and paragraph fallback');
    const rich=page.locator('[contenteditable]');
    await rich.locator('span').evaluate((el,s)=>{el.textContent=s},draft);
    await rich.focus();await done(8);
    const richText=await rich.textContent();assert.equal(calls[7],richText);
    await rich.evaluate(el=>{
      const node=el.querySelector('span').firstChild, at=node.textContent.indexOf('green');
      const range=new Range();range.setStart(node,at);range.setEnd(node,at+5);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    await page.keyboard.insertText('bluu');await done(9);
    assert.ok(calls[8].length<calls[7].length);assert.equal(await rows.count(),3);
    await open();await middle.click();await host.locator('.accept').click();
    assert.equal(await rich.textContent(),richText.replace('green','blue'));
    await host.locator('.undo').click();assert.equal(await rich.textContent(),richText.replace('green','bluu'));
    assert.equal(await rich.locator('b').textContent(),'Rich ');
    await host.locator('.close').click();
    await rich.locator('span').evaluate(el=>{const em=document.createElement('em');em.textContent=el.textContent;el.replaceChildren(em)});
    await rich.press('End');await page.keyboard.insertText('!');
    await done(10);assert.equal(calls[9],await rich.textContent());
    console.log('PASS rich text partial check, formatting, undo and structural fallback',calls[7].length,calls[8].length);
    // Some editors consume a trusted paste and perform a native replacement themselves.
    await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
    await rich.evaluate(el=>{
      el.addEventListener('paste',event=>{
        event.preventDefault();
        document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));
      },{once:true});
      const node=el.querySelector('em').firstChild, at=node.textContent.indexOf('bluu');
      const range=new Range();range.setStart(node,at);range.setEnd(node,at+4);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    await page.evaluate(()=>navigator.clipboard.writeText('bluishh'));
    const keptId=await first.getAttribute('data-id');
    await page.keyboard.press('ControlOrMeta+v');await done(11);
    assert.ok(calls[10].includes('bluishh') && !calls[10].includes('frist'));
    assert.equal(await first.getAttribute('data-id'),keptId);
    console.log('PASS editor-handled native paste retains distant suggestions and checks the local splice');
    await rich.evaluate(el=>{
      const node=el.querySelector('em').firstChild, at=node.textContent.indexOf('bluishh');
      const range=new Range();range.setStart(node,at);range.setEnd(node,at+7);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    hold=new Promise(resolve=>{release=resolve});await page.keyboard.insertText('bluu');await waitCall(12);
    await open();await first.click();await host.locator('.accept').click();release();
    await done(13);
    assert.ok(calls[12].includes('bluu') && !calls[12].includes('The first page'));
    assert.match(await rich.textContent(),/The first page/);
    assert.equal(await first.count(),0);assert.equal(await rows.filter({hasText:'bluu'}).count(),1);
    console.log('PASS accepting a retained suggestion during a pending request preserves the outstanding edit');
  }
} finally {
  release?.();
  await context?.close();
  await rm(dir,{recursive:true,force:true});
}
