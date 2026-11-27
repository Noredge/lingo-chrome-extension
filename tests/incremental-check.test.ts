import test from 'node:test';
import assert from 'node:assert/strict';
import {planIncremental, retainIssues} from '../src/incremental-check.ts';
import {parseDiagnostics} from '../src/diagnostics.ts';

const padding = Array.from({length: 12}, (_, i) => `The crew recorded observation ${i} at the station. `).join('');
const before = 'First eror. ' + padding + 'This sample is plain. The marker is gren. ' + padding + 'Last eror.';
const issues = parseDiagnostics(JSON.stringify({issues: ['First eror', 'plain', 'gren', 'Last eror'].map(source => ({
  source, replacement: source.toUpperCase(), reason: 'Test.', before: '', after: '', kind: 'grammar'
}))}), before, false).issues;

test('context includes neighbors while independent suggestions keep identity and exact UTF-16 ranges', () => {
  for (const replacement of ['brighter 🟢', '', 'plain and blue']) {
    const text = before.replace('plain', replacement);
    const window = planIncremental(before, text)!;
    assert.ok(window);
    assert.match(text.slice(window.contextStart, window.contextEnd), /observation 11.*The marker is gren/s);
    const kept = retainIssues(issues, window, text);
    assert.deepEqual(kept.map(x => x.id), ['0','2','3']);
    for (const item of kept) assert.equal(text.slice(item.start, item.end), item.source);
  }
});

test('sentence joins, splits, CJK, repeated substrings and document edges keep exact unchanged prefixes and suffixes', () => {
  for (const [draft,from,to] of [
    [before,'plain. The','plain and the'], [before,'plain','different. Another sample'],
    [before,'First','At first'], [before,'Last eror.','Last mistake!'],
    [padding+'这是第二句话。然后再走。'+padding,'第二','新🟢'],
    [padding+'We go. We go. We go. '+padding,'We go. We go.','We go.']
  ]) {
    const after = draft.replace(from,to);
    const window = planIncremental(draft,after);
    assert.ok(window, from);
    assert.equal(draft.slice(0,window.start),after.slice(0,window.start));
    assert.equal(draft.slice(window.end-window.delta),after.slice(window.end));
    assert.ok(window.contextStart <= window.start && window.contextEnd >= window.end);
  }
  assert.ok(planIncremental(padding+'这是第二句话。然后再走。'+padding,padding+'这是第三句话。然后再走。'+padding));
});

test('short fields, paragraph edits, large pastes, unbounded sentences and unchanged text use full checks', () => {
  for (const [from,to] of [[before,before], ['A short field.', 'A small field.'],
    [before,before.replace('plain','new\nparagraph')], [before,before.replace('plain','x'.repeat(300))],
    ['a'.repeat(4000),'b'+'a'.repeat(3999)], [before,before.replace('First','1').replace('Last','2')]]) {
    assert.equal(planIncremental(from,to),null);
  }
});

test('a burst that reverts its first word still rechecks both invalidated sentences', () => {
  const original = padding + 'The sun is bright. The grass is green. ' + padding;
  const earlier = planIncremental(original, original.replace('bright','blue'));
  assert.ok(earlier);
  const final = original.replace('green','yellow');
  const window = planIncremental(original, final, earlier);
  assert.ok(window);
  assert.equal(final.slice(window.start, window.end), 'The sun is bright. The grass is yellow. ');
  assert.equal(original.slice(window.end - window.delta), final.slice(window.end));
});
