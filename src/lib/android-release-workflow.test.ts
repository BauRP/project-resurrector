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
 it("keeps unsigned builds as CI artifacts and gates GitHub Releases on persistent signing",()=>{
  expect(workflow).toContain('echo "persistent=false" >> "$GITHUB_OUTPUT"');
  expect(workflow).toContain('echo "persistent=true" >> "$GITHUB_OUTPUT"');
  expect(workflow).toContain('if: steps.signing.outputs.persistent == \'true\'');
  expect(workflow).toContain('PERSISTENT_SIGNING: ${{ steps.signing.outputs.persistent }}');
  expect(workflow).toContain('if [[ "$PERSISTENT_SIGNING" == "true" ]]; then');
  expect(workflow).toContain('ZIP, без подписи');
  expect(workflow).toContain('APK нельзя установить на Android');
  const release=workflow.slice(workflow.indexOf("      - name: Create GitHub Release and upload files"));
  expect(release).toContain("if: steps.signing.outputs.persistent == 'true'");
  expect(workflow).toContain('"$APKSIGNER" verify --verbose');
  expect(workflow).toContain('jarsigner -verify');
 });
 it("avoids rebuilding Android for documentation-only edits and cancels superseded branch builds",()=>{
  expect(workflow).toContain('paths-ignore:');
  expect(workflow).toContain('"**.md"');
  expect(workflow).toContain('"docs/**"');
  expect(workflow).toContain("group: android-build-${{ github.ref }}");
  expect(workflow).toContain("cancel-in-progress: true");
 });
});

it("links the actual uploaded archive in Summary for both signing states",()=>{
 const upload=workflow.indexOf("      - name: Upload APK and AAB as workflow artifacts");
 const summary=workflow.indexOf("      - name: Show download link on Actions summary");
 const release=workflow.indexOf("      - name: Create GitHub Release and upload files");
 expect(upload).toBeGreaterThan(0);expect(summary).toBeGreaterThan(upload);expect(release).toBeGreaterThan(summary);
 expect(workflow.slice(upload,summary)).toContain("id: android_artifact");
 expect(workflow.slice(summary,release)).toContain("steps.android_artifact.outputs.artifact-url");
 expect(workflow.slice(summary,release)).toContain('>> "$GITHUB_STEP_SUMMARY"');
 expect(workflow.slice(summary,release)).not.toContain("if: steps.signing.outputs.persistent");
});
