import { settingsNavigation } from './settings-navigation';
import { icon } from './icons';
import {movable} from './movable';
import {FEATURE_KEYS, readFeatures} from './features';
import './ui.css';
import './stationery.css';
import './setup.css';
import {createWritingSettings} from './writing-settings';
import {createWritingGuide} from './writing-guide';
import {connectionKey,connectionStates,type ConnectionState} from './connection';
import { localize, resolveLanguage, setLanguage, t } from './i18n';
import { LANGUAGES, DEFAULTS, normalizeBaseUrl, apiOrigin, validKey } from './core';
document.querySelector('.version')!.textContent = chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version;
localize(document);
const base = document.getElementById('base-url') as HTMLInputElement;
const ui = document.getElementById('ui-language') as HTMLSelectElement;
let savedMode='',savedConsent=false;
let savedBase = '', savedModel = '', allGranted = false, profileId = '', activeProfileId = '';
const profileSelect = document.getElementById('profile') as HTMLSelectElement;
const profileName = document.getElementById('profile-name') as HTMLInputElement;
function destination() {
  for(const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="privacy.html"]')){
    link.setAttribute('href','privacy.html#'+resolveLanguage(ui.value));
  }
  try { document.getElementById('destination')!.textContent = t('数据传送到：') + normalizeBaseUrl(base.value) + '/responses'; } catch { document.getElementById('destination')!.textContent = t('请检查 Base URL。'); } }
base.addEventListener('input', () => { destination(); if (base.value.replace(/\/$/,'') !== savedBase) { document.getElementById('data-consent')!.removeAttribute('checked'); (document.getElementById('data-consent') as HTMLInputElement).checked = false; } });
ui.addEventListener('change', () => {setLanguage(ui.value);destination();void message({type:'setUiLanguage',uiLanguage:ui.value}).catch(e=>status(onboarding?'setup-status':'save-status',e.message,true));});
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
async function loadFeatures() {
  const values=readFeatures(await chrome.storage.local.get([...FEATURE_KEYS]));
  for(const key of FEATURE_KEYS) {
    const input=$<HTMLInputElement>(key);
    input.checked=values[key];
    input.disabled=false;
  }
}
for(const key of FEATURE_KEYS) {
  const input=$<HTMLInputElement>(key);
  input.addEventListener('change',async()=>{
    try { await chrome.storage.local.set({[key]:input.checked}); $('feature-error').textContent=''; }
    catch { await loadFeatures(); $('feature-error').textContent='保存失败，请重试。'; }
  });
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  if(FEATURE_KEYS.some(key=>key in changes))void loadFeatures();
  if(changes.settings){
    const {oldValue,newValue}=changes.settings as {oldValue?:{blockedHosts?:string[]},newValue?:{blockedHosts?:string[]}};
    if(JSON.stringify(oldValue?.blockedHosts)!==JSON.stringify(newValue?.blockedHosts))drawBlocked(newValue?.blockedHosts||[]);
  }
});
for (const [id, glyph] of [['translationEnabled','language'],['writingEnabled','nib']] as const) {
  $(id).closest('label')?.prepend(icon(glyph));
}
void loadFeatures();
const key = $<HTMLInputElement>('api-key'), model = $<HTMLInputElement>('model'), language = $<HTMLSelectElement>('language'), storageMode = $<HTMLSelectElement>('storage-mode');
let selectedLanguages = [...DEFAULTS.languages], savedForm = '', loaded = false;
const writingSettings=createWritingSettings();
const navigation=settingsNavigation(chooseTab);

// The small example on the letter is a local preview, separate from every settings form.
const exampleTitles = ['校对示例', '翻译示例', '改写示例'];
const examples = Array.from($('sample-copy').children) as HTMLElement[];
let example = 0;
$('sample-title').before(icon('nib'));
$('sample-next').append(icon('swap'));
$('sample-next').addEventListener('click', () => {
  examples[example].hidden = true;
  example = (example + 1) % examples.length;
  examples[example].hidden = false;
  $('sample-title').textContent = exampleTitles[example];
});

