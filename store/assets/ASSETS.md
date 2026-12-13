# Lingo · Chrome Web Store

Run `npm run build` and `npm run store:assets` to capture the current interface in a temporary Chromium profile. The only added permission in the test copy is the loopback site hosting the sample letter. The extension renders its own controls. Sample letters, dictionary entries and replies are fictional. The script intercepts service requests and never uses a live key.

| Directory | Language | Content |
| --- | --- | --- |
| [en](en/) | English | French reading examples and English writing |
| [./](./) | 简体中文 | 英文来信、短语与邮件草稿 |
| [zh-TW](zh-TW/) | 繁體中文 | 英文來信、片語與郵件草稿 |

Each set contains five 1280 × 800 RGB PNGs in order of use in the store. The images show translation, a follow-up edit, an inline suggestion, writing preferences and a phrase lookup. The fourth screenshot shows a profile that has enabled automatic checks and optional style suggestions. Both are off by default.

The icon comes from the packaged 128 px icon. The 440 × 280 tile and 1400 × 560 marquee use the same stationery illustration as Settings. The 1280 × 640 image is for link previews. The two watercolor illustrations were generated for Lingo and ship locally. The logo, pen stroke and postmark are SVGs in `src/`.

`BUILD-PROVENANCE.json` records the SHA-256 of the complete source build and each store image. The exact pixels of new screenshots depend on the installed system fonts and browser. The package script checks that the recorded images match the current runtime before creating the ZIP.

Run `python3 scripts/site-assets.py` with the WebP command-line tools installed to refresh the illustrated guide and the README previews from these images. This leaves the store PNGs unchanged. The shared guide stylesheet is in `docs/site.css`. Keep the five examples in the same order in `docs/index.html`, `docs/en.html` and `docs/zh-TW.html`.
