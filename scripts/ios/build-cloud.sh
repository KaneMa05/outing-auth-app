#!/usr/bin/env bash
set -euo pipefail

[[ "$(uname -s)" == Darwin ]] || { printf '%s\n' 'This build runs on cloud macOS, not Windows.' >&2; exit 1; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
app_dir="$root/native/ios/App"
output="$root/artifacts/ios-cloud"
build_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/ronpark-ios.XXXXXX")
mkdir -p "$output"

run_logged() {
  local log_file=$1
  shift
  local command_status
  if "$@" 2>&1 | tee "$log_file"; then
    return 0
  else
    command_status=$?
    return "$command_status"
  fi
}

collect_evidence() {
  code=$?
  trap - EXIT
  if [[ -d "$build_dir/NativeTests.xcresult" ]]; then
    xcrun xcresulttool export attachments --path "$build_dir/NativeTests.xcresult" \
      --output-path "$output/screenshots" > "$output/attachment-export.log" 2>&1 || true
    ditto -c -k --keepParent "$build_dir/NativeTests.xcresult" "$output/NativeTests.xcresult.zip" || true
  fi
  python3 - "$output" "$code" <<'PY'
import json, os, pathlib, sys
out = pathlib.Path(sys.argv[1])
(out / 'build-status.json').write_text(json.dumps({
    'success': sys.argv[2] == '0', 'exitCode': int(sys.argv[2]),
    'commit': os.environ.get('GITHUB_SHA', ''), 'signedForDevice': False,
    'paidAIRequests': False, 'deploymentPerformed': False,
    'note': 'Simulator app and unsigned archive only. Neither is an installable signed iPhone IPA.'
}, indent=2) + '\n')
PY
  exit "$code"
}
trap collect_evidence EXIT

cd "$app_dir"
run_logged "$output/project-generation.log" xcodegen generate --spec project.yml
project="$app_dir/RonparkStudy.xcodeproj"
common=(-project "$project" -scheme RonparkStudy -clonedSourcePackagesDirPath "$build_dir/packages")
configuration=Debug
build_flags=(CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO)
if [[ "${RONPARK_IOS_TEST_SELECTION:-all}" == "testflight-focused" ]]; then
  configuration=Release
  build_flags+=(ENABLE_TESTABILITY=YES 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) INTERVIEW_TEST_APP')
fi
run_logged "$output/package-resolution.log" xcodebuild "${common[@]}" -resolvePackageDependencies

# No Apple account, certificate, OpenAI key, or production login is supplied to this job.
xcrun simctl list devices available --json > "$output/simulators.json"
simulator=$(python3 "$root/scripts/ios/select-simulator.py" \
  --os-version "${RONPARK_IOS_SIMULATOR_OS:-}" --device-name "${RONPARK_IOS_SIMULATOR_NAME:-}" < "$output/simulators.json")
# Compile before waiting for simulator startup so source errors fail early.
run_logged "$output/simulator-build.log" xcodebuild "${common[@]}" build-for-testing -configuration "$configuration" \
  -destination "platform=iOS Simulator,id=$simulator" -destination-timeout 120 \
  -parallel-testing-enabled NO -maximum-concurrent-test-simulator-destinations 1 \
  -derivedDataPath "$build_dir/derived" \
  "${build_flags[@]}"

if [[ "${RONPARK_IOS_SIMULATOR_PREWARM:-0}" == "1" ]]; then
  run_logged "$output/simulator-prewarm.log" python3 "$root/scripts/ios/prepare-simulator.py" \
    "$simulator" "$output/simulator-ready.png" --timeout 180
else
  xcrun simctl boot "$simulator" || true
  xcrun simctl bootstatus "$simulator" -b
fi
# Empty positional parameters remain safe under macOS Bash 3.2 with nounset.
set --
case "${RONPARK_IOS_TEST_SELECTION:-all}" in
  all) ;;
  testflight-focused) set -- -only-testing:InterviewPolicyTests \
    -only-testing:InterviewUITests/InterviewTestFlightStartupUITests \
    -only-testing:InterviewUITests/InterviewEnvironmentUITests \
    -only-testing:InterviewUITests/InterviewFocusedLiveUITests \
    -only-testing:InterviewUITests/InterviewQuotaMenuUITests \
    -only-testing:InterviewUITests/InterviewFinalFeedbackUITests \
    -only-testing:InterviewUITests/InterviewFixedVoiceUITests \
    -only-testing:InterviewUITests/FocusedPracticeEntryUITests \
    -only-testing:InterviewUITests/InterviewDatedRecordsUITests \
    -only-testing:InterviewUITests/InterviewFeedbackProgressUITests \
    -only-testing:InterviewUITests/InterviewLocalVideoUITests \
    -only-testing:InterviewUITests/InterviewRecordsUITests \
    -only-testing:InterviewUITests/NativePracticeAnswerStatusUITests \
    -only-testing:InterviewUITests/InterviewPreparationSkipUITests ;;
  caption-editor) set -- -only-testing:InterviewUITests/NativeCaptionEditorTests ;;
  policy) set -- -only-testing:InterviewPolicyTests ;;
  release-focused) set -- -only-testing:InterviewPolicyTests \
    -only-testing:InterviewUITests/NativePracticeNavigationTests \
    -only-testing:InterviewUITests/NativeCaptionEditorTests \
    -only-testing:InterviewUITests/NativePracticeExamplesScreenTests ;;
  *) printf '%s\n' 'Unknown native test selection.' >&2; exit 1 ;;
