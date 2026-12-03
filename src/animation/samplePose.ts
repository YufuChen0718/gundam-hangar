import { Euler, MathUtils, Quaternion } from "three";
import { JOINTS } from "../mecha/types";
import type { JointName } from "../mecha/types";
import type {
  ActionName,
  Clip,
  Ease,
  Interpolation,
} from "./clips";
export type Pose = Record<JointName, Quaternion>;
export interface PreparedKeyframe {
  t: number;
  pose: Pose;
  /**
   * Squad controls (Shoemake). They are not authored poses. `controlIn` ends
   * the segment arriving at this key, `controlOut` starts the segment leaving
   * it. They are chosen so angular velocity is continuous in seconds.
   */
  controlIn: Pose;
  controlOut: Pose;
  ease: Ease;
  pelvisDrop: number;
}
export interface PreparedClip {
  name: string;
  duration: number;
  loop: boolean;
  next?: ActionName;
  interpolation: Interpolation;
  keys: PreparedKeyframe[];
  /** True if any key sets pelvisDrop (the clip lowers the body via foot planting). */
  hasPelvisDrop: boolean;
}
export function emptyPose(): Pose {
  return Object.fromEntries(JOINTS.map((j) => [j, new Quaternion()])) as Pose;
}

function negate(q: Quaternion): Quaternion {
  return q.set(-q.x, -q.y, -q.z, -q.w);
}

/**
 * Principal logarithm of a unit quaternion, stored as a pure quaternion
 * (w = 0). The input should have w >= 0 so the result is the short arc.
 */
function quaternionLog(q: Quaternion, out: Quaternion): Quaternion {
  const w = MathUtils.clamp(q.w, -1, 1);
  const sinHalf = Math.sqrt(Math.max(0, 1 - w * w));
  if (sinHalf < 1e-8) return out.set(0, 0, 0, 0);
  const k = (2 * Math.acos(w)) / (2 * sinHalf);
  return out.set(q.x * k, q.y * k, q.z * k, 0);
}

/** Exponential of a pure quaternion (w = 0), the inverse of quaternionLog. */
function quaternionExp(v: Quaternion, out: Quaternion): Quaternion {
  const halfAngle = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (halfAngle < 1e-8) return out.set(0, 0, 0, 1);
  const k = Math.sin(halfAngle) / halfAngle;
  return out.set(v.x * k, v.y * k, v.z * k, Math.cos(halfAngle));
}

const _squadA = new Quaternion();
const _squadB = new Quaternion();

/**
 * Shoemake's squad: a C1 quaternion spline through q0 and q1, shaped by the
 * control quaternions s0 and s1.
 *
 * squad(q0, q1, s0, s1, u) =
 *   slerp( slerp(q0, q1, u), slerp(s0, s1, u), 2u(1-u) )
 *
 * Reference: K. Shoemake, "Animating Rotation with Quaternion Curves",
 * SIGGRAPH 1985.
 */
export function squad(
  q0: Quaternion,
  q1: Quaternion,
  s0: Quaternion,
  s1: Quaternion,
  u: number,
  out: Quaternion,
): Quaternion {
  const t = MathUtils.clamp(u, 0, 1);
  _squadA.slerpQuaternions(q0, q1, t);
  _squadB.slerpQuaternions(s0, s1, t);
  return out.slerpQuaternions(_squadA, _squadB, 2 * t * (1 - t));
}

/**
 * Flip key quaternions so every adjacent pair lies on the same hemisphere
 * (dot >= 0). Without this, a key stored as -q looks identical on screen but
 * the tangent computation takes the long way around.
 */
function enforceShortestArcs(keys: Pose[]): void {
  for (let i = 1; i < keys.length; i++)
    for (const j of JOINTS)
      if (keys[i][j].dot(keys[i - 1][j]) < 0) negate(keys[i][j]);
}

