#!/usr/bin/env bash
set -euo pipefail
cd "$GITHUB_WORKSPACE"
ATTEMPT="${MULTICAM_SMOKE_ATTEMPT:-1}"
SMOKE_MODE="${MULTICAM_SMOKE_MODE:-full}"
TEST_TARGET="app.lovable.multicampov.MulticamFreezeNavigationInstrumentedTest"
case "$SMOKE_MODE" in
  full) ;;  # complete instrumentation suite
  isolated)
    # Isolated real app cold start: no baseline Activity and no prior GPU
    # teardown in this Android process. Same app, same 30-second assertions.
    TEST_TARGET="$TEST_TARGET#a00ColdStartIdleThirtySecondsWithoutTouches" ;;
  *) echo "Unknown Android smoke mode: $SMOKE_MODE" >&2; exit 2 ;;
esac
INFRA_MARKER="$GITHUB_WORKSPACE/android-emulator-infra-lost.txt"
rm -f "$INFRA_MARKER"
LOG_FILE="$GITHUB_WORKSPACE/android-freeze-emulator-logcat-${ATTEMPT}.txt"
# Match the owner's current MuMu framebuffer in the sole regular profile.
# The real DPI is unknown; 320 is an explicit phone-layout proxy, not a
# measurement of MuMu. Historic compact/full options remain runnable.
case "${MULTICAM_EMULATOR_RESOLUTION:-full}" in
  mumu720)
    timeout 12 adb shell wm size 720x1600
    timeout 12 adb shell wm density 320 ;;
  compact)
    timeout 12 adb shell wm size 540x1200
    timeout 12 adb shell wm density 240 ;;
  full) ;;
  *) echo "Unknown emulator resolution" >&2; exit 2 ;;
