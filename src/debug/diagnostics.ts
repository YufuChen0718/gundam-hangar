import { MathUtils, Matrix4, Quaternion, Vector3 } from "three";
import type { Object3D, WebGLRenderer } from "three";
import type {
  ArmPreviewRig,
  EquipmentItemId,
  JointName,
} from "../mecha/types";
import type { ActionName, Interpolation, TransitionMode } from "../animation/clips";
import { jointQuatToAngle } from "../mecha/rigConfig";

export interface StageStats {
  meanMs: number;
  medianMs: number;
  p95Ms: number;
}

export interface FrameCpuStages {
  /** (a) Animation sampling + state machine (ms). */
  animMs: number;
  /** (b) FK + IK solve (grounding, foot planting, skirts, arm IK) (ms). */
  fkIkMs: number;
  /** (c) LBS/rigid matrix upload + equipment sockets / gizmo sync (ms). */
  skinEquipMs: number;
  /** (d) renderer.render() CPU submit (ms). */
  renderMs: number;
}

export interface CapturedFrameSample extends FrameCpuStages {
  frameMs: number;
  cpuTotalMs: number;
  gpuMs: number | null;
}

export interface FramePerfStats {
  windowSize: number;
  samples: number;
  meanMs: number;
  medianMs: number;
  p95Ms: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  cpuTotal: StageStats;
  stages: {
    anim: StageStats;
    fkIk: StageStats;
    skinEquip: StageStats;
    render: StageStats;
  };
  gpuTimerAvailable: boolean;
  gpuSamples: number;
  gpu: StageStats;
}

interface DisjointTimerQueryWebGL2Ext {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

function summarize(arr: readonly number[]): StageStats {
  const n = arr.length;
  if (n === 0) return { meanMs: 0, medianMs: 0, p95Ms: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const meanMs = arr.reduce((acc, v) => acc + v, 0) / n;
  const medianMs =
    n % 2 === 1
      ? sorted[(n - 1) >> 1]
      : 0.5 * (sorted[(n >> 1) - 1] + sorted[n >> 1]);
  const p95Ms = sorted[Math.min(n - 1, Math.floor(0.95 * (n - 1)))];
  return { meanMs, medianMs, p95Ms };
}

/**
 * Rolling-window frame-time, CPU frame-work breakdown (a–d), and non-blocking
 * EXT_disjoint_timer_query_webgl2 GPU timer driven by the app's single
 * setAnimationLoop using performance.now().
 */
export class FrameMetricsTracker {
  private readonly frameBuf: number[] = [];
  private readonly cpuTotalBuf: number[] = [];
  private readonly animBuf: number[] = [];
  private readonly fkIkBuf: number[] = [];
  private readonly skinEquipBuf: number[] = [];
  private readonly renderBuf: number[] = [];
  private readonly gpuBuf: number[] = [];

  private lastTimestampMs: number | null = null;
  private drawCalls = 0;
  private triangles = 0;

  // WebGL2 timer query state
  private gl: WebGL2RenderingContext | null = null;
  private timerExt: DisjointTimerQueryWebGL2Ext | null = null;
  private timerChecked = false;
  private activeQuery: WebGLQuery | null = null;
  private pendingQueries: WebGLQuery[] = [];
  private lastGpuMs: number | null = null;

  // Optional unbounded capture buffer for scripts/eval-t11.mjs
  private capturing = false;
  private capturedFrames: CapturedFrameSample[] = [];
  private capturedGpuMs: number[] = [];

  constructor(readonly windowSize = 300) {}

  private ensureTimerExt(renderer: WebGLRenderer): void {
    if (this.timerChecked) return;
    this.timerChecked = true;
    const ctx = renderer.getContext();
    if (
      typeof WebGL2RenderingContext !== "undefined" &&
      ctx instanceof WebGL2RenderingContext
    ) {
      const ext = ctx.getExtension(
        "EXT_disjoint_timer_query_webgl2",
      ) as DisjointTimerQueryWebGL2Ext | null;
      if (ext) {
        this.gl = ctx;
        this.timerExt = ext;
      }
    }
  }

  /** Wrap renderer.render() with a non-blocking WebGL2 TIME_ELAPSED query when available. */
  beginGpuFrame(renderer: WebGLRenderer): void {
    this.ensureTimerExt(renderer);
    if (!this.gl || !this.timerExt || this.activeQuery) return;
    // Cap queued queries to avoid unbounded driver allocations
    if (this.pendingQueries.length >= 16) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, q);
    this.activeQuery = q;
  }

  endGpuFrame(): void {
    if (!this.gl || !this.timerExt || !this.activeQuery) return;
    this.gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
    this.pendingQueries.push(this.activeQuery);
    this.activeQuery = null;
  }

  private pollGpuQueries(): void {
    if (!this.gl || !this.timerExt || this.pendingQueries.length === 0) return;
    const gl = this.gl;
    const disjoint = Boolean(gl.getParameter(this.timerExt.GPU_DISJOINT_EXT));
    while (this.pendingQueries.length > 0) {
      const q = this.pendingQueries[0];
      const available = Boolean(
        gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE),
      );
      if (!available) break;
      this.pendingQueries.shift();
      const ns = Number(gl.getQueryParameter(q, gl.QUERY_RESULT));
      gl.deleteQuery(q);
      if (!disjoint && Number.isFinite(ns) && ns > 0) {
        const ms = ns / 1e6;
        if (ms > 0 && ms < 500) {
          this.lastGpuMs = ms;
          this.pushRolling(this.gpuBuf, ms);
          if (this.capturing) this.capturedGpuMs.push(ms);
        }
      }
    }
  }

