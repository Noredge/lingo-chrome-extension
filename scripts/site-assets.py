"""Prepare static GitHub Pages media from the verified extension and store artwork."""
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess

project = Path(__file__).resolve().parents[1]
store = project / 'store/assets'
media = project / 'docs/media'
build = json.loads((store / 'BUILD-PROVENANCE.json').read_text())

if not shutil.which('cwebp'):
    raise SystemExit('Install the WebP tools (cwebp) to rebuild the site previews.')


def verified(path, expected):
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f'Unexpected input {path.name}. Refresh the store assets first.')
    return path


media.mkdir(parents=True, exist_ok=True)
for name in ['seal.svg', 'ink-stroke.svg', 'postmark.svg', 'flourish.svg']:
    shutil.copyfile(project / 'src' / name, media / name)

paper = 'stationery.webp'
shutil.copyfile(verified(project / 'public' / paper, build['sourceRuntime'][paper]), media / paper)
social = 'social-1280x640.png'
shutil.copyfile(verified(store / social, build['images'][social]), media / social)

for language in ['en', 'zh-CN', 'zh-TW']:
    source = store if language == 'zh-CN' else store / language
    target = media / language
    target.mkdir(exist_ok=True)
    screens = sorted(source.glob('0*-1280x800.png'))
    if [p.name[:2] for p in screens] != ['01', '02', '03', '04', '05']:
        raise ValueError(f'Incomplete screenshot gallery for {language}')
    for screen in screens:
        verified(screen, build['images'][screen.relative_to(store).as_posix()])
        preview = target / (screen.stem.removesuffix('-1280x800') + '.webp')
        subprocess.run(
            ['cwebp', '-quiet', '-q', '92', '-sharp_yuv', '-m', '6', screen, '-o', preview], check=True,
        )
    print(f'{language} · {len(screens)} previews')