/**
 * Time-aware squad controls.
 *
 * For a segment i -> i+1 with duration di, let A_i = log(q_i^-1 q_{i+1}) and
 * let T_i be the time tangent at key i (non-uniform Catmull-Rom):
 *
 *   T_i = ( log(q_i^-1 q_{i+1}) / di  -  log(q_i^-1 q_{i-1}) / d_{i-1} ) / 2
 *
 * The endpoint controls are then
 *
 *   s_i^out    = q_i    * exp( ( T_i    * di - A_i ) / 2 )
 *   s_{i+1}^in = q_{i+1} * exp( ( A_i - T_{i+1} * di ) / 2 )
 *
 * so dq/dt matches on both sides of every key even when key spacing is uneven.
 * With equal spacing this reduces to Shoemake's standard squad controls.
 * Loop clips wrap to their second / second-to-last key; open clips duplicate
 * the endpoint.
 */
function buildControls(
  keys: Pose[],
  times: number[],
  loop: boolean,
): { controlIn: Pose[]; controlOut: Pose[] } {
  const n = keys.length;
  const controlIn = keys.map(() => emptyPose());
  const controlOut = keys.map(() => emptyPose());
  const tangents = keys.map(() => emptyPose());
  const durations: number[] = [];
  for (let i = 0; i < n - 1; i++) durations.push(times[i + 1] - times[i]);

  const aligned = new Quaternion();
  const relative = new Quaternion();
  const nextLog = new Quaternion();
  const prevLog = new Quaternion();
  const expArg = new Quaternion();
  const exp = new Quaternion();

  function relativeLog(
    ref: Quaternion,
    other: Quaternion,
    out: Quaternion,
  ): Quaternion {
    aligned.copy(other);
    if (aligned.dot(ref) < 0) negate(aligned);
    relative.copy(ref).invert().multiply(aligned).normalize();
    return quaternionLog(relative, out);
  }

  for (let i = 0; i < n; i++) {
    let prevIndex: number;
    let nextIndex: number;
    let prevDelta: number;
    let nextDelta: number;
    if (loop) {
      prevIndex = i > 0 ? i - 1 : Math.max(0, n - 2);
      nextIndex = i < n - 1 ? i + 1 : Math.min(1, n - 1);
      prevDelta = (i > 0 ? durations[i - 1] : durations[n - 2]) ?? 1;
      nextDelta = (i < n - 1 ? durations[i] : durations[0]) ?? 1;
    } else {
      prevIndex = i > 0 ? i - 1 : 0;
      nextIndex = i < n - 1 ? i + 1 : n - 1;
      prevDelta = (i > 0 ? durations[i - 1] : 1) ?? 1;
      nextDelta = (i < n - 1 ? durations[i] : 1) ?? 1;
    }
    for (const j of JOINTS) {
      const q = keys[i][j];
      relativeLog(q, keys[nextIndex][j], nextLog);
      relativeLog(q, keys[prevIndex][j], prevLog);
      tangents[i][j].set(
        (nextLog.x / nextDelta - prevLog.x / prevDelta) / 2,
        (nextLog.y / nextDelta - prevLog.y / prevDelta) / 2,
        (nextLog.z / nextDelta - prevLog.z / prevDelta) / 2,
        0,
      );
    }
  }

  for (let i = 0; i < n - 1; i++) {
    const dt = durations[i];
    for (const j of JOINTS) {
      const q0 = keys[i][j];
      const q1 = keys[i + 1][j];
      relativeLog(q0, q1, nextLog);
      expArg.set(
        (tangents[i][j].x * dt - nextLog.x) / 2,
        (tangents[i][j].y * dt - nextLog.y) / 2,
        (tangents[i][j].z * dt - nextLog.z) / 2,
        0,
      );
      quaternionExp(expArg, exp);
      controlOut[i][j].copy(q0).multiply(exp).normalize();
      if (controlOut[i][j].dot(q0) < 0) negate(controlOut[i][j]);

      expArg.set(
        (nextLog.x - tangents[i + 1][j].x * dt) / 2,
        (nextLog.y - tangents[i + 1][j].y * dt) / 2,
        (nextLog.z - tangents[i + 1][j].z * dt) / 2,
        0,
      );
      quaternionExp(expArg, exp);
      controlIn[i + 1][j].copy(q1).multiply(exp).normalize();
      if (controlIn[i + 1][j].dot(q1) < 0) negate(controlIn[i + 1][j]);
    }
  }

  // Unused ends of open clips (and the duplicate loop endpoint) mirror the
  // nearest control, so every keyframe always has a complete control pair.
  for (const j of JOINTS) {
    controlIn[0][j].copy(controlOut[0][j]);
    controlOut[n - 1][j].copy(controlIn[n - 1][j]);
  }
  return { controlIn, controlOut };
}

