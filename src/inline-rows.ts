import { icon } from './icons';
import type { Issue } from './diagnostics';
import { inlineChanges } from './inline-changes';

type Actions = {
  label: (issue: Issue) => string;
  review: (id: string) => void;
  accept: (id: string) => void;
};

// The same suggestion can survive a local correction and move to a different offset.
// Event handlers keep only its stable id. The caller always revalidates the live field.
export function createIssueRows(list: HTMLElement, detail: HTMLElement, actions: Actions) {
  const rows = new Map<string, ReturnType<typeof create>>();
  function create(issue: Issue) {
    const { id, kind, source, replacement } = issue;
    const row = document.createElement('div');
    row.className = 'issue-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'issue';
    button.dataset.kind = kind;
    button.dataset.id = id;
    const category = document.createElement('span');
    category.className = 'category';
    category.textContent = actions.label(issue);
    const text = document.createElement('span');
    text.dir = 'auto';
    text.id = 'change-' + id;
    const before = document.createElement('del'),
      after = document.createElement('ins');
    before.translate = !source.trim();
    after.translate = !replacement.trim();
    before.textContent = source.trim() ? source : '空白';
    after.textContent = replacement.trim() ? replacement : replacement ? '空白' : '删除';
    text.append(before, ' → ', after);
    const preview = document.createElement('span');
    preview.className = 'issue-preview';
    preview.translate = false;
    preview.dir = 'auto';
    preview.textContent = issue.reason;
    button.append(category, text, preview);
    button.addEventListener('click', () => actions.review(id));
    row.append(button);
    // Linked changes must always be reviewed together.
    if (inlineChanges(issue).length !== 1) return { row, button };
    const quick = document.createElement('button');
    quick.type = 'button';
    quick.className = 'accept-row';
    quick.dataset.id = id;
    quick.setAttribute('aria-label', '直接接受');
    quick.setAttribute('aria-describedby', text.id);
    quick.title = '直接接受';
    quick.append(icon('done'));
    quick.addEventListener('click', () => actions.accept(id));
    return { row, button, quick };
  }

  function render(issues: Issue[], active: string | null, expanded: boolean, disabled: boolean) {
    const ids = new Set(issues.map((issue) => issue.id));
    for (const [id, { row }] of rows) {
      if (ids.has(id)) continue;
      row.remove();
      rows.delete(id);
    }
    const skipDetails = (element: Element | null) =>
      element === detail ? element.nextElementSibling : element;
    let cursor = skipDetails(list.firstElementChild);
    for (const issue of issues) {
      let entry = rows.get(issue.id);
      if (!entry) {
        entry = create(issue);
        rows.set(issue.id, entry);
      }
      const { row, button, quick } = entry;
      const selected = active === issue.id;
      if (button.getAttribute('aria-expanded') !== String(selected))
        button.setAttribute('aria-expanded', String(selected));
      if (quick) {
        quick.disabled = disabled;
        if (selected) quick.remove();
        else if (quick.parentElement !== row) row.append(quick);
      }
      if (row !== cursor) list.insertBefore(row, cursor);
      cursor = skipDetails(row.nextElementSibling);
    }
    const selectedRow = expanded && active ? rows.get(active)?.row : null;
    if (selectedRow && selectedRow.nextElementSibling !== detail) selectedRow.after(detail);
  }
  function clear() {
    rows.clear();
    list.replaceChildren();
  }
  return { render, clear };
}
