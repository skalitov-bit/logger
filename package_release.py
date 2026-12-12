"""Package built Logger artifacts for GitHub, excluding captures and local state."""
import argparse
import hashlib
import io
import json
import pathlib
import shutil
import tarfile
import zipfile

root = pathlib.Path(__file__).resolve().parent
spec = json.loads((root / 'apps/logger/app.json').read_text(encoding='utf-8'))
version = spec['version']
parser = argparse.ArgumentParser()
parser.add_argument('--out', type=pathlib.Path, default=root / 'release-out' / version)
out = parser.parse_args().out.resolve()
out.mkdir(parents=True, exist_ok=True)
helper_root = root / 'native/logger'
helper = json.loads((helper_root / 'component.json').read_text(encoding='utf-8'))
helper_name = f'{helper["id"]}@{helper["version"]}.tgz'
helper_artifact = root / 'dist' / helper_name
if not helper_artifact.exists():
    for entry in helper['files']:
        entry['sha256'] = hashlib.sha256((helper_root / 'files' / entry['path']).read_bytes()).hexdigest()
    with tarfile.open(helper_artifact, 'w:gz') as archive:
        raw = (json.dumps(helper, indent=2) + '\n').encode()
        info = tarfile.TarInfo('component.json'); info.size = len(raw); info.mode = 0o644
        archive.addfile(info, io.BytesIO(raw))
        for folder in ('files', 'units'):
            for file in sorted((helper_root / folder).iterdir()):
                raw = file.read_bytes(); info = tarfile.TarInfo(folder + '/' + file.name)
                info.size = len(raw); info.mode = 0o644
                archive.addfile(info, io.BytesIO(raw))

def artifact(name):
    file = root / 'dist' / name
    return {'name': name, 'url': name, 'size': file.stat().st_size,
            'sha256': hashlib.sha256(file.read_bytes()).hexdigest()}

catalog = {'schema': 2, 'components': [{
    'id': spec['id'], 'kind': 'app', 'title': spec['title'], 'version': version,
    'description': spec['description'], 'mguHmi': ['ID7'], 'uninstallable': True,
    'requires': {'45e-logger-share': helper['version'], 'idrive7-renderd': '2.1.18', 'mgu-inputgate': '1.1.0'},
    'artifact': artifact(f'{spec["id"]}@{version}.tgz')
}, {**{k: helper[k] for k in ('id', 'kind', 'title', 'description', 'version', 'mguHmi', 'uninstallable', 'requires')},
    'artifact': artifact(helper_name)}]}

with zipfile.ZipFile(out / f'Logger-{version}.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    archive.writestr('mgu-repo/logger/catalog.json', json.dumps(catalog, indent=2))
    for c in catalog['components']:
        name = c['artifact']['name']; archive.write(root / 'dist' / name, 'mgu-repo/logger/' + name)
    for name in ('README.md', 'LICENSE'):
        archive.write(root / name, name)

with zipfile.ZipFile(out / f'Logger-source-{version}.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    for folder in ('apps', 'kit', 'native', 'test-vendor'):
        for file in sorted((root / folder).rglob('*')):
            if file.is_file() and '__pycache__' not in file.parts:
                archive.write(file, file.relative_to(root).as_posix())
    for name in ('README.md', 'LICENSE', 'RELEASE-NOTES.md', 'CHANNEL-SOURCES.txt', 'check-package.js', 'test-vin.js', 'test-logger015.js', 'test-profiles.js', 'test-slow-diagnostics.js', 'test-connection-diagnostics.js', 'test-fuel-quality.js', 'test-gauge-alerts.js', 'test-gauge-order.js', 'test-mixture-units.js', 'test-share-network.js', 'test-share.js', 'test-fuel-labels.js', 'test-gpu-interface.js', 'package_release.py', '.gitignore'):
        archive.write(root / name, name)

for name in (f'{spec["id"]}@{version}.mgu', f'{spec["id"]}@{version}.tgz', helper_name):
    shutil.copyfile(root / 'dist' / name, out / name)
shutil.copyfile(root / 'README.md', out / 'README.md')
checks = [hashlib.sha256(p.read_bytes()).hexdigest() + '  ' + p.name
          for p in sorted(out.iterdir()) if p.is_file() and p.name != 'SHA256SUMS.txt']
(out / 'SHA256SUMS.txt').write_text('\n'.join(checks) + '\n', encoding='utf-8')
print(json.dumps({'version': version, 'output': str(out), 'files': [p.name for p in sorted(out.iterdir())]}, indent=2))
