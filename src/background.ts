import {FEATURE_KEYS, featureFor, FEATURES_OFF, type Feature} from './features';
import {DICTIONARY_KEY,readDictionary,updateDictionary} from './dictionary';
import { t, setLanguage } from './i18n';
import {readPresets,updatePresets} from './presets';
import {INLINE_DEFAULTS_KEY,INLINE_SITE_PREFIX,readInlineDefaults,readInlineOptions,readTriggerVisibility,resolveInlineOptions,inlineOrigin} from './inline-preferences';
import {buildCheckRequest,parseDiagnostics,type CheckTask} from './diagnostics';
import {prefersSidebar} from './surfaces';
import { buildRequest, readResponses, apiOrigin, type Task } from './core';
import {serviceReady,serviceState,publicServiceConfig,serviceAction,recordConnection,type ServiceProfile} from './services';
import type {ConnectionOutcome} from './connection';
const ready=serviceReady;
async function config(id?:string) {const c=await serviceState(id);setLanguage(c.settings.uiLanguage);return c;}
const publicConfig=publicServiceConfig;
function trusted(sender: chrome.runtime.MessageSender) {
  return sender.id === chrome.runtime.id && ['options.html','popup.html','sidepanel.html'].some(page=>sender.url?.split(/[?#]/)[0]===chrome.runtime.getURL(page));
}
let stateQueue=Promise.resolve<unknown>(undefined),credentialEpoch=0;
function mutateState(action:()=>Promise<unknown>) {
  const operation=stateQueue.catch(()=>{}).then(async()=>{
    await ready;
    return action();
  });
  stateQueue=operation;
  return operation;
}

const siteRuns=new Map<AbortController,string>();
async function broadcast(message:object){
  const tabs=await chrome.tabs.query({});
  await Promise.all(tabs.filter(t=>t.id).map(t=>chrome.tabs.sendMessage(t.id!,message).catch(()=>{})));
}
async function setSitePaused(host:string,paused:boolean,settings:Awaited<ReturnType<typeof config>>['settings']){
  const blockedHosts=new Set(settings.blockedHosts);
  if(paused)blockedHosts.add(host);
  else blockedHosts.delete(host);
  await chrome.storage.local.set({settings:{...settings,blockedHosts:[...blockedHosts]}});
  if(paused)for(const [controller,site] of siteRuns)if(site===host)controller.abort();
  // A frame can have a different hostname from its tab. Filter in the receiving frame.
  await broadcast({type:'siteStatusChanged',host});
}
async function credentialAction(msg:any) {
  let changingService=false;
  const invalidate=()=>{
    changingService=true;
    credentialEpoch++;
    running.forEach(controller=>controller.abort());
  };
  if(msg.type!=='save'&&msg.type!=='createProfile')invalidate();
  const result=await serviceAction(msg,invalidate);
  setLanguage(result.settings.uiLanguage);
  void refreshMenu();
  if(changingService){
    void syncScripts();
    void broadcast({type:'refreshConfig',passive:true});
  }else if(msg.type==='save'){
    // Name and target-language edits do not affect an inline check.
    void broadcast({type:'uiLanguageChanged',uiLanguage:result.settings.uiLanguage});
  }
  return result;
}
let registration = Promise.resolve();
function syncScripts() {
  registration = registration.catch(() => {}).then(async () => {
    const permissions = await chrome.permissions.getAll();
    const local: any = await chrome.storage.local.get('apiOrigins');
    const matches = (permissions.origins || []).filter(x => /^https?:/.test(x) && x !== 'https://api.openai.com/*' && !(local.apiOrigins || []).includes(x));
    const old = await chrome.scripting.getRegisteredContentScripts();
    if (old.some(x => x.id === 'lingo-selection')) await chrome.scripting.unregisterContentScripts({ ids: ['lingo-selection'] });
    if (matches.length) await chrome.scripting.registerContentScripts([{ id: 'lingo-selection', matches, js: ['content.js'], runAt: 'document_idle', allFrames: true, persistAcrossSessions: true }]);
  });
  return registration;
}
chrome.permissions.onAdded.addListener(() => { void syncScripts(); });
chrome.permissions.onRemoved.addListener(() => { running.forEach(controller => controller.abort()); void syncScripts(); });
chrome.runtime.onInstalled.addListener(details => {
  if (details.reason === 'install') void chrome.runtime.openOptionsPage();
  void refreshMenu();
  void syncScripts();
});
chrome.runtime.onStartup.addListener(() => { void syncScripts(); void refreshMenu(); });
let menuQueue = Promise.resolve();
function refreshMenu() { menuQueue = menuQueue.catch(()=>{}).then(async()=>{
  const {features}=await config();
  await chrome.sidePanel.setOptions({enabled:features.translationEnabled||features.writingEnabled});
  await chrome.contextMenus.removeAll();
  if(features.translationEnabled)chrome.contextMenus.create({id:'lingo-open',title:t('用 Lingo 翻译'),contexts:['selection']});
  if(features.writingEnabled)chrome.contextMenus.create({id:'lingo-proofread',title:t('用 Lingo 校对选中文字'),contexts:['selection']});
  if(features.writingEnabled)chrome.contextMenus.create({id:'lingo-check-field',title:t('用 Lingo 检查当前输入框'),contexts:['editable'],documentUrlPatterns:['http://*/*','https://*/*']});
}); return menuQueue; }
void refreshMenu();

// Track requests during preparation as well as during fetch so a switch takes effect immediately.
const featureRuns = new Map<AbortController, Feature>();
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  const changed=FEATURE_KEYS.filter(key=>key in changes);
  if(!changed.length)return;
  for(const [controller,key] of featureRuns)if(changes[key]?.newValue===false)controller.abort();
  void refreshMenu();
  void chrome.tabs.query({}).then(tabs=>Promise.all(tabs.filter(tab=>tab.id).map(tab=>
    chrome.tabs.sendMessage(tab.id!,{type:'featuresChanged',writingChanged:changed.includes('writingEnabled')}).catch(()=>{}))));
});

async function openSelection(tabId: number, frameId = 0, fallback = '') {
  try {
    const {features}=await config();
    if(!features.translationEnabled&&!features.writingEnabled)return {ok:false,error:t(FEATURES_OFF)};
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['content.js'] });
    const result = await chrome.tabs.sendMessage(tabId, { type: 'open', fallback }, { frameId });
    if (!result?.ok) throw new Error(result?.error || '请先选中文字，再打开 Lingo。');
    return { ok: true };
  } catch (e) { return { ok: false, error: e instanceof Error && /请先|暂停|字符/.test(e.message) ? e.message : '此页面无法使用扩展。请在普通网页中选择文字后重试。' }; }
}
// Serialize delivery and cleanup. Removing one selection must never delete a newer one.
let selectionQueue=Promise.resolve<unknown>(undefined);
function queueSelection<T>(action:()=>Promise<T>){
  const next=selectionQueue.catch(()=>{}).then(action);
  selectionQueue=next;return next;
}
async function removeSelection(tabId:number){
  const items=await chrome.storage.session.get(null);
  const keys=Object.keys(items).filter(key=>key.startsWith('panel:')&&(items[key] as any)?.tabId===tabId);
  if(keys.length)await chrome.storage.session.remove(keys);
}
function websiteHost(url?:string){
  try{return url&&/^https?:/.test(url)?new URL(url).hostname:'';}catch{return '';}
}
// Invoke sidePanel.open synchronously in the actual menu gesture, including Chrome PDF viewer.
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if(tab?.id===undefined)return;
  if(info.menuItemId==='lingo-check-field'){
    const tabId=tab.id,frameId=info.frameId||0;
    void chrome.scripting.executeScript({target:{tabId,frameIds:[frameId]},files:['content.js']})
      .then(()=>chrome.tabs.sendMessage(tabId,{type:'checkField'},{frameId})).catch(()=>{});
    return;
  }
  if (!['lingo-open','lingo-proofread'].includes(String(info.menuItemId)) || !info.selectionText?.trim()) return;
  const tabId = tab.id, windowId = tab.windowId;
  const meta={id:crypto.randomUUID(),tabId,created:Date.now()};
  const hosts=[info.frameUrl,info.pageUrl,tab.url].map(websiteHost).filter(Boolean);
  const text=info.selectionText.slice(0,16001);
  void queueSelection(async()=>{
    await stateQueue.catch(()=>{});
    const stored=await chrome.storage.local.get(['settings','activeServiceId']);
    const paused=(stored.settings as {blockedHosts?:string[]})?.blockedHosts||[];
    // A paused selection never enters the sidebar inbox, even from a nested frame.
    const item=hosts.some(host=>paused.includes(host))
      ? {...meta,blocked:true}
      : {...meta,text,serviceId:stored.activeServiceId,mode:info.menuItemId==='lingo-proofread'?'proofread':'translate'};
    await chrome.storage.session.set({['panel:'+windowId]:item});
  }).catch(()=>{});
  void chrome.sidePanel.open({windowId}).catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId=>{void queueSelection(()=>removeSelection(tabId));});
