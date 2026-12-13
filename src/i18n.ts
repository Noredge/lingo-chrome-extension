import messages from './messages.json';
export type Locale = 'zh-CN' | 'zh-TW' | 'en';
const roots = new Set<Document | ShadowRoot>();
const nodes = new WeakMap<Node, { source: string; rendered: string }>();
const attributes = new WeakMap<Element, Map<string, { source: string; rendered: string }>>();
export function resolveLanguage(
  choice = 'auto',
  browser = typeof chrome !== 'undefined' && chrome.i18n ? chrome.i18n.getUILanguage() : 'en',
): Locale {
  if (choice !== 'auto' && ['zh-CN', 'zh-TW', 'en'].includes(choice)) return choice as Locale;
  return /^zh(?:-|_)(?:TW|HK|MO|Hant)/i.test(browser) ? 'zh-TW' : /^zh/i.test(browser) ? 'zh-CN' : 'en';
}
let locale = resolveLanguage();
const catalog = messages as Record<string, string[]>;
const templates = Object.entries(catalog)
  .filter(([source]) => source.includes('{0}'))
  .map(([source, values]) => {
    const [start, end] = source.split('{0}');
    return { start, end, values, nested: source === '调整浮窗大小：{0}' || source === '{0}结果' };
  });
export function t(text: string): string {
  if (locale === 'zh-CN' || !text) return text;
  const index = locale === 'zh-TW' ? 0 : 1;
  if (Object.hasOwn(catalog, text)) return catalog[text][index];
  // Only known UI templates; variable segments (host, model, result) stay untouched.
  for (const { start, end, values, nested } of templates) {
    if (!text.startsWith(start) || !text.endsWith(end) || text.length < start.length + end.length) continue;
    const value = text.slice(start.length, text.length - end.length);
    return values[index].replace('{0}', () => (nested ? t(value) : value));
  }
  return text;
}
function localizeNode(node: Node) {
  const el = node instanceof Element ? node : node.parentElement;
  if (el?.closest('[translate="no"],script,style')) return;
  if (node instanceof Text && node.data.trim()) {
    const value = node.data,
      prior = nodes.get(node);
    const source = prior?.rendered === value ? prior.source : value;
    const trimmed = source.trim(),
      rendered = source.replace(trimmed, () => t(trimmed));
    nodes.set(node, { source, rendered });
    if (rendered !== value) node.data = rendered;
  }
  if (node instanceof Element)
    for (const name of ['title', 'aria-label', 'placeholder']) {
      const value = node.getAttribute(name);
      if (!value) continue;
      let map = attributes.get(node);
      if (!map) {
        map = new Map();
        attributes.set(node, map);
      }
      const prior = map.get(name),
        source = prior?.rendered === value ? prior.source : value,
        rendered = t(source);
      map.set(name, { source, rendered });
      if (rendered !== value) node.setAttribute(name, rendered);
    }
}
function render(root: Node) {
  if (root instanceof Document) root.documentElement.lang = locale;
  if (root instanceof ShadowRoot) root.host.setAttribute('lang', locale);
  if (root instanceof Element && root.closest('[translate="no"],script,style')) return;
  localizeNode(root);
  if (!root.hasChildNodes()) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node instanceof Element && node.matches('[translate="no"],script,style')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  while (walker.nextNode()) localizeNode(walker.currentNode);
}
export function setLanguage(value: string) {
  const next = resolveLanguage(value);
  if (next === locale) return;
  locale = next;
  for (const root of roots) render(root);
}
export function localize(root: Document | ShadowRoot, signal?: AbortSignal) {
  roots.add(root);
  render(root);
  // Streaming a translation or typing in a filter should not visit the entire UI.
  const observer = new MutationObserver((records) => {
    const changes = new Set<Node>();
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) changes.add(node);
      } else if (record.type === 'attributes') localizeNode(record.target);
      else changes.add(record.target);
    }
    for (const node of changes) {
      if (!root.contains(node) || (node.parentNode && changes.has(node.parentNode))) continue;
      render(node);
    }
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['title', 'aria-label', 'placeholder'],
  });
  signal?.addEventListener(
    'abort',
    () => {
      observer.disconnect();
      roots.delete(root);
    },
    { once: true },
  );
}
