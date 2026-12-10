"""Reject missing XCTest execution before an iOS verification can succeed."""
import argparse
import json
from pathlib import Path


def test_cases(value, parents=()):
    if isinstance(value, dict):
        names = parents + (str(value.get('name', '')),)
        if value.get('nodeType') == 'Test Case':
            yield value, names
        for child in value.values():
            if isinstance(child, (dict, list)):
                yield from test_cases(child, names)
    elif isinstance(value, list):
        for child in value:
            yield from test_cases(child, parents)


def verify(summary, tests, selection='all'):
    def count(key, default=None):
        value = summary.get(key, default)
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise ValueError('Missing or invalid XCTest count: ' + key)
        return value

    total, passed, failed = count('totalTestCount'), count('passedTests'), count('failedTests')
    if total == 0 or passed == 0 or failed != 0:
        raise ValueError(f'XCTest did not pass: total={total}, passed={passed}, failed={failed}')
    cases = list(test_cases(tests))
    if not cases:
        raise ValueError('XCTest result tree has no executed test cases')
    example_tests, policy_tests, passed_identities = set(), set(), set()
    for case, parents in cases:
        identity = str(case.get('nodeIdentifier') or case.get('name', ''))
        full_identity = '/'.join(parents + (identity,))
        if case.get('result') == 'Passed':
            passed_identities.add(full_identity)
            if 'InterviewPolicyTests' in full_identity:
                policy_tests.add(identity)
        if 'NativePracticeExamplesTests' in full_identity:
            if case.get('result') != 'Passed':
                raise ValueError('Required example regression did not pass: ' + identity)
            example_tests.add(identity)
    if selection in ('all', 'release-focused') and len(example_tests) < 7:
        raise ValueError(f'Expected seven passing NativePracticeExamplesTests; found {len(example_tests)}')
    if selection == 'release-focused':
        required_ui = (
            'NativePracticeNavigationTests/testBothModesPushNativePreparationAndReturnToList',
            'NativeCaptionEditorTests/testEditingKeepsDraftWhenCancelIsDismissedAndSavesCorrection',
            'NativePracticeExamplesScreenTests/testJobResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption',
            'NativePracticeExamplesScreenTests/testPersonalityResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption',
        )
        if len(policy_tests) < 28:
            raise ValueError(f'Expected 28 passing policy tests; found {len(policy_tests)}')
        for required in required_ui:
            if not any(required in identity for identity in passed_identities):
                raise ValueError('Required release UI regression did not pass: ' + required)
    if selection == 'testflight-focused':
        required_ui = (
            'InterviewTestFlightStartupUITests/testReleaseStartsInterviewTestAppWithoutLaunchArguments',
            'InterviewEnvironmentUITests/testEnvironmentChecksBlockStartUntilCompleted',
            'InterviewFocusedLiveUITests/testVoiceOnlyInterviewKeepsCameraLargeAndHidesQuestionCaptionsAndTime',
            'InterviewQuotaMenuUITests/testMenuShowsAllowanceAndRequiresConfirmationWithoutChargingOnClose',
            'InterviewFinalFeedbackUITests/testFeedbackGroupsQuestionTranscriptAndJobEvidence',
            'InterviewFixedVoiceUITests/testSelectorHiddenForOrdinaryPreviewAndExplicitlyOptedInForAuthorizedFixture',
            'NativePracticeAnswerStatusUITests/testJobSavedAnswersFilterWithFavoritesAndFields',
            'NativePracticeAnswerStatusUITests/testPersonalitySavedAnswersFilterWithFavoritesAndFields',
            'FocusedPracticeEntryUITests/testAIEntryKeepsItsExistingTypedNavigationPath',
            'FocusedPracticeEntryUITests/testJobEntryFromActualTestFlightRoot',
            'FocusedPracticeEntryUITests/testPersonalityEntryFromActualTestFlightRoot',
            'InterviewFinalFeedbackUITests/testDetailedFeedbackSeparatesMyAnswerFromThreeFeedbackSections',
            'InterviewFinalFeedbackUITests/testFinishedInterviewReturnsToTheExistingMockMenu',
            'InterviewEnvironmentUITests/testMissingFirstQuestionReturnsToPreparationInsteadOfEmptyFeedback',
            'InterviewFeedbackProgressUITests/testPartialFeedbackShowsHonestRemainingProgressAndKeepsAnswersAvailable',
            'InterviewFeedbackProgressUITests/testUnknownResultShowsFriendlyStatusAndReadOnlyRefreshRecovers',
            'InterviewFeedbackProgressUITests/testFeedbackRetryRequiresConfirmationAndKeepsSavedAnswers',
            'InterviewFeedbackProgressUITests/testQuestionDeliveryFailureIsClearlyShownOnTheInterruptedResult',
            'InterviewFeedbackProgressUITests/testTwoSecondAnswerCountdownIsShownInTheLivePreview',
            'InterviewPreparationSkipUITests/testOrdinaryPreparationHasNoSkipEntry',
            'InterviewPreparationSkipUITests/testApprovedRandomEntryOpensAudioOnlyWithoutSpeakerMicOrCameraConfirmation',
            'InterviewPreparationSkipUITests/testApprovedFixedEntryRetainsItsExplicitSelection',
            'InterviewPreparationSkipUITests/testApprovedAccountCanLeaveTheBlockedMicrophonePreparation',
        )
        if total < len(required_ui) or passed < len(required_ui) or count('skippedTests', 0) != 0:
            raise ValueError('TestFlight requires all selected executed Release UI tests, none skipped')
        for required in required_ui:
            if not any(required in identity for identity in passed_identities):
                raise ValueError('Required TestFlight Release UI regression did not pass: ' + required)
    if selection == 'testflight-focused':
        startup = [identity for identity in passed_identities if 'InterviewCallStartupTests/' in identity]
        if len(startup) != 12:
            raise ValueError('Expected all 12 first-question startup policy checks')
    if selection == 'testflight-focused':
        for suite, expected in [('InterviewCompletionPolicyTests', 8), ('InterviewFeedbackMonitoringPolicyTests', 12), ('InterviewDeliveryPolicyTests', 4), ('InterviewPreparationMicRecoveryTests', 10), ('InterviewPreparationSkipTests', 12), ('InterviewApprovedAudioPolicyTests', 28), ('InterviewRemoteAudioGateTests', 2), ('InterviewRecordedAnswerPlaybackTests', 14)]:
            matching = [identity for identity in passed_identities if suite + '/' in identity]
            if len(matching) != expected:
                raise ValueError('Missing final Release policy checks: ' + suite)
        if total != 188 or passed != 188:
            raise ValueError('Expected all 174 prior Release checks plus 14 recording playback checks')
    return {'total': total, 'passed': passed, 'failed': failed, 'skipped': count('skippedTests', 0),
            'testCaseCount': len(cases), 'exampleTestsPassed': sorted(example_tests),
            'policyTestsPassed': len(policy_tests), 'selection': selection}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('summary', type=Path)
    parser.add_argument('tests', type=Path)
    parser.add_argument('--selection', choices=('all', 'caption-editor', 'policy', 'release-focused', 'testflight-focused'), default='all')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    try:
        report = verify(json.loads(args.summary.read_text(encoding='utf-8')), json.loads(args.tests.read_text(encoding='utf-8')), args.selection)
    except (OSError, ValueError, TypeError, AttributeError) as error:
        raise SystemExit('Invalid XCTest results: ' + str(error))
    encoded = json.dumps(report, indent=2) + '\n'
    if args.output:
        args.output.write_text(encoded, encoding='utf-8')
    print(encoded, end='')


if __name__ == '__main__':
    main()
