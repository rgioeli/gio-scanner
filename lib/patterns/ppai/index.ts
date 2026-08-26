export { auditPatternGeometry, applyAuditToPattern } from "./geometry-audit";
export { ppaiConfig } from "./config";
export { patternFingerprint } from "./fingerprint";
export { currentAnalysisWindow, isCurrent, isCurrentCandidate } from "./window";
export { dumpPatternGeometry } from "./dump";
export { MemoryPredictionRepository } from "./memory-repo";
export { FilePredictionRepository } from "./file-repo";
export { getRuntimeSetup, setRuntimeSetup, resetPpaiRuntime, markResolved, resolvedSet, ppaiKey } from "./store";
export type { PpaiSetup, PpaiResult, PredictionRepository, PredictionRecord, PpaiLifecycle } from "./types";
