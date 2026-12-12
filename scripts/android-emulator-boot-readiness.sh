#!/usr/bin/env bash
# Host-only readiness check: no package, network, GPU or app changes.
boot_sample_ready() {
  local boot="$1" uptime="$2" focus="$3"
  [[ "$boot" == 1 && "$uptime" =~ ^[0-9]+$ ]] || return 1
  (( 10#$uptime >= 90 )) || return 1
  [[ "$focus" =~ mCurrentFocus[[:space:]]*=[[:space:]]*Window\{ && "$focus" != *'Application Not Responding'* && "$focus" != *'ANR'* ]]
}

wait_for_emulator_readiness() {
  local deadline=$((SECONDS + 90)) consecutive=0 boot uptime focus
  while (( SECONDS < deadline )); do
    boot=$(timeout 4 adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r') || boot=''
    uptime=$(timeout 4 adb -s emulator-5554 shell cat /proc/uptime 2>/dev/null | awk -F. '{print $1; exit}') || uptime=''
    # API35 dumpsys window windows did not expose mCurrentFocus in #405.
    # The full window service dump includes the global focus fields.
    focus=$(timeout 6 adb -s emulator-5554 shell dumpsys window 2>/dev/null | awk '/mCurrentFocus[[:space:]]*=/ && !found {print; found=1}' | tr -d '\r') || focus=''
    printf 'boot=%s uptime=%s focus=%s\n' "$boot" "$uptime" "$focus"
    if boot_sample_ready "$boot" "$uptime" "$focus"; then
      consecutive=$((consecutive + 1))
      if (( consecutive >= 3 )); then return 0; fi
    else
      consecutive=0
    fi
    sleep 2
  done
  # A slow but reachable device still runs all app tests. No false PASS.
  if timeout 5 adb -s emulator-5554 shell 'echo alive' >/dev/null 2>&1; then
    echo 'Readiness window expired; device reachable, running unchanged tests.'
    return 0
  fi
  echo 'Device unreachable before instrumentation.'
  return 1
}
