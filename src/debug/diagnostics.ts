import { MathUtils, Matrix4, Quaternion, Vector3 } from "three";
import type { Object3D, WebGLRenderer } from "three";
import type {
  ArmPreviewRig,
  EquipmentItemId,
  JointName,
} from "../mecha/types";
import type { ActionName, Interpolation, TransitionMode } from "../animation/clips";
import { jointQuatToAngle } from "../mecha/rigConfig";

export interface FramePerfStats {
  windowSize: number;
  samples: number;
  meanMs: number;
  medianMs: number;
  p95Ms: number;
  fps: number;
  drawCalls: number;
  triangles: number;
}

/**
 * Rolling-window frame-time tracker (default 300 frames) driven by the app's
 * single setAnimationLoop using performance.now().
 */
export class FrameMetricsTracker {
  private readonly buffer: number[] = [];
  private lastTimestampMs: number | null = null;
  private drawCalls = 0;
  private triangles = 0;

  constructor(readonly windowSize = 300) {}

  reset(): void {
    this.buffer.length = 0;
    this.lastTimestampMs = null;
  }

  /** Called once per frame right after renderer.render(). */
  recordFrame(nowMs: number, renderer: WebGLRenderer): void {
    if (this.lastTimestampMs !== null) {
      const dtMs = nowMs - this.lastTimestampMs;
      if (Number.isFinite(dtMs) && dtMs > 0 && dtMs < 1000) {
        this.buffer.push(dtMs);
        if (this.buffer.length > this.windowSize) {
          this.buffer.shift();
        }
      }
    }
    this.lastTimestampMs = nowMs;
    this.drawCalls = renderer.info.render.calls;
    this.triangles = renderer.info.render.triangles;
  }

  /** Pause timestamp tracking across tab visibility gaps so no huge spike enters. */
  resetTimestamp(): void {
    this.lastTimestampMs = null;
  }

  getSamples(): number[] {
    return [...this.buffer];
  }

  getStats(): FramePerfStats {
    const n = this.buffer.length;
    if (n === 0) {
      return {
        windowSize: this.windowSize,
        samples: 0,
        meanMs: 0,
        medianMs: 0,
        p95Ms: 0,
        fps: 0,
        drawCalls: this.drawCalls,
        triangles: this.triangles,
      };
    }
    const sorted = [...this.buffer].sort((a, b) => a - b);
    const meanMs = this.buffer.reduce((acc, v) => acc + v, 0) / n;
    const medianMs =
      n % 2 === 1
        ? sorted[(n - 1) >> 1]
        : 0.5 * (sorted[(n >> 1) - 1] + sorted[n >> 1]);
    const p95Idx = Math.min(n - 1, Math.floor(0.95 * (n - 1)));
    const p95Ms = sorted[p95Idx];
    return {
      windowSize: this.windowSize,
      samples: n,
      meanMs,
      medianMs,
      p95Ms,
      fps: medianMs > 0 ? 1000 / medianMs : 0,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
    };
  }
}

export interface JointRecordingSample {
  timeSec: number;
  action: ActionName;
  transitionMode: TransitionMode;
  interpolation: Interpolation;
  anglesDeg: Record<string, number>;
}

export const DEFAULT_RECORDED_JOINTS: readonly JointName[] = [
  "rightShoulder",
  "rightElbow",
  "torso",
  "rightKnee",
];

/**
 * Per-frame joint angle recorder for cut-vs-blend and spline continuity study.
 * Logs time, action, transition mode, interpolation mode, and angle-from-bind
 * (deg) for selected joints, and exports a spreadsheet-ready CSV.
 */
export class JointAngleRecorder {
  private active = false;
  private startTimeMs = 0;
  private joints: JointName[] = [...DEFAULT_RECORDED_JOINTS];
  private rows: JointRecordingSample[] = [];
  private tmpQ = new Quaternion();

  isRecording(): boolean {
    return this.active;
  }

  getJoints(): JointName[] {
    return [...this.joints];
  }

  setJoints(joints: JointName[]): void {
    if (joints.length > 0) this.joints = [...joints];
  }

  start(joints?: JointName[], nowMs = performance.now()): void {
    if (joints && joints.length > 0) this.joints = [...joints];
    this.rows = [];
    this.startTimeMs = nowMs;
    this.active = true;
  }

  stop(): void {
    this.active = false;
  }

  clear(): void {
    this.active = false;
    this.rows = [];
  }

  sampleCount(): number {
    return this.rows.length;
  }

