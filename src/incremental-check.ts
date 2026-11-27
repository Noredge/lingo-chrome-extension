import type {Issue} from './diagnostics';
import {MAX_TEXT} from './core';

const sentences = new Intl.Segmenter(undefined, {granularity: 'sentence'});
// For short fields, broad edits or very long sentences, the existing full check is cheaper and safer.
const MIN_FIELD = 400;
export const MAX_LOCAL_EDIT = 256;
const MAX_WINDOW = 2400;

export type CheckWindow = {
  start: number;
  end: number;
  contextStart: number;
  contextEnd: number;
  delta: number;
};

export function planIncremental(before: string, after: string, previousWindow?: CheckWindow): CheckWindow | null {
  if (Math.min(before.length, after.length) < MIN_FIELD || Math.max(before.length, after.length) > MAX_TEXT || before === after) return null;
  const limit = Math.min(before.length, after.length);
  let prefix = 0, suffix = 0;
  while (prefix < limit && before[prefix] === after[prefix]) prefix++;
  while (suffix < limit && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;

  // Repeated text can make several edit positions equally plausible. Cover every possible position.
  const start = Math.min(prefix, limit - suffix);
  const oldEnd = before.length - Math.min(suffix, limit - prefix);
  const newEnd = after.length - Math.min(suffix, limit - prefix);
  if (Math.max(oldEnd, newEnd) - start > MAX_LOCAL_EDIT || /[\r\n\u2028\u2029]/u.test(before.slice(start, oldEnd) + after.slice(start, newEnd))) return null;

  const delta = after.length - before.length;
  const oldSegments = sentences.segment(before), newSegments = sentences.segment(after);
  // Include both sides of the splice, even if a sentence was just split or joined.
  const sentenceBounds = (segments: Intl.Segments, length: number, end: number) => {
    const first = segments.containing(Math.max(0, start - 1))!;
    const last = segments.containing(Math.min(length - 1, end))!;
    return {start: first.index, end: last.index + last.segment.length};
  };
  const old = sentenceBounds(oldSegments, before.length, oldEnd);
  const next = sentenceBounds(newSegments, after.length, newEnd);
  if (old.start !== next.start || old.end + delta !== next.end) return null;
  // During a typing burst a sentence boundary can move back (e.g. after a period
  // followed by a space). Recheck everything already invalidated by earlier keys.
  if (previousWindow) {
    next.start = Math.min(next.start, previousWindow.start);
    next.end = Math.max(next.end, previousWindow.end - previousWindow.delta + delta);
    if (next.end > after.length || /[\r\n\u2028\u2029]/u.test(after.slice(next.start,next.end).trimEnd())) return null;
  }
  const previous = newSegments.containing(next.start - 1);
  const following = newSegments.containing(next.end);
  const contextStart = previous?.index ?? next.start;
  const contextEnd = following ? following.index + following.segment.length : next.end;
  if (contextEnd - contextStart > MAX_WINDOW || contextEnd - contextStart >= after.length) return null;
  return {...next, contextStart, contextEnd, delta};
}

export function retainIssues(issues: Issue[], window: CheckWindow, text: string): Issue[] {
  const retained: Issue[] = [];
  for (const issue of issues) {
    if (issue.end <= window.start) retained.push(issue);
    else if (issue.start >= window.end - window.delta) {
      retained.push({...issue, start: issue.start + window.delta, end: issue.end + window.delta});
    }
  }
  return retained.filter(issue => text.slice(issue.start, issue.end) === issue.source);
}
