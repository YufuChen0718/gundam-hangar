import { AxesHelper, MathUtils, Mesh, Quaternion, Vector3 } from "three";
import type { Group } from "three";
import type { Store } from "./state";
import { JOINTS } from "../mecha/types";
import type {
  ArmPreviewRig,
  JointAngles,
  JointName,
  ModelMode,
  PoseInput,
  PosePresetName,
  RightHandItem,
  SkinningMode,
} from "../mecha/types";
import {
  clampJointAngle,
  IK_CONFIG,
  normalizePoseInput,
  TEST_POSES,
} from "../mecha/rigConfig";
import { loadOriginal, loadPrepared } from "../mecha/loadMecha";
import { EquipmentManager } from "../mecha/equipment";
import { Appearance } from "../mecha/appearance";
import { Animator } from "../animation/animator";
import type {
  ActionName,
  Interpolation,
  TransitionMode,
} from "../animation/clips";
import { runFootEvaluation, runIkEvaluation } from "../animation/ikEvaluation";
import type {
  FootEvalOptions,
  IkEvalOptions,
} from "../animation/ikEvaluation";
import type { createScene } from "../scene/createScene";
import { IkGizmo } from "../scene/ikGizmo";
import {
  computeExplicitAttachmentErrors,
  FrameMetricsTracker,
  JointAngleRecorder,
} from "../debug/diagnostics";

function attachHelpers(r: ArmPreviewRig): AxesHelper[] {
  return [
    ...JOINTS.map((j) => r.joints[j]),
    r.sockets.rightHand,
    r.sockets.leftHand,
    r.sockets.leftForearm,
  ].map((j) => {
    const h = new AxesHelper(0.11);
    h.visible = false;
    h.renderOrder = 4;
    j.add(h);
    return h;
  });
}

function computeLegacyGripLocal(r: ArmPreviewRig): Vector3 {
  if (!r.hasEmbeddedEquipment || !r.parts.rifle) return new Vector3();
  r.displayRoot.updateMatrixWorld(true);
  const gripLocal = r.parts.rifle.getWorldPosition(new Vector3());
  r.sockets.rightHand.worldToLocal(gripLocal);
  return gripLocal;
}

