import { slopeFromGravity } from '../src/sensors/tilt';

describe('slopeFromGravity', () => {
  it('is level when the phone is upright', () => {
    expect(slopeFromGravity(0, 1)).toBeCloseTo(0);
    expect(slopeFromGravity(0, -1)).toBeCloseTo(0);
  });

  it('gives the same slope for the opposite signs Android and iOS report', () => {
    // Left edge down: the water gathers on the left, so the surface drops towards the right.
    const android = slopeFromGravity(0.46, 0.89);
    const ios = slopeFromGravity(-0.46, -0.89);
    expect(android).toBeCloseTo(0.517, 2);
    expect(ios).toBeCloseTo(android);
    expect(slopeFromGravity(-0.46, 0.89)).toBeCloseTo(-android);
  });

  it('stays bounded, and calm when flat or sideways', () => {
    expect(slopeFromGravity(0.9, 0.4)).toBe(0.55);
    expect(slopeFromGravity(0.05, 0.05)).toBe(0);
    expect(Math.abs(slopeFromGravity(1, 0.01) - slopeFromGravity(1, -0.01))).toBeLessThan(0.2);
    expect(slopeFromGravity(Number.NaN, 1)).toBe(0);
  });
});
