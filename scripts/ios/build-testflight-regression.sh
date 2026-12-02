#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"
mkdir -p artifacts/ios-cloud
node scripts/interview-menu-preview.cjs > artifacts/ios-cloud/menu-preview.log 2>&1 &
preview_pid=$!
trap 'kill "$preview_pid" 2>/dev/null || true' EXIT
# The preview stubs issue no paid AI calls and do not consume real interview attempts.
export RONPARK_SKIP_UNSIGNED_ARCHIVE=1
export RONPARK_IOS_TEST_SELECTION=testflight-focused
bash scripts/ios/build-cloud.sh
