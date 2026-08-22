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
