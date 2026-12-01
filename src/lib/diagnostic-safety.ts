import { isNative, MultiCamNative, type NativeThermal } from "./native";
import { nativeCapture, nativeRecorderOwnsCamera, type NativeCaptureStatus } from "./native-capture";
import { bounded } from "./async";

export interface DiagnosticSafety {
  proceed: boolean;
  reason: string;
  thermal: "safe" | "danger" | "unknown";
  battery: "safe" | "low" | "unknown";
  storage: "safe" | "low" | "unknown";
}
interface BatterySnapshot { level: number; charging: boolean }
/** Unknown native state is not permission to take an occupied Camera2 sensor. */
export function nativeDiagnosticAvailability(state: string | null): "free" | "busy" | "unknown" {
  if (state === null) return "unknown";
  if (nativeRecorderOwnsCamera(state) || ["saving","finalizing"].includes(state)) return "busy";
  return ["idle","stopped","error","completed","interrupted","saved","saved_interrupted"].includes(state) ? "free" : "unknown";
}
export function nativeDiagnosticStatusAvailability(status:Pick<NativeCaptureStatus,"state"|"captureServiceActive">|null):"free"|"busy"|"unknown" {
 if(!status)return "unknown";
 if(status.captureServiceActive===true)return "busy";
 const state=nativeDiagnosticAvailability(status.state);
 return state==="free"&&status.captureServiceActive!==false?"unknown":state;
}
export function evaluateDiagnosticSafety(input: {
  thermalStatus: number | null; battery: BatterySnapshot | null;
  freeBytes: number | null; extended: boolean;
}): DiagnosticSafety {
  const thermal = input.thermalStatus === null || !Number.isInteger(input.thermalStatus) ||
    input.thermalStatus < 0 || input.thermalStatus > 6 ? "unknown" :
    input.thermalStatus >= 3 ? "danger" : "safe";
  const battery = !input.battery || !Number.isFinite(input.battery.level) ||
    input.battery.level < 0 || input.battery.level > 1 ||
    typeof input.battery.charging !== "boolean" ? "unknown" :
    !input.battery.charging && input.battery.level < .15 ? "low" : "safe";
  const storage = input.freeBytes === null || !Number.isFinite(input.freeBytes) ||
    input.freeBytes < 0 ? "unknown" :
    input.freeBytes < (input.extended ? 250 : 80) * 1024 * 1024 ? "low" : "safe";
  const reasons: string[] = [];
  if (thermal === "danger") reasons.push("Android сообщает о сильном нагреве");
  if (battery === "low") reasons.push("заряд ниже 15% без зарядки");
  if (storage === "low") reasons.push("недостаточно свободного места для диагностических клипов");
  return {
    proceed: reasons.length === 0,
    reason: reasons.length ? reasons.join("; ") :
      thermal === "unknown" || battery === "unknown" || storage === "unknown"
      ? "Проверка допустима, но часть показателей нагрузки неизвестна; результаты не считаются аппаратным стресс-тестом."
      : "Температура, питание и хранилище в допустимых пределах",
    thermal, battery, storage,
  };
}
/** With any unknown safety signal, do only one bounded video probe per
 * user-triggered invocation. Do not run an extensive camera/encoder sweep
 * without verified resource conditions. This does not silently mark modes
 * unsupported; the existing queue resumes later.
 */
export function diagnosticProbeLimit(safety: DiagnosticSafety, requested: number): number {
  if (!Number.isSafeInteger(requested) || requested <= 0 || !safety.proceed) return 0;
  if (safety.thermal === "unknown" || safety.battery === "unknown" ||
      safety.storage === "unknown") return 1;
  return requested;
}

/** Read only publicly exposed safety signals. No unavailable Android APIs or
 * guessed battery/temperature metrics are silently treated as healthy.
 */
export async function checkDiagnosticSafety(extended: boolean): Promise<DiagnosticSafety> {
  if (isNative()) {
    let state: NativeCaptureStatus | null = null;
    try { state = await bounded(nativeCapture.status(), 2000, "Camera2 diagnostic ownership"); }
    catch { /* unknown native ownership must fail closed */ }
    const ownership = nativeDiagnosticStatusAvailability(state);
    if (ownership !== "free") return {
      proceed: false,
      reason: ownership === "busy"
        ? "Нативная камера Camera2 занята просмотром, записью или сохранением. Диагностика отложена."
        : "Состояние нативной камеры неизвестно. Диагностика отложена, чтобы не прервать запись.",
      thermal: "unknown", battery: "unknown", storage: "unknown",
    };
  }
  let thermalStatus: number | null = null;
  if (isNative()) {
    try {
      const t: NativeThermal = await bounded(MultiCamNative.getThermalStatus(), 1500, "Camera2 thermal safety");
      thermalStatus = t.available !== false && t.status >= 0 ? t.status : null;
    } catch { /* unknown, not safe */ }
  }
  let battery: BatterySnapshot | null = null;
  let freeBytes: number | null = null;
  if(isNative()){
    try {
      const r=await bounded(MultiCamNative.getDiagnosticResources(),2000,"Camera2 resource safety");
      if(typeof r.batteryLevel==="number"&&typeof r.charging==="boolean")battery={level:r.batteryLevel,charging:r.charging};
      if(typeof r.freeBytes==="number")freeBytes=r.freeBytes;
    }catch{ /* native disk/battery unknown; never substitute WebView quota */ }
    return evaluateDiagnosticSafety({thermalStatus,battery,freeBytes,extended});
  }
  try {
    const navigatorWithBattery = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (navigatorWithBattery.getBattery) {
      const value = await bounded(navigatorWithBattery.getBattery(), 750, "Diagnostic battery safety");
      if (Number.isFinite(value.level)) battery = { level: value.level, charging: value.charging };
    }
  } catch { /* not supported by this WebView */ }
  try {
    const estimatePromise = navigator.storage?.estimate?.();
    const estimate = estimatePromise ? await bounded(estimatePromise, 750, "Diagnostic storage safety") : undefined;
    if (estimate && typeof estimate.quota === "number" && typeof estimate.usage === "number")
      freeBytes = Math.max(0, estimate.quota - estimate.usage);
  } catch { /* quota is unknown */ }
  return evaluateDiagnosticSafety({ thermalStatus, battery, freeBytes, extended });
}