const guideIcons = ['edit', 'book', 'language', 'nib'] as const;
document.querySelectorAll('.guide-features h2').forEach((heading, i) => heading.prepend(icon(guideIcons[i])));
$('setup-restart').prepend(icon('help'));
document.querySelector('.settings-footer a')!.prepend(icon('shield'));
for(const input of document.querySelectorAll<HTMLInputElement>('input[id],select[id]'))if(!input.name)input.name=input.id;
let presetDestination=location.hash==='#presets';
let settingsTab:'general'|'writing'=location.hash==='#writing'||presetDestination?'writing':'general';
let onboarding=false, introMode=false, reviewMode=false, setupComplete=false, setupStep=0, knownKey=false, setupBusy=false, anySiteGranted=false;
let quickPractice=false, triedPractice=false, connection:ConnectionState='missing', connectionRead=0;
let guideConnection:ConnectionState='missing', guideProfileId='';
let renderedGuideStep=-1;
const writingGuide=createWritingGuide(updateGuideNext);
const localeHome=document.querySelector('.page-head')!;
const localeControl=document.querySelector('.locale-control')!;
const setupDialog=$<HTMLDialogElement>('setup-dialog'),settingsForm=$('settings-form'),accessCard=$('website-access');
const guideMove=movable(setupDialog,[setupDialog.querySelector<HTMLElement>('.setup-chrome')!]);
new ResizeObserver(guideMove.fit).observe(setupDialog);
window.addEventListener('resize',guideMove.fit);
visualViewport?.addEventListener('resize',guideMove.fit);
setupDialog.addEventListener('close',guideMove.reset);
const formHome=document.createComment('settings form'),accessHome=document.createComment('website access');
settingsForm.before(formHome);accessCard.before(accessHome);
function formState(){return JSON.stringify([profileName.value.trim(),base.value,model.value.trim(),key.value,storageMode.value,$<HTMLInputElement>('vault-password').value,$<HTMLInputElement>('vault-confirm').value,$<HTMLInputElement>('data-consent').checked,language.value,selectedLanguages]);}
function edited(){return loaded && formState()!==savedForm;}
function dirty(){return loaded && (edited() || profileId!==activeProfileId);}
function updateTestButton(){
  $('test').textContent=testPort?'停止测试':edited()?'保存并测试连接':'测试连接';
  $('test-help').textContent=edited() && profileId!==activeProfileId?'保存并测试此配置，不切换当前服务。':onboarding?'发送一句固定示例，检查连接是否可用。':edited()?'保存修改后，发送固定示例测试连接。':'使用已保存的连接。';
}
function updateDirty(){
  $('current-model').textContent=model.value.trim();
  if(loaded)updateConnectionBadge();
  $('draft-label').textContent=edited()?'有未保存的更改':'正在查看其他配置';
  $('revert').textContent=edited()?'放弃更改':'返回当前配置';
  $('tab-general').classList.toggle('dirty',dirty());
  $('save-bar').hidden=!dirty();$('save-settings').textContent=profileId===activeProfileId?'保存设置':'保存并使用此配置';updateTestButton();}