export function createCommands(
  store: Store,
  initialRig: ArmPreviewRig,
  world: ReturnType<typeof createScene>,
  equipment: EquipmentManager,
) {
  let rig = initialRig;
  const sentinelRig = initialRig;
  let legacyRig: ArmPreviewRig | undefined;
  let legacyPromise: Promise<ArmPreviewRig> | undefined;
  let original: Group | undefined;
  let originalPromise: Promise<Group> | undefined;

  const animator = new Animator(rig),
    appearance = new Appearance(rig);

  const helperMap = new Map<ArmPreviewRig, AxesHelper[]>();
  const gripLocalMap = new Map<ArmPreviewRig, Vector3>();
  helperMap.set(sentinelRig, attachHelpers(sentinelRig));
  gripLocalMap.set(sentinelRig, computeLegacyGripLocal(sentinelRig));

  const ikGizmo = new IkGizmo(world.scene);
  const perfTracker = new FrameMetricsTracker(300);
  const jointRecorder = new JointAngleRecorder();
  const tmpTarget = new Vector3();
  const tmpPole = new Vector3();
  const tmpShoulder = new Vector3();
  let footBasePlants: [[number, number, number], [number, number, number]] | null =
    null;

  const repaint = () =>
    appearance.apply(store.get().parts, store.get().wireframe, original);

  function sync() {
    const ik = animator.ikStatus();
    const foot = animator.footStatus();
    store.set({
      action: animator.action,
      status: animator.status,
      transitionMode: animator.transitionMode,
      interpolation: animator.interpolation,
      angles: animator.angles(),
      time: animator.time,
      duration: animator.duration,
      playing: animator.playing,
      ik: animator.ikIsEnabled,
      ikTarget: animator.ikTargetPosition(),
      ikPole: animator.ikPolePosition(),
      ikReachable: ik.reachable,
      ikLimited: ik.limited,
      ikError: ik.error,
      footIk: animator.footIsEnabled,
      crouch: animator.crouch,
      footReachable: foot.reachable,
      footLimited: foot.limited,
      footError: foot.error,
    });
  }

  /** World-space point → displayRoot (model) space of the current rig. */
  function worldToModel(x: number, y: number, z: number): Vector3 {
    rig.displayRoot.updateMatrixWorld(true);
    return rig.displayRoot.worldToLocal(new Vector3(x, y, z));
  }

  function updateIkGizmo() {
    const rigged = store.get().mode !== "original";
    const feetVisible = rigged && animator.footIsActive;
    const toWorld = ([x, y, z]: [number, number, number]) =>
      rig.displayRoot.localToWorld(new Vector3(x, y, z));
    ikGizmo.updateFeet(
      feetVisible,
      feetVisible ? animator.footPlantPositions().map(toWorld) : [],
      feetVisible ? animator.footPolePositions().map(toWorld) : [],
      feetVisible
        ? (["rightKnee", "leftKnee"] as const).map((j) =>
            rig.joints[j].getWorldPosition(new Vector3()),
          )
        : [],
    );
    const visible = rigged && animator.ikIsActive;
    if (!visible) {
      ikGizmo.update(false, tmpTarget, tmpPole, tmpShoulder);
      return;
    }
    const [tx, ty, tz] = animator.ikTargetPosition();
    const [px, py, pz] = animator.ikPolePosition();
    rig.displayRoot.localToWorld(tmpTarget.set(tx, ty, tz));
    rig.displayRoot.localToWorld(tmpPole.set(px, py, pz));
    rig.joints[IK_CONFIG.root].getWorldPosition(tmpShoulder);
    ikGizmo.update(true, tmpTarget, tmpPole, tmpShoulder);
  }

  function manual(angles: PoseInput) {
    if (store.get().mode === "original") return;
    animator.manual(normalizePoseInput(angles));
    sync();
  }

  const legacyMap: Record<string, JointName> = {
    shoulder: "rightShoulder",
    elbow: "rightElbow",
    wrist: "rightWrist",
  };

  function setRightHandItemInternal(item: RightHandItem) {
    equipment.setRightHandItem(item);
    store.set({
      rightHandItem: item,
      weapon: item !== "none",
    });
  }

  const commands = {
    setJoint: (
      name: JointName | "shoulder" | "elbow" | "wrist",
      value: number,
    ) => {
      const joint = (legacyMap[name] ?? name) as JointName;
      manual({
        ...store.get().angles,
        [joint]: clampJointAngle(joint, value),
      });
    },
    setPoseAngles: (angles: PoseInput) => manual(angles),
    pose: (name: PosePresetName) => {
      if (name === "rest" || name === "bind") {
        manual({});
        return;
      }
      if (name === "raise") {
        manual({ rightShoulder: 12, rightElbow: 25, rightWrist: 0 });
        return;
      }
      if (name === "aim") {
        manual({ rightShoulder: 20, rightElbow: 40, rightWrist: 0 });
        return;
      }
      const preset = TEST_POSES.find((p) => p.id === name);
      if (preset) manual(preset.angles);
    },
    play: () => {
      if (store.get().mode === "original") return;
      if (animator.playing) animator.pause();
      else if (animator.time > 0 && animator.time < animator.duration)
        animator.resume();
      else animator.play();
      sync();
    },
    playAction: (action: ActionName) => {
      if (store.get().mode === "original") return;
      if (action === "aim") {
        setRightHandItemInternal("rifle");
      } else if (action === "swing") {
        setRightHandItemInternal("saber");
      }
      // Squat keys the pelvis height; the legs come from foot planting, so plant
      // the feet where they stand now. Full weight at once: with the feet and
      // pelvis at rest, IK reproduces the FK legs, so nothing jumps.
      if (action === "squat" && !animator.footIsEnabled) {
        animator.setFootIkEnabled(true);
        animator.setFootWeightImmediate(1);
      }
      animator.play(action);
      sync();
      updateIkGizmo();
    },
    setTransitionMode: (mode: TransitionMode) => {
      animator.setTransitionMode(mode);
      store.set({ transitionMode: mode });
      sync();
    },
    setInterpolation: (mode: Interpolation) => {
      animator.setInterpolation(mode);
      store.set({ interpolation: mode });
      sync();
      updateIkGizmo();
    },
    seek: (time: number) => {
      if (store.get().mode === "original") return;
      animator.seek(time);
      sync();
    },
    reset: () => {
      animator.reset();
      sync();
    },
    // ── Two-bone IK (T16): right arm reaches a target ─────────────────────
    setIkEnabled: (on: boolean) => {
      if (store.get().mode === "original") return;
      animator.setIkEnabled(on);
      sync();
      updateIkGizmo();
    },
    /** Target in model (displayRoot) space, meters. */
    setIkTarget: (x: number, y: number, z: number) => {
      if (store.get().mode === "original") return;
      animator.setIkTarget(x, y, z);
      sync();
      updateIkGizmo();
    },
    /** Target in world space (used by viewport dragging). */
    setIkTargetWorld: (x: number, y: number, z: number) => {
      if (store.get().mode === "original") return;
      const p = worldToModel(x, y, z);
      animator.setIkTarget(p.x, p.y, p.z);
      sync();
      updateIkGizmo();
    },
    /** Pole in model (displayRoot) space: the elbow bends toward it. */
    setIkPole: (x: number, y: number, z: number) => {
      if (store.get().mode === "original") return;
      animator.setIkPole(x, y, z);
      sync();
      updateIkGizmo();
    },
    setIkPoleWorld: (x: number, y: number, z: number) => {
      if (store.get().mode === "original") return;
      const p = worldToModel(x, y, z);
      animator.setIkPole(p.x, p.y, p.z);
      sync();
      updateIkGizmo();
    },
    /** Snap the target back onto the hand of the current clip / manual pose. */
    resetIkTarget: () => {
      if (store.get().mode === "original") return;
      animator.resetIkTarget();
      sync();
      updateIkGizmo();
    },
    /**
     * T16 evaluation on the loaded rig (random reachable targets, unreachable
     * targets, sweep through full extension). Resets the pose and leaves IK off.
     */
    runIkEvaluation: (opts: IkEvalOptions = {}) => {
      if (store.get().mode === "original")
        throw new Error("IK evaluation needs a rigged model");
      const report = runIkEvaluation(animator, rig, opts);
      sync();
      updateIkGizmo();
      return report;
    },
    // ── Foot planting (T16 step 7): ankles stay put while the pelvis lowers ──
    setFootIkEnabled: (on: boolean) => {
      if (store.get().mode === "original") return;
      animator.setFootIkEnabled(on);
      if (on) {
        const [r, l] = animator.footPlantPositions();
        footBasePlants = [
          [r[0], r[1], r[2]],
          [l[0], l[1], l[2]],
        ];
        store.set({
          footOffsets: [
            [0, 0],
            [0, 0],
          ],
          footKneeSpreadDeg: 0,
        });
      }
      sync();
      updateIkGizmo();
    },
    /** Pelvis drop in meters (0 … FOOT_IK_CONFIG.maxCrouch). */
    setCrouch: (depth: number) => {
      if (store.get().mode === "original") return;
      animator.setCrouch(depth);
      sync();
      updateIkGizmo();
    },
    /**
     * World normal of a leg's swing plane: the plane through the hip that holds
     * the hip→planted-ankle line and the body's forward (+Z) axis. Dragging in
     * it moves the foot forward/back and up/down along the leg (this mecha's
     * legs slant outward), never sideways.
     */
    footDragPlaneNormal: (leg: 0 | 1) => {
      const q = rig.displayRoot.getWorldQuaternion(new Quaternion());
      const forward = new Vector3(0, 0, 1).applyQuaternion(q);
      const hip = rig.joints[leg === 0 ? "rightHip" : "leftHip"].getWorldPosition(
        new Vector3(),
      );
      const [x, y, z] = animator.footPlantPositions()[leg];
      const ankle = rig.displayRoot.localToWorld(new Vector3(x, y, z));
      const n = ankle.sub(hip).cross(forward);
      return n.lengthSq() > 1e-10
        ? n.normalize()
        : new Vector3(1, 0, 0).applyQuaternion(q);
    },
    /** Move a planted ankle (world space, from viewport dragging); 0 = right, 1 = left. */
    setFootPlantWorld: (leg: 0 | 1, x: number, y: number, z: number) => {
      if (store.get().mode === "original") return;
      const p = worldToModel(x, y, z);
      animator.setFootPlant(leg, p.x, p.y, p.z);
      sync();
      updateIkGizmo();
    },
    /** Move a knee pole (world space, from viewport dragging); 0 = right, 1 = left. */
    setFootPoleWorld: (leg: 0 | 1, x: number, y: number, z: number) => {
      if (store.get().mode === "original") return;
      const p = worldToModel(x, y, z);
      animator.setFootPole(leg, p.x, p.y, p.z);
      sync();
      updateIkGizmo();
    },
    /** Pinch-friendly foot step/lift slider control (0 = right, 1 = left). */
    setFootSliderOffset: (leg: 0 | 1, dz: number, dy: number) => {
      if (store.get().mode === "original" || !animator.footIsEnabled) return;
      if (!footBasePlants) {
        const [r, l] = animator.footPlantPositions();
        footBasePlants = [
          [r[0], r[1], r[2]],
          [l[0], l[1], l[2]],
        ];
      }
      const base = footBasePlants[leg];
      animator.setFootPlant(leg, base[0], base[1] + Math.max(0, dy), base[2] + dz);
      const nextOffsets: [[number, number], [number, number]] = [
        [...store.get().footOffsets[0]],
        [...store.get().footOffsets[1]],
      ];
      const achieved = animator.footPlantPositions()[leg];
      nextOffsets[leg] = [achieved[2] - base[2], Math.max(0, achieved[1] - base[1])];
      store.set({ footOffsets: nextOffsets });
      sync();
      updateIkGizmo();
    },
    /** Pinch-friendly symmetric knee-pole yaw offset (deg, -15..+15). */
    setFootKneeSpread: (deg: number) => {
      if (store.get().mode === "original" || !animator.footIsEnabled) return;
      const clamped = MathUtils.clamp(deg, -15, 15);
      const rad = MathUtils.degToRad(clamped);
      rig.displayRoot.updateMatrixWorld(true);
      (["rightKnee", "leftKnee"] as const).forEach((jointName, i) => {
        const kneeModel = rig.displayRoot.worldToLocal(
          rig.joints[jointName].getWorldPosition(new Vector3()),
        );
        const sign = i === 0 ? -1 : 1;
        const dirX = sign * Math.sin(rad);
        const dirZ = Math.cos(rad);
        animator.setFootPole(
          i as 0 | 1,
          kneeModel.x + dirX * 0.5,
          kneeModel.y,
          kneeModel.z + dirZ * 0.5,
        );
      });
      store.set({ footKneeSpreadDeg: clamped });
      sync();
      updateIkGizmo();
    },
    /** Re-plant both feet at the current clip / manual pose (knee poles back to auto). */
    resetFootPlant: () => {
      if (store.get().mode === "original") return;
      animator.resetFootPlant();
      const [r, l] = animator.footPlantPositions();
      footBasePlants = [
        [r[0], r[1], r[2]],
        [l[0], l[1], l[2]],
      ];
      store.set({
        footOffsets: [
          [0, 0],
          [0, 0],
        ],
        footKneeSpreadDeg: 0,
      });
      sync();
      updateIkGizmo();
    },
    /** Foot slide during a crouch: FK crouch poses vs foot-planting IK. */
    runFootEvaluation: (opts: FootEvalOptions = {}) => {
      if (store.get().mode === "original")
        throw new Error("Foot evaluation needs a rigged model");
      const report = runFootEvaluation(animator, rig, opts);
      sync();
      updateIkGizmo();
      return report;
    },
    setSkinningMode: (mode: SkinningMode) => {
      rig.lbs?.setMode(mode);
      animator.reapply();
      store.set({ skinning: mode });
      repaint();
    },
    setStrainHeatmap: (enabled: boolean) => {
      rig.lbs?.setStrainHeatmap(enabled);
    },
    setRigidInnerFrameVisible: (visible: boolean) => {
      rig.lbs?.setRigidInnerFrameVisible(visible);
    },
    setRightHandItem: (item: RightHandItem) => {
      setRightHandItemInternal(item);
    },
    setSaberBladeVisible: (visible: boolean) => {
      equipment.setSaberBladeVisible(visible);
      store.set({ saberBlade: visible });
    },
    setWeaponVisible: (visible: boolean) => {
      if (!visible) {
        setRightHandItemInternal("none");
      } else if (store.get().rightHandItem === "none") {
        setRightHandItemInternal("rifle");
      } else {
        equipment.setWeaponVisible(visible);
        store.set({ weapon: visible });
      }
    },
    setShieldVisible: (visible: boolean) => {
      equipment.setShieldVisible(visible);
      store.set({ shield: visible });
    },
    setLoadoutCollapsed: (collapsed: boolean) => {
      store.set({ loadoutCollapsed: collapsed });
    },
    toggleLoadoutCollapsed: () => {
      store.set({ loadoutCollapsed: !store.get().loadoutCollapsed });
    },
    setWireframe: (v: boolean) => {
      store.set({ wireframe: v });
      repaint();
    },
    setPartColors: (v: boolean) => {
      store.set({ parts: v });
      repaint();
    },
    setJointsVisible: (v: boolean) => {
      for (const list of helperMap.values()) {
        list.forEach((h) => (h.visible = v));
      }
      store.set({ joints: v });
    },
    setModel: async (requestedMode: ModelMode) => {
      const mode: ModelMode =
        requestedMode === "prepared" ? "sentinel" : requestedMode;
      if (store.get().loading || store.get().mode === mode) return;
      const savedAngles = { ...store.get().angles };
      animator.pause();
      sync();
      store.set({ loading: true, error: null });
      try {
        if (mode === "original" && !original) {
          originalPromise ??= loadOriginal();
          original = await originalPromise;
          world.scene.add(original);
        } else if (mode === "legacy" && !legacyRig) {
          legacyPromise ??= loadPrepared("legacy");
          legacyRig = await legacyPromise;
          helperMap.set(legacyRig, attachHelpers(legacyRig));
          gripLocalMap.set(legacyRig, computeLegacyGripLocal(legacyRig));
          world.scene.add(legacyRig.displayRoot);
        }

        if (mode === "legacy" && legacyRig) {
          rig = legacyRig;
        } else if (mode === "sentinel") {
          rig = sentinelRig;
        }

        sentinelRig.displayRoot.visible = mode === "sentinel";
        if (legacyRig) {
          legacyRig.displayRoot.visible = mode === "legacy";
          legacyRig.displayRoot.rotation.y = sentinelRig.displayRoot.rotation.y;
        }
        if (original) {
          original.visible = mode === "original";
          original.rotation.y = sentinelRig.displayRoot.rotation.y;
        }

        if (mode !== "original") {
          animator.setRig(rig);
          equipment.setRig(rig);
          appearance.setRig(rig);
          rig.lbs?.setMode(store.get().skinning);
          equipment.setRightHandItem(store.get().rightHandItem);
          equipment.setSaberBladeVisible(store.get().saberBlade);
          equipment.setShieldVisible(store.get().shield);
          helperMap
            .get(rig)
            ?.forEach((h) => (h.visible = store.get().joints));
          animator.manual(savedAngles);
        }
        store.set({ mode });
        repaint();
        sync();
      } catch (e) {
        if (mode === "original") originalPromise = undefined;
        if (mode === "legacy") legacyPromise = undefined;
        store.set({ error: e instanceof Error ? e.message : String(e) });
      } finally {
        store.set({ loading: false });
      }
    },
    rotateModel: (degrees: number) => {
      store.set({ modelYawDeg: degrees });
      const rad = MathUtils.degToRad(degrees);
      sentinelRig.displayRoot.rotation.y = rad;
      if (legacyRig) legacyRig.displayRoot.rotation.y = rad;
      rig.lbs?.updateBoneMatrices();
      if (original) original.rotation.y = rad;
    },
    resetModelTransform: () => {
      sentinelRig.displayRoot.rotation.set(0, 0, 0);
      if (legacyRig) legacyRig.displayRoot.rotation.set(0, 0, 0);
      rig.lbs?.updateBoneMatrices();
      if (original) original.rotation.set(0, 0, 0);
      store.set({ modelYawDeg: 0 });
      world.resetCamera();
    },
    camera: (view: "front" | "side" | "orbit" | "back" | "top") =>
      view === "front"
        ? world.front()
        : view === "side"
          ? world.side()
          : view === "back"
            ? world.back()
            : view === "top"
              ? world.top()
              : world.resetCamera(),
    zoom: (direction: "in" | "out") =>
      world.zoom(direction === "in" ? 0.85 : 1.15),
    orbitCamera: (direction: "left" | "right" | "up" | "down") => {
      if (direction === "left") world.orbitStep(-20, 0);
      else if (direction === "right") world.orbitStep(20, 0);
      else if (direction === "up") world.orbitStep(0, -12);
      else world.orbitStep(0, 12);
    },
    focusCamera: (
      target: [number, number, number],
      cameraPos: [number, number, number],
    ) => world.focus(target, cameraPos),
    measureSilhouetteHoleView: (
      target: [number, number, number],
      cameraPos: [number, number, number],
      size = 512,
    ) => world.measureSilhouetteHoleView(target, cameraPos, size),
    setShadows: (enabled: boolean) => {
      world.setShadows(enabled);
      store.set({ shadows: enabled });
    },
    resetPerfWindow: () => {
      perfTracker.reset();
    },
    setRecordedJoints: (joints: JointName[]) => {
      jointRecorder.setJoints(joints);
    },
    startRecording: (joints?: JointName[]) => {
      jointRecorder.start(joints, performance.now());
      store.set({ evalRecording: true });
    },
    stopRecording: () => {
      jointRecorder.stop();
      store.set({ evalRecording: false });
    },
    downloadRecordingCsv: () => {
      jointRecorder.downloadCsv("gundam-hangar-joint-angles.csv");
    },
    countVisibleWaistSlivers: (
      mode: "lbs" | "rigid",
      cameraPositions: readonly [number, number, number][],
      aspectThreshold = 15,
    ) => {
      rig.displayRoot.updateMatrixWorld(true);
      const torsoY = rig.joints.torso.getWorldPosition(new Vector3()).y;
      return (
        rig.lbs?.countVisibleWaistSlivers(
          mode,
          torsoY,
          cameraPositions,
          aspectThreshold,
        ) ?? {
          totalSliverTriangles: 0,
          visibleSliverTriangles: 0,
          maxAspectRatio: 0,
          checkedTriangles: 0,
        }
      );
    },
  };

  let accumulator = 0;
  let lastCpuPreRender = { animMs: 0, fkIkMs: 0, skinEquipMs: 0 };
  function update(dt: number) {
    let animMs = 0;
    let fkIkMs = 0;
    let skinEquipMs = 0;
    if (store.get().mode !== "original") {
      animator.update(dt);
      const t = animator.getLastFrameTimings();
      animMs = t.animMs;
      fkIkMs = t.fkIkMs;
      skinEquipMs = t.skinMs;

      const tSkin0 = performance.now();
      rig.lbs?.updateBoneMatrices();
      skinEquipMs += performance.now() - tSkin0;

      accumulator += dt;
      if (accumulator > 0.05) {
        sync();
        accumulator = 0;
      }
    }
    const tGizmo0 = performance.now();
    updateIkGizmo();
    skinEquipMs += performance.now() - tGizmo0;
    lastCpuPreRender = { animMs, fkIkMs, skinEquipMs };
  }

  function partMinPlatformY(partName: string): number {
    const part = rig.parts[partName];
    if (!(part instanceof Mesh)) return 0;
    const count = part.geometry.attributes.position.count;
    const evalMode = store.get().skinning === "rigid" ? "rigid" : "lbs";
    const v = new Vector3();
    let minY = Infinity;
    for (let i = 0; i < count; i++) {
      if (rig.lbs) {
        rig.lbs.cpuPosition(part, i, evalMode, v);
      } else {
        part.getVertexPosition(i, v);
        part.localToWorld(v);
      }
      rig.displayRoot.worldToLocal(v);
      if (v.y < minY) minY = v.y;
    }
    return Number.isFinite(minY) ? minY : 0;
  }

  function diagnostics() {
    rig.displayRoot.updateMatrixWorld(true);
    const skinningMode = store.get().skinning;
    const lbsSeam = rig.lbs?.computeSeamStats("lbs") ?? {
      maxGap: 0,
      meanGap: 0,
      boundaryGroups: 0,
    };
    const rigidSeam = rig.lbs?.computeSeamStats("rigid") ?? {
      maxGap: 0,
      meanGap: 0,
      boundaryGroups: 0,
    };
    const edgeStrainRigid = rig.lbs?.computeEdgeStrain("rigid") ?? {
      maxStrain: 0,
      meanStrain: 0,
      triangleCount: 0,
      strainedTrianglesOver1Pct: 0,
    };
    const edgeStrainLbs = rig.lbs?.computeEdgeStrain("lbs") ?? {
      maxStrain: 0,
      meanStrain: 0,
      triangleCount: 0,
      strainedTrianglesOver1Pct: 0,
    };
    const activeSeam = skinningMode === "rigid" ? rigidSeam : lbsSeam;
    const lbsVsThree = rig.lbs?.compareWithThreeSkinning() ?? {
      maxDiff: 0,
      meanDiff: 0,
      vertexCount: 0,
    };

    const itemErrors = equipment.computeItemAttachmentErrors(
      gripLocalMap.get(rig),
    );
    const activeRightItem = store.get().rightHandItem;
    const attachmentError =
      activeRightItem === "saber"
        ? itemErrors.saber
        : activeRightItem === "rifle"
          ? itemErrors.rifle
          : itemErrors.shield;

    const jointWorldPositions = Object.fromEntries(
      JOINTS.map((j) => [
        j,
        rig.joints[j].getWorldPosition(new Vector3()).toArray(),
      ]),
    ) as Record<JointName, [number, number, number]>;
    const leftFootMinY = partMinPlatformY("leftFoot");
    const rightFootMinY = partMinPlatformY("rightFoot");
    return {
      skinningMode,
      action: animator.action,
      status: animator.status,
      transitionMode: animator.transitionMode,
      interpolation: animator.interpolation,
      rightHandItem: store.get().rightHandItem,
      saberBladeVisible: store.get().saberBlade,
      shieldVisible: store.get().shield,
      skinSeamGap: activeSeam.maxGap,
      skinSeamMeanGap: activeSeam.meanGap,
      lbsSeamGapMax: lbsSeam.maxGap,
      lbsSeamGapMean: lbsSeam.meanGap,
      rigidSeamGapMax: rigidSeam.maxGap,
      rigidSeamGapMean: rigidSeam.meanGap,
      edgeStrainRigid,
      edgeStrainLbs,
      skirtAngles: animator.skirtAngles(),
      lbsVsThreeMaxDiff: lbsVsThree.maxDiff,
      lbsVsThreeMeanDiff: lbsVsThree.meanDiff,
      skinnedVertexCount: lbsVsThree.vertexCount,
      boundaryGroups: activeSeam.boundaryGroups,
      attachmentError,
      equipmentAttachmentErrors: itemErrors,
      leftFootMinY,
      rightFootMinY,
      jointWorldPositions,
      ik: animator.ikStatus(),
      foot: animator.footStatus(),
      angles: store.get().angles as JointAngles,
      shoulderRotation: rig.joints.rightShoulder.quaternion.toArray(),
      elbowRotation: rig.joints.rightElbow.quaternion.toArray(),
      weaponVisible: store.get().rightHandItem !== "none",
      mode: store.get().mode,
      playing: animator.playing,
      time: animator.time,
      bindError: Math.max(
        ...JOINTS.map((j) =>
          new Quaternion()
            .copy(rig.joints[j].quaternion)
            .angleTo(rig.bindPose[j]),
        ),
      ),
    };
  }

  function beginGpuFrame() {
    perfTracker.beginGpuFrame(world.renderer);
  }

  function endGpuFrame() {
    perfTracker.endGpuFrame();
  }

  function onFrameRendered(nowMs: number, renderMs: number) {
    perfTracker.recordFrame(nowMs, world.renderer, {
      animMs: lastCpuPreRender.animMs,
      fkIkMs: lastCpuPreRender.fkIkMs,
      skinEquipMs: lastCpuPreRender.skinEquipMs,
      renderMs,
    });
    if (jointRecorder.isRecording() && store.get().mode !== "original") {
      jointRecorder.captureFrame(
        nowMs,
        rig,
        animator.action,
        animator.transitionMode,
        animator.interpolation,
      );
    }
  }

  function resetFrameTimer() {
    perfTracker.resetTimestamp();
  }

  function evalSnapshot() {
    const attachmentDetailed = computeExplicitAttachmentErrors(
      rig,
      equipment.getAttachmentTargetRefs(),
      gripLocalMap.get(rig),
    );
    return {
      perf: perfTracker.getStats(),
      attachmentDetailed,
      recording: jointRecorder.isRecording(),
      recordedSamples: jointRecorder.sampleCount(),
      recordedJoints: jointRecorder.getJoints(),
    };
  }

  const evalTools = {
    resetPerfWindow: () => perfTracker.reset(),
    getPerfStats: () => perfTracker.getStats(),
    getPerfSamples: () => perfTracker.getSamples(),
    startPerfCapture: () => perfTracker.startCapture(),
    stopPerfCapture: () => perfTracker.stopCapture(),
    startRecording: (joints?: JointName[]) => {
      jointRecorder.start(joints, performance.now());
      store.set({ evalRecording: true });
    },
    stopRecording: () => {
      jointRecorder.stop();
      store.set({ evalRecording: false });
    },
    getRecordingRows: () => jointRecorder.getRows(),
    getRecordingCsv: () => jointRecorder.toCsv(),
    getAttachmentDetailed: () =>
      computeExplicitAttachmentErrors(
        rig,
        equipment.getAttachmentTargetRefs(),
        gripLocalMap.get(rig),
      ),
    getGpuInfo: () => {
      const gl = world.renderer.getContext();
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        renderer: dbg
          ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
          : String(gl.getParameter(gl.RENDERER)),
        vendor: dbg
          ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL))
          : String(gl.getParameter(gl.VENDOR)),
      };
    },
  };

  return {
    commands,
    update,
    diagnostics,
    ikGizmo,
    beginGpuFrame,
    endGpuFrame,
    onFrameRendered,
    resetFrameTimer,
    evalSnapshot,
    evalTools,
  };
}

export type Commands = ReturnType<typeof createCommands>["commands"];
