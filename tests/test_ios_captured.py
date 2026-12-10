import copy, importlib.util, json, pathlib, tempfile, unittest, hashlib
ROOT = pathlib.Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location('captured', ROOT / 'scripts/ios/verify-captured-release.py')
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
class CapturedReleaseTests(unittest.TestCase):
    def fixture(self, folder):
        proof = json.loads((ROOT / 'docs/releases/testflight-20261202/executed-release-ui.json').read_text())
        name = 'native/file.swift'; path = folder / name; path.parent.mkdir(); path.write_text('tested')
        digest = hashlib.sha256(path.read_bytes()).hexdigest(); proof['nativeInputs'] = {name:digest}
        manifest = {'files':[{'path':name,'sha256':digest,'sourceSha256':digest}]}
        return proof,manifest
    def test_executed_tests_and_exact_inputs_are_required(self):
        with tempfile.TemporaryDirectory() as raw:
            root = pathlib.Path(raw); proof,manifest = self.fixture(root)
            self.assertEqual(module.verify(proof,manifest,root)['passed'],5)
            bad = copy.deepcopy(proof); bad['nativeInputs']['native/file.swift']='different'
            with self.assertRaises(ValueError): module.verify(bad,manifest,root)
            bad = copy.deepcopy(proof); bad['summary']['skippedTests']=1
            with self.assertRaises(ValueError): module.verify(bad,manifest,root)
            (root/'native/file.swift').write_text('changed')
            with self.assertRaises(ValueError): module.verify(proof,manifest,root)