$('settings-form').addEventListener('input',updateDirty);$('settings-form').addEventListener('change',updateDirty);
window.addEventListener('beforeunload',e=>{if(edited()||writingSettings.hasUnsaved()){e.preventDefault();e.returnValue='';}});
function drawLanguages(preferred = language.value) {
  language.replaceChildren(); $('language-list').replaceChildren();
  for (const l of selectedLanguages) {
    const o = document.createElement('option'); o.value = l; o.textContent = l.split('（')[0]; o.translate = false; language.append(o);
    const chip = document.createElement('span'); chip.className = 'language-chip';
    const text = document.createElement('span'); text.textContent = l.split('（')[0]; text.translate = false;
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `移除 ${l}`); remove.disabled = selectedLanguages.length === 1;
    remove.addEventListener('click', () => { const current = language.value; selectedLanguages = selectedLanguages.filter(x => x !== l); drawLanguages(current);updateDirty(); });
    chip.append(text, remove); $('language-list').append(chip);
  }
  language.value = selectedLanguages.includes(preferred) ? preferred : selectedLanguages[0];
  const add = $<HTMLSelectElement>('add-language'); add.replaceChildren();
  LANGUAGES.filter(l => !selectedLanguages.includes(l)).forEach(l => { const o = document.createElement('option'); o.value = l; o.textContent = l.split('（')[0]; o.translate = false; add.append(o); });
  add.disabled = selectedLanguages.length === LANGUAGES.length;
  $<HTMLButtonElement>('add-language-button').disabled = add.disabled;
}
$('add-language-button').addEventListener('click', () => {
  const value = $<HTMLSelectElement>('add-language').value;
  if (value && !selectedLanguages.includes(value)) { selectedLanguages.push(value); drawLanguages();updateDirty(); }
});
async function message(data: object) { const result = await chrome.runtime.sendMessage(data); if (result.error) throw new Error(result.error); return result; }
function status(id: string, text: string, error = false) {
  const el=$(id);delete el.dataset.testOutcome;el.textContent=text;el.classList.toggle('error',error);
}
const statusHome=document.createComment('connection status');
$('save-status').before(statusHome);
let invalidField:HTMLInputElement|undefined;
function clearValidation() {
  if(!invalidField)return;
  invalidField.removeAttribute('aria-invalid');
  if(invalidField===key)invalidField.setAttribute('aria-describedby','key-hint');
  else invalidField.removeAttribute('aria-describedby');
  invalidField=undefined;
  statusHome.after($('save-status'));
  status('save-status','');
}
function fieldError(field:HTMLInputElement,message:string) {
  clearValidation();
  const details=field.closest('details');
  if(details)details.open=true;
  field.setAttribute('aria-invalid','true');
  field.setAttribute('aria-describedby',field===key?'key-hint save-status':'save-status');
  invalidField=field;
  (field.closest('.check,.key-row')||field).after($('save-status'));
  status('save-status',message,true);
  field.focus({preventScroll:true});
  field.scrollIntoView({block:'center'});
  return false;
}
settingsForm.addEventListener('input',event=>{
  if(event.target===invalidField || event.target===base || event.target===storageMode)clearValidation();
  if(testPort)stopTest();
  if(!invalidField)status('save-status','');
},true);
function validateConnection(testing:boolean) {
  clearValidation();
  let normalized;
  try { normalized=normalizeBaseUrl(base.value); }
  catch(e){return fieldError(base,(e as Error).message);}
  if(normalized!==savedBase && (knownKey||connection==='locked'||connection==='unreadable') && !key.value.trim())
    return fieldError(key,'更换服务地址时，请填写该服务的新 Key。旧 Key 不会转发到新地址。');
  if(!profileName.value.trim())return fieldError(profileName,'请填写 1–60 个字符的配置名称。');
  if(!/^[\x21-\x7e]{1,160}$/.test(model.value.trim()))return fieldError(model,'请填写有效模型名称并选择目标语言。');
  if(!key.value.trim() && !knownKey && (onboarding || testing)){
    if(connection==='locked')return fieldError($('unlock-password'),'请先填写 Key 或解锁已保存的 Key。');
    return fieldError(key,onboarding?'请填写 API Key，或选择稍后配置。':'请填写 API Key。');
  }
  if(key.value && !validKey(key.value.trim()))return fieldError(key,'Key 格式不正确，请完整粘贴服务商提供的 API Key（8–512 个字符）。');
  const consent=$<HTMLInputElement>('data-consent');
  if((onboarding || testing) && !consent.checked)return fieldError(consent,'请同意将选中文字发送给此服务。');
  const password=$<HTMLInputElement>('vault-password'),confirm=$<HTMLInputElement>('vault-confirm');
  if(storageMode.value==='encrypted' && (key.value || password.value || confirm.value || (savedMode!=='encrypted' && knownKey))){
    if(password.value.length<12)return fieldError(password,'本机解锁密码需要 12–1,024 个字符。');
    if(password.value!==confirm.value)return fieldError(confirm,'两次解锁密码不一致。');
  }
  return true;
}
function clearCredentialInputs() {
  clearValidation();
  for (const id of ['api-key','vault-password','vault-confirm','unlock-password']) $<HTMLInputElement>(id).value = '';
  maskKey();
}
function maskKey(){
  key.type='password';
  $('reveal').textContent='显示';
  $('reveal').setAttribute('aria-pressed','false');
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)maskKey();});
function drawStorage() {
  const mode = storageMode.value;
  $('password-fields').hidden = mode !== 'encrypted';
  $('device-disclosure').hidden = mode !== 'device';
  $('storage-help').textContent = mode === 'device' ? '保存一次，重启 Chrome 后也可直接使用，无需解锁。' : mode === 'encrypted' ? '重启 Chrome 或重载扩展后解锁一次，之后的划词与打开浮窗都不需要重复输入密码。' : '关闭浏览器或重载扩展后，需要重新填写 Key。';
}
function draw(c: any) {
  clearValidation();
  if(!loaded){introMode=!openConnection&&c.onboardingComplete&&(!c.writingIntroSeen||location.hash==='#writing-guide');if(introMode)setupStep=location.hash==='#writing-guide'?3:c.writingIntroStep;}
  knownKey=c.hasKey;setupComplete=c.onboardingComplete;onboarding=reviewMode||introMode||!c.onboardingComplete&&!c.onboardingDismissed;if(!introMode&&!reviewMode)setupStep=c.onboardingStep;
  profileId=c.profileId;activeProfileId=c.activeServiceId;profileName.value=c.profileName;
  $('profile-choice').hidden=c.profiles.length<2;
  profileSelect.replaceChildren(...c.profiles.map((p:any)=>{const o=new Option(p.name,p.id);o.translate=false;return o;}));profileSelect.value=profileId;
  const active=c.profiles.find((p:any)=>p.id===activeProfileId);const prefix=document.createElement('span');prefix.textContent='当前使用：';const activeName=document.createElement('span');activeName.translate=false;activeName.textContent=active?.name || '';if(profileId===activeProfileId)$('active-profile').textContent='使用中';
  else $('active-profile').replaceChildren(prefix,activeName);

  base.value = savedBase = c.settings.baseUrl; savedModel = c.settings.model; ui.value = c.settings.uiLanguage; setLanguage(ui.value); destination();
  model.value = c.settings.model; selectedLanguages = [...c.settings.languages]; drawLanguages(c.settings.language); storageMode.value = savedMode = c.storageMode;
  $<HTMLInputElement>('data-consent').checked=savedConsent=c.dataConsent;
  void applyConnection(c,++connectionRead);
  key.placeholder = c.hasKey || c.hasVault ? '已保存 · 留空保留，输入新 Key 可替换' : 'API Key';
  $('migration-note').hidden = !c.migrated;
  $('unlock-section').hidden = !c.hasVault || c.hasKey;
  drawStorage();
  $<HTMLButtonElement>('lock-key').disabled = !c.hasKey || c.storageMode === 'device';
  $('lock-key').hidden = c.storageMode === 'device';
  drawBlocked(c.settings.blockedHosts);
  if(presetDestination){onboarding=false;introMode=false;}
  loaded=true;savedForm=formState();updateDirty();renderSetup();if(presetDestination)showPresetSettings();
}
function drawBlocked(hosts:string[]){
  $('blocked').replaceChildren();
  if (hosts.length) {
    const title = document.createElement('p'); title.className = 'help'; title.textContent = '已暂停的站点'; $('blocked').append(title);
    for (const host of hosts) {
      const row = document.createElement('div'); row.className = 'site-item'; const name = document.createElement('span'); name.textContent = host;
      const b = document.createElement('button'); b.textContent = '恢复'; b.addEventListener('click', async () => {
        try { await message({type:'unblock',host});await sites();status('site-status','站点设置已更新。'); }
        catch(e){status('site-status',(e as Error).message,true);}
      });
      row.append(name, b); $('blocked').append(row);
    }
  }
}
async function load() {
  const c = await message({ type: profileId ? 'serviceConfig' : 'config', profileId: profileId || undefined });
  // An older, still running worker can return a partial configuration during an update.
  if (!c?.settings || !Object.hasOwn(connectionStates, c.connectionState)) {
    throw new Error(t('扩展连接失效，请刷新页面后重试。'));
  }
  draw(c);
  clearStartup();
  await sites();
}
function renderTabs(){
  navigation.sync();
  document.querySelector<HTMLElement>('.settings-tabs')!.hidden=onboarding;
  for(const tab of ['general','writing'] as const){const active=tab===settingsTab;const button=$('tab-'+tab);button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;$('settings-'+tab).hidden=onboarding?tab==='writing':!active;}
}
function chooseTab(tab:'general'|'writing'){
  stopTest();settingsTab=tab;history.replaceState(null,'','#'+tab);renderTabs();window.scrollTo(0,0);
}
function showPresetSettings(){
  presetDestination=true;if(!loaded)return;
  presetDestination=false;stopTest();settingsTab='writing';onboarding=false;introMode=false;reviewMode=false;
  history.replaceState(null,'','#presets');renderSetup();
  requestAnimationFrame(()=>{const section=$('presets-card');section.tabIndex=-1;section.scrollIntoView({block:'start'});section.focus({preventScroll:true});});
}
async function showSettings(section:string){
  if(section==='presets'){showPresetSettings();return;}
  if(section==='connection'){
    maskKey();
    if(introMode){introMode=onboarding=false;renderSetup();}
    if(onboarding){if(setupStep!==1)await goStep(1);}
    else chooseTab('general');
    history.replaceState(null,'','#connection');
    focusConnection();
    return;
  }
  if(section==='writing'){
    if(onboarding){stopTest();maskKey();reviewMode=introMode=onboarding=false;renderSetup();}
    chooseTab('writing');$('tab-writing').focus({preventScroll:true});
  }else if(!onboarding)navigation.navigate(section);
}
window.addEventListener('hashchange',()=>void showSettings(location.hash.slice(1)).catch(e=>status('save-status',e.message,true)));
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(sender.id!==chrome.runtime.id || msg.type!=='navigateSettings')return;
  void chrome.tabs.getCurrent().then(async tab=>{
    if(!tab||tab.id!==msg.tabId)return;
    // Never overwrite an open draft for a different provider.
    const separate=!loaded || setupBusy || (msg.section==='connection' && profileId!==(await message({type:'config'})).profileId);
    if(!separate)await showSettings(msg.section);
    reply({tabId:tab.id,openSeparate:separate});
  }).catch(()=>reply({openSeparate:true}));
  return true;
});
for(const tab of ['general','writing'] as const){$('tab-'+tab).addEventListener('click',()=>chooseTab(tab));$('tab-'+tab).addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?'general':event.key==='End'?'writing':tab==='general'?'writing':'general';chooseTab(next);$('tab-'+next).focus();}});}
// Completed users can browse every topic without changing onboarding progress.
document.querySelectorAll<HTMLElement>('.setup-steps li').forEach((item,i)=>{
  const copy=document.createElement('div');copy.className='setup-step-copy';copy.append(...item.childNodes);
  const link=document.createElement('button');link.type='button';link.className='setup-step-link';link.dataset.guideStep=String(i);link.hidden=true;
  const number=document.createElement('span');number.textContent=String(i+1);
  link.append(number,['界面语言','连接 API','网页访问','检查方式','动手体验','开始写作'][i]);
  link.addEventListener('click',()=>{if(reviewMode)void setupAction(()=>goStep(i));});item.append(copy,link);
});
function updateGuideNext(){
  $('setup-next').textContent=setupStep===0&&!reviewMode?'连接我的服务':setupStep===1&&!reviewMode?'保存并继续':setupStep===3?(writingGuide.dirty()?'保存并继续':'保留设置并继续'):setupStep===5?(reviewMode?'返回设置':'完成引导'):'下一步';
  $<HTMLButtonElement>('setup-next').disabled=onboarding&&setupStep===3&&!writingGuide.ready();
}
function updateGuideReadiness(){
  $('guide-ready-status').textContent=connectionStates[guideConnection].label;
  $('guide-ready-status').dataset.state=guideConnection;
  $('guide-connection').textContent=connectionStates[guideConnection].action;
  $('guide-site-readiness').textContent=guideConnection==='verified'&&!anySiteGranted?'要在网页上划词，还需授权该网站。':'';
}
function updateConnectionBadge(){
  const draft=!!key.value || model.value.trim()!==savedModel || base.value!==savedBase ||
    $<HTMLInputElement>('data-consent').checked!==savedConsent;
  const badge=$('key-status'),state=draft?'draft':connection;
  if(badge.dataset.state!==state){
    badge.dataset.state=state;
    badge.textContent=draft?'尚未保存':connectionStates[connection].label;
    badge.classList.toggle('connected',state==='verified');
  }
  const action=$('service-action');
  action.hidden=draft||!['failed','rejected','unreadable','permission'].includes(connection);
  action.textContent=connectionStates[connection].action;
}
function paintConnection(state:ConnectionState){
  connection=state;
  const previousTest=$('save-status').dataset.testOutcome;
  if(previousTest==='verified' && state!=='verified' || previousTest==='failed' && ['verified','untested','missing','locked'].includes(state))status('save-status','');
  updateConnectionBadge();
  if(invalidField===key)return;
  const rejected=state==='rejected'&&!key.value;
  key.setAttribute('aria-invalid',String(rejected));
  key.setAttribute('aria-describedby','key-hint');
  $('key-hint').textContent=rejected?'此 Key 未通过验证，请更新后再测试。':state==='unreadable'?'本机凭据无法读取，请重新填写 API Key 并保存。':'Key 与此服务地址绑定。';
}
key.addEventListener('input',()=>paintConnection(connection));
async function applyConnection(c:{profileId:string;activeServiceId:string;connectionState:ConnectionState},request:number){
  paintConnection(c.connectionState);
  // Settings may edit an inactive profile. The introduction, like the toolbar, describes the active one.
  const active=c.profileId===c.activeServiceId?c:await message({type:'config'}).catch(()=>undefined);
  if(active && request===connectionRead){guideConnection=active.connectionState;guideProfileId=active.profileId;updateGuideReadiness();}
}
async function refreshConnection(){
  if(!loaded)return;
  const request=++connectionRead, id=profileId;
  const c=await message({type:'serviceConfig',profileId:id}).catch(()=>undefined);
  if(c && request===connectionRead && id===profileId){knownKey=c.hasKey;await applyConnection(c,request);}
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local' && (changes[connectionKey(profileId)]||changes[connectionKey(guideProfileId)]||changes.activeServiceId||changes.serviceProfiles) || area==='session' && changes.serviceSessions)void refreshConnection();
});
chrome.permissions.onAdded.addListener(()=>void refreshConnection());
chrome.permissions.onRemoved.addListener(()=>void refreshConnection());
function currentGuideTitle(){
  return $(quickPractice?'guide-practice-title':['setup-title','service-title','access-title','guide-check-title','guide-practice-title','guide-ready-title'][setupStep]);
}
function renderSetup(){
  renderTabs();
  const welcome=onboarding && !reviewMode && !introMode && setupStep===0;
  const preview=welcome && quickPractice;
  setupDialog.classList.toggle('previewing',preview);
  setupDialog.classList.toggle('reviewing',reviewMode);
  $('try-first').hidden=!welcome || preview;
  $('setup-next').classList.toggle('primary',!welcome || preview);
  document.body.classList.toggle('onboarding',onboarding);
  $('setup-restart').hidden=onboarding;
  if(onboarding){$('setup-service-slot').append(settingsForm);$('setup-access-slot').append(accessCard);}
  else{formHome.after(settingsForm);accessHome.after(accessCard);}
  $('setup-head').hidden=$('setup-nav').hidden=$('setup-status').hidden=!onboarding;
  $('setup-title').textContent=reviewMode?'介绍说明':introMode?'写作，从这里开始':'欢迎使用 Lingo';
  document.querySelector<HTMLElement>('.setup-subtitle')!.textContent=reviewMode?'了解服务连接、自动检查和写作功能。已有设置会保留。':introMode?'可以随时跳过，已有设置会保留。':welcome?'用本地例句试试校对，也可以直接连接自己的服务。':'连接服务，选择适合你的检查方式。';
  $('setup-close').textContent=introMode?'跳过介绍':'×';$('setup-close').classList.toggle('intro-skip',introMode);
  $('setup-close').setAttribute('aria-label',introMode?'跳过介绍':'关闭设置引导');
  $('guide-existing-note').hidden=!introMode&&!reviewMode;
  for(const [step,id] of [[3,'setup-checking'],[4,'setup-practice'],[5,'setup-ready']] as const)$(id).hidden=!onboarding||setupStep!==step;
  if(preview)$('setup-practice').hidden=false;
  document.querySelector<HTMLElement>('.setup-steps')!.hidden=preview;
  const current=onboarding?setupStep:-1;
  if(current!==renderedGuideStep){renderedGuideStep=current;writingGuide.hide();if(current===3)void writingGuide.refresh();}
  updateGuideReadiness();
  $('setup-language').hidden=!onboarding || setupStep!==0 || preview;
  $('service-card').hidden=onboarding && setupStep!==1;
  $('website-access').hidden=onboarding && setupStep!==2;
  document.querySelectorAll<HTMLElement>('.setup-only').forEach(el=>el.hidden=!onboarding);
  (onboarding?$('setup-locale-slot'):localeHome).append(localeControl);
  document.querySelectorAll<HTMLElement>('.setup-steps li').forEach((el,i)=>{el.hidden=introMode&&i<3;el.querySelector('.setup-step-copy span')!.textContent=String(introMode?i-2:i+1);el.querySelector<HTMLElement>('.setup-step-copy')!.hidden=reviewMode;el.querySelector<HTMLElement>('.setup-step-link')!.hidden=!reviewMode;if(i===setupStep)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');});
  $('setup-back').hidden=setupStep===(introMode?3:0) && !preview;
  $('setup-skip').hidden=![1,3,4].includes(setupStep)||reviewMode&&setupStep===1;
  $('setup-skip').textContent=setupStep===1?'稍后配置 API':setupStep===3?'暂不更改':'跳过体验';
  updateGuideNext();
  updateTestButton();
  $('service-title').textContent=onboarding?'连接你的 API':'服务配置';
  const advanced=$<HTMLDetailsElement>('service-advanced');
  if(advanced.dataset.guided!==String(onboarding)){
    advanced.dataset.guided=String(onboarding);advanced.open=!onboarding || base.value!==DEFAULTS.baseUrl;
  }
  drawSitePermission();
  document.querySelector<HTMLElement>('.settings-layout')!.hidden=false;
  document.querySelector<HTMLElement>('.setup-privacy')!.hidden=setupStep===1;
  if(onboarding){
    const title=currentGuideTitle();title.tabIndex=-1;setupDialog.setAttribute('aria-labelledby',title.id);
    if(!setupDialog.open){setupDialog.showModal();title.focus({preventScroll:true});}
  }
  if(!onboarding && setupDialog.open)setupDialog.close();
}
async function goStep(step:number){
  stopTest();
  quickPractice=false;
  maskKey();
  if(!reviewMode)await message({type:introMode?'writingIntroProgress':'onboardingProgress',step});setupStep=step;renderSetup();status('setup-status','');
  currentGuideTitle().focus({preventScroll:true});$('setup-scroll').scrollTop=0;
}
async function setupAction(action:()=>Promise<void>){
  if(setupBusy)return;setupBusy=true;$('setup-nav').inert=true;
  try{await action();}catch(e){status('setup-status',(e as Error).message,true);}finally{setupBusy=false;$('setup-nav').inert=false;}
}
$('try-first').addEventListener('click',()=>{
  quickPractice=triedPractice=true;renderSetup();
  $('guide-practice-title').tabIndex=-1;$('guide-practice-title').focus();$('setup-scroll').scrollTop=0;
});
const nextGuideStep=()=>setupStep===3 && triedPractice && !reviewMode && !introMode?5:setupStep+1;
$('setup-back').addEventListener('click',()=>void setupAction(()=>goStep(quickPractice?0:setupStep===5 && triedPractice && !reviewMode && !introMode?3:setupStep-1)));
$('setup-skip').addEventListener('click',()=>void setupAction(async()=>{
  if(setupStep!==1){await goStep(nextGuideStep());return;}
  if(!discardDraft())return;clearCredentialInputs();draw(await message({type:'config'}));await goStep(2);
}));
$('setup-next').addEventListener('click',()=>{
  if(setupStep===1&&!reviewMode){$<HTMLFormElement>('settings-form').requestSubmit();return;}
  void setupAction(async()=>{
    if(setupStep===0){if(!reviewMode)await message({type:'setUiLanguage',uiLanguage:ui.value});await goStep(1);}
    else if(setupStep===5)await finishGuide();
    else{if(setupStep===3)await writingGuide.save();await goStep(nextGuideStep());}
  });
});
async function finishGuide(){
  stopTest();const reviewing=reviewMode;
  if(!reviewMode){const c=await message({type:introMode?'dismissWritingIntro':'completeOnboarding'});setupComplete=c.onboardingComplete;}
  introMode=false;reviewMode=false;onboarding=false;quickPractice=triedPractice=false;renderSetup();updateDirty();if(!reviewing)status('save-status','');history.replaceState(null,'','#'+settingsTab);
  window.scrollTo(0,0);const heading=document.querySelector<HTMLElement>('.page-head h1')!;heading.tabIndex=-1;heading.focus();
}
for(const button of document.querySelectorAll<HTMLElement>('[data-guide-settings]'))button.addEventListener('click',()=>void setupAction(async()=>{await finishGuide();chooseTab('writing');const section=$(button.dataset.guideSettings!);section.tabIndex=-1;section.scrollIntoView({block:'start'});section.focus({preventScroll:true});}));
function focusConnection(){
  const control=$(connectionStates[connection].field);
  const disclosure=control.closest('details');
  if(disclosure)disclosure.open=true;
  control.focus({preventScroll:true});
  control.scrollIntoView({block:'center'});
}
$('service-action').addEventListener('click',()=>{
  focusConnection();
  if(connectionStates[connection].field==='test')$('test').click();
});
$('guide-connection').addEventListener('click',()=>void setupAction(async()=>{
  await finishGuide();
  if(guideProfileId!==profileId){await chrome.tabs.create({url:chrome.runtime.getURL('options.html#connection')});return;}
  chooseTab('general');focusConnection();
}));
const initialSection=location.hash.slice(1);
const openConnection=initialSection==='connection';
// Never expose a writable, empty service form when the initial read fails.
const startup = $('settings-startup');
const slowRead = window.setTimeout(() => { startup.hidden = false; }, 400);
const stalledRead = window.setTimeout(showStartupRecovery, 4500);
function clearStartup() {
  clearTimeout(slowRead);
  clearTimeout(stalledRead);
  startup.hidden = true;
}
function showStartupRecovery() {
  clearStartup();
  if (loaded) return;
  $('startup-status').textContent = t('暂时无法读取设置。请重新载入此页。如果问题持续，请在 Chrome 扩展管理页重新加载 Lingo。');
  $('reload-settings').hidden = false;
  startup.hidden = false;
}
$('reload-settings').addEventListener('click', () => {
  if (!loaded) location.reload();
});
void load().then(async()=>{
  // Restoring a tab URL must not dismiss a pending guide or override a new click.
  if(location.hash.slice(1)!==initialSection)return;
  if(openConnection || (!onboarding && initialSection && initialSection!=='presets'))await showSettings(initialSection);
}).catch(e => {
  if (!loaded) showStartupRecovery();
  else status('save-status', e.message, true);
});
async function saveConnection(activate=true):Promise<boolean> {
  if(!validateConnection(!activate))return false;
  const b=$<HTMLButtonElement>('save-settings'),form=$('settings-form');b.disabled=true;form.inert=true;$('setup-nav').inert=true;stopTest();
  try { const normalized = normalizeBaseUrl(base.value);
    const granted = await chrome.permissions.request({origins:[apiOrigin(normalized)]});
    if (!granted) throw new Error('未授权 API 服务，设置未保存。');
    const c = await message({ type: 'save', profileId, activate, name:profileName.value.trim(), baseUrl:normalized, uiLanguage:ui.value, key: key.value.trim(), model: model.value.trim(), language: language.value, languages: selectedLanguages, storageMode: storageMode.value, deviceConsent: storageMode.value === 'device', password: $<HTMLInputElement>('vault-password').value, passwordConfirm: $<HTMLInputElement>('vault-confirm').value, dataConsent: $<HTMLInputElement>('data-consent').checked }); clearCredentialInputs(); draw(c); status('save-status',c.activeServiceId===profileId?'已保存，当前使用此配置。':'已保存此配置。');return true;
  } catch (e) { status('save-status', (e as Error).message, true);return false; } finally { b.disabled=false;form.inert=false;$('setup-nav').inert=false;updateDirty(); }
}
$('settings-form').addEventListener('submit', async e => {
  e.preventDefault();if(setupBusy)return;setupBusy=true;
  try{if(await saveConnection()){if(onboarding)await goStep(2);}}catch(e){status('save-status',(e as Error).message,true);}finally{setupBusy=false;}
});
storageMode.addEventListener('change', drawStorage);
$('unlock-key').addEventListener('click', async () => {
  const password = $<HTMLInputElement>('unlock-password'), button = $<HTMLButtonElement>('unlock-key'); button.disabled = true;
  try { clearValidation();const c=await message({type:'unlock',profileId,password:password.value});
    if(!edited())draw(c);
    else {knownKey=c.hasKey;$('unlock-section').hidden=true;await applyConnection(c,++connectionRead);}
     status('save-status','已解锁，本次浏览器会话可用。'); }
  catch (e) { fieldError(password,(e as Error).message); }
  finally { password.value = ''; button.disabled = false; }
});
$('unlock-password').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing && e.keyCode!==229) { e.preventDefault(); $<HTMLButtonElement>('unlock-key').click(); }
});
$('lock-key').addEventListener('click', async () => {
  try { const c=await message({type:'lock',profileId});
    clearCredentialInputs();
    if(!edited())draw(c);
    else {
      knownKey=false;$('unlock-section').hidden=!c.hasVault;
      $<HTMLButtonElement>('lock-key').disabled=true;
      await applyConnection(c,++connectionRead);updateDirty();
    }
    status('save-status','已清除会话中的 Key 并停止正在进行的请求。'); }
  catch(e) { status('save-status',(e as Error).message,true); }
});
$('reveal').addEventListener('click', () => {
  if(key.type==='text')return maskKey();
  key.type='text';$('reveal').textContent='隐藏';$('reveal').setAttribute('aria-pressed','true');
});
let testPort: chrome.runtime.Port | null = null;
let testTimer: ReturnType<typeof setTimeout>|undefined;
$('test').addEventListener('click', async () => {
  if (testPort) { stopTest(); status('save-status', '测试已停止。'); return; }
  if(setupBusy || !$<HTMLFormElement>('settings-form').reportValidity())return;
  if(!validateConnection(true))return;
  if(connection==='permission' && !edited() && !await chrome.permissions.request({origins:[apiOrigin(savedBase)]})){
    status('save-status','未授权 API 服务，设置未保存。',true);return;
  }
  if(edited() || onboarding && !knownKey){
    setupBusy=true;try{if(!await saveConnection(false))return;}finally{setupBusy=false;}
  }
  const port = chrome.runtime.connect({ name: 'lingo-task' }); testPort = port;
  let complete = false; let output = '';
  status('save-status', '正在使用已保存的模型翻译固定示例…'); $('test').textContent = '停止测试';
  testTimer = setTimeout(() => { if(testPort!==port)return;complete = true; status('save-status', '连接超时，请稍后再试。', true); stopTest(); }, 35000);
  port.onMessage.addListener(event => {
    if(testPort!==port)return;
    if (event.type === 'delta') output += event.text;
    if (event.type === 'done') { complete = true; status('save-status', `连接成功 · ${output}`); $('save-status').dataset.testOutcome='verified';stopTest(); }
    if (event.type === 'error') { complete = true; status('save-status', event.error, true); $('save-status').dataset.testOutcome='failed';stopTest(); }
  });
  port.onDisconnect.addListener(() => { if (testPort === port) { clearTimeout(testTimer);testPort = null; updateTestButton(); if (!complete) status('save-status', '连接已中断，请重试。', true); } });
  port.postMessage({ type: 'run', profileId, task: { id: crypto.randomUUID(), text: 'A little clearer, a little better.', mode: 'translate', language: language.value } });
});
function drawSitePermission(){
  $('all-sites').textContent=allGranted?(onboarding?'已授权网页访问':'关闭所有网站授权'):'一键授权所有普通网页';
  $<HTMLButtonElement>('all-sites').disabled=onboarding && allGranted;
}
async function sites() {
  const p = await chrome.permissions.getAll();
  const c = await message({type:'config'});
  drawBlocked(c.settings.blockedHosts);
  const origins = (p.origins || []).filter(x => /^https?:/.test(x) && x !== 'https://api.openai.com/*' && !(c.apiOrigins || []).includes(x));
  const all = origins.includes('https://*/*') && origins.includes('http://*/*'); allGranted = all;anySiteGranted=origins.length>0;updateGuideReadiness();
  drawSitePermission();
  $('permission-summary').textContent = all ? '已授权所有普通网页 · 划词即可使用' : origins.length ? '已授权部分站点 · 可开启所有普通网页' : '还差一步：授权网站后，划词才会自动出现入口';
  $('sites').replaceChildren();
  for (const origin of origins.filter(x => !['http://*/*','https://*/*'].includes(x))) {
    const row = document.createElement('div'); row.className = 'site-item'; const text = document.createElement('span'); text.textContent = origin;
    const b = document.createElement('button'); b.textContent = '移除'; b.addEventListener('click', async () => { await chrome.permissions.remove({ origins: [origin] }); await message({ type: 'syncSites' }); await sites(); status('site-status', '已移除授权，请刷新该站点已打开的页面。'); });
    row.append(text, b); $('sites').append(row);
  }
}
$('all-sites').addEventListener('click', async () => {
  try {
    if (allGranted) {
      await chrome.permissions.remove({ origins: ['https://*/*','http://*/*'] });
      status('site-status', '已关闭所有网站授权，请刷新已打开的网页。');
    } else {
      const granted = await chrome.permissions.request({ origins: ['https://*/*','http://*/*'] });
      status('site-status', granted ? '已启用，请刷新网页后划选文字。' : '未授权；仍可从扩展菜单临时调用。');
    }
    await message({ type: 'syncSites' }); await sites();
  } catch (e) { status('site-status', (e as Error).message, true); }
});
$('site-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const input=$<HTMLInputElement>('site-url');
    const url = new URL(input.value);
    if (!['http:','https:'].includes(url.protocol)) throw new Error('请输入 HTTP 或 HTTPS 网站地址。');
    const granted = await chrome.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
    await message({ type: 'syncSites' }); await sites();
    if(granted)input.value='';
    status('site-status', granted ? '站点已添加，请刷新网页后使用。' : '未授权该站点。');
  } catch (e) { status('site-status', (e as Error).message, true); }
});

