import { describe, expect, it } from "vitest";
import {
  FOLLOW_DEFAULT_DIST,
  FOLLOW_DEFAULT_PITCH,
  FOLLOW_MAX_DIST,
  FOLLOW_MAX_PITCH,
  FOLLOW_MIN_DIST,
  FOLLOW_MIN_PITCH,
  FOLLOW_WALL_MARGIN,
  clampFollowDistance,
  clampFollowPitch,
  computeFollowDesired,
  createFollowCameraState,
  stepFollowCamera,
} from "@/app/lib/third-person-camera";

describe("third-person-camera", () => {
  describe("clampFollowPitch", () => {
    it("clamps below min and above max", () => {
      expect(clampFollowPitch(-1)).toBe(FOLLOW_MIN_PITCH);
      expect(clampFollowPitch(FOLLOW_MIN_PITCH)).toBe(FOLLOW_MIN_PITCH);
      expect(clampFollowPitch(0.5)).toBe(0.5);
      expect(clampFollowPitch(FOLLOW_MAX_PITCH)).toBe(FOLLOW_MAX_PITCH);
      expect(clampFollowPitch(3.14)).toBe(FOLLOW_MAX_PITCH);
    });
  });

  describe("clampFollowDistance", () => {
    it("clamps below min and above max", () => {
      expect(clampFollowDistance(0.1)).toBe(FOLLOW_MIN_DIST);
      expect(clampFollowDistance(FOLLOW_MIN_DIST)).toBe(FOLLOW_MIN_DIST);
      expect(clampFollowDistance(3.0)).toBe(3.0);
      expect(clampFollowDistance(FOLLOW_MAX_DIST)).toBe(FOLLOW_MAX_DIST);
      expect(clampFollowDistance(25)).toBe(FOLLOW_MAX_DIST);
    });
  });

  describe("computeFollowDesired", () => {
    const anchor = { x: 1, y: 1.48, z: -2 };

    it("places camera behind and above anchor when no wall hit occurs", () => {
      const { desiredPos, desiredTarget, effectiveDistance } = computeFollowDesired(
        anchor,
        0,
        FOLLOW_DEFAULT_PITCH,
        FOLLOW_DEFAULT_DIST,
      );

      expect(effectiveDistance).toBe(FOLLOW_DEFAULT_DIST);
      expect(desiredTarget).toEqual(anchor);
      expect(desiredPos.x).toBeCloseTo(anchor.x, 6);
      expect(desiredPos.y).toBeCloseTo(
        anchor.y + Math.sin(FOLLOW_DEFAULT_PITCH) * FOLLOW_DEFAULT_DIST,
        6,
      );
      expect(desiredPos.z).toBeCloseTo(
        anchor.z + Math.cos(FOLLOW_DEFAULT_PITCH) * FOLLOW_DEFAULT_DIST,
        6,
      );
    });

    it("ignores wall hits farther than requested distance", () => {
      const { effectiveDistance } = computeFollowDesired(anchor, 0.4, 0.3, 2.5, 4.0);
      expect(effectiveDistance).toBe(2.5);
    });

    it("pulls camera in front of closer wall hits with wall margin", () => {
      const hitDistance = 1.6;
      const { desiredPos, effectiveDistance } = computeFollowDesired(
        anchor,
        0,
        0.3,
        3.0,
        hitDistance,
      );

      expect(effectiveDistance).toBeCloseTo(hitDistance - FOLLOW_WALL_MARGIN, 6);
      expect(desiredPos.z).toBeCloseTo(
        anchor.z + Math.cos(0.3) * (hitDistance - FOLLOW_WALL_MARGIN),
        6,
      );
    });

    it("never pulls closer than 0.45 m even when wall is right behind shoulder", () => {
      const { effectiveDistance } = computeFollowDesired(anchor, 0, 0.3, 3.0, 0.3);
      expect(effectiveDistance).toBe(0.45);
    });
  });

  describe("stepFollowCamera", () => {
    it("snaps immediately on first step when ready is false", () => {
      const state = createFollowCameraState();
      expect(state.ready).toBe(false);

      const pos = { x: 2, y: 3, z: 4 };
      const target = { x: 0, y: 1.48, z: 0 };
      stepFollowCamera(state, pos, target, 1 / 60);

      expect(state.ready).toBe(true);
      expect(state.posX).toBe(2);
      expect(state.posY).toBe(3);
      expect(state.posZ).toBe(4);
      expect(state.targetX).toBe(0);
      expect(state.targetY).toBe(1.48);
      expect(state.targetZ).toBe(0);
    });

    it("smoothly converges toward new target when ready is true", () => {
      const state = createFollowCameraState();
      stepFollowCamera(state, { x: 0, y: 2, z: 3 }, { x: 0, y: 1.48, z: 0 }, 1 / 60);

      const nextPos = { x: 4, y: 2, z: 3 };
      const nextTarget = { x: 4, y: 1.48, z: 0 };

      stepFollowCamera(state, nextPos, nextTarget, 1 / 60);
      // Moved partway, not all the way in a single 60Hz frame
      expect(state.posX).toBeGreaterThan(0);
      expect(state.posX).toBeLessThan(4);
      expect(state.targetX).toBeGreaterThan(0);
      expect(state.targetX).toBeLessThan(4);

      // Converges closely after ~1 second of 60Hz frames
      for (let i = 0; i < 60; i++) {
        stepFollowCamera(state, nextPos, nextTarget, 1 / 60);
      }
      expect(state.posX).toBeCloseTo(4, 3);
      expect(state.targetX).toBeCloseTo(4, 3);
    });

    it("is frame-rate independent (two 120Hz steps match one 60Hz step)", () => {
      const s60 = createFollowCameraState();
      const s120 = createFollowCameraState();
      stepFollowCamera(s60, { x: 0, y: 2, z: 3 }, { x: 0, y: 1.5, z: 0 }, 1 / 60);
      stepFollowCamera(s120, { x: 0, y: 2, z: 3 }, { x: 0, y: 1.5, z: 0 }, 1 / 60);

      const goalPos = { x: 5, y: 2.5, z: 1 };
      const goalTarget = { x: 5, y: 1.5, z: -2 };

      stepFollowCamera(s60, goalPos, goalTarget, 1 / 60);
      stepFollowCamera(s120, goalPos, goalTarget, 1 / 120);
      stepFollowCamera(s120, goalPos, goalTarget, 1 / 120);

      expect(s120.posX).toBeCloseTo(s60.posX, 6);
      expect(s120.posY).toBeCloseTo(s60.posY, 6);
      expect(s120.posZ).toBeCloseTo(s60.posZ, 6);
    });
  });
});
