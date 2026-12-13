// Local stroke icons. Accessible names always come from the adjacent control.
const paths = {
  nib: 'M15 3l6 6-4 4-3 7-11 1 1-11 7-3 4-4Zm-4 4 6 6M3 21l6.5-6.5M12 13a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  mail: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 2 9 6 9-6',
  swap: 'M4 8h16l-4-4M20 16H4l4 4',
  controls: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  plug: 'M9 3v5m6-5v5M5 8h14m-12 0v4a5 5 0 0 0 10 0V8m-5 9v4',
  language: 'M3 5h12M9 2v3m3 0c-1 5-4 9-9 11m3-8c1 3 3 5 6 7m0 6 5-12 5 12m-8-4h6',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18',
  check: 'M3 6h13M3 12h9M3 18h6m4-2 3 3 6-8',
  exception: 'M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M8 12h8M3 3h18v18H3Z',
  edit: 'M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M17 4l3 3M9 15l1-4 8-8a2.1 2.1 0 0 1 3 3l-8 8-4 1Z',
  book: 'M5 3h14v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 19a2 2 0 0 1 2-2h14M9 3v7l2-1 2 1V3',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1.2-1.5 2.5m0 3h.01',
  panel: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm9 0v16',
  close: 'M6 6l12 12M6 18 18 6',
  reset: 'M3 11a9 9 0 1 1 2 7M3 5v6h6',
  clear: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  copy: 'M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM3 15V5a2 2 0 0 1 2-2h10',
  done: 'M4 12l5 5L20 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M9 5l-6 6 6 6m-6-6h12a6 6 0 0 1 6 6v2',
  shield: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5ZM9 12l2 2 4-5',
} as const;

export function icon(name: keyof typeof paths) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'),
    path = document.createElementNS(ns, 'path');
  for (const [name, value] of Object.entries({
    viewBox: '0 0 24 24',
    class: 'glyph',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(name, value);
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
