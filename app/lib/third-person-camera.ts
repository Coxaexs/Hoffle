/**
 * Pure 3rd-person follow camera math, clamping, wall-collision pull-in, and
 * frame-rate independent exponential smoothing.
 */

export interface FollowCameraState {
  yaw: number;
  pitch: number;
  distance: number;
  posX: number;
  posY: number;
  posZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  ready: boolean;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface FollowDesired {
  desiredPos: Vec3Like;
  desiredTarget: Vec3Like;
  effectiveDistance: number;
}

export const FOLLOW_MIN_DIST = 1.35;
export const FOLLOW_MAX_DIST = 5.5;
export const FOLLOW_DEFAULT_DIST = 2.8;
export const FOLLOW_MIN_PITCH = 0.08;
export const FOLLOW_MAX_PITCH = 1.05;
export const FOLLOW_DEFAULT_PITCH = 0.32;
export const FOLLOW_WALL_MARGIN = 0.22;
export const FOLLOW_SHOULDER_Y = 1.48;
export const FOLLOW_SEATED_Y = 1.12;

const FOLLOW_MIN_EFFECTIVE_DIST = 0.45;
const FOLLOW_SMOOTH_RATE = 12;
const FOLLOW_MAX_DT = 0.1;

export function createFollowCameraState(
  yaw = 0,
  pitch = FOLLOW_DEFAULT_PITCH,
  distance = FOLLOW_DEFAULT_DIST,
): FollowCameraState {
  return {
    yaw,
    pitch: clampFollowPitch(pitch),
    distance: clampFollowDistance(distance),
    posX: 0,
    posY: 0,
    posZ: 0,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    ready: false,
  };
}

export function clampFollowPitch(pitch: number): number {
  return Math.max(FOLLOW_MIN_PITCH, Math.min(FOLLOW_MAX_PITCH, pitch));
}

export function clampFollowDistance(distance: number): number {
  return Math.max(FOLLOW_MIN_DIST, Math.min(FOLLOW_MAX_DIST, distance));
}

/**
 * Computes the desired 3rd-person camera position and look target behind/above
 * `anchor` along `(yaw, pitch, distance)`.
 *
 * Uses the same yaw convention as the room's overhead camera:
 * `yaw = 0` places the camera at `+Z` looking toward `-Z`, so walking forward
 * moves along `-yaw`.
 *
 * When `hitDistance` (from a raycast starting at `anchor` toward the desired
 * camera position) is closer than `distance`, pulls the camera in front of the
 * obstacle with `FOLLOW_WALL_MARGIN` clearance (never closer than 0.45 m).
 */
export function computeFollowDesired(
  anchor: Vec3Like,
  yaw: number,
  pitch: number,
  distance: number,
  hitDistance?: number | null,
): FollowDesired {
  const clampedPitch = clampFollowPitch(pitch);
  const clampedDistance = clampFollowDistance(distance);
  const effectiveDistance =
    hitDistance !== undefined &&
    hitDistance !== null &&
    Number.isFinite(hitDistance) &&
    hitDistance < clampedDistance
      ? Math.max(FOLLOW_MIN_EFFECTIVE_DIST, hitDistance - FOLLOW_WALL_MARGIN)
      : clampedDistance;

  const cosPitch = Math.cos(clampedPitch);
  const offsetX = Math.sin(yaw) * cosPitch * effectiveDistance;
  const offsetY = Math.sin(clampedPitch) * effectiveDistance;
  const offsetZ = Math.cos(yaw) * cosPitch * effectiveDistance;

  return {
    desiredPos: {
      x: anchor.x + offsetX,
      y: anchor.y + offsetY,
      z: anchor.z + offsetZ,
    },
    desiredTarget: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z,
    },
    effectiveDistance,
  };
}

/**
 * Advances `state` toward `desiredPos` and `desiredTarget` using frame-rate
 * independent exponential smoothing. Snaps immediately on the first call
 * (`state.ready === false`).
 */
export function stepFollowCamera(
  state: FollowCameraState,
  desiredPos: Vec3Like,
  desiredTarget: Vec3Like,
  dt: number,
): FollowCameraState {
  const clampedDt = Math.max(0, Math.min(dt, FOLLOW_MAX_DT));
  const alpha = state.ready ? 1 - Math.exp(-FOLLOW_SMOOTH_RATE * clampedDt) : 1;

  state.posX += (desiredPos.x - state.posX) * alpha;
  state.posY += (desiredPos.y - state.posY) * alpha;
  state.posZ += (desiredPos.z - state.posZ) * alpha;

  state.targetX += (desiredTarget.x - state.targetX) * alpha;
  state.targetY += (desiredTarget.y - state.targetY) * alpha;
  state.targetZ += (desiredTarget.z - state.targetZ) * alpha;

  state.ready = true;
  return state;
}