function poseFromAngles(
  pose: Partial<Record<JointName, [number, number, number]>>,
): Pose {
  return Object.fromEntries(
    JOINTS.map((j) => {
      const v = pose[j] ?? [0, 0, 0];
      return [
        j,
        new Quaternion().setFromEuler(
          new Euler(
            ...(v.map(MathUtils.degToRad) as [number, number, number]),
            "XYZ",
          ),
        ),
      ];
    }),
  ) as Pose;
}

export function compileClip(clip: Clip): PreparedClip {
  if (!(clip.duration > 0) || clip.keys.length === 0)
    throw new Error("Clip needs positive duration and keyframes");
  for (let i = 0; i < clip.keys.length; i++) {
    const t = clip.keys[i].t;
    if (
      !Number.isFinite(t) ||
      t < 0 ||
      t > clip.duration ||
      (i > 0 && t <= clip.keys[i - 1].t)
    )
      throw new Error("Invalid keyframe times");
  }
  const poses = clip.keys.map((k) => poseFromAngles(k.pose));
  enforceShortestArcs(poses);
  const { controlIn, controlOut } = buildControls(
    poses,
    clip.keys.map((k) => k.t),
    clip.loop,
  );
  return {
    name: clip.name,
    duration: clip.duration,
    loop: clip.loop,
    next: clip.next,
    interpolation: clip.interpolation ?? "slerp",
    hasPelvisDrop: clip.keys.some((k) => (k.pelvisDrop ?? 0) !== 0),
    keys: clip.keys.map((k, i) => ({
      t: k.t,
      ease: k.ease ?? "linear",
      pelvisDrop: k.pelvisDrop ?? 0,
      pose: poses[i],
      controlIn: controlIn[i],
      controlOut: controlOut[i],
    })),
  };
}

export function samplePose(clip: PreparedClip, time: number, out: Pose): Pose {
  const { a, b, rawU, easedU } = segmentAt(clip, time);
  if (a === b) {
    for (const j of JOINTS) out[j].copy(a.pose[j]);
    return out;
  }
  if (clip.interpolation === "spline") {
    // The spline already carries the velocity across keys, so per-segment
    // easing (which forces zero speed at every key) is deliberately skipped.
    for (const j of JOINTS)
      squad(a.pose[j], b.pose[j], a.controlOut[j], b.controlIn[j], rawU, out[j]);
    return out;
  }
  for (const j of JOINTS) out[j].slerpQuaternions(a.pose[j], b.pose[j], easedU);
  return out;
}

/** Pelvis drop (m) at `time`, same keys and easing as the joint channels. */
export function samplePelvisDrop(clip: PreparedClip, time: number): number {
  const { a, b, easedU } = segmentAt(clip, time);
  if (a === b) return a.pelvisDrop;
  return a.pelvisDrop + (b.pelvisDrop - a.pelvisDrop) * easedU;
}

function segmentAt(clip: PreparedClip, time: number) {
  if (!Number.isFinite(time)) throw new Error("Non-finite playback time");
  const t = clip.loop
    ? ((time % clip.duration) + clip.duration) % clip.duration
    : MathUtils.clamp(time, 0, clip.duration);
  let a = clip.keys[0],
    b = a;
  if (t >= clip.keys[clip.keys.length - 1].t)
    a = b = clip.keys[clip.keys.length - 1];
  else if (t > a.t)
    for (let i = 0; i < clip.keys.length - 1; i++)
      if (t <= clip.keys[i + 1].t) {
        a = clip.keys[i];
        b = clip.keys[i + 1];
        break;
      }
  const rawU = a === b ? 0 : MathUtils.clamp((t - a.t) / (b.t - a.t), 0, 1);
  const easedU = a.ease === "easeInOut" ? rawU * rawU * (3 - 2 * rawU) : rawU;
  return { a, b, rawU, easedU };
}
