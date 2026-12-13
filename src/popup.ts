import { findToolbarTarget, checkToolbarTarget } from './toolbar-check';
import { FEATURE_KEYS, FEATURES_OFF } from './features';
import './popup.css';
import { connectionKey, connectionStates, type ConnectionState } from './connection';
import { prefersSidebar } from './surfaces';
import { localize, setLanguage } from './i18n';
import { icon } from './icons';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $<HTMLButtonElement>(id);
const checkButton = button('check-field'),
  open = button('open'),
  panel = button('open-panel');
const site = document.querySelector<HTMLElement>('.site-info')!;
const main = document.querySelector('main')!;
for (const [control, glyph] of [
  ['settings', 'controls'],
  ['check-field', 'check'],
  ['open-panel', 'panel'],
] as const) {
  $(control).prepend(icon(glyph));
}
localize(document);
let tab: chrome.tabs.Tab | undefined,
  origin = '';
let winId: number | undefined;
let checkTarget: Awaited<ReturnType<typeof findToolbarTarget>>;
let blockedHosts: string[] = [],
  refreshId = 0,
  connectionRead = 0,
  connectionProfile = '';
function status(text: string, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}
function paintConnection(c: { profileId: string; profileName: string; connectionState: ConnectionState }) {
  connectionProfile = c.profileId;
  const state = connectionStates[c.connectionState];
  $('key-state').textContent = state.label;
  $('key-state').parentElement!.dataset.state = c.connectionState;
  $('profile-name').textContent = c.profileName;
  $('profile-name').title = c.profileName;
  const action = $('connection-action');
  action.textContent = state.action;
  action.hidden = c.connectionState === 'verified';
}
async function refreshConnection() {
  const request = ++connectionRead;
  try {
    const c = await chrome.runtime.sendMessage({ type: 'config' });
    if (request === connectionRead && c.connectionState) paintConnection(c);
  } catch {
    status('无法读取当前页，请重新打开扩展。', true);
  }
}
async function settings(hash = '') {
  try {
    if (hash === 'connection') {
      const result = await chrome.runtime.sendMessage({ type: 'options', section: hash });
      if (result?.error) throw new Error(result.error);
    } else if (hash) await chrome.tabs.create({ url: chrome.runtime.getURL('options.html#' + hash) });
    else await chrome.runtime.openOptionsPage();
    window.close();
  } catch {
    status('无法读取当前页，请重新打开扩展。', true);
  }
}
$('settings').addEventListener('click', () => void settings());
$('connection-action').addEventListener('click', () => void settings('connection'));
$('open-writing-intro').addEventListener('click', () => void settings('writing-guide'));
$('skip-writing-intro').addEventListener('click', async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'dismissWritingIntro' });
    if (result.error) throw new Error(result.error);
    $('writing-intro-notice').hidden = true;
  } catch (e) {
    status((e as Error).message, true);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && FEATURE_KEYS.some((key) => key in changes)) void refresh();
  else if (
    (area === 'local' &&
      (changes[connectionKey(connectionProfile)] || changes.activeServiceId || changes.serviceProfiles)) ||
    (area === 'session' && changes.serviceSessions)
  )
    void refreshConnection();
});
chrome.permissions.onAdded.addListener(() => void refreshConnection());
chrome.permissions.onRemoved.addListener(() => void refreshConnection());