chrome.windows.onRemoved.addListener(id=>{void queueSelection(()=>chrome.storage.session.remove('panel:'+id));});
chrome.commands.onCommand.addListener((command, tab) => {
  if(command!=='open-selection'||tab?.id===undefined)return;
  if(prefersSidebar(tab.url||'')){void chrome.sidePanel.open({windowId:tab.windowId}).catch(()=>{});return;}
  void openSelection(tab.id);
});

// Preset edits never touch credentials, change the active service, or start/abort API requests.
let presetQueue = Promise.resolve<unknown>(undefined);
async function presetSender(sender: chrome.runtime.MessageSender) {
  if (trusted(sender)) return;
  if (!sender.tab?.id || !/^https?:/.test(sender.url || '')) throw new Error('未知操作。');
  const {settings} = await chrome.storage.local.get('settings') as {settings?:{blockedHosts?:string[]}};
  if (settings?.blockedHosts?.includes(new URL(sender.url!).hostname)) throw new Error('此站点已暂停 Lingo，请从扩展菜单重新启用。');
  try {
    await chrome.scripting.executeScript({target:{tabId:sender.tab.id,...(sender.documentId?{documentIds:[sender.documentId]}:{frameIds:[sender.frameId||0]})},func:()=>true});
  } catch {throw new Error('网站授权已失效，请重新授权，或从扩展菜单临时调用。');}
}
let dictionaryQueue=Promise.resolve<unknown>(undefined);
async function dictionaryState(){await ready;return readDictionary((await chrome.storage.local.get(DICTIONARY_KEY))[DICTIONARY_KEY]);}
async function notifyDictionary(){
  await chrome.runtime.sendMessage({type:'dictionaryChanged'}).catch(()=>{});
  const tabs=await chrome.tabs.query({});
  await Promise.all(tabs.filter(tab=>tab.id).map(tab=>chrome.tabs.sendMessage(tab.id!,{type:'dictionaryChanged'}).catch(()=>{})));
}
let inlineQueue=Promise.resolve<unknown>(undefined);
const automaticRuns=new Map<AbortController,{origin:string;includeStyle:boolean}>();
async function effectiveInline(origin:string){
  const key=INLINE_SITE_PREFIX+origin,stored=await chrome.storage.local.get([INLINE_DEFAULTS_KEY,key]);
  return {origin,key,...resolveInlineOptions(readInlineDefaults(stored[INLINE_DEFAULTS_KEY]),stored[key])};
}
async function inlinePreference(sender:chrome.runtime.MessageSender) {
  if(!sender.tab?.id||!/^https?:/.test(sender.url||''))throw new Error('未知操作。');
  return effectiveInline(new URL(sender.url!).origin);
}
async function inlineSettings(){
  const stored=await chrome.storage.local.get(null),defaults=readInlineDefaults(stored[INLINE_DEFAULTS_KEY]);
  const sites=Object.keys(stored).filter(key=>key.startsWith(INLINE_SITE_PREFIX)).map(key=>({origin:inlineOrigin(key.slice(INLINE_SITE_PREFIX.length)),...readInlineOptions(stored[key])})).sort((a,b)=>a.origin.localeCompare(b.origin));
  return {defaults,sites};
}
async function notifyInline(origin?:string,passive=true){
  void chrome.runtime.sendMessage({type:'inlineSettingsChanged'}).catch(()=>{});
  const tabs=await chrome.tabs.query({});
  await Promise.all(tabs.filter(tab=>tab.id).map(tab=>chrome.tabs.sendMessage(tab.id!,{type:'inlineConfigChanged',origin,passive}).catch(()=>{})));
  // Preference changes cancel only automatic requests whose effective options changed.
  for(const [controller,run] of automaticRuns){
    if(origin&&origin!==run.origin)continue;
    const prefs=await effectiveInline(run.origin);
    if(!prefs.autoCheck||prefs.includeStyle!==run.includeStyle)controller.abort();
  }
}
function changeInline(msg:any,origin?:string,passive=true){
  const operation=inlineQueue.catch(()=>{}).then(async()=>{
    const stored=await chrome.storage.local.get(INLINE_DEFAULTS_KEY),old=readInlineDefaults(stored[INLINE_DEFAULTS_KEY]);
    if(passive&&msg.revision!==old.revision)throw new Error('检查设置已在其他窗口更新，请重新载入后再保存。');
    if(old.revision>=Number.MAX_SAFE_INTEGER)throw new Error('自动检查设置无法读取，未覆盖原有数据。');
    const next={...old,revision:old.revision+1};
    if(msg.action==='defaults')Object.assign(next,readInlineOptions(msg),{triggerVisibility:readTriggerVisibility(msg.triggerVisibility===undefined?old.triggerVisibility:msg.triggerVisibility)});
    else if(msg.action==='site'){
      origin=inlineOrigin(origin);const options=readInlineOptions(msg);
      await chrome.storage.local.set({[INLINE_SITE_PREFIX+origin]:options});
    }else if(msg.action==='resetSite'){
      origin=inlineOrigin(origin);await chrome.storage.local.remove(INLINE_SITE_PREFIX+origin);
    }else throw new Error('未知操作。');
    await chrome.storage.local.set({[INLINE_DEFAULTS_KEY]:next});
    await notifyInline(origin,passive);
    return passive?inlineSettings():effectiveInline(origin!);
  });inlineQueue=operation;return operation;
}
async function presetState() { await ready; return readPresets((await chrome.storage.local.get('rewritePresets')).rewritePresets); }
async function notifyPresets() {
  await chrome.runtime.sendMessage({type:'presetsChanged'}).catch(()=>{});
  const tabs=await chrome.tabs.query({});
  await Promise.all(tabs.filter(t=>t.id).map(t=>chrome.tabs.sendMessage(t.id!,{type:'presetsChanged'}).catch(()=>{})));
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  (async () => {
    if (msg.type === 'config') return publicConfig();
    if(['inlineConfig','setInlineConfig','resetInlineConfig'].includes(msg.type)) {
      await ready;await presetSender(sender);await inlineQueue.catch(()=>{});const old=await inlinePreference(sender);
      if(msg.type==='inlineConfig')return old;
      return changeInline({...msg,action:msg.type==='resetInlineConfig'?'resetSite':'site'},old.origin,false);
    }
    if(msg.type==='dictionaryState'||msg.type==='dictionaryAction'){
      await ready;await presetSender(sender);
      if(msg.type==='dictionaryState'){await dictionaryQueue.catch(()=>{});return dictionaryState();}
      if(msg.action!=='add'&&sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('options.html'))throw new Error('此操作只能从扩展设置页执行。');
      const operation=dictionaryQueue.catch(()=>{}).then(async()=>{
        const old=await dictionaryState(),next=updateDictionary(old,msg);
        if(next!==old){await chrome.storage.local.set({[DICTIONARY_KEY]:next});void notifyDictionary();}
        return next;
      });dictionaryQueue=operation;return operation;
    }
    if (msg.type === 'presetState' || msg.type === 'presetAction') {
      await ready; await presetSender(sender);
      if (msg.type === 'presetState') return presetState();
      const operation=presetQueue.catch(()=>{}).then(async()=>{
        const next=updatePresets(await presetState(),msg,crypto.randomUUID());
        await chrome.storage.local.set({rewritePresets:next});void notifyPresets();return next;
      });
      presetQueue=operation;return operation;
    }
    if (msg.type === 'options') {
      if(msg.section==='presets'||msg.section==='connection'||msg.section==='writing'){
        const fragment='#'+msg.section;
        const url=chrome.runtime.getURL('options.html');
        const tabs=await chrome.tabs.query({}),existing=tabs.find(t=>t.id&&t.url?.split(/[?#]/)[0]===url);
        if(existing?.id){
          const response=await chrome.runtime.sendMessage({type:'navigateSettings',section:msg.section,tabId:existing.id}).catch(()=>undefined);
          if(response?.openSeparate || response?.tabId!==existing.id){
            await chrome.tabs.create({url:url+fragment});return {ok:true};
          }
          await chrome.tabs.update(existing.id,{active:true});await chrome.windows.update(existing.windowId,{focused:true});
        }else await chrome.tabs.create({url:url+fragment});
      }else await chrome.runtime.openOptionsPage();
      return { ok: true };
    }
    if (!trusted(sender)) throw new Error('此操作只能从扩展设置页执行。');
    if(msg.type==='inlineSettings'){await inlineQueue.catch(()=>{});return inlineSettings();}
    if(msg.type==='inlineSettingsAction'){if(sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('options.html'))throw new Error('此操作只能从扩展设置页执行。');return changeInline(msg,msg.action==='defaults'?undefined:inlineOrigin(msg.origin));}
    if(msg.type === 'serviceConfig')return publicConfig(msg.profileId);
    // Guide navigation changes metadata only; do not abort requests or refresh credentials.
    if(['onboardingProgress','completeOnboarding','restartOnboarding','dismissOnboarding','writingIntroProgress','dismissWritingIntro'].includes(msg.type)){
      return mutateState(()=>serviceAction(msg));
    }
    if(msg.type==='setUiLanguage')return mutateState(async()=>{
      const result=await serviceAction(msg);
      setLanguage(result.settings.uiLanguage);
      void refreshMenu();
      await broadcast({type:'uiLanguageChanged',uiLanguage:result.settings.uiLanguage});
      return result;
    });
    if (['save','unlock','lock','deleteKey','createProfile','deleteProfile','activateProfile'].includes(msg.type)) return mutateState(() => credentialAction(msg));
    if (msg.type === 'panelSelection') {
      const windowId = msg.windowId; if (!Number.isInteger(windowId) || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('sidepanel.html')) throw new Error('未知操作。');
      return queueSelection(async()=>{
        const key='panel:'+windowId,items=await chrome.storage.session.get(key);
        const item=items[key] as any;
        if(!item)return {};
        await chrome.storage.session.remove(key);
        if(Date.now()-item.created>300000)return {};
        return item;
      });
    }
    if (msg.type === 'syncSites') { await syncScripts(); return { ok: true }; }
    if (msg.type === 'unblock') return mutateState(async () => {
      const c=await config();
      if(c.settings.blockedHosts.includes(msg.host))await setSitePaused(msg.host,false,c.settings);
      return { ok: true };
    });
    if (msg.type === 'toggleSite') return mutateState(async () => {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0]; if (!tab?.url || !/^https?:/.test(tab.url)) throw new Error('请打开普通网页。');
      const host = new URL(tab.url).hostname; const c = await config();
      await setSitePaused(host,!c.settings.blockedHosts.includes(host),c.settings);
      return publicConfig();
    });
    if (msg.type === 'openActive') {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('找不到当前标签页。');
      return openSelection(tab.id);
    }
    throw new Error('未知操作。');
  })().then(reply).catch(e => reply({ error: t(e.message || '操作失败，请重试。') }));
  return true;
});

const running = new Set<AbortController>();
chrome.runtime.onConnect.addListener(port => {
  if (!['lingo-task','lingo-check'].includes(port.name) || port.sender?.id !== chrome.runtime.id) { port.disconnect(); return; }
  const sender = port.sender;
  if (!trusted(sender) && (!sender.tab || !/^https?:/.test(sender.url || ''))) { port.disconnect(); return; }
  let controller: AbortController | null = null;
  let closed = false;
  const send = (event: object) => { if (!closed) try { port.postMessage(event); } catch {} };
  port.onDisconnect.addListener(() => { closed = true; controller?.abort(); });
  port.onMessage.addListener(async (msg) => {
    if (msg.type === 'cancel') { controller?.abort(); return; }
    if (msg.type !== 'run' || controller) return;
    const checking=port.name==='lingo-check';
    const task = msg.task as Task & CheckTask;
    controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let attempted:ServiceProfile|undefined;
    let httpStatus=0, epoch=-1;
    const observe=async(outcome:ConnectionOutcome)=>{
      const profile=attempted;
      if(!profile)return;
      // Serialize with credential changes so a late reply cannot verify a replacement Key.
      const write=stateQueue.catch(()=>{}).then(async()=>{
        if(epoch===credentialEpoch)await recordConnection(profile,outcome);
      });
      stateQueue=write;
      await write.catch(()=>{});
    };
    try {
      await stateQueue.catch(() => {});
      epoch = credentialEpoch;
      if(!trusted(sender))siteRuns.set(controller,new URL(sender.url!).hostname);
      if(msg.profileId && sender.url?.split(/[?#]/)[0]!==chrome.runtime.getURL('options.html'))throw new Error('此操作只能从扩展设置页执行。');
      const connectionTest = msg.profileId && !checking && task?.mode==='translate' && task.text==='A little clearer, a little better.';
      const feature=checking?'writingEnabled':featureFor(task?.mode);
      if(!connectionTest)featureRuns.set(controller,feature);
      const c = await config(msg.profileId);
      if(!connectionTest&&!c.features[feature])throw new Error('此功能已关闭，可在设置中开启。');
      if (epoch !== credentialEpoch || closed) throw new Error('设置已变化，请重新操作。');
      if (!c.dataConsent) throw new Error('请先在设置中确认将选中文字发送给所选服务的说明并保存。');
      if (c.deviceError) throw new Error('本机凭据无法读取，请重新填写 API Key 并保存。');
      if (!c.apiKey && c.vault) throw new Error('Key 已锁定，请在设置中输入本机解锁密码。');
      if (!c.apiKey) throw new Error('请先打开设置，填写你的 API Key。');
      if (!trusted(sender) && sender.tab && c.settings.blockedHosts.includes(new URL(sender.url!).hostname)) throw new Error('此站点已暂停 Lingo，请从扩展菜单重新启用。');
      if(checking&&msg.automatic===true){
        await inlineQueue.catch(()=>{});const prefs=await inlinePreference(sender);
        if(!prefs.autoCheck)throw new Error('此网站的自动检查已关闭。');
        if(prefs.includeStyle!==task.includeStyle)throw new Error('检查选项已变化，请重新检查。');
        automaticRuns.set(controller,{origin:prefs.origin,includeStyle:task.includeStyle});
      }
      if(checking)await dictionaryQueue.catch(()=>{});
      const request = checking?buildCheckRequest(task,c.settings.model,(await dictionaryState()).words):buildRequest(task, c.settings.model);
      if (!trusted(sender)) {
        try {
          await chrome.scripting.executeScript({
            target: {tabId: sender.tab!.id!, ...(sender.documentId ? {documentIds:[sender.documentId]} : {frameIds:[sender.frameId || 0]})},
            func: () => true
          });
        } catch { throw new Error('网站授权已失效，请重新授权，或从扩展菜单临时调用。'); }
      }
      if (epoch !== credentialEpoch || closed || controller.signal.aborted) throw new Error('设置已变化，请重新操作。');
      if (running.size >= 4) throw new Error('已有多个请求进行中，请完成或取消后重试。');
      running.add(controller);
      const resetIdle = () => { clearTimeout(idle); idle = setTimeout(() => { timedOut = true; controller?.abort(); }, 25000); };
      resetIdle();
      timeout = setTimeout(() => { timedOut = true; controller?.abort(); }, connectionTest?30000:120000);
      if (!await chrome.permissions.contains({origins:[apiOrigin(c.settings.baseUrl)]})) throw new Error('API 服务授权已失效，请在设置中重新授权。');
      if (c.credentialBaseUrl !== c.settings.baseUrl) throw new Error('凭据与服务地址不匹配，请重新保存 Key。');
      if(checking&&msg.automatic===true){const prefs=await inlinePreference(sender);if(!prefs.autoCheck||prefs.includeStyle!==task.includeStyle||controller.signal.aborted)throw new Error('检查选项已变化，请重新检查。');}
      attempted=c.profile;
      const res = await fetch(c.settings.baseUrl + '/responses', {
        redirect:'error', credentials:'omit', referrerPolicy:'no-referrer',
        method: 'POST', headers: { 'Authorization': `Bearer ${c.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(request), signal: controller.signal
      });
      let raw='';
      httpStatus=res.status;
      await readResponses(res, text => {if(checking)raw+=text;else send({type:'delta', id:task.id, text});}, resetIdle);
      await observe('verified');
      if(checking)send({type:'checked',id:task.id,...parseDiagnostics(raw,task.text,task.includeStyle)});
      else send({ type: 'done', id: task.id });
    } catch (e) {
      if(!closed && (!controller.signal.aborted || timedOut) && (httpStatus<200 || httpStatus>=300 || msg.profileId)) {
        await observe(httpStatus===401?'rejected':'failed');
      }
      send({ type: 'error', id: task?.id, error: t(timedOut ? '请求超时，请稍后重试。' : controller.signal.aborted ? '已停止生成。' : e instanceof TypeError ? '网络连接失败，请检查网络后重试。' : (e as Error).message || '请求失败，请重试。') });
    } finally { clearTimeout(timeout); clearTimeout(idle); if (controller) {featureRuns.delete(controller);running.delete(controller);automaticRuns.delete(controller);siteRuns.delete(controller);} }
  });
});