  getRows(): JointRecordingSample[] {
    return this.rows;
  }

  captureFrame(
    nowMs: number,
    rig: ArmPreviewRig,
    action: ActionName,
    transitionMode: TransitionMode,
    interpolation: Interpolation,
  ): void {
    if (!this.active) return;
    const anglesDeg: Record<string, number> = {};
    for (const j of this.joints) {
      this.tmpQ
        .copy(rig.bindPose[j])
        .invert()
        .multiply(rig.joints[j].quaternion);
      anglesDeg[j] = jointQuatToAngle(j, this.tmpQ);
    }
    this.rows.push({
      timeSec: (nowMs - this.startTimeMs) / 1000,
      action,
      transitionMode,
      interpolation,
      anglesDeg,
    });
  }

  toCsv(): string {
    const header = [
      "time_s",
      "action",
      "transition_mode",
      "interpolation",
      ...this.joints.map((j) => `${j}_deg`),
    ];
    const lines = [header.join(",")];
    for (const r of this.rows) {
      const cols = [
        r.timeSec.toFixed(6),
        r.action,
        r.transitionMode,
        r.interpolation,
        ...this.joints.map((j) => (r.anglesDeg[j] ?? 0).toFixed(4)),
      ];
      lines.push(cols.join(","));
    }
    return lines.join("\n") + "\n";
  }

  downloadCsv(filename = "gundam-hangar-joint-angles.csv"): void {
    const csv = this.toCsv();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
}

export interface AttachmentTargetRef {
  id: EquipmentItemId;
  equipped: boolean;
  joint: Object3D;
  socket: Object3D;
  offsetNode: Object3D;
  itemRoot: Object3D;
}

export interface DetailedAttachmentError {
  id: EquipmentItemId;
  equipped: boolean;
  positionErrorM: number;
  angleErrorDeg: number;
}

/**
 * Recomputes M_expected^world = M_joint^world * M_socket^joint * M_equipment^socket
 * using explicit Matrix4 products and compares position (m) and orientation (deg)
 * against the scene-graph itemRoot.matrixWorld.
 */
export function computeExplicitAttachmentErrors(
  rig: ArmPreviewRig,
  targets: readonly AttachmentTargetRef[],
  legacyGripLocal?: Vector3,
): DetailedAttachmentError[] {
  rig.displayRoot.updateMatrixWorld(true);

  if (rig.hasEmbeddedEquipment) {
    const gripLocal = legacyGripLocal ?? new Vector3();
    const expectedPos = rig.sockets.rightHand.localToWorld(gripLocal.clone());
    const actualPos = rig.parts.rifle
      ? rig.parts.rifle.getWorldPosition(new Vector3())
      : expectedPos;
    const posErr = expectedPos.distanceTo(actualPos);
    return [
      {
        id: "rifle",
        equipped: Boolean(rig.parts.rifle?.visible),
        positionErrorM: posErr,
        angleErrorDeg: 0,
      },
      {
        id: "saber",
        equipped: false,
        positionErrorM: 0,
        angleErrorDeg: 0,
      },
      {
        id: "shield",
        equipped: Boolean(rig.parts.shield?.visible ?? true),
        positionErrorM: 0,
        angleErrorDeg: 0,
      },
    ];
  }

  const mJointWorld = new Matrix4();
  const mSocketJoint = new Matrix4();
  const mExpectedWorld = new Matrix4();
  const pExpected = new Vector3();
  const pActual = new Vector3();
  const qExpected = new Quaternion();
  const qActual = new Quaternion();
  const sTmp = new Vector3();

  return targets.map((t) => {
    t.offsetNode.updateMatrix();
    mJointWorld.copy(t.joint.matrixWorld);
    // M_socket^joint = (M_joint^world)^(-1) * M_socket^world
    mSocketJoint.copy(mJointWorld).invert().multiply(t.socket.matrixWorld);
    // M_expected^world = M_joint^world * M_socket^joint * M_equipment^socket
    mExpectedWorld
      .copy(mJointWorld)
      .multiply(mSocketJoint)
      .multiply(t.offsetNode.matrix);

    mExpectedWorld.decompose(pExpected, qExpected, sTmp);
    t.itemRoot.matrixWorld.decompose(pActual, qActual, sTmp);

    return {
      id: t.id,
      equipped: t.equipped,
      positionErrorM: pExpected.distanceTo(pActual),
      angleErrorDeg: MathUtils.radToDeg(qExpected.angleTo(qActual)),
    };
  });
}