esac
test_command=(xcodebuild)
if [[ "${RONPARK_IOS_TEST_SELECTION:-all}" == "testflight-focused" ]]; then
  test_command=(python3 "$root/scripts/ios/run-bounded.py" --seconds 600 -- xcodebuild)
  set -- "$@" -test-timeouts-enabled YES -default-test-execution-time-allowance 120 -maximum-test-execution-time-allowance 180
fi
run_logged "$output/simulator-tests.log" "${test_command[@]}" "${common[@]}" test-without-building -configuration "$configuration" \
  -destination "platform=iOS Simulator,id=$simulator" -destination-timeout 120 \
  -parallel-testing-enabled NO -maximum-concurrent-test-simulator-destinations 1 \
  -derivedDataPath "$build_dir/derived" -resultBundlePath "$build_dir/NativeTests.xcresult" \
  "$@" \
  "${build_flags[@]}"

[[ -d "$build_dir/NativeTests.xcresult" ]] || { printf '%s\n' 'XCTest did not create its result bundle.' >&2; exit 1; }
xcrun xcresulttool get test-results summary --path "$build_dir/NativeTests.xcresult" > "$output/test-summary.json"
xcrun xcresulttool get test-results tests --path "$build_dir/NativeTests.xcresult" > "$output/test-results.json"
python3 "$root/scripts/ios/verify-test-results.py" "$output/test-summary.json" "$output/test-results.json" \
  --selection "${RONPARK_IOS_TEST_SELECTION:-all}" --output "$output/test-verification.json"

ditto -c -k --sequesterRsrc --keepParent \
  "$build_dir/derived/Build/Products/$configuration-iphonesimulator/RonparkStudy.app" \
  "$output/RonparkStudy-simulator.app.zip"

# A signed release pipeline archives once, after these simulator tests pass.
if [[ "${RONPARK_SKIP_UNSIGNED_ARCHIVE:-0}" == "1" ]]; then exit 0; fi

run_logged "$output/device-archive.log" xcodebuild "${common[@]}" archive -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$build_dir/RonparkStudy-unsigned.xcarchive" \
  -derivedDataPath "$build_dir/device-derived" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO
ditto -c -k --sequesterRsrc --keepParent \
  "$build_dir/RonparkStudy-unsigned.xcarchive" "$output/RonparkStudy-unsigned.xcarchive.zip"

python3 - "$output" <<'PY'
import hashlib, pathlib, sys
out = pathlib.Path(sys.argv[1])
files = sorted(out.glob('RonparkStudy-*.zip'))
(out / 'SHA256SUMS.txt').write_text(''.join(hashlib.sha256(f.read_bytes()).hexdigest() + '  ' + f.name + '\n' for f in files))
(out / 'READ-ME.txt').write_text(
    'Cloud macOS build; no local Mac or Apple account used.\n'
    'The .app.zip is for iOS Simulator. The .xcarchive.zip is an unsigned device archive.\n'
    'They cannot be installed directly on an iPhone. Signing is a separate step.\n'
    'UI tests use synthetic native interview questions; no paid AI calls.\n'
    'Native screen screenshots are in screenshots/ and NativeTests.xcresult.zip.\n'
)
PY
