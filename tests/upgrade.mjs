import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

// Exercise a browser restart with the same ID, profile and unpacked directory.
// An optional previous release is only ever read and copied into this sandbox.
const current = resolve(process.env.LINGO_QA_BUILD || 'dist');
const previous = process.env.LINGO_UPGRADE_FROM;
const dir = await mkdtemp(join(tmpdir(), 'lingo-upgrade-'));
const ext = join(dir, 'extension');
const manifestPath = join(ext, 'manifest.json');
const requests = [], errors = [];
let browser, page, extensionId;

async function launch() {
  browser = await chromium.launchPersistentContext(join(dir, 'profile'), {
    channel: 'chromium', headless: true, locale: 'zh-CN',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`]
  });
  browser.setDefaultTimeout(9000);
  await browser.route(/^https?:/, route => {
    requests.push(new URL(route.request().url()).hostname);
    return route.abort();
  });
  browser.on('page', p => p.on('pageerror', error => errors.push(error.message)));
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const url = new URL(worker.url());
  const fresh = !extensionId;
  extensionId ??= url.host;
  assert.equal(url.host, extensionId);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version), manifest.version);
  assert.equal(url.pathname, '/' + manifest.background.service_worker);
  const optionsUrl = new URL('options.html', url).href;
  if (fresh) {
    // First install opens options itself. Opening a competing tab can interrupt
    // the navigation Chrome is already performing.
    const deadline = Date.now() + 9000;
    while (!(page = browser.pages().find(p => p.url() === optionsUrl))) {
      assert(Date.now() < deadline, 'First install did not open options');
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  } else {
    page = await browser.newPage();
    await page.goto(optionsUrl);
  }
  return worker;
}

async function message(data) {
  const response = await page.evaluate(m => chrome.runtime.sendMessage(m), data);
  assert(!response?.error, response?.error);
  return response;
}
async function snapshot() {
  return {
    config: await message({ type: 'config' }),
    presets: await message({ type: 'presetState' }),
    dictionary: await message({ type: 'dictionaryState' }),
    inline: await message({ type: 'inlineSettings' })
  };
}

try {
  await cp(previous || current, ext, { recursive: true });
  const old = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!previous) {
    // Stand in for the fixed worker URL used by previous builds. The sentinel
    // detects stale JS even if getManifest() already reports the new version.
    const worker = join(ext, old.background.service_worker);
    const legacy = await readFile(worker, 'utf8');
    old.version = old.version_name = '1.1.2';
    old.background.service_worker = 'background.js';
    await writeFile(join(ext, 'background.js'), 'globalThis.legacyLingoWorker = true;\n' + legacy);
    await writeFile(manifestPath, JSON.stringify(old));
  }
  const oldWorker = await launch();
  if (!previous) assert(await oldWorker.evaluate(() => globalThis.legacyLingoWorker));
  await page.locator('#setup-dialog').waitFor();
  await message({ type: 'completeOnboarding' });
  const { settings } = await message({ type: 'config' });
  const key = 'fictional-device-only';
  await message({ type: 'save', ...settings, storageMode: 'device', model: 'paper-sample',
    name: 'Fictional studio', language: 'English', uiLanguage: 'zh-TW', key, dataConsent: true });
  await message({ type: 'dictionaryAction', action: 'add', word: 'Torrington', revision: 0 });
  const presets = await message({ type: 'presetState' });
  await message({ type: 'presetAction', action: 'save', revision: presets.revision,
    name: 'Short', instruction: 'Shorten the paragraph.' });
  const { defaults } = await message({ type: 'inlineSettings' });
  await message({ type: 'inlineSettingsAction', action: 'defaults', ...defaults, autoCheck: true });
  await page.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, blockedHosts: ['saved.example'] } });
  });
  const before = await snapshot();
  assert(before.config.hasKey && before.config.onboardingComplete && before.inline.defaults.autoCheck);
  assert.equal(before.config.storageMode, 'device');
  assert.equal(before.config.settings.uiLanguage, 'zh-TW');
  assert.deepEqual(before.dictionary.words, ['Torrington']);
  assert(JSON.stringify(before.presets).includes('Shorten the paragraph.'));
  await browser.close();
  browser = null;
  await rename(ext, join(dir, 'prior'));
  await cp(current, ext, { recursive: true });
  const worker = await launch();
  const name = new URL(worker.url()).pathname.slice(1);
  const hash = createHash('sha256').update(await readFile(join(ext, name))).digest('hex').slice(0, 16);
  assert.equal(name, `background-${hash}.js`);
  assert.equal(await worker.evaluate(() => !!globalThis.legacyLingoWorker), false);
  await page.locator('html[lang="zh-TW"]').waitFor();
  await page.locator('#key-status').waitFor();
  assert.equal(await page.locator('#setup-dialog').isVisible(), false);
  const after = await snapshot();
  assert.deepEqual(after.config.features, { translationEnabled: true, writingEnabled: true });
  assert.equal(after.config.connectionState, 'untested');
  console.log('PASS current worker, settings and connection state after in-place upgrade from',
    previous ? old.version_name || old.version : 'simulated prior build');

  for (const k of ['settings', 'storageMode', 'hasKey', 'activeServiceId', 'profileName',
                    'onboardingComplete', 'profiles', 'dataConsent']) {
    assert.deepEqual(after.config[k], before.config[k], k);
  }
  before.inline.defaults.triggerVisibility ??= 'issues';
  for (const k of ['presets', 'dictionary', 'inline']) assert.deepEqual(after[k], before[k], k);
  assert.equal(await page.locator('#model').inputValue(), 'paper-sample');
  assert.equal(await page.locator('#api-key').inputValue(), '');
  assert.equal(await page.locator('#blocked button').count(), 1);
  await page.locator('#tab-writing').click();
  await page.locator('#dictionary-list button').waitFor();
  assert((await page.locator('#dictionary-list').textContent()).includes('Torrington'));
  console.log('PASS kept encrypted fixture, language, service, consent, automatic checks, paused site, preset and dictionary');
  assert(!JSON.stringify([before, after]).includes(key));
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log('PASS no repeated onboarding, plaintext key in public config, observed requests or page errors');
} finally {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
}