esac
HOST_FILE="$GITHUB_WORKSPACE/android-freeze-host-${ATTEMPT}.txt"
{
  echo "===== Host and emulator before test, attempt $ATTEMPT; mode=$SMOKE_MODE; configured guest cores=${MULTICAM_EMULATOR_CORES:-unknown} ====="
  echo "Host logical CPUs: $(nproc)"
  timeout 5 adb shell getconf _NPROCESSORS_ONLN || true
  date -u
  uname -a
  free -m
  df -h "$GITHUB_WORKSPACE"
  adb devices -l
} > "$HOST_FILE" 2>&1 || true
# Stream logs before the test. If the virtual device dies, its last logcat
# output still survives on the GitHub runner for investigation.
adb logcat -v threadtime > "$LOG_FILE" 2>&1 &
LOGCAT_PID=$!
# Collect Chromium and UI thread evidence WHILE the test still owns its
# WebView. Gradle tears down the Activity after failure, so a post-test
# debuggerd command is usually too late. Capture is bounded and best-effort.
STACK_FILE="$GITHUB_WORKSPACE/android-freeze-renderer-stacks-${ATTEMPT}.txt"
# Save the actual parent shell PID before creating a subshell. The watcher
# exits when this test script ends, even if Gradle and QEMU have exited.
WATCH_PARENT_PID="$BASHPID"
# A native QEMU crash can remove the entire virtual device before Android can
# deliver a final logcat line. Sample HOST process memory, status and CPU
# without touching WebView, Camera2 or the emulator's own render thread.
QEMU_HEALTH_FILE="$GITHUB_WORKSPACE/android-freeze-qemu-health-${ATTEMPT}.txt"
(
  while kill -0 "$WATCH_PARENT_PID" 2>/dev/null; do
    echo "===== $(date -u +%FT%TZ) QEMU host process ====="
    ps -eo pid=,comm=,rss=,vsz=,%cpu=,stat= 2>/dev/null |
      awk '$2 ~ /^qemu-system-x86/ { print }' || true
    # Record host pressure while QEMU still exists.
    awk '/^MemAvailable:|^SwapFree:/ {print}' /proc/meminfo || true
    if [[ -r /proc/pressure/cpu ]]; then cat /proc/pressure/cpu; fi
    for qemu_pid in $(pgrep -f '[q]emu-system-x86_64' || true); do
      # Host-only thread states help identify a silent guest without
      # adding more ADB/Binder requests to an already blocked Android.
      ps -L -p "$qemu_pid" -o tid=,comm=,stat=,wchan:24=,%cpu= 2>/dev/null || true
      cgroup_path="$(awk -F: '$1=="0" {print $3; exit}' "/proc/$qemu_pid/cgroup" 2>/dev/null || true)"
      if [[ -n "$cgroup_path" && -r "/sys/fs/cgroup$cgroup_path/memory.events" ]]; then
        echo "QEMU PID $qemu_pid cgroup memory.events"
        cat "/sys/fs/cgroup$cgroup_path/memory.events" 2>/dev/null || true
      fi
    done
    sleep 4
  done
) </dev/null >"$QEMU_HEALTH_FILE" 2>&1 &
QEMU_WATCHER_PID=$!
(
  tail --pid="$WATCH_PARENT_PID" -n 0 -F "$LOG_FILE" | while IFS= read -r line; do
    if [[ "$line" == *"MultiCamFreezeTest: WebView did not reply"* || "$line" == *"MultiCamFreezeTest: Activity failed to destroy its prior WebView"* || "$line" == *"MultiCamFreezeTest: MULTICAM_TEST_FAILURE: MAIN task timed out"* || "$line" == *"MultiCamUiFreeze: MULTI-CAM POV: Android UI thread blocked for"* ]]; then
      {
        echo "===== Live failure trigger ====="
        date -u
        printf '%s\n' "$line"
        echo "===== Host QEMU snapshot before slower CDP/Binder probes ====="
        ps -eo pid,comm,rss,vsz,%cpu,stat | awk 'NR==1 || /qemu-system-x86/' || true
        free -m || true
        timeout 3 adb devices -l || true
        echo "===== V8 JavaScript call stack from debug-only WebView ====="
        timeout 11 node "$GITHUB_WORKSPACE/scripts/capture-webview-cdp.mjs" || true
        echo "===== Live Android threads when WebView callback stalled ====="
        date -u
        timeout 4 adb shell ps -A -o PID,NAME || true
        timeout 4 adb shell dumpsys meminfo app.lovable.multicampov || true
        timeout 6 adb shell dumpsys gfxinfo app.lovable.multicampov framestats || true
        # On userdebug Google APIs images, debuggerd can capture blocked
        # native renderer stacks. Production-image restrictions are expected.
        RENDERER_PID="$(timeout 3 adb shell ps -A -o PID,NAME 2>/dev/null |
          awk '/webview:sandboxed_process/{print $1; exit}' | tr -d '\r' || true)"
        if [[ "$RENDERER_PID" =~ ^[0-9]+$ ]]; then
          timeout 8 adb shell debuggerd -b "$RENDERER_PID" || true
        fi
      } > "$STACK_FILE" 2>&1
      break
    fi
  done
) </dev/null >"$GITHUB_WORKSPACE/android-freeze-stack-watcher-${ATTEMPT}.txt" 2>&1 &
STACK_WATCHER_PID=$!
trap 'kill "$LOGCAT_PID" "$STACK_WATCHER_PID" "$QEMU_WATCHER_PID" 2>/dev/null || true' EXIT
# Preserve each attempt's XML separately before a retry can replace it.
# Only generated test reports are cleared; never APKs or application data.
RESULTS="$GITHUB_WORKSPACE/android/app/build/outputs/androidTest-results/connected"
REPORTS="$GITHUB_WORKSPACE/android/app/build/reports/androidTests/connected"
rm -rf -- "$RESULTS" "$REPORTS"
source "$GITHUB_WORKSPACE/scripts/android-emulator-boot-readiness.sh"
cd "$GITHUB_WORKSPACE/android"
chmod +x ./gradlew
set +e
if wait_for_emulator_readiness >> "$HOST_FILE" 2>&1; then
  # Both APKs were assembled before boot. Bound Gradle worker concurrency while
  # the software GPU and Android system processes share the hosted CPU.
  ./gradlew connectedDebugAndroidTest --no-daemon --max-workers=2 --stacktrace \
    -Pandroid.testInstrumentationRunnerArguments.class="$TEST_TARGET"
  result=$?
else
  result=1
fi
set -e
EVIDENCE="$GITHUB_WORKSPACE/android-freeze-attempt-$ATTEMPT"
mkdir -p "$EVIDENCE"
if [[ -d "$RESULTS" ]]; then cp -a "$RESULTS" "$EVIDENCE/results"; fi
if [[ -d "$REPORTS" ]]; then cp -a "$REPORTS" "$EVIDENCE/reports"; fi
# A zero Gradle exit alone is not evidence that every required scenario ran.
# Never combine attempts or convert missing/skipped/failed XML into success.
if python3 "$GITHUB_WORKSPACE/scripts/android-freeze-result.py" "$RESULTS" "$SMOKE_MODE" > "$EVIDENCE/summary.json"; then
  cat "$EVIDENCE/summary.json"
else
  cat "$EVIDENCE/summary.json"
  if [[ "$result" -eq 0 ]]; then result=1; fi
