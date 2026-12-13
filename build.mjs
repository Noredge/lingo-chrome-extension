import { build } from 'vite';
import { createHash } from 'node:crypto';
import { rm, mkdir, cp, readFile, rename, writeFile } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
for (const name of ['content', 'toolbar-probe', 'background']) {
  await build({
    configFile: false, publicDir: false,
    build: {
      outDir: 'dist', emptyOutDir: false, minify: false,
      lib: {
        entry: `src/${name}.ts`, name: 'Lingo',
        formats: [name === 'background' ? 'es' : 'iife'],
        fileName: () => `${name}.js`
      }
    }
  });
}
await build({
  configFile: false, publicDir: false, base: './',
  build: {
    outDir: 'dist', emptyOutDir: false, minify: false,
    rollupOptions: { input: ['options.html', 'popup.html', 'sidepanel.html'] }
  }
});
await cp('public', 'dist', { recursive: true });
await cp('LICENSE', 'dist/LICENSE');

// Chromium can reuse the previous worker when unpacked files are replaced
// in place between launches. Change its URL whenever the bundled code changes.
const manifestPath = 'dist/manifest.json';
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const entry = 'dist/' + manifest.background.service_worker;
const hash = createHash('sha256').update(await readFile(entry)).digest('hex').slice(0, 16);
manifest.background.service_worker = `background-${hash}.js`;
await rename(entry, 'dist/' + manifest.background.service_worker);
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
