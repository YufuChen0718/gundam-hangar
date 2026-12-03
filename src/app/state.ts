import type {
  JointAngles,
  ModelMode,
  RightHandItem,
  SkinningMode,
} from "../mecha/types";
import type {
  ActionName,
  AnimatorStatus,
  Interpolation,
  TransitionMode,
} from "../animation/clips";
import { zeroJointAngles } from "../mecha/rigConfig";

export interface HangarState {
  ready: boolean;
  error: string | null;
  mode: ModelMode;
  skinning: SkinningMode;
  action: ActionName;
  status: AnimatorStatus;
  transitionMode: TransitionMode;
  interpolation: Interpolation;
  angles: JointAngles;
  rightHandItem: RightHandItem;
  saberBlade: boolean;
  weapon: boolean;
  shield: boolean;
  loadoutCollapsed: boolean;
  wireframe: boolean;
  parts: boolean;
  joints: boolean;
  time: number;
  duration: number;
  playing: boolean;
  modelYawDeg: number;
  loading: boolean;
  /** Two-bone IK on the right arm (T16). */
  ik: boolean;
  /** IK target / pole in displayRoot (model) space, meters. */
  ikTarget: [number, number, number];
  ikPole: [number, number, number];
  ikReachable: boolean;
  ikLimited: boolean;
  /** |hand − target| in meters. */
  ikError: number;
  /** Foot planting on both legs (T16 step 7). */
  footIk: boolean;
  /** Requested pelvis drop while foot planting is on, meters. */
  crouch: number;
  footReachable: boolean;
  footLimited: boolean;
  /** Worst |ankle − planted position| in meters. */
  footError: number;
  /** Pinch-friendly foot step/lift slider offsets [dz, dy] in meters for [right, left]. */
  footOffsets: [[number, number], [number, number]];
  /** Pinch-friendly symmetric knee-pole yaw offset (deg, -15..+15). */
  footKneeSpreadDeg: number;
  /** Toggle directional shadows (T11 performance comparison). */
  shadows: boolean;
  /** Whether the T11 joint-angle CSV recorder is currently capturing frames. */
  evalRecording: boolean;
}

export function createStore() {
  let state: HangarState = {
    ready: false,
    error: null,
    mode: "sentinel",
    skinning: "rigid",
    action: "idle",
    status: "holding",
    transitionMode: "blend",
    interpolation: "slerp",
    angles: zeroJointAngles(),
    rightHandItem: "rifle",
    saberBlade: true,
    weapon: true,
    shield: true,
    loadoutCollapsed: false,
    wireframe: false,
    parts: false,
    joints: false,
    time: 0,
    duration: 6,
    playing: false,
    modelYawDeg: 0,
    loading: false,
    ik: false,
    ikTarget: [0, 0, 0],
    ikPole: [0, 0, 0],
    ikReachable: true,
    ikLimited: false,
    ikError: 0,
    footIk: false,
    crouch: 0,
    footReachable: true,
    footLimited: false,
    footError: 0,
    footOffsets: [
      [0, 0],
      [0, 0],
    ],
    footKneeSpreadDeg: 0,
    shadows: true,
    evalRecording: false,
  };
  const listeners = new Set<(s: HangarState) => void>();
  return {
    get: () => state,
    set: (patch: Partial<HangarState>) => {
      state = { ...state, ...patch };
      listeners.forEach((f) => f(state));
    },
    subscribe: (fn: (s: HangarState) => void) => {
      listeners.add(fn);
      fn(state);
      return () => listeners.delete(fn);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
