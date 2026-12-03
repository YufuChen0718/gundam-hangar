/**
 * T15 evaluation data: angular speed of one joint, slerp vs squad spline.
 *
 * Run from the repository root:
 *   npm run eval:spline
 *
 * Writes:
 *   docs/results/t15-spline-angular-velocity.csv
 *   docs/results/t15-spline-summary.json
 */
import fs from "node:fs";
import path from "node:path";
import type { Quaternion } from "three";
import { CLIPS } from "../src/animation/clips";
import {
  compileClip,
  emptyPose,
  samplePose,
} from "../src/animation/samplePose";
import type { PreparedClip } from "../src/animation/samplePose";
import type { JointName } from "../src/mecha/types";

const JOINT: JointName = "rightShoulder";
const CLIP = CLIPS.idle;
const RATE_HZ = 480;
const RAD_TO_DEG = 180 / Math.PI;

function angleBetween(a: Quaternion, b: Quaternion): number {
  return 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))));
}

function jointQuaternion(clip: PreparedClip, t: number): Quaternion {
  return samplePose(clip, t, emptyPose())[JOINT].clone();
}

function speedSeries(clip: PreparedClip): { t: number; speed: number }[] {
  const dt = 1 / RATE_HZ;
  const steps = Math.round(clip.duration * RATE_HZ);
  const points: { t: number; speed: number }[] = [];
  let prevT = 0;
  let prev = jointQuaternion(clip, 0);
  for (let i = 1; i <= steps; i++) {
    const t = Math.min(i * dt, clip.duration);
    const q = jointQuaternion(clip, t);
    const speed = (angleBetween(prev, q) / (t - prevT)) * RAD_TO_DEG;
    points.push({ t: (t + prevT) / 2, speed });
    prev = q;
    prevT = t;
  }
  return points;
}

/** Central difference around a key; one-sided at the clip boundaries. */
function speedAt(clip: PreparedClip, t: number, h = 1e-4): number {
  const t0 = Math.max(0, t - h);
  const t1 = Math.min(clip.duration, t + h);
  const a = jointQuaternion(clip, t0);
  const b = jointQuaternion(clip, t1);
  return (angleBetween(a, b) / (t1 - t0)) * RAD_TO_DEG;
}

function stats(points: { t: number; speed: number }[]) {
  let sum = 0;
  let max = 0;
  let maxAccel = 0;
  for (let i = 0; i < points.length; i++) {
    sum += points[i].speed;
    max = Math.max(max, points[i].speed);
    if (i > 0) {
      const dt = points[i].t - points[i - 1].t;
      maxAccel = Math.max(
        maxAccel,
        Math.abs(points[i].speed - points[i - 1].speed) / dt,
      );
    }
  }
  return {
    meanSpeedDegPerS: sum / points.length,
    maxSpeedDegPerS: max,
    maxAngularAccelerationDegPerS2: maxAccel,
  };
}

const slerp = compileClip({ ...CLIP, interpolation: "slerp" });
const spline = compileClip({ ...CLIP, interpolation: "spline" });
const slerpSeries = speedSeries(slerp);
const splineSeries = speedSeries(spline);
const internalKeys = spline.keys
  .slice(1, -1)
  .map((k) => Number(k.t.toFixed(6)));
const keyTimes = spline.keys.map((k) => Number(k.t.toFixed(6)));

const outDir = path.resolve(process.cwd(), "docs/results");
fs.mkdirSync(outDir, { recursive: true });

const rows = ["time_s,slerp_deg_per_s,spline_deg_per_s"];
for (let i = 0; i < slerpSeries.length; i++)
  rows.push(
    `${slerpSeries[i].t.toFixed(5)},${slerpSeries[i].speed.toFixed(6)},${splineSeries[i].speed.toFixed(6)}`,
  );
fs.writeFileSync(
  path.join(outDir, "t15-spline-angular-velocity.csv"),
  rows.join("\n") + "\n",
);

const makeSummary = (clip: PreparedClip, points: { t: number; speed: number }[]) => ({
  ...stats(points),
  speedAtInternalKeysDegPerS: internalKeys.map((t) =>
    Number(speedAt(clip, t).toFixed(6)),
  ),
});

const summary = {
  generatedBy: "scripts/evaluate-spline.ts",
  clip: CLIP.name,
  joint: JOINT,
  sampleRateHz: RATE_HZ,
  durationS: CLIP.duration,
  keyframeTimesS: keyTimes,
  internalKeysS: internalKeys,
  slerp: makeSummary(slerp, slerpSeries),
  spline: makeSummary(spline, splineSeries),
  note:
    "slerp uses the existing per-segment easeInOut; the spline uses squad control quaternions and no per-segment easing.",
};
fs.writeFileSync(
  path.join(outDir, "t15-spline-summary.json"),
  JSON.stringify(summary, null, 2) + "\n",
);

console.log(JSON.stringify(summary, null, 2));
