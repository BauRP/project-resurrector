import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";

const workflow=readFileSync(".github/workflows/android_build.yml","utf8");

describe("Android release signing and CI safeguards",()=>{
 it("never generates a temporary Android signing key",()=>{
  expect(workflow).toContain("Load persistent Android release keystore");
  expect(workflow).not.toContain("keytool -genkeypair");
  expect(workflow).toContain("ANDROID_KEYSTORE_BASE64");
  expect(workflow).toContain("ANDROID_KEYSTORE_PASSWORD");
  expect(workflow).toContain("ANDROID_KEY_ALIAS");
  expect(workflow).toContain("ANDROID_KEY_PASSWORD");
 });
 it("fails closed before upload without persistent signing and checks the APK/AAB signer",()=>{
  const verify=workflow.slice(workflow.indexOf("      - name: Verify APK files"),workflow.indexOf("      - name: Upload APK and AAB as workflow artifacts"));
  expect(workflow).toContain('echo "persistent=false" >> "$GITHUB_OUTPUT"');
  expect(workflow).toContain('echo "persistent=true" >> "$GITHUB_OUTPUT"');
  expect(verify).toContain('PERSISTENT_SIGNING: ${{ steps.signing.outputs.persistent }}');
  expect(verify).toContain('if [[ "$PERSISTENT_SIGNING" != "true" ]]; then');
  expect(verify).toContain('APK нельзя установить на Android');
  expect(verify).toContain('exit 1');
  expect(verify).toContain('"$APKSIGNER" verify --verbose --print-certs');
  expect(verify).toContain('keytool -exportcert');
  expect(verify).toContain('Signer #1 certificate SHA-256 digest: $EXPECTED_CERT');
  expect(verify).toContain('jarsigner -verify');
  expect(verify).toContain('keytool -printcert -jarfile');
  expect(verify).toContain('grep -Fx "$EXPECTED_CERT"');
  expect(verify).toContain('unzip -tq "$APK"');
  expect(verify).toContain('unzip -tq "$AAB"');
  expect(verify).toContain('"$AAPT" dump badging "$APK"');
  expect(verify).toContain("sdkVersion:'24'");
  expect(verify).toContain("launchable-activity: name='$APP_ID.MainActivity'");
  const release=workflow.slice(workflow.indexOf("      - name: Create GitHub Release and upload files"));
  expect(release).toContain("if: steps.signing.outputs.persistent == 'true'");
 });
 it("avoids rebuilding Android for documentation-only edits and cancels superseded branch builds",()=>{
  expect(workflow).toContain('paths-ignore:');
  expect(workflow).toContain('"**.md"');
  expect(workflow).toContain('"docs/**"');
  expect(workflow).toContain("group: android-build-${{ github.ref }}");
  expect(workflow).toContain("cancel-in-progress: true");
 });
});

it("links only the verified signed archive in Summary",()=>{
 const upload=workflow.indexOf("      - name: Upload APK and AAB as workflow artifacts");
 const summary=workflow.indexOf("      - name: Show download link on Actions summary");
 const release=workflow.indexOf("      - name: Create GitHub Release and upload files");
 expect(upload).toBeGreaterThan(0);expect(summary).toBeGreaterThan(upload);expect(release).toBeGreaterThan(summary);
 expect(workflow.slice(upload,summary)).toContain("id: android_artifact");
 expect(workflow.slice(summary,release)).toContain("steps.android_artifact.outputs.artifact-url");
 expect(workflow.slice(summary,release)).toContain('>> "$GITHUB_STEP_SUMMARY"');
 expect(workflow.slice(summary,release)).not.toContain("if: steps.signing.outputs.persistent");
 expect(workflow.slice(summary,release)).not.toContain("ZIP, без подписи");
 expect(workflow.slice(upload,summary)).not.toContain("always()");
 expect(workflow.slice(upload,summary)).not.toContain("continue-on-error");
});
