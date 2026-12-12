import type { AuditSampledCoverage } from "./initial-audit-coverage";

// Keep event subscription and the simple completion predicate independent
// of the editor/export/native decoder dependency graph.
export const AUDIT_EVIDENCE_CHANGED="multicam-audit-evidence-changed";

export function sampledPlanComplete(coverage:AuditSampledCoverage|null):boolean{
 return !!coverage&&coverage.total>0&&coverage.recorded===coverage.total&&coverage.editor===coverage.total&&
   coverage.exported===coverage.total&&coverage.editorThreePositions===coverage.total&&coverage.chainThreePositions===coverage.total;
}
