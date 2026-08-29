export type ChartPoint = { time: number; price: number };

export type DrawTool = "cursor" | "trend" | "fib-retracement" | "fib-extension";

export type TrendDrawing = {
  id: string;
  kind: "trend";
  a: ChartPoint;
  b: ChartPoint;
};

export type FibRetracementDrawing = {
  id: string;
  kind: "fib-retracement";
  a: ChartPoint;
  b: ChartPoint;
};

export type FibExtensionDrawing = {
  id: string;
  kind: "fib-extension";
  a: ChartPoint;
  b: ChartPoint;
  c: ChartPoint;
};

export type ChartDrawing = TrendDrawing | FibRetracementDrawing | FibExtensionDrawing;

export const FIB_RETRACEMENT_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;
export const FIB_EXTENSION_LEVELS = [0, 0.618, 1, 1.272, 1.618, 2, 2.618] as const;

export function pointsNeeded(tool: DrawTool): number {
  if (tool === "trend" || tool === "fib-retracement") return 2;
  if (tool === "fib-extension") return 3;
  return 0;
}

/**
 * Retracement level between anchors A (impulse start) and B (impulse end).
 * Level 0 sits on B; level 1 on A; 0.618 is a 61.8% pullback from B toward A.
 */
export function fibRetracementPrice(a: number, b: number, level: number): number {
  return b + (a - b) * level;
}

/** TradingView-style extension: project AB distance from C. */
export function fibExtensionPrice(a: number, b: number, c: number, level: number): number {
  return c + (b - a) * level;
}

export function formatFibLevel(level: number): string {
  if (Number.isInteger(level)) return `${level}`;
  return level.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

export function newDrawingId(): string {
  return `d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
