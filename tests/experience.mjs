// Reproduce the complete first-run → write → change service flow in a disposable profile.
// The two localhost origins and the Responses endpoint are fulfilled entirely in process.
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const stage = await mkdtemp(path.join(tmpdir(), 'lingo-experience-')),
  extension = path.join(stage, 'extension');
const site = 'http://127.0.0.1',
  other = 'http://localhost';
const errors = [],
  calls = [];
const output = process.env.LINGO_QA_OUTPUT;
const passed = (name) => console.log('PASS', name);
let browser, release;
const hold = new Promise((resolve) => (release = resolve));
const fixtureKey = 'fixture-experience-only';
const shot = async (page, name, region) => {
  if (output)
    await (region ? page.locator(region) : page).screenshot({
      path: path.join(output, name + '.png'),
      animations: 'disabled',
    });
};
async function lightInBothSchemes(page, selector) {
  const colors = [];
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    const style = await page.locator(selector).evaluate((el) => {
      const c = getComputedStyle(el);
      return [c.colorScheme, c.color, c.backgroundColor, c.backgroundImage];
    });
    assert.match(style[0], /light/);
    assert.doesNotMatch(style[0], /dark/);
    colors.push(style);
  }
  assert.deepEqual(colors[0], colors[1], selector + ' keeps the same palette in a dark browser');
}
async function noOverflow(page, root = 'body') {
  const overflow = await page.locator(root).evaluate((node) => {
    const limit = innerWidth;
    return [...node.querySelectorAll('a,input,select,textarea,button,summary')]
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && (rect.left < -1 || rect.right > limit + 1);
      })
      .map((el) => [el.id || el.className, el.textContent.slice(0, 30)]);
  });
  assert.deepEqual(overflow, []);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
}
try {
  if (output) await mkdir(output, { recursive: true });
  await cp(process.env.LINGO_QA_BUILD || 'dist', extension, { recursive: true });
  const manifestPath = path.join(extension, 'manifest.json'),
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.host_permissions.push(site + '/*', other + '/*');
  await writeFile(manifestPath, JSON.stringify(manifest));
  browser = await chromium.launchPersistentContext(path.join(stage, 'profile'), {
    channel: 'chromium',
    headless: true,
    locale: 'zh-CN',
    viewport: { width: 1220, height: 830 },
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  browser.setDefaultTimeout(6500);
  browser.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  await browser.route(/^https?:/, async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === site || url.origin === other)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<html lang="en"><title>Notes</title><style>body{padding:60px}textarea{display:block;width:500px;height:220px;font:18px system-ui}</style><textarea>The frist draft.</textarea></html>',
      });
    if (url.href !== 'https://api.openai.com/v1/responses') return route.abort();
    const req = route.request().postDataJSON(),
      input = JSON.parse(req.input);
    calls.push({ input, instructions: req.instructions, model: req.model });
    if (calls.length === 1) await hold;
    const delta =
      input.source_text === 'The frist train leave at seven.' &&
      !req.instructions.includes('Translate the source')
        ? 'The first train leaves at seven.'
        : req.instructions.includes('Correct only')
          ? 'I have a plan.'
          : req.instructions.includes('Translate the source')
            ? '新的译文。'
            : JSON.stringify({
                issues: [
                  {
                    source: 'frist',
                    replacement: 'first',
                    before: '',
                    after: '',
                    reason: 'Spelling.',
                    kind: 'spelling',
                  },
                ],
              });
    const events = [
      { type: 'response.output_text.delta', delta },
      { type: 'response.completed', response: { status: 'completed' } },
    ];
    await route.fulfill({
      contentType: 'text/event-stream',
      body: events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''),
    });
  });
  const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'));
  const base = new URL('./', worker.url()).href;
  const options = await browser.newPage();
  const msg = (data) => options.evaluate((data) => chrome.runtime.sendMessage(data), data);
  const save = async (changes) => {
    const config = await msg({ type: 'config' });
    const result = await msg({
      type: 'save',
      ...config.settings,
      storageMode: 'session',
      key: fixtureKey,
      dataConsent: true,
      ...changes,
    });
    assert(!result.error, result.error);
    return result;
  };
  await options.goto(base + 'options.html');
  await options.locator('#setup-next').click();
  await options.locator('#service-card').waitFor();
  assert.equal(await options.locator('#setup-dialog').getAttribute('aria-labelledby'), 'service-title');
  await options.locator('#setup-next').click();
  await options.locator('#api-key:focus[aria-invalid=true]').waitFor();
  assert.match(await options.locator('#api-key').getAttribute('aria-describedby'), /save-status/);
  await options.locator('#api-key').fill(fixtureKey);
  await options.locator('#setup-next').click();
  await options.locator('#data-consent:focus[aria-invalid=true]').waitFor();
  await options.locator('#save-status').waitFor();
  assert(!(await msg({ type: 'config' })).hasKey);
  assert.equal(calls.length, 0);
  passed('first-run validation associates and focuses the exact field without sending or saving');
  await msg({ type: 'completeOnboarding' });
  await options.locator('#api-key').fill('');
  await options.reload();
  await options.locator('#tab-general').waitFor();
  const model = await options.locator('#model').inputValue();
  // Exercise only the initial read, in a separate disposable options tab.
  const boot = await browser.newPage();
  await boot.setViewportSize({ width: 320, height: 520 });
  await boot.addInitScript(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    const stage = sessionStorage.getItem('test-startup');
    if (stage === 'ready') return;
    sessionStorage.setItem('test-startup', stage ? 'ready' : 'legacy');
    chrome.runtime.sendMessage = async (data) => {
      const response = await original(data);
      if (data.type === 'config') {
        if (!stage)
          await new Promise((resolve) => {
            window.resumeConfig = resolve;
          });
        else delete response.connectionState;
      }
      return response;
    };
  });
  await boot.goto(base + 'options.html');
  await boot.locator('#settings-startup').waitFor();
  assert(!(await boot.locator('#settings-form').isVisible()));
  await boot.waitForFunction(() => window.resumeConfig !== undefined);
  await boot.evaluate(() => window.resumeConfig());
  await boot.locator('#tab-general').waitFor();
  assert(!(await boot.locator('#settings-startup').isVisible()));
  assert.equal(await boot.locator('#model').inputValue(), model);
  passed('delayed initial read shows a waiting state and restores saved settings without a blank form');
  await boot.reload();
  await boot.locator('#reload-settings').waitFor();
  await noOverflow(boot);
  assert(!(await boot.locator('#settings-form').isVisible()));
  await shot(boot, 'settings-recovery');
  await boot.locator('#reload-settings').press('Enter');
  await boot.locator('#tab-general').waitFor();
  assert.equal(await boot.locator('#model').inputValue(), model);
  assert.equal(calls.length, 0);
  await boot.close();
  await options.bringToFront();
  passed(
    'incomplete worker response offers keyboard recovery without writing settings or calling the API',
  );
  await options.locator('#model').fill('draft-model');
  await options.locator('#key-status[data-state=draft]').waitFor();
  await options.locator('#save-bar').waitFor();
  await lightInBothSchemes(options, '.settings-main');
  const card = options.locator('#sample-copy > div:visible');
  const next = options.locator('#sample-next');
  const beforeExamples = await msg({ type: 'config' });
  await options.emulateMedia({ reducedMotion: 'reduce' });
  await options.locator('img.stationery').evaluate((img) => img.decode());
  assert.match(await card.innerText(), /letter means/);
  await next.press('Enter');
  assert.match(await card.innerText(), /Tu me manques/);
  assert.equal(await card.evaluate((el) => getComputedStyle(el).animationName), 'none');
  await next.press('Space');
  assert.match(await card.innerText(), /hear from you/);
  await next.click();
  assert.match(await card.innerText(), /letter means/);
  assert.equal(await options.locator('#model').inputValue(), 'draft-model');
  assert.deepEqual((await msg({ type: 'config' })).settings, beforeExamples.settings);
  assert.equal(calls.length, 0);
  await options.emulateMedia({ reducedMotion: 'no-preference' });
  passed(
    'the local postcard cycles via keyboard or click, respects reduced motion and preserves a pending draft',
  );
  await options.locator('#section-links a[href="#dictionary"]').click();
  await options.locator('#personal-dictionary:focus').waitFor();
  assert.equal(await options.locator('#tab-writing').getAttribute('aria-selected'), 'true');
  await options.locator('#dictionary-word').fill('Noredge');
  await options.locator('#dictionary-word').press('Enter');
  await options.locator('#dictionary-list[role=list] button:enabled').waitFor();
  await options.locator('#dictionary-word:focus').waitFor();
  await options.locator('#dictionary-list button').press('Enter');
  await options.locator('#dictionary-list[role=group] p').waitFor();
  await options.locator('#dictionary-word:focus').waitFor();
  await options.locator('#tab-writing').press('ArrowLeft');
  await options.locator('#tab-general:focus').waitFor();
  assert.equal(await options.locator('#model').inputValue(), 'draft-model');
  options.once('dialog', (dialog) => dialog.accept());
  await options.locator('#revert').click();
  await options.locator('#save-bar').waitFor({ state: 'hidden' });
  assert.equal(await options.locator('#model').inputValue(), model);
  await options.locator('#key-status[data-state=missing]').waitFor();
  passed('deep links, dictionary keyboard focus, settings tabs, unsaved drafts and explicit discard');
  await options.locator('#model').fill('unsaved-model');
  await options.locator('#tab-writing').click();
  const side = await browser.newPage();
  await side.setViewportSize({ width: 352, height: 758 });
  await side.goto(base + 'sidepanel.html');
  await side.locator('.connection-hint button').waitFor();
  await lightInBothSchemes(side, '.panel');
  await side.locator('.source-editor').fill('I has a plan.');
  await side.locator('.connection-hint button').click();
  await options.waitForURL('**/options.html#connection');
  await options.locator('#api-key:focus').waitFor();
  assert.equal(await options.locator('#model').inputValue(), 'unsaved-model');
  assert.equal(browser.pages().filter((p) => p.url().startsWith(base + 'options.html')).length, 1);
  assert.equal(calls.length, 0);
  passed('the sidebar reuses an open settings tab and preserves its unsaved service form');
  options.once('dialog', (dialog) => dialog.accept());
  await options.locator('#revert').click();
  await options.locator('#save-bar').waitFor({ state: 'hidden' });
  await save({ uiLanguage: 'zh-CN' });
  await msg({ type: 'syncSites' });
  await side.bringToFront();
  await side.locator('.connection-hint').waitFor({ state: 'hidden' });
  await side.locator('.source-editor').filter({ visible: true }).waitFor();
  assert.equal(await side.locator('.source-editor').inputValue(), 'I has a plan.');
  await side.locator('.source-actions .language').selectOption('English');
  await side.locator('.source-actions .language').selectOption('简体中文');
  assert.equal(calls.length, 0);
  const pending = browser.waitForEvent('request', (r) => r.url().endsWith('/responses'));
  await side.locator('.quick-proof').click();
  await pending;
  await side.locator('.write-actions button').first().focus();
  await msg({ type: 'setUiLanguage', uiLanguage: 'en' });
  await side.locator('html[lang=en]').waitFor();
  await side.locator('.write-actions button:focus').waitFor();
  await save({ key: '', languages: ['简体中文', 'English', '日本語'] });
  await side.locator('.language option[value="日本語"]').waitFor({ state: 'attached' });
  await side.locator('.write-actions button:focus').waitFor();
  release();
  await side.locator('.write-text').filter({ hasText: 'I have a plan.' }).waitFor();
  assert.equal(calls.length, 1);
  assert.match(calls[0].instructions, /Correct only/);
  assert.equal(calls[0].input.source_text, 'I has a plan.');
  await side.locator('.writing-mode-summary').waitFor();
  assert.equal(
    await side.locator('.tool-tabs').evaluate((el) => getComputedStyle(el).borderBottomWidth),
    '0px',
  );
  for (const width of [320, 376, 352]) {
    await side.setViewportSize({ width, height: 758 });
    assert.ok(
      await side
        .locator('.writing-mode-label')
        .evaluate((el) => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))),
      `Proofread should fit on one line at ${width}px`,
    );
  }
  await shot(side, 'sidebar-proof');
  passed('direct proofreading sends once, retains Stop focus and completes through a language switch');
  await save({ model: 'different-model' });
  await side
    .locator('.notice')
    .filter({ hasText: /Service changed/i })
    .waitFor();
  assert.equal(await side.locator('.source-editor').inputValue(), 'I has a plan.');
  assert.equal(await side.locator('.write-text').textContent(), '');
  assert.equal(calls.length, 1);
  await side.locator('.source-submit').click();
  await side.locator('.translate-text').filter({ hasText: '新的译文。' }).waitFor();
  assert.equal(calls[1].model, 'different-model');
  await side.locator('.source-editor').fill('x'.repeat(16001));
  await side.locator('.length-warning').waitFor();
  assert(await side.locator('.source-submit').isDisabled());
  assert(await side.locator('.quick-proof').isDisabled());
  await side.locator('.source-editor').fill('I has a plan.');
  await side.locator('.length-warning').waitFor({ state: 'hidden' });
  passed('switching providers clears results, retains the draft and waits for explicit resubmission');
  await side.close();

  const prefs = (await msg({ type: 'inlineSettings' })).defaults;
  const result = await msg({
    type: 'inlineSettingsAction',
    action: 'defaults',
    ...prefs,
    triggerVisibility: 'always',
  });
  assert(!result.error, result.error);
  await msg({ type: 'setUiLanguage', uiLanguage: 'zh-CN' });
  const notes = async (url) => {
    const p = await browser.newPage();
    await p.goto(url);
    await p.locator('textarea').focus();
    await p.locator('#lingo-inline-root .trigger').waitFor();
    return p;
  };
  const primary = await notes(site + '/draft'),
    secondary = await notes(site + '/letter'),
    different = await notes(other + '/story');
  await primary.bringToFront();
  const inline = primary.locator('#lingo-inline-root');
  await inline.locator('.trigger').click();
  await inline.locator('.run').click();
  await inline.locator('.issue').first().waitFor({ state: 'attached' });
  await msg({ type: 'setUiLanguage', uiLanguage: 'en' });
  await primary.locator('#lingo-inline-root[lang=en]').waitFor({ state: 'attached' });
  await save({ key: '', language: 'English' });
  await msg({ type: 'setUiLanguage', uiLanguage: 'en' });
  assert.equal(await inline.locator('.issue').count(), 1);
  assert.equal(calls.length, 3);
  await msg({ type: 'setUiLanguage', uiLanguage: 'zh-CN' });
  await primary.locator('#lingo-inline-root[lang=zh-CN]').waitFor({ state: 'attached' });
  if (!(await inline.locator('.popover').isVisible())) await inline.locator('.trigger').click();
  await inline.locator('.issue').first().waitFor();
  await lightInBothSchemes(primary, '#lingo-inline-root .popover');
  await shot(primary, 'review-list');
  passed('language changes retain checked suggestions and generate no additional request');
  await primary.locator('textarea').focus();
  const popupOpen = browser.waitForEvent('page');
  await worker.evaluate((url) => chrome.tabs.create({ url, active: false }), base + 'popup.html');
  const popup = await popupOpen;
  await popup.waitForURL(base + 'popup.html');
  await popup.locator('#host').filter({ hasText: '127.0.0.1' }).waitFor();
  await popup.locator('#check-field').waitFor();
  await lightInBothSchemes(popup, 'body');
  await shot(popup, 'popup-ready', 'body');
  passed(
    'settings, sidebar, inline review and popup keep the same light surface in both browser schemes',
  );
  await popup.locator('#toggle').click();
  await popup.locator('#site-state[data-paused=true]').waitFor();
  assert(await popup.locator('#check-field').isHidden());
  assert(await popup.locator('#open').isHidden());
  await inline.locator('.trigger').waitFor({ state: 'hidden' });
  await shot(popup, 'popup-paused', 'body');
  await secondary.bringToFront();
  await secondary.locator('textarea').focus();
  // The hidden tab must reject a real extension command as well as remove its UI.
  const inspect = async (url) =>
    worker.evaluate(async (url) => {
      const target = (await chrome.tabs.query({})).find((tab) => tab.url === url);
      return chrome.tabs.sendMessage(target.id, { type: 'open', fallback: 'A new sentence.' });
    }, url);
  assert.equal((await inspect(secondary.url())).ok, false);
  assert(await secondary.locator('#lingo-inline-root .trigger').isHidden());
  await different.bringToFront();
  await different.locator('textarea').focus();
  await different.locator('#lingo-inline-root .trigger').waitFor();
  await options.bringToFront();
  await options.locator('#model').fill('kept-after-resume');
  await options.locator('#section-links a[href="#sites"]').click();
  await options.locator('.site-details > summary').click();
  await options.locator('#blocked button').click();
  await options.locator('#blocked button').waitFor({ state: 'detached' });
  assert.equal(await options.locator('#model').inputValue(), 'kept-after-resume');
  await secondary.bringToFront();
  await secondary.locator('textarea').focus();
  await secondary.locator('#lingo-inline-root .trigger').waitFor();
  assert.equal(calls.length, 3);
  passed(
    'site pause and resume cover multiple tabs, leave other hosts usable, and retain settings drafts',
  );

  const defaults = (await msg({ type: 'inlineSettings' })).defaults;
  await msg({ type: 'inlineSettingsAction', action: 'defaults', ...defaults, autoCheck: true });
  await secondary.locator('textarea').fill('An unfinished frist draft.');
  await save({ model: 'replacement-service' });
  await secondary.locator('#lingo-inline-root .trigger').waitFor();
  await secondary.waitForTimeout(1550);
  assert.equal(calls.length, 3);
  const freshRequest = browser.waitForEvent('request', (r) => r.url().endsWith('/responses'));
  await secondary.locator('textarea').press('End');
  await secondary.locator('textarea').press('!');
  await freshRequest;
  await secondary.locator('#lingo-inline-root .issue').first().waitFor({ state: 'attached' });
  assert.equal(calls.length, 4);
  assert.equal(calls[3].model, 'replacement-service');
  assert.equal(calls[3].input.source_text, 'An unfinished frist draft.!');
  const updated = (await msg({ type: 'inlineSettings' })).defaults;
  await msg({ type: 'inlineSettingsAction', action: 'defaults', ...updated, autoCheck: false });
  passed('switching the destination cancels queued auto-checks and waits for the next real edit');

  await options.bringToFront();
  for (const locale of ['en', 'zh-TW', 'zh-CN']) {
    await options.locator('#ui-language').selectOption(locale);
    await options.locator('html[lang="' + locale + '"]').waitFor();
    assert.equal(
      await options.locator('.settings-footer a').getAttribute('href'),
      'privacy.html#' + locale,
    );
    await options.locator('#sample-next').click();
    assert.equal(
      await options.locator('#sample-title').textContent(),
      { en: 'Translation', 'zh-TW': '翻譯範例', 'zh-CN': '翻译示例' }[locale],
    );
    assert.equal(
      await card.locator('p').last().textContent(),
      locale === 'en' ? 'I miss you.' : '我想你了。',
    );
    await options.locator('#sample-next').click();
    await options.locator('#sample-next').click();
    for (const width of [320, 390, 560, 561, 660, 661, 820, 940, 941, 1280]) {
      await options.setViewportSize({ width, height: 730 });
      await options.emulateMedia({ colorScheme: width === 390 || width === 1280 ? 'dark' : 'light' });
      for (const tab of ['writing', 'general']) {
        await options.locator('#tab-' + tab).click();
        await noOverflow(options);
      }
      assert.equal(await options.locator('#section-links').isVisible(), width > 940);
      assert.equal(await options.locator('#section-jump').isVisible(), width <= 940);
      const tiles = options.locator('#feature-settings .setting-toggle');
      const read = await tiles.first().boundingBox();
      const write = await tiles.last().boundingBox();
      if (width <= 560)
        assert(write.y >= read.y + read.height, 'stack the two switches on narrow screens');
      else
        assert(write.x >= read.x + read.width && read.y === write.y, 'align feature tiles side by side');
      for (const checkbox of await tiles.locator('input').all()) {
        assert((await checkbox.evaluate((el) => el.labels.length)) === 1);
        assert((await checkbox.boundingBox()).width >= 36, 'do not squeeze switches to fit long labels');
      }
    }
  }
  assert.equal(calls.length, 4);
  assert.deepEqual(errors, []);
  passed(
    'both settings tabs fit 320–1280px in three locales with both light and dark browser preferences',
  );

  // An ordinary page selection has no replacement target. The options should
  // still make room for the result without losing the draft or keyboard focus.
  const reading = await browser.newPage();
  await reading.setViewportSize({ width: 390, height: 520 });
  await reading.goto(site + '/reading');
  await reading.evaluate(() => {
    const text = document.createElement('p');
    text.textContent = 'The frist train leave at seven.';
    document.body.replaceChildren(text);
    const range = document.createRange();
    range.selectNodeContents(text);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }));
  });
  const cardRoot = reading.locator('#lingo-extension-root');
  const picker = cardRoot.locator('.writing-mode-summary button');
  const proof = cardRoot.locator('[data-mode=proofread]');
  const draft = cardRoot.locator('.custom input');
  await cardRoot.locator('.launcher').click();
  await cardRoot.locator('.translate-text').filter({ hasText: '新的译文。' }).waitFor();
  await cardRoot.locator('.rewrite-options > summary').press('Enter');
  await draft.fill('Keep my voice');
  await proof.press('Enter');
  await cardRoot.locator('.write-actions .turn-refine').waitFor();
  assert(await picker.evaluate((el) => el.matches(':focus')));
  assert(await draft.isHidden());
  assert(await cardRoot.locator('.translation-content').isHidden());
  assert.equal(await cardRoot.locator('.write-text').textContent(), 'The first train leaves at seven.');
  assert.equal(calls.length, 6);
  const visibleResult = () =>
    cardRoot.locator('.write-output').evaluate((el) => {
      const viewport = el.closest('.body').getBoundingClientRect();
      const result = el.getBoundingClientRect();
      return (
        result.top >= viewport.top - 1 &&
        result.top < viewport.top + 25 &&
        result.bottom <= viewport.bottom + 1
      );
    });
  assert(await visibleResult());
  await cardRoot.locator('[data-view=compare]').click();
  await cardRoot.locator('.write-diff ins').first().waitFor();
  assert(await visibleResult());
  await shot(reading, 'reading-compare', '.panel');
  await cardRoot.locator('.translation-toggle').click();
  assert(await cardRoot.locator('.translation-content').isVisible());
  await picker.click();
  assert.equal(await draft.inputValue(), 'Keep my voice');
  await proof.click();
  assert(await draft.isHidden());
  assert(await cardRoot.locator('.translation-content').isHidden());
  assert.equal(calls.length, 6);
  await cardRoot.locator('[data-tool=writing]').click();
  await cardRoot.locator('[data-mode=professional]').click();
  await cardRoot.locator('.write-actions .turn-refine').waitFor();
  assert(await draft.isHidden());
  assert(await visibleResult());
  assert.equal(calls.length, 7);
  await picker.click();
  assert.equal(await draft.inputValue(), 'Keep my voice');
  assert.deepEqual(errors, []);
  passed(
    'read-only floating results start at the top, keep keyboard focus, and reopen drafts and translations without re-sending',
  );
} finally {
  release?.();
  await browser?.close();
  await rm(stage, { recursive: true, force: true });
}
