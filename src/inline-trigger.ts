type Edges = { left: number; right: number; top: number; bottom: number };
export type TriggerBox = { left: number; top: number; width: number; height: number };

const controls = [
  'button', 'a[href]', 'input', 'textarea', 'select', 'label[for]', 'summary', 'iframe',
  '[contenteditable]:not([contenteditable=false])', '[tabindex]:not([tabindex="-1"])',
  '[role=button]', '[role=link]', '[role=switch]', '[role=checkbox]', '[role=combobox]', '[role=textbox]'
].join(',');

// Probe only the proposed footprint. Do not walk the page or read its text.
// The host can already be at this position when a page adds a new button.
export function controlUnderTrigger(box: TriggerBox, host: Element, quick = false): Element | undefined {
  const { left, top, width, height } = box;
  const columns = [width / 2, 2, width - 2];
  const rows = [height / 2];
  if (!quick) {
    columns.push(width / 4, 3 * width / 4);
    rows.push(2, height - 2);
  }
  for (const y of rows) {
    for (const x of columns) {
      const hit = document.elementsFromPoint(left + x, top + y).find(node => node !== host);
      const control = hit?.closest(controls);
      if (control) return control;
    }
  }
}

// Keep the familiar bottom-right anchor where possible. Slide along the same
// edge before trying the opposite edge, then use the sides of a tall editor.
export function placeTrigger(trigger: HTMLElement, host: Element, field: Edges): TriggerBox | null {
  const viewport = window.visualViewport;
  const minX = (viewport?.offsetLeft ?? 0) + 8;
  const minY = (viewport?.offsetTop ?? 0) + 8;
  const availableWidth = Math.max(0, (viewport?.width ?? innerWidth) - 16);
  const availableHeight = Math.max(0, (viewport?.height ?? innerHeight) - 16);
  trigger.style.maxWidth = availableWidth + 'px';
  trigger.style.maxHeight = availableHeight + 'px';
  const width = trigger.offsetWidth, height = trigger.offsetHeight;
  const maxX = minX + availableWidth - width, maxY = minY + availableHeight - height;
  const right = Math.max(minX, Math.min(field.right - width, maxX));
  const below = field.bottom + 7, above = field.top - height - 7;
  const box = (left: number, top: number) => ({ left, top, width, height });
  const apply = (area: TriggerBox) => {
    trigger.style.left = area.left + 'px';
    trigger.style.top = area.top + 'px';
    return area;
  };
  for (const top of [below, above]) {
    if (top < minY || top > maxY) continue;
    // Look past up to two neighboring controls (e.g. Send and Cancel).
    let left = right;
    for (let attempt = 0; attempt < 3; attempt++) {
      const area = box(left, top);
      const blocked = controlUnderTrigger(area, host);
      if (!blocked) return apply(area);
      const next = blocked.getBoundingClientRect().left - width - 8;
      if (next >= left || next < Math.max(field.left, minX)) break;
      left = next;
    }
  }
  const bottom = Math.max(minY, Math.min(field.bottom - height, maxY));
  for (const left of [field.right + 8, field.left - width - 8]) {
    const side = box(left, bottom);
    if (left >= minX && left <= maxX && !controlUnderTrigger(side, host)) return apply(side);
  }
  // No clear outside position. Keep a draggable button in view, and avoid an
  // idle relayout loop when all positions are occupied.
  apply(box(right, Math.max(minY, Math.min(below <= maxY ? below : above, maxY))));
  return null;
}
