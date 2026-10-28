#!/usr/bin/env python3
"""Deterministic local candidate, with an exact allowlist. Never installs/publishes."""
import gzip
import io
import json
import tarfile
from pathlib import Path
import hashlib

ROOT = Path(__file__).resolve().parent.parent
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

package = json.loads((ROOT / 'package.json').read_text())
assert '[ann-diagnostic]' not in (ROOT / 'lib/client.js').read_text(), 'Never package a diagnostic build'
pins = json.loads((ROOT / 'lib/compatibility.json').read_text())
assert digest(ROOT / 'lib/client.js') == pins['clientSha256']
files = ['package.json', 'cordis.patch.yml', 'README.md', 'docs/03-operations.md',
         'src/host.mjs', 'src/store.mjs', 'dev/annotator.js', 'lib/client.js', 'lib/compatibility.json']
out = ROOT / 'artifacts'
out.mkdir(exist_ok=True)
target = out / f"{package['name']}-{package['version']}.tgz"
if target.exists():
    raise SystemExit('Candidate already exists. Keep it immutable; choose a new version before packaging changes.')
tar_bytes = io.BytesIO()
with tarfile.open(fileobj=tar_bytes, mode='w', format=tarfile.USTAR_FORMAT) as archive:
    for name in sorted(files):
        source = name
        data = (ROOT / source).read_bytes()
        info = tarfile.TarInfo('package/' + name)
        info.size = len(data)
        info.mode = 0o644
        info.mtime = 0
        archive.addfile(info, io.BytesIO(data))
with target.open('xb') as handle:
    handle.write(gzip.compress(tar_bytes.getvalue(), mtime=0))
report = {'file': target.name, 'sha256': digest(target), 'bytes': target.stat().st_size,
          'package': package['name'], 'version': package['version'],
          'files': {name: digest(ROOT / name) for name in sorted(files)},
          'sourceMap': {name: name for name in sorted(files)},
          'deliveryMode': 'guarded one-click and manual fallback' if pins['oneClickValidated'] else 'manual-only; one-click disabled', 'published': False, 'installedInExistingDsh': False}
target.with_suffix('.manifest.json').write_text(json.dumps(report, indent=2) + '\n')
target.with_suffix('.sha256').write_text(report['sha256'] + '  ' + target.name + '\n')
print(json.dumps(report, indent=2))
