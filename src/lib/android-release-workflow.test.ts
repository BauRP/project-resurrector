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
 it("never uploads the unsigned official APK/AAB and checks the release signer",()=>{
  const verify=workflow.slice(workflow.indexOf("      - name: Verify APK files"),workflow.indexOf("      - name: Upload APK and AAB as workflow artifacts"));
  expect(workflow).toContain('echo "persistent=false" >> "$GITHUB_OUTPUT"');
  expect(workflow).toContain('echo "persistent=true" >> "$GITHUB_OUTPUT"');
  expect(verify).toContain('PERSISTENT_SIGNING: ${{ steps.signing.outputs.persistent }}');
  expect(verify).toContain('if [[ "$PERSISTENT_SIGNING" != "true" ]]; then');
  expect(verify).toContain('if [[ "$PERSISTENT_SIGNING" == "false" ]]; then');
  expect(verify).toContain('Release APK/AAB скомпилированы, но не публикуются без постоянной подписи.');
  expect(verify).toContain('Unknown signing status; refusing release delivery.');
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
 expect(workflow.slice(upload,summary)).toContain("if: steps.signing.outputs.persistent == 'true'");
 expect(workflow.slice(summary,release)).toContain("if: steps.signing.outputs.persistent == 'true'");
 expect(workflow.slice(summary,release)).not.toContain("ZIP, без подписи");
 expect(workflow.slice(upload,summary)).not.toContain("always()");
 expect(workflow.slice(upload,summary)).not.toContain("continue-on-error");
});

it("publishes a separately verified debug APK only when permanent signing is deferred",()=>{
 const build=workflow.indexOf("      - name: Build separately signed Android test APK");
 const verify=workflow.indexOf("      - name: Verify Android test APK signature and identity");
 const upload=workflow.indexOf("      - name: Upload verified test APK");
 const publish=workflow.indexOf("      - name: Publish direct test APK download");
 expect(build).toBeGreaterThan(workflow.indexOf("      - name: Create GitHub Release and upload files"));
 expect(verify).toBeGreaterThan(build); expect(upload).toBeGreaterThan(verify); expect(publish).toBeGreaterThan(upload);
 for(const step of [workflow.slice(build,verify),workflow.slice(verify,upload),workflow.slice(upload,publish),workflow.slice(publish)]){
  expect(step).toContain("if: steps.signing.outputs.persistent == 'false'");
  expect(step).not.toContain("always()");
  expect(step).not.toContain("continue-on-error");
 }
 expect(workflow.slice(build,verify)).toContain(":app:assembleDebug");
 expect(workflow.slice(verify,upload)).toContain('"$APKSIGNER" verify --verbose --print-certs');
 expect(workflow.slice(build,verify)).toContain(":app:signingReport");
 expect(workflow.slice(verify,upload)).toContain("find -L");
 expect(workflow.slice(verify,upload)).toContain("scripts/verify-android-test-apk.mjs --self-test");
 expect(workflow.slice(verify,upload)).toContain("multicam-debug-signing-report.txt");
 expect(workflow.slice(verify,upload)).toContain('tee "$RUNNER_TEMP/multicam-test-signature.txt"');
 expect(readFileSync("scripts/verify-android-test-apk.mjs","utf8")).toContain("APK certificate differs from actual Gradle debug signer");
 expect(workflow.slice(verify,upload)).toContain('"$AAPT" dump badging "$APK"');
 expect(workflow.slice(upload,publish)).toContain("path: output/test/multi-cam-pov-test.apk");
 expect(workflow.slice(publish)).toContain('TAG="test-apk-$GITHUB_RUN_NUMBER"');
 expect(workflow.slice(publish)).toContain('test "$REF" = "commit:$GITHUB_SHA"');
 expect(workflow.slice(publish)).toContain("--prerelease --latest=false");
 expect(workflow.slice(publish)).toContain('test "$ASSET_DIGEST" = "$HASH"');
 expect(workflow.slice(publish)).toContain('cmp "$APK" "$DOWNLOAD_DIR/multi-cam-pov-test.apk"');
 expect(workflow.slice(publish)).toContain("browser_download_url");
 expect(workflow.slice(publish)).not.toContain("--clobber");
});
