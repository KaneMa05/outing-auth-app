import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location('verifier', pathlib.Path(__file__).parents[1] / 'scripts/ios/verify-test-results.py')
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)

REQUIRED_UI = (
    'NativePracticeNavigationTests/testBothModesPushNativePreparationAndReturnToList',
    'NativeCaptionEditorTests/testEditingKeepsDraftWhenCancelIsDismissedAndSavesCorrection',
    'NativePracticeExamplesScreenTests/testJobResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption',
    'NativePracticeExamplesScreenTests/testPersonalityResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption',
)


def fixture():
    policy = [{'name': 'testPolicy' + str(i), 'nodeIdentifier': 'Policy/testPolicy' + str(i), 'nodeType': 'Test Case', 'result': 'Passed'} for i in range(21)]
    policy += [{'name': 'testExample' + str(i), 'nodeIdentifier': 'NativePracticeExamplesTests/testExample' + str(i), 'nodeType': 'Test Case', 'result': 'Passed'} for i in range(7)]
    ui = [{'name': name.split('/')[-1] + '()', 'nodeIdentifier': name + '()', 'nodeType': 'Test Case', 'result': 'Passed'} for name in REQUIRED_UI]
    return {'totalTestCount': 32, 'passedTests': 32, 'failedTests': 0, 'skippedTests': 0}, {'testNodes': [
        {'name': 'InterviewPolicyTests', 'children': policy}, {'name': 'InterviewUITests', 'children': ui}]}


class ReleaseVerificationTests(unittest.TestCase):
    def test_all_policy_and_four_real_ui_cases_must_pass(self):
        summary, tests = fixture()
        result = verifier.verify(summary, tests, 'release-focused')
        self.assertEqual(result['policyTestsPassed'], 28)
        self.assertEqual(len(result['exampleTestsPassed']), 7)
        self.assertEqual(result['passed'], 32)

    def test_positive_policy_counts_do_not_hide_missing_failed_or_skipped_ui(self):
        for result in ('missing', 'Failed', 'Skipped'):
            for index in range(4):
                summary, tests = fixture()
                nodes = tests['testNodes'][1]['children']
                if result == 'missing':
                    del nodes[index]
                else:
                    nodes[index]['result'] = result
                with self.subTest(result=result, missing=REQUIRED_UI[index]):
                    with self.assertRaises(ValueError):
                        verifier.verify(summary, tests, 'release-focused')

    def test_incomplete_policy_bundle_blocks_release_even_when_ui_passes(self):
        summary, tests = fixture()
        del tests['testNodes'][0]['children'][0]
        with self.assertRaises(ValueError):
            verifier.verify(summary, tests, 'release-focused')


if __name__ == '__main__':
    unittest.main()
