"""Verify already-executed local Release tests against the exact native delivery inputs."""
import hashlib
import importlib.util
import json
from pathlib import Path

spec = importlib.util.spec_from_file_location('results', Path(__file__).with_name('verify-test-results.py'))
results = importlib.util.module_from_spec(spec)
spec.loader.exec_module(results)


def verify(proof, manifest, root=Path('.')):
    if proof.get('kind') != 'executed-testflight-release-ui' or proof.get('configuration') != 'Release' or proof.get('compilationCondition') != 'INTERVIEW_TEST_APP':
        raise ValueError('Invalid executed Release evidence')
    native = {entry['path']: entry for entry in manifest['files'] if entry['path'].startswith('native/')}
    if set(proof['nativeInputs']) != set(native):
        raise ValueError('Native source set differs from executed tests')
    for name, entry in native.items():
        if proof['nativeInputs'][name] != entry.get('sourceSha256', entry['sha256']):
            raise ValueError('Untested native source change: ' + name)
        if hashlib.sha256((root / name).read_bytes()).hexdigest() != entry['sha256']:
            raise ValueError('Delivery native file changed: ' + name)
    return results.verify(proof['summary'], proof['tests'], 'testflight-focused')


if __name__ == '__main__':
    proof = json.loads(Path('docs/releases/testflight-20261202/executed-release-ui.json').read_text())
    manifest = json.loads(Path('store-release-source.json').read_text())
    report = verify(proof, manifest)
    print(json.dumps({'source': proof['testedSourceCommit'], 'executedLocalReleaseTests': report['passed'], 'skipped': report['skipped'], 'remoteGUIUsed': False, 'nativeSourceFilesVerified': len(proof['nativeInputs'])}))
