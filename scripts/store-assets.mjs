import { chromium } from 'playwright';
import { mkdtemp, cp, readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
const out = path.resolve('store/assets'),
  evidence = path.resolve(process.env.LINGO_ASSET_EVIDENCE || '../evidence/store-assets');
await mkdir(out, { recursive: true });
await mkdir(evidence, { recursive: true });
const temp = await mkdtemp(path.join(tmpdir(), 'lingo-store-')),
  ext = path.join(temp, 'extension');
await cp('dist', ext, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(ext, 'manifest.json'), 'utf8'));
manifest.host_permissions.push('http://127.0.0.1/*');
await writeFile(path.join(ext, 'manifest.json'), JSON.stringify(manifest));
// The screenshot fixtures are self-contained and never fetch artwork from the network.
async function fixture(name) {
  let page = await readFile('store/fixtures/' + name + '.html', 'utf8');
  for (const file of [
    'src/seal.svg',
    'src/postmark.svg',
    'src/ink-stroke.svg',
    'public/letter.webp',
    'public/stationery.webp',
  ]) {
    const ref = '../../' + file;
    if (!page.includes(ref)) continue;
    const mime = file.endsWith('.svg') ? 'image/svg+xml' : 'image/webp';
    page = page.replaceAll(ref, 'data:' + mime + ';base64,' + (await readFile(file)).toString('base64'));
  }
  return page;
}
const html = await fixture('showcase');
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const locales = JSON.parse(await readFile('store/fixtures/locales.json', 'utf8'));
const messages = JSON.parse(await readFile('src/messages.json', 'utf8'));
const screenshots = [];
async function capture(locale, copy) {
  const english = locale === 'en';
  const localize = (key) => (locale === 'zh-CN' ? key : messages[key][english ? 1 : 0]);
  const folder = locale === 'zh-CN' ? out : path.join(out, locale);
  await mkdir(folder, { recursive: true });
  const context = await chromium.launchPersistentContext(path.join(temp, 'profile-' + locale), {
    channel: 'chromium',
    locale,
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
  });
  context.setDefaultTimeout(9000);
  try {
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker')),
      id = worker.url().split('/')[2];
    const origin = `http://127.0.0.1:${server.address().port}`;
    const external = [];
    await context.route(/^https?:/, async (route) => {
      const url = route.request().url();
      if (url.startsWith(origin + '/')) return route.continue();
      if (url !== 'https://api.openai.com/v1/responses') {
        external.push(new URL(url).host);
        return route.abort();
      }
      const b = route.request().postDataJSON(),
        input = JSON.parse(b.input),
        t = input.source_text;
      let output;
      if (b.instructions.includes('conservative inline writing checker'))
        output = JSON.stringify({
          issues: [
            {
              source: 'has',
              replacement: 'have',
              before: 'I ',
              after: ' a plan',
              kind: 'grammar',
              reason: copy.grammar,
            },
            {
              source: 'in order to',
              replacement: 'to',
              before: 'writing ',
              after: ' share',
              kind: 'style',
              reason: copy.style,
            },
          ],
        });
      else if (b.instructions.includes('You explain words and short phrases'))
        output = JSON.stringify({
          kind: 'phrase',
          senses: [
            {
              partOfSpeech: copy.term[2],
              meaning: copy.term[3],
              usage: copy.term[4],
              collocations: english
                ? ['faire de la place pour un ami', 'faire de la place sur la table']
                : ['make room for new ideas', 'make room for rest'],
              examples: [
                {
                  text: english ? 'Tu peux me faire de la place ?' : 'Make room for a little rest.',
                  translation: copy.term[5],
                },
              ],
            },
          ],
          note: '',
        });
      else if (input.editing_request) output = 'Could you send it to me today, please?';
      else
        output = b.instructions.includes('Translate the source')
          ? t.includes(copy.term[0])
            ? copy.term[1]
            : t.includes('quiet') || t.includes('calmes')
              ? copy.translation
              : copy.draft
          : 'Can you send it to me today?';
      await route.fulfill({
        contentType: 'text/event-stream',
        body: [
          { type: 'response.output_text.delta', delta: output },
          { type: 'response.completed', response: { status: 'completed' } },
        ]
          .map((e) => 'data: ' + JSON.stringify(e) + '\n\n')
          .join(''),
      });
    });
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    const msg = (data) => options.evaluate((data) => chrome.runtime.sendMessage(data), data);
    await msg({ type: 'completeOnboarding' });
    await worker.evaluate(() => chrome.storage.local.set({ writingIntroVersion: '1.1' }));
    const config = await msg({ type: 'config' });
    assert(
      !(
        await msg({
          type: 'save',
          ...config.settings,
          key: 'fixture-store-only-key',
          model: 'gpt-6-luna',
          uiLanguage: locale,
          language: copy.language,
          languages: [...new Set([copy.language, 'English', 'Français', '简体中文'])],
          storageMode: 'session',
          dataConsent: true,
        })
      ).error,
    );
    const page = await context.newPage();
    await page.goto(origin);
    // Set the copy on the fictional page only. The extension localizes its own UI.
    const prepare = async (scene) =>
      page.evaluate(
        ({ scene, locale, copy }) => {
          document.documentElement.lang = locale;
          const set = (key, value) => {
            document.querySelector(key).textContent = value;
          };
          set('.tag', copy.tag);
          set('#headline', copy.headings[scene]);
          set('#lead', copy.captions[scene]);
          set('.eyebrow', copy.labels[scene === 2 ? 2 : 0]);
          set('.toolbar', copy.labels[1]);
          set('.bottom span', copy.foot[0]);
          set('.bottom span:last-child', copy.foot[1]);
          set('.reading .note', copy.notes[scene]);
          set('.mail .note', copy.notes[1]);
          const english = locale === 'en';
          if (english) {
            set('h2', 'Un peu de place pour l’essentiel.');
            set('#translate', 'Les moments les plus calmes restent souvent en mémoire.');
            set('#translate + p', 'Respire. Garde un peu de place pour l’inattendu.');
          }
          if (scene === 3) {
            const term = document.createElement('span');
            term.id = 'term';
            term.textContent = copy.term[0];
            document
              .querySelector('#translate')
              .replaceChildren(
                english ? 'Pense à ' : 'Remember to ',
                term,
                english ? ' aux choses qui comptent.' : ' the things that matter.',
              );
          }
          if (scene === 1) document.body.classList.add('mode-mail');
          if (scene === 2) {
            document.body.classList.replace('mode-mail', 'mode-inline');
            const textarea = document.createElement('textarea');
            textarea.setAttribute('aria-label', copy.labels[2]);
            textarea.value = 'I has a plan. I am writing in order to share it.';
            document.querySelector('h2').replaceWith(textarea);
            document.querySelector('#translate + p').remove();
            document.querySelector('#translate').remove();
          }
        },
        { scene, locale, copy },
      );
    await prepare(0);
    const host = page.locator('#lingo-extension-root');
    const select = async (selector) => {
      await page.locator(selector).evaluate((el) => {
        el.closest('[contenteditable]')?.focus();
        const r = document.createRange();
        r.selectNodeContents(el);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }));
      });
      await host.locator('.launcher').click();
      await host
        .locator('.translate-actions')
        .getByRole('button', { name: localize('复制'), exact: true })
        .waitFor();
    };
    const move = async (xTarget = 810, yTarget = 196) => {
      const r = await host.locator('.panel').boundingBox(),
        h = await host.locator('.drag-handle').boundingBox();
      const x = h.x + 100,
        y = h.y + 20;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + xTarget - r.x, y + yTarget - r.y, { steps: 8 });
      await page.mouse.up();
      await page.mouse.move(750, 760);
    };
    const shot = async (name, target = page) => {
      await target.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      });
      const overflow = await target.evaluate(() => {
        const bounds = (sel) => document.querySelector(sel)?.getBoundingClientRect();
        const panel = document
          .querySelector('#lingo-extension-root')
          ?.shadowRoot?.querySelector('.panel')
          ?.getBoundingClientRect();
        const card = document
          .querySelector('#lingo-inline-root')
          ?.shadowRoot?.querySelector('.detail')
          ?.getBoundingClientRect();
        const root = document.documentElement;
        const heading = bounds('#headline');
        return (
          root.scrollWidth > innerWidth ||
          (heading &&
            (heading.height > 66 ||
              [...document.querySelectorAll('.keepsake')].some(
                (image) => image.getBoundingClientRect().bottom > bounds('footer').top,
              ))) ||
          [panel, card].some(
            (b) => b && (b.x < 0 || b.y < 0 || b.right > innerWidth || b.bottom > innerHeight),
          )
        );
      });
      assert(!overflow, locale + ' ' + name + ' content clipped');
      const file = path.join(folder, name);
      await target.screenshot({ path: file, animations: 'disabled' });
      screenshots.push(path.relative(out, file));
      console.log(locale, name);
    };
    await select('#translate');
    await host.locator('.translate-text').filter({ hasText: copy.translation }).waitFor();
    await move();
    await shot('01-translation-1280x800.png');
    await host.getByRole('button', { name: localize('关闭'), exact: true }).click();
    await prepare(1);
    await select('#rewrite');
    await host.locator('.rewrite-options > summary').click();
    await host.getByRole('button', { name: localize('校对'), exact: true }).click();
    await host
      .locator('.write-actions')
      .getByRole('button', { name: localize('复制'), exact: true })
      .waitFor();
    await host.locator('.write-actions .turn-refine').click();
    await host.locator('.write-followup textarea').fill(copy.request);
    await host.locator('.write-followup .refine-submit').click();
    await host.locator('.write-conversation [data-version="1"]').waitFor();
    await host
      .locator('.write-actions')
      .getByRole('button', { name: localize('复制'), exact: true })
      .waitFor();
    assert(!(await host.locator('.source').evaluate((e) => e.open)));
    await host.locator('.body').evaluate((e) => (e.scrollTop = 0));
    await move(810, 78);
    await shot('02-refinement-1280x800.png');
    await host.getByRole('button', { name: localize('关闭'), exact: true }).click();
    await prepare(2);
    const prefs = await msg({ type: 'inlineSettings' });
    assert(
      !(
        await msg({
          type: 'inlineSettingsAction',
          action: 'defaults',
          autoCheck: true,
          includeStyle: true,
          revision: prefs.defaults.revision,
        })
      ).error,
    );
    await page.locator('.reading textarea').focus();
    const inline = page.locator('#lingo-inline-root');
    await inline.locator('.mark').first().waitFor({ timeout: 15000 });
    assert.equal(await inline.locator('.mark').count(), 2);
    const mark = await inline.locator('.mark').first().boundingBox();
    await page.mouse.move(mark.x + mark.width / 2, mark.y - 5);
    await inline.locator('.detail').waitFor();
    await shot('03-inline-suggestions-1280x800.png');
    await page.mouse.move(1200, 760);
    await page.locator('.reading textarea').blur();
    await options.reload();
    await options.locator('#tab-writing').click();
    await options.locator('#personal-dictionary').waitFor();
    await options.locator('#checking input:checked').first().waitFor({ state: 'attached' });
    assert.equal(await options.locator('html').getAttribute('lang'), locale);
    await shot('04-writing-settings-1280x800.png', options);
    // Keep the normal feature UI untouched; a synthetic page demonstrates the lookup selection.
    await page.reload();
    await prepare(3);
    await select('#term');
    await host.locator('[data-tool=lookup]').click();
    await host.locator('.lookup-sense').waitFor();
    assert(!(await host.locator('.source').evaluate((e) => e.open)));
    await host.locator('.lookup-sense').filter({ hasText: copy.term[3] }).waitFor();
    const lookupBox = await host.locator('.panel').boundingBox();
    await move(810, Math.round((800 - lookupBox.height) / 2));
    await shot('05-words-and-phrases-1280x800.png');
    // Completion title evidence, captured from the real guide without altering its DOM.
    await options.locator('#setup-restart').click();
    await options.locator('[data-guide-step="5"]').click();
    await options.getByRole('heading', { name: localize('试试这些写作功能'), exact: true }).waitFor();
    await options.screenshot({ path: path.join(evidence, 'guide-ready-' + locale + '.png') });
    assert.deepEqual(external, []);
  } catch (error) {
    for (const [i, p] of context.pages().entries())
      await p.screenshot({ path: path.join(evidence, `asset-failure-${locale}-${i}.png`) }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}
async function promos() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(await fixture('promo'));
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode()));
    });
    for (const [width, height, name] of [
      [440, 280, 'promo-440x280'],
      [1400, 560, 'marquee-1400x560'],
      [1280, 640, 'social-1280x640'],
    ]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: path.join(out, name + '.png') });
    }
  } finally {
    await browser.close();
  }
}
try {
  for (const [locale, copy] of Object.entries(locales)) await capture(locale, copy);
  assert.equal(screenshots.length, 15);
  await promos();
  await cp('public/icons/128.png', path.join(out, 'icon-128.png'));
  const hash = async (file) =>
    createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
  const sourceRuntime = {};
  for (const name of await readdir('dist', { recursive: true })) {
    try {
      sourceRuntime[name] = await hash(path.join('dist', name));
    } catch (e) {
      if (e.code !== 'EISDIR') throw e;
    }
  }
  const images = {};
  for (const name of [
    ...screenshots,
    'icon-128.png',
    'promo-440x280.png',
    'marquee-1400x560.png',
    'social-1280x640.png',
  ].sort())
    if (name.endsWith('.png')) images[name] = await hash(path.join(out, name));
  await writeFile(
    path.join(out, 'BUILD-PROVENANCE.json'),
    JSON.stringify(
      {
        extensionVersion: manifest.version,
        versionName: manifest.version_name,
        sourceRuntime,
        images,
        fixtureOnly: true,
        manifestDifference:
          'Only the isolated screenshot copy adds local fixture host permission; all UI/runtime code matches dist.',
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    'Created 15 screenshots, two promotional images, a social preview and an icon for',
    manifest.version,
  );
} finally {
  server.close();
  await rm(temp, { recursive: true, force: true });
}
