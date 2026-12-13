import { icon } from './icons';

const sections = [
  ['general', 'feature-settings', 'features', '功能开关', 'controls'],
  ['general', 'service-card', 'service', '服务配置', 'plug'],
  ['general', 'translation-card', 'languages', '浮窗翻译语言', 'language'],
  ['general', 'website-access', 'sites', '网页访问', 'globe'],
  ['writing', 'checking', 'automatic', '自动检查', 'check'],
  ['writing', 'exceptions', 'overrides', '网站例外', 'exception'],
  ['writing', 'presets-card', 'presets', '自定义改写预设', 'edit'],
  ['writing', 'personal-dictionary', 'dictionary', '个人词典', 'book'],
] as const;

export function settingsNavigation(activate: (tab: 'writing' | 'general') => void) {
  const rail = document.getElementById('section-links')!;
  const jump = document.getElementById('section-jump') as HTMLSelectElement;
  const links = sections.map(([tab, id, fragment, label, glyph], index) => {
    if (index === 0 || tab !== sections[index - 1][0]) {
      const heading = document.createElement('h2');
      heading.textContent = tab === 'general' ? '连接与语言' : '写作与检查';
      rail.append(heading);
    }
    const link = document.createElement('a');
    link.href = '#' + fragment;
    link.append(icon(glyph), label);
    rail.append(link);
    jump.add(new Option(label, fragment));
    link.addEventListener('click', (event) => {
      if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      navigate(fragment);
    });
    return { link, section: document.getElementById(id)!, fragment, tab };
  });
  function navigate(fragment: string) {
    const dest = links.find((item) => item.fragment === fragment);
    if (!dest) return;
    activate(dest.tab);
    history.replaceState(null, '', '#' + fragment);
    dest.section.tabIndex = -1;
    dest.section.focus({ preventScroll: true });
    dest.section.scrollIntoView({ block: 'start' });
    highlight(dest);
  }
  function highlight(current: (typeof links)[number]) {
    for (const item of links) {
      if (item === current) item.link.setAttribute('aria-current', 'location');
      else item.link.removeAttribute('aria-current');
    }
    jump.value = current.fragment;
  }
  let scheduled = false;
  function sync() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const visible = links.filter((item) => item.section.getClientRects().length);
      if (!visible.length || document.body.classList.contains('onboarding')) return;
      const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
      const target = visible.find((item) => location.hash === '#' + item.fragment);
      // Two short sections can share the same bottom scroll position.
      if (end && target && target.section.getBoundingClientRect().top >= 0) {
        highlight(target);
        return;
      }
      const active = [...visible]
        .reverse()
        .find((item) => item.section.getBoundingClientRect().top < Math.min(210, innerHeight * 0.3));
      highlight(end ? visible.at(-1)! : active || visible[0]);
    });
  }
  jump.addEventListener('change', () => navigate(jump.value));
  window.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('resize', sync);
  return { sync, navigate };
}
