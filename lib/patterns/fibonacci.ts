export function ratio(moveA: number, moveB: number): number {
  if (!moveB) return 0;
  return Math.abs(moveA / moveB);
}

export function inBand(value: number, band: [number, number], tolerance = 0): boolean {
  return value >= band[0] - tolerance && value <= band[1] + tolerance;
}

export function near(value: number, target: number, tolerance: number): boolean {
  return Math.abs(value - target) <= tolerance;
}

/** 100 at the exact target, falling to 0 at the edge of band+tolerance. */
export function adherenceScore(value: number, ideal: number, band: [number, number], tolerance: number): number {
  const lo = band[0] - tolerance;
  const hi = band[1] + tolerance;
  if (value < lo || value > hi) return 0;
  const span = Math.max(hi - ideal, ideal - lo, 1e-9);
  return Math.round(100 * (1 - Math.abs(value - ideal) / span));
}