chrome.permissions.onAdded.addListener(() => { void sites(); });
chrome.permissions.onRemoved.addListener(() => { void sites(); });

function stopTest(){if(testPort && !$('save-status').dataset.testOutcome && !$('save-status').classList.contains('error'))status('save-status','');clearTimeout(testTimer);const port=testPort;testPort=null;port?.disconnect();updateTestButton();}
$('revert').addEventListener('click', async()=>{
  if(!discardDraft())return;
  stopTest();
  try{
    const config=await message({type:'config'});
    clearCredentialInputs();draw(config);status('save-status','');
    ($('profile-choice').hidden?profileName:profileSelect).focus();
  }catch(e){status('save-status',(e as Error).message,true);}
});
function discardDraft(){return !edited() || confirm(t('放弃尚未保存的更改？'));}
profileSelect.addEventListener('change',()=>{if(!discardDraft()){profileSelect.value=profileId;return;}stopTest();clearCredentialInputs();profileId=profileSelect.value;void load().then(()=>status('save-status','')).catch(e=>status('save-status',e.message,true));});
$('new-profile').addEventListener('click',async()=>{if(!discardDraft())return;try{stopTest();clearCredentialInputs();draw(await message({type:'createProfile'}));status('save-status','填写连接后，保存并使用。');}catch(e){status('save-status',(e as Error).message,true);}});
$('delete-profile').addEventListener('click',async()=>{
 if(!confirm(t('删除这套配置及其 Key？地址和模型也会一并移除。')))return;
 try{stopTest();clearCredentialInputs();draw(await message({type:'deleteProfile',profileId}));status('save-status','已删除配置及 Key。');}catch(e){status('save-status',(e as Error).message,true);}
});

let guideOpener:HTMLElement|null=null;
$('setup-restart').addEventListener('click',()=>void setupAction(async()=>{
  guideOpener=$('setup-restart');maskKey();
  stopTest();introMode=false;quickPractice=triedPractice=false;reviewMode=setupComplete;
  if(reviewMode)setupStep=0;else{const c=await message({type:'restartOnboarding'});setupStep=c.onboardingStep;}
  onboarding=true;renderSetup();currentGuideTitle().focus({preventScroll:true});$('setup-scroll').scrollTop=0;
}));

function dismissSetup(){void setupAction(async()=>{
  stopTest();if(!reviewMode)await message({type:introMode?'dismissWritingIntro':'dismissOnboarding'});introMode=false;reviewMode=false;onboarding=false;history.replaceState(null,'','#'+settingsTab);
  maskKey();renderSetup();updateDirty();
  if(guideOpener?.isConnected && guideOpener.getClientRects().length)guideOpener.focus({preventScroll:true});
  else document.querySelector<HTMLElement>('.page-head h1')!.focus();
  guideOpener=null;
});}
$('setup-close').addEventListener('click',dismissSetup);
setupDialog.addEventListener('cancel',event=>{event.preventDefault();dismissSetup();});