  private pushRolling(buf: number[], value: number): void {
    buf.push(value);
    if (buf.length > this.windowSize) buf.shift();
  }

  reset(): void {
    this.frameBuf.length = 0;
    this.cpuTotalBuf.length = 0;
    this.animBuf.length = 0;
    this.fkIkBuf.length = 0;
    this.skinEquipBuf.length = 0;
    this.renderBuf.length = 0;
    this.gpuBuf.length = 0;
    this.lastTimestampMs = null;
    this.lastGpuMs = null;
  }

  startCapture(): void {
    this.capturedFrames = [];
    this.capturedGpuMs = [];
    this.capturing = true;
  }

  stopCapture(): {
    frames: CapturedFrameSample[];
    gpuSamplesMs: number[];
    gpuTimerAvailable: boolean;
    drawCalls: number;
    triangles: number;
  } {
    this.capturing = false;
    return {
      frames: this.capturedFrames,
      gpuSamplesMs: this.capturedGpuMs,
      gpuTimerAvailable: this.timerExt !== null,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
    };
  }

  /** Called once per frame right after renderer.render(). */
  recordFrame(
    nowMs: number,
    renderer: WebGLRenderer,
    stages: FrameCpuStages,
  ): void {
    this.ensureTimerExt(renderer);
    this.pollGpuQueries();

    let dtMs: number | null = null;
    if (this.lastTimestampMs !== null) {
      const candidate = nowMs - this.lastTimestampMs;
      if (Number.isFinite(candidate) && candidate > 0 && candidate < 1000) {
        dtMs = candidate;
        this.pushRolling(this.frameBuf, candidate);
      }
    }
    this.lastTimestampMs = nowMs;

    const animMs = Math.max(0, stages.animMs);
    const fkIkMs = Math.max(0, stages.fkIkMs);
    const skinEquipMs = Math.max(0, stages.skinEquipMs);
    const renderMs = Math.max(0, stages.renderMs);
    const cpuTotalMs = animMs + fkIkMs + skinEquipMs + renderMs;

    this.pushRolling(this.animBuf, animMs);
    this.pushRolling(this.fkIkBuf, fkIkMs);
    this.pushRolling(this.skinEquipBuf, skinEquipMs);
    this.pushRolling(this.renderBuf, renderMs);
    this.pushRolling(this.cpuTotalBuf, cpuTotalMs);

    this.drawCalls = renderer.info.render.calls;
    this.triangles = renderer.info.render.triangles;

    if (this.capturing && dtMs !== null) {
      this.capturedFrames.push({
        frameMs: dtMs,
        animMs,
        fkIkMs,
        skinEquipMs,
        renderMs,
        cpuTotalMs,
        gpuMs: this.lastGpuMs,
      });
    }
  }

  /** Pause timestamp tracking across tab visibility gaps so no huge spike enters. */
  resetTimestamp(): void {
    this.lastTimestampMs = null;
  }

  getSamples(): number[] {
    return [...this.frameBuf];
  }

  getStats(): FramePerfStats {
    const frame = summarize(this.frameBuf);
    return {
      windowSize: this.windowSize,
      samples: this.frameBuf.length,
      meanMs: frame.meanMs,
      medianMs: frame.medianMs,
      p95Ms: frame.p95Ms,
      fps: frame.medianMs > 0 ? 1000 / frame.medianMs : 0,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      cpuTotal: summarize(this.cpuTotalBuf),
      stages: {
        anim: summarize(this.animBuf),
        fkIk: summarize(this.fkIkBuf),
        skinEquip: summarize(this.skinEquipBuf),
        render: summarize(this.renderBuf),
      },
      gpuTimerAvailable: this.timerExt !== null,
      gpuSamples: this.gpuBuf.length,
      gpu: summarize(this.gpuBuf),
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