async function refresh() {
  const id = ++refreshId,
    connectionRequest = ++connectionRead;
  try {
    const [[current], c, win, commands] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      chrome.runtime.sendMessage({ type: 'config' }),
      chrome.windows.getCurrent(),
      chrome.commands.getAll().catch(() => []),
    ]);
    if (id !== refreshId) return;
    setLanguage(c.settings.uiLanguage);
    const { translationEnabled, writingEnabled } = c.features;
    const tools = translationEnabled || writingEnabled;
    const sidebarOnly = prefersSidebar(current?.url || '');
    const url = !sidebarOnly && current?.url ? new URL(current.url) : undefined;
    const blocked = url && c.settings.blockedHosts.includes(url.hostname);
    const pattern = url ? `${url.protocol}//${url.hostname}/*` : '';
    const [has, target] = await Promise.all([
      !!pattern && chrome.permissions.contains({ origins: [pattern] }),
      writingEnabled && url && current?.id && !blocked
        ? findToolbarTarget(current.id, c.settings.blockedHosts).catch(() => undefined)
        : undefined,
    ]);
    if (id !== refreshId) return;
    tab = current;
    winId = win.id;
    origin = pattern;
    blockedHosts = c.settings.blockedHosts;
    checkTarget = target;
    checkButton.hidden = checkButton.disabled = !target;
    open.disabled = open.hidden = !tools || !url || !!blocked;
    open.classList.toggle('primary', !target);
    $('open-label').textContent = translationEnabled ? '翻译当前选区' : '改写当前选区';
    open.querySelector('svg')?.remove();
    open.prepend(icon(translationEnabled ? 'language' : 'edit'));
    const shortcut = commands.find((command) => command.name === 'open-selection')?.shortcut;
    $('shortcut').hidden = !shortcut;
    $('shortcut').textContent = shortcut || '';
    panel.classList.toggle('primary', open.hidden);
    panel.hidden = !tools;
    panel.disabled = !tools || winId === undefined;
    $('panel-label').textContent =
      translationEnabled && writingEnabled
        ? '打开翻译与写作面板'
        : translationEnabled
          ? '打开翻译面板'
          : '打开写作面板';
    document.querySelector<HTMLElement>('.manual-help')!.hidden = !tools || sidebarOnly;
    site.hidden = !tools || !url;
    $('host').textContent = url?.hostname || '';
    $('toggle').hidden = !tools || !url;
    $('toggle').textContent = blocked ? '恢复此站点' : '暂停此站点';
    $('enable').hidden = !url || has || !!blocked;
    $('site-state').hidden = !has && !blocked;
    $('site-state').dataset.paused = String(!!blocked);
    $('site-state').textContent = blocked ? '此站点已暂停' : '已授权划词入口';
    if (connectionRequest === connectionRead) paintConnection(c);
    $('writing-intro-notice').hidden = !writingEnabled || !c.onboardingComplete || c.writingIntroSeen;
    status(
      !tools
        ? FEATURES_OFF
        : sidebarOnly
          ? translationEnabled && current?.url?.startsWith('http')
            ? '此页面使用侧边栏；粘贴原文，或选中文字后右键翻译。'
            : '可打开面板，粘贴原文。'
          : '',
    );
  } catch {
    status('无法读取当前页，请重新打开扩展。', true);
  } finally {
    if (id === refreshId) main.setAttribute('aria-busy', 'false');
  }
}
void refresh();

panel.addEventListener('click', async () => {
  if (panel.disabled || winId === undefined) return;
  try {
    // Open synchronously within the click gesture, even on restricted pages.
    await chrome.sidePanel.open({ windowId: winId });
    window.close();
  } catch {
    status('无法打开面板，请重新打开插件菜单。', true);
  }
});
checkButton.addEventListener('click', async () => {
  if (!checkTarget || checkButton.disabled) return;
  checkButton.disabled = true;
  try {
    if (await checkToolbarTarget(checkTarget, blockedHosts)) {
      window.close();
      return;
    }
  } catch {}
  await refresh();
  status('输入框已变化，请重新点入要检查的文字。', true);
});
open.addEventListener('click', async () => {
  try {
    const r = await chrome.runtime.sendMessage({ type: 'openActive' });
    if (r.ok) window.close();
    else status(r.error || '请先选中文字。', true);
  } catch {
    status('无法读取当前页，请重新打开扩展。', true);
  }
});
$('enable').addEventListener('click', async () => {
  if (!origin) return;
  try {
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
      status('未授权；可以用上方按钮临时打开。');
      return;
    }
    await chrome.runtime.sendMessage({ type: 'syncSites' });
    if (tab?.id) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    await refresh();
    status('已启用。关闭菜单，重新划选文字即可。');
  } catch {
    status('此页面无法注入扩展，请刷新或换一个普通网页。', true);
  }
});
$('toggle').addEventListener('click', async () => {
  button('toggle').disabled = true;
  try {
    const r = await chrome.runtime.sendMessage({ type: 'toggleSite' });
    if (r.error) status(r.error, true);
    else await refresh();
  } catch {
    status('无法读取当前页，请重新打开扩展。', true);
  } finally {
    button('toggle').disabled = false;
  }
});
