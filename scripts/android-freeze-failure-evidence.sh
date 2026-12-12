#!/usr/bin/env bash
# A known application assertion must survive loss of instrumentation XML.
has_app_failure() {
  local log="$1"
  shift
  if grep -Eq 'MultiCamFreezeTest: (MULTICAM_TEST_FAILURE|WebView did not reply|Activity failed to destroy its prior WebView)' "$log" 2>/dev/null; then
    return 0
  fi
  if (( $# == 0 )); then return 1; fi
  grep -Eq 'WebView did not reply|WebView did not display|Activity failed to destroy its prior WebView|Real video playback did not advance with decoded frames|type="(java\.lang\.AssertionError|junit\.framework\.AssertionFailedError|org\.junit\.ComparisonFailure|junit\.framework\.ComparisonFailure)"' "$@" 2>/dev/null
}
