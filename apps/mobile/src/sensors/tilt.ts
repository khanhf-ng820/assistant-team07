import { Accelerometer } from 'expo-sensors';

const UPDATE_MS = 66;
const MAX_SLOPE = 0.55;

/**
 * Slope of a level water surface as drawn on screen (positive is lower on the right), from the gravity vector. Works from about
 * upright to almost flat; lying flat has no meaningful left or right, so it settles to level.
 */
export function slopeFromGravity(x: number, y: number): number {
  const inPlane = Math.hypot(x, y);
  if (!Number.isFinite(inPlane) || inPlane < 0.15) return 0;
  // Android and iOS report opposite signs on every axis, so only the ratio x / y means the same on both.
  // The floor keeps the ratio calm when the phone is held sideways and y crosses zero.
  const slope = (x * y) / Math.max(0.12, y * y);
  return Math.max(-MAX_SLOPE, Math.min(MAX_SLOPE, slope));
}

/** Reports the phone's tilt until unsubscribed. Phones without the sensor simply never report. */
export function subscribeToTilt(onSlope: (slope: number) => void): () => void {
  let cancelled = false;
  let subscription: { remove: () => void } | null = null;
  let last = 0;
  const start = async () => {
    if (!(await Accelerometer.isAvailableAsync()) || cancelled) return;
    Accelerometer.setUpdateInterval(UPDATE_MS);
    subscription = Accelerometer.addListener(({ x, y }) => {
      const slope = slopeFromGravity(x, y);
      // Ignore sensor noise so a phone on a table does not keep the UI thread busy.
      if (Math.abs(slope - last) < 0.015) return;
      last = slope;
      onSlope(slope);
    });
  };
  start().catch(() => {
    // The effect is decoration; without a sensor the water keeps its idle wave.
  });
  return () => {
    cancelled = true;
    subscription?.remove();
  };
}