fi
echo "===== Instrumentation evidence (exit: $result, attempt $ATTEMPT) ====="
(find "$GITHUB_WORKSPACE/android/app/build/outputs/androidTest-results" \
     "$GITHUB_WORKSPACE/android/app/build/reports/androidTests" \
     -type f -name '*.xml' 2>/dev/null || true) \
  | while IFS= read -r report; do
      echo "===== $report ====="
      grep -E -m 22 '<(failure|error|testcase|testsuite)' "$report" || true
    done
{
  echo "===== Host and emulator after test ====="
  date -u
  free -m
  ps -eo pid,comm,rss --sort=-rss | head -n 25
  adb devices -l
  echo "===== Emulator/ADB host process snapshot ====="
  ps -ef | grep -E '[q]emu-system|[e]mulator|[a]db' || true
  echo "===== Recent kernel messages for host OOM/GPU exits ====="
  (sudo dmesg --ctime 2>/dev/null | tail -n 90 || true)
} >> "$HOST_FILE" 2>&1 || true
# Only classify as infrastructure when ADB cannot reach the device AND
# there is no explicit WebView assertion. Never mask a real application hang.
APP_FAILURE=0
source "$GITHUB_WORKSPACE/scripts/android-freeze-failure-evidence.sh"
if has_app_failure "$LOG_FILE" \
    "$GITHUB_WORKSPACE"/android/app/build/outputs/androidTest-results/connected/debug/TEST-*.xml; then
  APP_FAILURE=1
fi
if [ "$result" -ne 0 ] && [ "$APP_FAILURE" -eq 0 ] && \
    ! timeout 12 adb -s emulator-5554 shell 'echo alive' >/dev/null 2>&1; then
  echo "Emulator disappeared from ADB; app failure not proven; attempt $ATTEMPT" > "$INFRA_MARKER"
  { echo "===== Emulator disappearance evidence ====="
    ps -ef | grep -E '[q]emu-system|[e]mulator|[a]db' || true
    sudo dmesg --ctime 2>/dev/null | tail -n 160 || true
    echo "===== Host process exit / OOM evidence (if available) ====="
    timeout 8 sudo journalctl -k --no-pager -n 200 2>/dev/null || true
    if command -v coredumpctl >/dev/null 2>&1; then
      timeout 8 sudo coredumpctl --no-pager list qemu-system-x86_64 2>/dev/null || true
    fi
    # Crashpad's metadata can identify whether the emulator recorded a
    # native crash. Do not upload raw host memory dumps to a public repo.
    echo "===== Android Emulator Crashpad file metadata ====="
    if [[ -d /tmp/android-runner ]]; then
      find /tmp/android-runner -maxdepth 5 -type f -path '*/emu-crash-*/*' -printf '%TY-%Tm-%Td %TH:%TM:%TS %s %p\n' 2>/dev/null || true
    fi
  } >> "$HOST_FILE" 2>&1
  echo "INFRASTRUCTURE_LOST: virtual device disappeared; save logcat and retry on clean boot."
elif [ "$result" -ne 0 ]; then
  timeout 12 adb shell dumpsys gfxinfo app.lovable.multicampov framestats \
    > "$GITHUB_WORKSPACE/android-freeze-gfxinfo-${ATTEMPT}.txt" 2>&1 || true
  timeout 12 adb shell dumpsys activity processes \
    > "$GITHUB_WORKSPACE/android-freeze-processes-${ATTEMPT}.txt" 2>&1 || true
fi
# GitHub's Android emulator runner has stalled in QEMU teardown for over
# 30 minutes AFTER all 9 WebView tests pass ("stop: Not implemented").
# Give its normal shutdown 20 seconds, then clean up only this run's QEMU PID.
# This is isolated to CI. Do not change app GPU, media, or Camera2 behavior.
# Do not replace the original instrumentation result with a teardown result.
mapfile -t tested_emulator_pids < <(pgrep -f '[q]emu-system-x86_64' || true)
if (( ${#tested_emulator_pids[@]} > 0 )); then
  (
    sleep 20
    for pid in "${tested_emulator_pids[@]}"; do
      if [[ -r "/proc/$pid/cmdline" ]] && \
         tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q 'qemu-system-x86_64'; then
        echo "Emulator shutdown watchdog: terminating stale QEMU PID $pid"
        kill -TERM "$pid" 2>/dev/null || true
        sleep 3
        if [[ -r "/proc/$pid/cmdline" ]] && \
           tr '\0' ' ' < "/proc/$pid/cmdline" | grep -q 'qemu-system-x86_64'; then
          kill -KILL "$pid" 2>/dev/null || true
        fi
      fi
    done
  ) </dev/null >"$GITHUB_WORKSPACE/android-freeze-emulator-shutdown-${ATTEMPT}.txt" 2>&1 &
fi
exit "$result"
