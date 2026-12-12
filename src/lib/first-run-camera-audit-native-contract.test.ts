import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Static regression checks for the native checkpoint contract. These verify
// wiring and failure handling; runtime/HAL behavior still needs Android tests.
const dir="android/app/src/main/java/app/lovable/multicampov/";
const service=readFileSync(dir+"CameraAuditService.java","utf8");
const plugin=readFileSync(dir+"CameraAuditPlugin.java","utf8");
const codec=readFileSync(dir+"CameraAuditCodecStage.java","utf8");
const plan=readFileSync(dir+"CameraAuditPlanStage.java","utf8");
describe("first-run native camera audit cost and evidence",()=>{
  it("rejects stale permission and executor work after the original Activity closes",()=>{
    const permission=plugin.slice(plugin.indexOf("private void onAuditPermission"),plugin.indexOf("private void startIfReady"));
    expect(permission.indexOf("if (isClosing())")).toBeGreaterThan(-1);
    expect(permission.indexOf("if (isClosing())")).toBeLessThan(permission.indexOf("submitIo(call"));
    const submit=plugin.slice(plugin.indexOf("private void submitIo"),plugin.indexOf("public void getStatus"));
    expect(submit.split("if (isClosing())").length).toBe(3);
    expect(submit).toContain("catch (RejectedExecutionException ignored)");
    const start=plugin.slice(plugin.indexOf("private void startIfReady"),plugin.indexOf("protected void handleOnDestroy"));
    expect(start.indexOf("if (isClosing())")).toBeGreaterThan(-1);
    expect(start.indexOf("if (isClosing())")).toBeLessThan(start.indexOf("getContext().startService(intent)"));
    expect(plugin.indexOf("destroyed = true;")).toBeLessThan(plugin.indexOf("io.shutdown();"));
    expect(plugin).not.toContain("stopService(");
  });
  it("polls a tiny atomic status sidecar, keeping full passport on demand",()=>{
    expect(service).toContain("AtomicFile statusFile = new AtomicFile(");
    expect(service).toContain("public static JSONObject readStatus(Context context)");
    expect(service).toContain('private static final String STATUS_FILE_NAME');
    expect(service).toContain('cached.optLong("passportModifiedMs", -1) != passport.lastModified()');
    expect(service).toContain('cached.optLong("passportBytes", -1) != passport.length()');
    expect(service).toContain("return readFallbackStatus(context, passport)");
    const fallback=service.slice(service.indexOf("private static synchronized JSONObject readFallbackStatus"),service.indexOf("public static JSONObject readStatus"));
    expect(fallback).toContain("JSONObject status = statusOnly(read(context))");
    expect(fallback).toContain("modified == fallbackModified");
    expect(fallback).toContain("bytes == fallbackBytes");
    expect(fallback).toContain("now - fallbackAt < 30000");
    expect(fallback).not.toContain("persistStatus(");
    expect(service).toContain("persistStatus(context, value, canonical)");
    expect(plugin).toContain("CameraAuditService.readStatus(getContext())");
    expect(plugin).toContain('result.put("audit", CameraAuditService.read(getContext()))');
    expect(plugin).toContain('summary.put("cameras", new org.json.JSONObject())');
  });
  it("preserves valid passports above 1 MiB without unbounded memory use",()=>{
    expect(service).toContain("MAX_PASSPORT_BYTES = 8 * 1024 * 1024");
    expect(service).toContain("ByteArrayOutputStream buffer");
    expect(service).toContain("if (buffer.size() > MAX_PASSPORT_BYTES - n) return blank()");
    expect(service).toContain('throw new IOException("camera-passport-size-limit")');
    expect(service).not.toContain("byte[] data = new byte[1024 * 1024]");
  });
  it("resumes a distinct per-camera planned test stage without recording",()=>{
    expect(service).toContain("CameraAuditPlanStage.run(this)");
    expect(service).toContain('"complete".equals(saved.optString("planState"))');
    expect(service).toContain('saved.put("planState", "pending")');
    expect(plugin).toContain('summary.put("planCandidateCount"');
    expect(plugin).toContain('summary.put("planVersion", full.optInt("planVersion", 0))');
    expect(plan).toContain("CameraAuditResourceGuard.pauseReason(context)");
    expect(plan).toContain("CameraAuditService.persist(context, passport)");
    expect(service).toContain('"codecIntegrityVersion"');
    expect(service).toContain('saved.optInt("codecIntegrityVersion", 0) == CameraAuditCodecStage.INTEGRITY_VERSION');
    expect(codec).toContain('static final int INTEGRITY_VERSION = 1');
    expect(codec).toContain('if (!CameraAuditService.completeCodecRow(camera))');
    expect(service).toContain('camera.optJSONArray("codecChecks")');
    expect(service).toContain('camera.optLong("codecCheckedAt", 0) <= 0');
    expect(codec).toContain('passport.put("codecIntegrityVersion", INTEGRITY_VERSION)');
    expect(codec).toContain('passport.put("planState", "pending")');
    expect(codec).toContain('passport.put("planCompleted", 0)');
    expect(codec).toContain('passport.put("planCandidateCount", 0)');
    expect(plugin).toContain('summary.put("codecIntegrityVersion", full.optInt("codecIntegrityVersion", 0))');
    expect(plan).toContain('CameraAuditCodecStage.INTEGRITY_VERSION');
    expect(plan).toMatch(/item\.put\("status",\s*"not-run"\)/);
    expect(plan).toMatch(/item\.put\("verifiedRecording",\s*false\)/);
    expect(plan).not.toContain("openCamera(");
    expect(plan).not.toContain("new MediaRecorder(");
  });
  it("plans declared common capture resolutions across several frame rates",()=>{
    expect(plan).toContain("ranked.sort((a,b) -> Integer.compare(candidatePriority(a),candidatePriority(b)))");
    expect(plan).toContain("return rank < 3 ? fps*3+rank : 20+fps");
    expect(plan).toContain("MAX_PLANS_PER_CAMERA");
    expect(plan).toContain('"declared-compatible".equals(check.optString("status"))');
  });
  it("regenerates stale per-camera candidates after codec evidence changes",()=>{
    expect(plan).toContain("VERSION = 2");
    expect(plan).toContain("PLAN_VERSION = VERSION");
    expect(plan).toContain('passport.optInt("planVersion", 0) == PLAN_VERSION');
    expect(plan).toContain('passport.put("planVersion", PLAN_VERSION)');
    expect(service).toContain('saved.optInt("planVersion", 0) == CameraAuditPlanStage.VERSION');
    expect(service).toContain('"planVersion"');
    expect(plan).toContain('camera.optLong("planCodecCheckedAt",-1) !=');
    expect(plan).toContain('camera.optLong("codecCheckedAt",-2)');
    expect(plan).toContain('camera.put("planCodecCheckedAt",camera.optLong("codecCheckedAt",-2))');
    for (const key of ["sensor","preview","encoder","file","editor","export"])
      expect(plan).toContain('pipeline.put("'+key+'"');
    expect(plan).toContain('pipeline.put("preview","not-run")');
    expect(plan).toContain('pipeline.put("file","not-run")');
    expect(plan).toContain('pipeline.put("export","not-run")');
  });
  it("captures additional declared focus and sensor evidence",()=>{
    for(const key of ["afMaxRegionsDeclared","aeMaxRegionsDeclared","awbMaxRegionsDeclared",
      "pixelArraySizeDeclared","sensorPhysicalSizeMmDeclared","capabilitiesDeclared"])
      expect(service).toContain('item.put("'+key+'"');
  });
  it("refuses a corrupted codec/plan item instead of skipping the lens scan",()=>{
    expect(service).toContain("completeCodecRow(JSONObject camera)");
    expect(service).toContain("plannedCandidateHasCodecEvidence(");
    expect(service).toContain("checks.length() > 24");
    expect(service).toContain("encoder.optBoolean(\"declaredOnly\", false)");
    expect(service).toContain("!keys.add(candidate.optString(\"key\"))");
    expect(service).toContain("CameraAuditPlanStage.MAX_PLANS_PER_CAMERA");
    expect(service).toContain('!"declared-compatible-only".equals(camera.optString("planEvidence"))');
    expect(service).toContain('!"not-run".equals(candidate.optString("status"))');
    expect(codec).toContain("if (!CameraAuditService.completeCodecRow(camera))");
    expect(plan).toContain("static final int MAX_PLANS_PER_CAMERA = 8");
    expect(plan).toContain("!CameraAuditService.completePlanRow(camera)");
  });
  it("does not trust completed counters when an individual camera record is missing",()=>{
    for(const helper of ["completeCodecRows(JSONObject passport)",
      "completePlanRow(JSONObject camera)","completePlanRows(JSONObject passport)"])
      expect(service).toContain(helper);
    expect(service).toContain('status.put("metadataRowsValid", completeMetadataRows(passport))');
    expect(service).toContain('status.put("codecRowsValid", completeCodecRows(passport))');
    expect(service).toContain('status.put("planRowsValid", completePlanRows(passport))');
    expect(service).toContain('saved.optBoolean("metadataRowsValid", false)');
    expect(service).toContain('saved.optBoolean("codecRowsValid", false)');
    expect(service).toContain('saved.optBoolean("planRowsValid", false)');
    for(const field of ["metadataRowsValid","codecRowsValid","planRowsValid"])
      expect(service).toContain('!(cached.opt("'+field+'") instanceof Boolean)');
    expect(codec).toContain('CameraAuditService.completeCodecRows(passport)');
    expect(plan).toContain('CameraAuditService.completePlanRows(passport)');
    expect(plan).toContain('!CameraAuditService.completePlanRow(camera)');
    expect(plugin).toContain('summary.put("metadataRowsValid", full.optBoolean("metadataRowsValid", false))');
    expect(plugin).toContain('summary.put("codecRowsValid", full.optBoolean("codecRowsValid", false))');
    expect(plugin).toContain('summary.put("planRowsValid", full.optBoolean("planRowsValid", false))');
  });
  it("repairs incomplete metadata for only one camera and then refreshes its codec proof",()=>{
    expect(service).toContain("completeMetadataRow(JSONObject camera, String cameraId)");
    expect(service).toContain("completeMetadataRows(JSONObject passport)");
    expect(service).toContain("if (completeMetadataRows(saved)) return");
    expect(service).toContain("if (!completeMetadataRow(previous, id))");
    expect(service).toContain("if (completeMetadataRow(current, id))");
    expect(service).toContain('camera.optJSONArray("videoModeCandidatesDeclared") != null');
    expect(service).toContain('camera.optJSONArray("sensorFpsRangesDeclared") != null');
    expect(service).toContain('!seen.add(id)');
    expect(service).toContain('if (!completeMetadataRows(passport)) return false');
  });
  it("heals inconsistent native finished counters and preserves each lens checkpoint",()=>{
    expect(service).toContain('saved.optInt("completed", -1) == total');
    expect(service).toContain('saved.optInt("codecCompleted", -1) == total');
    expect(service).toContain('saved.optInt("planCompleted", -1) == total');
    expect(codec).toContain('passport.optInt("codecCompleted", -1) == passport.optInt("codecTotal", -2)');
    expect(plan).toContain('passport.optInt("planCompleted", -1) == passport.optInt("planTotal", -2)');
  });
  it("reads video modes only once and prioritizes declared standard sizes",()=>{
    const start=service.indexOf("java.util.ArrayList<Size> orderedVideoSizes");
    const end=service.indexOf('item.put("videoModeCandidatesTruncated"',start);
    const block=service.slice(start,end);
    expect(block.match(/getOutputSizes\(MediaRecorder\.class\)/g)).toHaveLength(1);
    expect(service).toContain("orderedVideoSizes.sort((x, y) ->");
    expect(service).toContain("videoModePriority(x), videoModePriority(y)");
    expect(service).toContain('item.put("nominalFovCandidatesDegrees", nominalAngles)');
    expect(service).toContain('"calculated-from-camera2-metadata"');
    expect(service).toContain('item.put("aperturesDeclared", apertureValues)');
  });
  it("does not turn Camera2 declarations into proven recorded files",()=>{
    expect(service).toContain('item.put("verifiedRecording", false)');
    expect(service).toContain('mode.put("verifiedVideoRecording", false)');
    expect(service).toContain('item.put("videoModeCandidatesTruncated", videoSizesTruncated)');
    expect(codec).toContain('check.put("recordedAndVerified", false)');
    expect(codec).toContain('entry.put("declaredOnly", true)');
    expect(codec).not.toContain('new MediaRecorder(');
  });
  it("caches codec capability queries across all candidates and cameras",()=>{
    expect(codec).toContain("EncoderCatalog catalog = null");
    expect(codec).toContain("if (completed < ids.length())");
    expect(codec.match(/catalog = collectEncoderCapabilities\(codecs\)/g)).toHaveLength(1);
    expect(codec.indexOf("catalog = collectEncoderCapabilities(codecs)")).toBeLessThan(codec.indexOf("JSONArray checks = scanCamera(camera, catalog)"));
    expect(codec).toContain("JSONArray checks = scanCamera(camera, catalog)");
    expect(codec).toContain("final List<EncoderProfile> profiles = new ArrayList<>()");
    expect(codec).toContain("boolean unknown = catalog.unknown");
    expect(codec).toContain("result.unknown = true");
  });
  it("prioritizes declared common video sizes and deduplicates vendor entries",()=>{
    expect(codec).toContain("Set<String> seen = new HashSet<>()");
    expect(codec).toContain('seen.add(width + "x" + height)');
    expect(codec).toContain('candidates.sort((a,b) -> Integer.compare(modePriority(a), modePriority(b)))');
    expect(codec).toContain("MAX_SIZES_PER_CAMERA");
    expect(codec).toContain("small == 1080 && large == 1920");
    expect(codec).toContain("small == 2160 && large == 3840");
    expect(codec).toContain("small == 720 && large == 1280");
  });
});
