"""Require executed specialty-track and complete related-field XCTest cases."""
import json
from pathlib import Path
import importlib.util

spec = importlib.util.spec_from_file_location('verify_tests', Path(__file__).with_name('verify-test-results.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
output = Path('artifacts/ios-cloud')
summary = json.loads((output / 'test-summary.json').read_text())
tests = json.loads((output / 'test-results.json').read_text())
cases = list(module.test_cases(tests))
required = ['testSpecialtyPracticeKeepsNamedTrackAndLegacyOtherScope', 'testEveryRelatedFieldIsAvailableAcrossRegisteredTracks']
for name in required:
    matched = [case for case, parents in cases if name in '/'.join(parents + (str(case.get('nodeIdentifier', '')),))]
    if not matched or any(case.get('result') != 'Passed' for case in matched):
        raise SystemExit('Required practice field test did not pass: ' + name)
if summary.get('failedTests') != 0 or summary.get('passedTests', 0) == 0:
    raise SystemExit('Native regression tests did not pass')
report = {'passed': summary['passedTests'], 'failed': 0, 'requiredPassed': required}
(output / 'practice-fields-verification.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
