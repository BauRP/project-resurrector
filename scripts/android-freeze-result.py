#!/usr/bin/env python3
"""Count distinct, actually completed Android tests; never infer missing passes."""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

CLASS = "app.lovable.multicampov.MulticamFreezeNavigationInstrumentedTest"
COLD = "a00ColdStartIdleThirtySecondsWithoutTouches"
FULL = frozenset((
    "a000BaselineChromiumWithoutReactStillExecutesJavascript",
    "aDiagnosticSettingsLogicWithoutFullMarkup",
    "aDiagnosticSettingsTwoGroupsWithoutPortalsOrRadix",
    "aDiagnosticIsolateSettingsMountFromCameraTeardown",
    "aDiagnosticIsolateOutgoingCameraFromRealSettings",
    "aMinimalPaintDiagnosticStillNavigatesAllRealScreens",
    "aSoftwareLayerDiagnosticKeepsRealScreensResponsive",
    COLD,
    "a0IdleLaunchRendererRespondsWithoutUserMedia",
    "navigationAndEditorAudioTransitionsAreResponsive",
    "zRealFifteenSecondEditorVideoDoesNotFreezeWebView",
))


def summarize(folder, mode):
    expected = FULL if mode == "full" else frozenset((COLD,))
    observed = {}
    errors = []
    reports = sorted(Path(folder).rglob("TEST-*.xml"))
    for report in reports:
        try:
            root = ET.parse(report).getroot()
        except (ET.ParseError, OSError) as error:
            errors.append(f"{report.name}: {error}")
            continue
        for case in root.iter("testcase"):
            name = case.get("name", "")
            if case.get("classname") != CLASS or name not in expected:
                errors.append(f"Unexpected test: {case.get('classname')}.{name}")
                continue
            outcome = "passed"
            if case.find("failure") is not None or case.find("error") is not None:
                outcome = "failed"
            elif case.find("skipped") is not None:
                outcome = "skipped"
            if name in observed:
                errors.append(f"Duplicate test: {name}")
                observed[name] = "ambiguous"
            else:
                observed[name] = outcome
        for suite in root.iter("testsuite"):
            # A successful Gradle exit must not override suite-level errors.
            try:
                if int(suite.get("failures", "0")) or int(suite.get("errors", "0")) or int(suite.get("skipped", "0")):
                    errors.append(f"Non-clean suite: {report.name}")
            except ValueError:
                errors.append(f"Invalid suite counters: {report.name}")
    passed = sorted(name for name, outcome in observed.items() if outcome == "passed")
    missing = sorted(expected - observed.keys())
    complete = len(passed) == len(expected) and not errors
    return {
        "mode": mode, "expected": len(expected), "passed": len(passed),
        "percent": round(100 * len(passed) / len(expected), 2),
        "passed_names": passed, "missing": missing,
        "not_passed": {name: outcome for name, outcome in sorted(observed.items()) if outcome != "passed"},
        "errors": errors, "complete": complete,
    }


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in ("full", "isolated"):
        sys.exit("Usage: android-freeze-result.py RESULTS full|isolated")
    result = summarize(sys.argv[1], sys.argv[2])
    print(json.dumps(result, indent=2, ensure_ascii=False))
    sys.exit(0 if result["complete"] else 1)
