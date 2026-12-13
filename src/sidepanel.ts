import { FEATURE_KEYS } from './features';
import { createPanel } from './panel';

const container = document.getElementById('panel')!;
type TabView = {
  element: HTMLElement;
  panel: ReturnType<typeof createPanel>;
  lifetime: AbortController;
  fromSelection: boolean;
  receiving: boolean;
};
const views = new Map<number, TabView>();
let windowId: number | undefined;
let activeTab: number | undefined;

function viewFor(tabId: number) {
  let view = views.get(tabId);
  if (!view) {
    const element = document.createElement('div');
    element.style.height = '100%';
    if (tabId === activeTab) container.replaceChildren(element);
    const lifetime = new AbortController();
    const panel = createPanel({
      container: element,
      signal: lifetime.signal,
      onClose: () => window.close(),
      onEdit: () => {
        const current = views.get(tabId);
        if (current) current.fromSelection = false;
      },
    });
    view = { element, panel, lifetime, fromSelection: false, receiving: false };
    views.set(tabId, view);
  }
  return view;
}

function discard(tabId: number) {
  const view = views.get(tabId);
  if (!view) return;
  views.delete(tabId);
  view.lifetime.abort();
  view.element.remove();
}

function activate(tabId: number) {
  const previous = activeTab === undefined ? undefined : views.get(activeTab);
  if (
    activeTab !== tabId &&
    activeTab !== undefined &&
    previous &&
    !previous.receiving &&
    !previous.panel.hasDraft()
  ) {
    discard(activeTab);
  }
  activeTab = tabId;
  const view = viewFor(tabId);
  if (view.element.parentNode !== container) container.replaceChildren(view.element);
}

let inboxQueue = Promise.resolve();
async function receive() {
  const item = await chrome.runtime.sendMessage({ type: 'panelSelection', windowId });
  if (!item?.id) return;
  const tab = await chrome.tabs.get(item.tabId).catch(() => undefined);
  if (!tab || tab.windowId !== windowId) return;
  // A selection belongs to its source tab even if the user switched while opening the sidebar.
  const view = viewFor(item.tabId);
  if (item.blocked) {
    view.panel.pausedSelection();
    return;
  }
  view.fromSelection = view.receiving = true;
  try {
    const mode = item.mode === 'proofread' || item.mode === 'translate' ? item.mode : undefined;
    await view.panel.showText(item.text, mode, tab.url, item.serviceId);
  } finally {
    view.receiving = false;
  }
}
function receiveNext() {
  inboxQueue = inboxQueue.catch(() => {}).then(receive);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes['panel:' + windowId]?.newValue) receiveNext();
  if (area === 'session' && changes.serviceSessions) {
    for (const { panel } of views.values()) void panel.refresh();
  }
  if (area !== 'local') return;
  const serviceChanged = changes.settings || changes.activeServiceId || changes.serviceProfiles;
  if (serviceChanged || FEATURE_KEYS.some((key) => key in changes)) {
    for (const { panel } of views.values()) void panel.refresh(!serviceChanged);
  }
});
chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status !== 'loading' || !views.get(tabId)?.fromSelection) return;
  discard(tabId);
  if (activeTab === tabId) activate(tabId);
});
chrome.tabs.onRemoved.addListener(discard);
chrome.tabs.onDetached.addListener(discard);
window.addEventListener('pagehide', () => {
  for (const tabId of views.keys()) discard(tabId);
});

async function initialize() {
  windowId = (await chrome.windows.getCurrent()).id;
  chrome.tabs.onActivated.addListener((info) => {
    if (info.windowId === windowId) activate(info.tabId);
  });
  const [tab] = await chrome.tabs.query({ windowId, active: true });
  if (activeTab === undefined && tab?.id !== undefined) activate(tab.id);
  receiveNext();
}
void initialize();
