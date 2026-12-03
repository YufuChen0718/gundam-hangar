import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Group, Object3D, Quaternion, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  compileClip,
  emptyPose,
  samplePose,
} from "../src/animation/samplePose";
import { Animator } from "../src/animation/animator";
import { CLIPS } from "../src/animation/clips";
import { LbsManager } from "../src/mecha/lbs";
import { JOINTS, SECONDARY_SKIRT_JOINTS } from "../src/mecha/types";
import type {
  ArmPreviewRig,
  JointName,
  SkirtJointName,
  SocketName,
} from "../src/mecha/types";
import {
  JOINT_LIMITS,
  rigConfig,
  SKIRT_FK_CONFIG,
  TEST_POSES,
} from "../src/mecha/rigConfig";

function rig(): ArmPreviewRig {
  const root = new Group();
  const joints = Object.fromEntries(
    JOINTS.map((j) => [j, new Object3D()]),
  ) as ArmPreviewRig["joints"];
  const parents: Partial<Record<JointName, JointName>> = {
    torso: "pelvis",
    head: "torso",
    rightShoulder: "torso",
    rightElbow: "rightShoulder",
    rightWrist: "rightElbow",
    leftShoulder: "torso",
    leftElbow: "leftShoulder",
    leftWrist: "leftElbow",
    rightHip: "pelvis",
    rightKnee: "rightHip",
    rightAnkle: "rightKnee",
    leftHip: "pelvis",
    leftKnee: "leftHip",
    leftAnkle: "leftKnee",
  };
  root.add(joints.pelvis);
  joints.pelvis.position.set(0, 1.036, -0.055);
  joints.torso.position.set(0.048, 0.192, 0);
  joints.head.position.set(-0.036, 0.393, -0.018);
  joints.rightShoulder.position.set(-0.333, 0.263, -0.18);
  joints.rightElbow.position.set(-0.04, -0.145, -0.05);
  joints.rightWrist.position.set(-0.09, -0.305, 0.105);
  joints.leftShoulder.position.set(0.182, 0.304, -0.129);
  joints.leftElbow.position.set(0.136, -0.17, 0.224);
  joints.leftWrist.position.set(0.028, -0.318, 0.109);
  joints.rightHip.position.set(-0.161, -0.116, -0.165);
  joints.rightKnee.position.set(-0.076, -0.342, 0);
  joints.rightAnkle.position.set(-0.071, -0.343, 0);
  joints.leftHip.position.set(0.162, -0.116, 0.105);
  joints.leftKnee.position.set(0.086, -0.342, 0);
  joints.leftAnkle.position.set(0.116, -0.343, 0);
  for (const [child, parent] of Object.entries(parents) as [
    JointName,
    JointName,
  ][]) {
    joints[parent].add(joints[child]);
  }
  root.updateMatrixWorld(true);
  const bindAnkleY = Math.min(
    joints.leftAnkle.getWorldPosition(new Vector3()).y,
    joints.rightAnkle.getWorldPosition(new Vector3()).y,
  );
  return {
    variant: "sentinel",
    hasEmbeddedEquipment: false,
    displayRoot: root,
    joints,
    bindPose: Object.fromEntries(
      JOINTS.map((j) => [j, new Quaternion()]),
    ) as ArmPreviewRig["bindPose"],
    sockets: {
      rightHand: new Object3D(),
      leftHand: new Object3D(),
      leftForearm: new Object3D(),
      back: new Object3D(),
    },
    parts: {},
    originalMaterials: new Map(),
    pelvisBindPosition: joints.pelvis.position.clone(),
    bindAnkleY,
    bindFootMinY: 0,
    footGroundSamples: [
      {
        ankleJoint: joints.leftAnkle,
        localPoint: new Vector3(0, -bindAnkleY, 0),
      },
      {
        ankleJoint: joints.rightAnkle,
        localPoint: new Vector3(0, -bindAnkleY, 0),
      },
    ],
  };
}

const clip = compileClip({
  name: "test",
  duration: 2,
  loop: false,
  keys: [
    { t: 0, pose: {} },
    { t: 2, pose: { rightElbow: [90, 0, 0] } },
  ],
});

test("midpoint follows the expected 45-degree rotation", () => {
  const p = samplePose(clip, 1, emptyPose());
  const v = new Vector3(0, 1, 0).applyQuaternion(p.rightElbow);
  assert.ok(Math.abs(v.y - Math.SQRT1_2) < 1e-10);
  assert.ok(Math.abs(v.z - Math.SQRT1_2) < 1e-10);
});

test("negative and over-duration time clamp to endpoints", () => {
  assert.equal(
    samplePose(clip, -10, emptyPose()).rightElbow.angleTo(new Quaternion()),
    0,
  );
  assert.ok(
    Math.abs(
      samplePose(clip, 20, emptyPose()).rightElbow.angleTo(new Quaternion()) -
        Math.PI / 2,
    ) < 1e-10,
  );
});

test("omitted joint resets to identity offset rather than retaining stale pose", () => {
  const out = emptyPose();
  out.rightShoulder.setFromAxisAngle(new Vector3(1, 0, 0), 1);
  samplePose(clip, 1, out);
  assert.equal(out.rightShoulder.angleTo(new Quaternion()), 0);
});

test("loop samples wrap without changing timing", () => {
  const loop = { ...clip, loop: true };
  const a = samplePose(loop, 0.3, emptyPose());
  const b = samplePose(loop, 2.3, emptyPose());
  assert.ok(a.rightElbow.angleTo(b.rightElbow) < 1e-7);
});

test("non-monotonic keys are rejected", () => {
  assert.throws(() =>
    compileClip({
      name: "bad",
      duration: 1,
      loop: false,
      keys: [
        { t: 0.5, pose: {} },
        { t: 0.5, pose: {} },
      ],
    }),
  );
});

test("spline curve passes through every authored keyframe of every clip", () => {
  for (const source of Object.values(CLIPS)) {
    const clip = compileClip({ ...source, interpolation: "spline" });
    for (const key of clip.keys) {
      const sampled = samplePose(clip, key.t, emptyPose());
      for (const j of JOINTS)
        assert.ok(
          sampled[j].angleTo(key.pose[j]) < 1e-6,
          `${source.name} missed key ${j} at t=${key.t}`,
        );
    }
  }
});

test("q and -q are treated as the same rotation (short arc, no 300-degree detour)", () => {
  const longWay = compileClip({
    name: "long",
    duration: 2,
    loop: false,
    interpolation: "spline",
    keys: [
      { t: 0, pose: {} },
      { t: 1, pose: { rightElbow: [200, 0, 0] } },
      { t: 2, pose: {} },
    ],
  });
  const shortWay = compileClip({
    name: "short",
    duration: 2,
    loop: false,
    interpolation: "spline",
    keys: [
      { t: 0, pose: {} },
      { t: 1, pose: { rightElbow: [-160, 0, 0] } },
      { t: 2, pose: {} },
    ],
  });
  // The compiler flips the 200-degree key to the -160-degree hemisphere.
  assert.ok(
    longWay.keys[1].pose.rightElbow.dot(shortWay.keys[1].pose.rightElbow) > 0.99,
  );
  for (const t of [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
    const a = samplePose(longWay, t, emptyPose()).rightElbow;
    const b = samplePose(shortWay, t, emptyPose()).rightElbow;
    assert.ok(a.angleTo(b) < 1e-6, `curves differ at t=${t}`);
  }
});

function signedXRadPerS(
  clip: ReturnType<typeof compileClip>,
  t0: number,
  t1: number,
): number {
  const a = samplePose(clip, t0, emptyPose()).rightShoulder;
  const b = samplePose(clip, t1, emptyPose()).rightShoulder;
  const rel = a.clone().invert().multiply(b).normalize();
  if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
  return (2 * Math.atan2(rel.x, rel.w)) / (t1 - t0);
}

test("spline angular velocity is continuous at keys while linear slerp is not", () => {
  const source = {
    name: "uniform",
    duration: 4,
    loop: false,
    keys: [
      { t: 0, pose: { rightShoulder: [0, 0, 0] as [number, number, number] } },
      { t: 1, pose: { rightShoulder: [40, 0, 0] as [number, number, number] } },
      { t: 2, pose: { rightShoulder: [-20, 0, 0] as [number, number, number] } },
      { t: 3, pose: { rightShoulder: [30, 0, 0] as [number, number, number] } },
      { t: 4, pose: { rightShoulder: [0, 0, 0] as [number, number, number] } },
    ],
  };
  const spline = compileClip({ ...source, interpolation: "spline" });
  const slerp = compileClip({ ...source, interpolation: "slerp" });
  const dt = 1e-3;
  for (const keyTime of [1, 2, 3]) {
    const splineLeft = signedXRadPerS(spline, keyTime - dt, keyTime);
    const splineRight = signedXRadPerS(spline, keyTime, keyTime + dt);
    const slerpLeft = signedXRadPerS(slerp, keyTime - dt, keyTime);
    const slerpRight = signedXRadPerS(slerp, keyTime, keyTime + dt);
    assert.ok(
      Math.abs(splineLeft - splineRight) < 0.02,
      `spline velocity jumped at t=${keyTime}: ${splineLeft} -> ${splineRight}`,
    );
    assert.ok(
      Math.abs(slerpLeft - slerpRight) > 0.5,
      `slerp should show a velocity jump at t=${keyTime}: ${slerpLeft} -> ${slerpRight}`,
    );
  }
});

test("spline velocity stays continuous when key spacing is uneven", () => {
  const source = {
    name: "uneven",
    duration: 3,
    loop: false,
    keys: [
      { t: 0, pose: { rightShoulder: [0, 0, 0] as [number, number, number] } },
      { t: 0.4, pose: { rightShoulder: [30, 0, 0] as [number, number, number] } },
      { t: 1.4, pose: { rightShoulder: [-25, 0, 0] as [number, number, number] } },
      { t: 2.2, pose: { rightShoulder: [45, 0, 0] as [number, number, number] } },
      { t: 3, pose: { rightShoulder: [0, 0, 0] as [number, number, number] } },
    ],
  };
  const spline = compileClip({ ...source, interpolation: "spline" });
  const slerp = compileClip({ ...source, interpolation: "slerp" });
  const dt = 1e-4;
  for (const keyTime of [0.4, 1.4, 2.2]) {
    const splineLeft = signedXRadPerS(spline, keyTime - dt, keyTime);
    const splineRight = signedXRadPerS(spline, keyTime, keyTime + dt);
    const slerpLeft = signedXRadPerS(slerp, keyTime - dt, keyTime);
    const slerpRight = signedXRadPerS(slerp, keyTime, keyTime + dt);
    assert.ok(
      Math.abs(splineLeft - splineRight) < 0.02,
      `uneven spline velocity jumped at t=${keyTime}: ${splineLeft} -> ${splineRight}`,
    );
    assert.ok(
      Math.abs(slerpLeft - slerpRight) > 0.1,
      `uneven slerp should jump at t=${keyTime}: ${slerpLeft} -> ${slerpRight}`,
    );
  }
});

test("spline playback result is independent of update frequency", () => {
  const r1 = rig(),
    r2 = rig();
  const a = new Animator(r1),
    b = new Animator(r2);
  a.setInterpolation("spline");
  b.setInterpolation("spline");
  a.play("idle");
  b.play("idle");
  for (let i = 0; i < 120; i++) a.update(1 / 60);
  for (let i = 0; i < 20; i++) b.update(0.1);
  for (const j of JOINTS)
    assert.ok(r1.joints[j].quaternion.angleTo(r2.joints[j].quaternion) < 1e-7);
});

test("spline mode plays all action clips with finite unit quaternions", () => {
  for (const action of ["idle", "aim", "swing"] as const) {
    const r = rig();
    const a = new Animator(r);
    a.setInterpolation("spline");
    a.play(action);
    for (let step = 0; step < 200; step++) {
      a.update(1 / 60);
      for (const j of JOINTS) {
        const q = r.joints[j].quaternion;
        assert.ok(Number.isFinite(q.x + q.y + q.z + q.w));
        assert.ok(Math.abs(q.length() - 1) < 1e-6);
      }
    }
  }
});

test("elapsed time determines pose independently of update frequency", () => {
  const r1 = rig(),
    r2 = rig();
  const a = new Animator(r1),
    b = new Animator(r2);
  a.play();
  b.play();
  for (let i = 0; i < 120; i++) a.update(1 / 60);
  for (let i = 0; i < 20; i++) b.update(0.1);
  for (const j of JOINTS)
    assert.ok(r1.joints[j].quaternion.angleTo(r2.joints[j].quaternion) < 1e-7);
});

test("pause freezes time; reset restores bind pose; manual pose restarts timeline", () => {
  const r = rig(),
    a = new Animator(r);
  a.play();
  a.update(1);
  a.pause();
  const t = a.time;
  a.update(1);
  assert.equal(a.time, t);
  a.manual({ shoulder: 20, elbow: 40, wrist: 0 });
  assert.equal(a.time, 0);
  a.reset();
  for (const j of JOINTS)
    assert.ok(r.joints[j].quaternion.angleTo(r.bindPose[j]) < 1e-7);
});

test("large elapsed interval ends on the final pose rather than overshooting", () => {
  const r = rig(),
    a = new Animator(r);
  a.play();
  a.update(20);
  assert.equal(a.playing, false);
  assert.equal(a.time, a.duration);
  for (const j of JOINTS)
    assert.ok(r.joints[j].quaternion.angleTo(r.bindPose[j]) < 1e-7);
});

test("joint limits clamp out-of-range angles including one-way knees and elbows", () => {
  const r = rig(),
    a = new Animator(r);
  a.manual({
    pelvis: 999,
    torso: -999,
    rightKnee: -40,
    leftKnee: 200,
    rightElbow: -25,
    leftElbow: 150,
  });
  const angles = a.angles();
  assert.ok(Math.abs(angles.pelvis - JOINT_LIMITS.pelvis[1]) < 1e-5);
  assert.ok(Math.abs(angles.torso - JOINT_LIMITS.torso[0]) < 1e-5);
  assert.ok(Math.abs(angles.rightKnee - 0) < 1e-5);
  assert.ok(Math.abs(angles.leftKnee - JOINT_LIMITS.leftKnee[1]) < 1e-5);
  assert.ok(Math.abs(angles.rightElbow - 0) < 1e-5);
  assert.ok(Math.abs(angles.leftElbow - JOINT_LIMITS.leftElbow[1]) < 1e-5);
});

test("moving pelvis moves the whole body while feet stay grounded in test poses", () => {
  const r = rig(),
    a = new Animator(r);
  const restPositions = Object.fromEntries(
    JOINTS.map((j) => [j, r.joints[j].getWorldPosition(new Vector3())]),
  ) as Record<JointName, Vector3>;

  a.manual({ pelvis: 25 });
  for (const j of JOINTS) {
    if (j === "pelvis") continue;
    const moved = r.joints[j]
      .getWorldPosition(new Vector3())
      .distanceTo(restPositions[j]);
    assert.ok(moved > 1e-3, `Expected ${j} to move when pelvis rotates`);
  }

  for (const preset of TEST_POSES) {
    a.manual(preset.angles);
    const leftAnkleY = r.joints.leftAnkle.getWorldPosition(new Vector3()).y;
    const rightAnkleY = r.joints.rightAnkle.getWorldPosition(new Vector3()).y;
    assert.ok(
      Math.abs(leftAnkleY - r.bindAnkleY!) < 1e-5,
      `Left ankle left platform on ${preset.id}`,
    );
    assert.ok(
      Math.abs(rightAnkleY - r.bindAnkleY!) < 1e-5,
      `Right ankle left platform on ${preset.id}`,
    );
  }
});

test("custom LBS CPU reference matches Three.js skinning and reports distinct per-pose seam gaps on gundam-rigged.glb", async () => {
  Object.assign(globalThis, {
    self: globalThis,
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
  });
  const buf = fs.readFileSync("public/assets/models/gundam-rigged.glb");
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    "",
  );
  const displayRoot = new Group();
  displayRoot.add(gltf.scene);
  const joints = Object.fromEntries(
    JOINTS.map((j) => [j, gltf.scene.getObjectByName(j)!]),
  ) as Record<JointName, Object3D>;
  const bindPose = Object.fromEntries(
    JOINTS.map((j) => [j, joints[j].quaternion.clone()]),
  ) as Record<JointName, Quaternion>;
  const sockets: Record<SocketName, Object3D> = {
    rightHand: gltf.scene.getObjectByName("rightHand")!,
    leftHand: gltf.scene.getObjectByName("leftHand")!,
    leftForearm:
      gltf.scene.getObjectByName("leftForearm") ?? joints.leftElbow,
    back: gltf.scene.getObjectByName("back")!,
  };
  const rifleOffset = gltf.scene.getObjectByName("rifleOffset");
  if (rifleOffset) {
    rifleOffset.quaternion.copy(sockets.rightHand.quaternion).invert();
  }
  const parts = Object.fromEntries(
    rigConfig.partNames.map((n) => [n, gltf.scene.getObjectByName(n)!]),
  );
  displayRoot.updateMatrixWorld(true);
  const lbs = new LbsManager(displayRoot, parts);
  const pelvisBindPosition = joints.pelvis.position.clone();
  const bindAnkleY = Math.min(
    displayRoot.worldToLocal(joints.leftAnkle.getWorldPosition(new Vector3()))
      .y,
    displayRoot.worldToLocal(joints.rightAnkle.getWorldPosition(new Vector3()))
      .y,
  );
  const fullRig: ArmPreviewRig = {
    variant: "legacy",
    hasEmbeddedEquipment: true,
    displayRoot,
    joints,
    bindPose,
    sockets,
    parts,
    originalMaterials: new Map(),
    pelvisBindPosition,
    bindAnkleY,
    bindFootMinY: 0,
    lbs,
  };
  const animator = new Animator(fullRig);

  const seamMaxs: number[] = [];
  const vsThreeMaxs: number[] = [];
  for (const preset of TEST_POSES) {
    animator.manual(preset.angles);
    const seam = lbs.computeSeamStats("lbs");
    const rigidSeam = lbs.computeSeamStats("rigid");
    const vsThree = lbs.compareWithThreeSkinning();
    assert.equal(seam.boundaryGroups, 367);
    assert.ok(
      seam.maxGap < 1e-5,
      `LBS seam gap exceeded threshold on ${preset.id}: ${seam.maxGap}`,
    );
    assert.ok(
      vsThree.maxDiff < 1e-6,
      `LBS vs Three.js max diff exceeded threshold on ${preset.id}: ${vsThree.maxDiff}`,
    );
    if (preset.id !== "bind") {
      assert.ok(
        rigidSeam.maxGap > 0.01,
        `Expected rigid-parts mode to show visible seam crack (>10 mm) on ${preset.id}, got ${rigidSeam.maxGap}`,
      );
    }
    seamMaxs.push(Number(seam.maxGap.toExponential(4)));
    vsThreeMaxs.push(Number(vsThree.maxDiff.toExponential(4)));
  }
  assert.equal(
    new Set(seamMaxs).size,
    TEST_POSES.length,
    `Expected per-pose LBS seam gaps to differ across all 9 poses: ${seamMaxs.join(", ")}`,
  );
  assert.equal(
    new Set(vsThreeMaxs).size,
    TEST_POSES.length,
    `Expected per-pose LBS vs Three.js diffs to differ across all 9 poses: ${vsThreeMaxs.join(", ")}`,
  );
});

test("rigid armor mode has ~0 edge-length strain, drives skirt FK, and Smooth LBS matches Three.js on gundam-sentinel.glb", async () => {
  Object.assign(globalThis, {
    self: globalThis,
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
  });
  const buf = fs.readFileSync("public/assets/models/gundam-sentinel.glb");
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    "",
  );
  const displayRoot = new Group();
  displayRoot.add(gltf.scene);
  const joints = Object.fromEntries(
    JOINTS.map((j) => [j, gltf.scene.getObjectByName(j)!]),
  ) as Record<JointName, Object3D>;
  const bindPose = Object.fromEntries(
    JOINTS.map((j) => [j, joints[j].quaternion.clone()]),
  ) as Record<JointName, Quaternion>;
  const skirtJoints: Partial<Record<SkirtJointName, Object3D>> = {};
  const skirtBindPose: Partial<Record<SkirtJointName, Quaternion>> = {};
  for (const sj of SECONDARY_SKIRT_JOINTS) {
    gltf.scene.traverse((o) => {
      if (o.name === sj && o.type === "Bone" && !skirtJoints[sj]) {
        skirtJoints[sj] = o;
        skirtBindPose[sj] = o.quaternion.clone();
      }
    });
    assert.ok(skirtJoints[sj], `Missing secondary skirt bone: ${sj}`);
  }
  const sockets: Record<SocketName, Object3D> = {
    rightHand: gltf.scene.getObjectByName("rightHand")!,
    leftHand: gltf.scene.getObjectByName("leftHand")!,
    leftForearm:
      gltf.scene.getObjectByName("leftForearmSocket") ??
      gltf.scene.getObjectByName("leftForearm") ??
      joints.leftElbow,
    back: gltf.scene.getObjectByName("back")!,
  };
  const parts: Record<string, Object3D> = {};
  for (const n of [...rigConfig.bodyPartNames, ...rigConfig.skirtPartNames]) {
    let found: Object3D | undefined;
    gltf.scene.traverse((o) => {
      if (!found && o.name === n && "geometry" in o) found = o;
    });
    assert.ok(found, `Missing Sentinel armor part mesh: ${n}`);
    parts[n] = found;
  }
  const rigidCaps: Object3D[] = [];
  const rigidOverlaps: Object3D[] = [];
  const jointFillers: Object3D[] = [];
  gltf.scene.traverse((o) => {
    if ("geometry" in o) {
      if (o.name.endsWith("_cap")) rigidCaps.push(o);
      else if (o.name.endsWith("_overlap")) rigidOverlaps.push(o);
      else if (o.name.startsWith("filler_")) jointFillers.push(o);
    }
  });
  assert.equal(rigidCaps.length, 21, "Expected 21 boundary cap meshes (15 body + 6 skirts)");
  assert.equal(rigidOverlaps.length, 1, "Expected 1 abdomen overlap mesh (chestPart_overlap)");
  assert.ok(jointFillers.length >= 14, "Expected inner-frame fillers");

  displayRoot.updateMatrixWorld(true);
  const lbs = new LbsManager(displayRoot, parts, rigidCaps, jointFillers, rigidOverlaps);
  assert.equal(lbs.getMode(), "rigid", "Rigid armor should be default mode");
  const pelvisBindPosition = joints.pelvis.position.clone();
  const bindAnkleY = Math.min(
    displayRoot.worldToLocal(joints.leftAnkle.getWorldPosition(new Vector3()))
      .y,
    displayRoot.worldToLocal(joints.rightAnkle.getWorldPosition(new Vector3()))
      .y,
  );
  const fullRig: ArmPreviewRig = {
    variant: "sentinel",
    hasEmbeddedEquipment: false,
    displayRoot,
    joints,
    bindPose,
    skirtJoints,
    skirtBindPose,
    sockets,
    parts,
    rigidCaps,
    rigidOverlaps,
    jointFillers,
    originalMaterials: new Map(),
    pelvisBindPosition,
    bindAnkleY,
    bindFootMinY: 0,
    lbs,
  };
  const animator = new Animator(fullRig);

  const seamMaxs: number[] = [];
  const vsThreeMaxs: number[] = [];
  for (const preset of TEST_POSES) {
    // Test Rigid armor mode first: ~0 edge-length strain & secondary skirt rotation
    lbs.setMode("rigid");
    animator.manual(preset.angles);
    const rigidStrain = lbs.computeEdgeStrain("rigid");
    assert.ok(
      rigidStrain.maxStrain < 1e-5,
      `Rigid armor max edge strain too large on ${preset.id}: ${rigidStrain.maxStrain}`,
    );
    assert.ok(
      rigidStrain.meanStrain < 1e-6,
      `Rigid armor mean edge strain too large on ${preset.id}: ${rigidStrain.meanStrain}`,
    );
    const rHip = preset.angles.rightHip ?? 0;
    const expectedFrontR = Math.min(
      SKIRT_FK_CONFIG.frontMaxDeg,
      Math.max(0, SKIRT_FK_CONFIG.frontK * rHip),
    );
    const expectedSideR = Math.min(
      SKIRT_FK_CONFIG.sideMaxDeg,
      Math.max(0, SKIRT_FK_CONFIG.sideK * rHip),
    );
    assert.ok(
      Math.abs(animator.skirtAngles().frontRightSkirt - expectedFrontR) < 1e-5,
      `Front right skirt FK mismatch on ${preset.id}`,
    );
    assert.ok(
      Math.abs(animator.skirtAngles().sideRightSkirt - expectedSideR) < 1e-5,
      `Side right skirt FK mismatch on ${preset.id}`,
    );

    // Switch to Smooth LBS comparison mode: continuous seams, matches Three.js, measurable strain when posed
    lbs.setMode("lbs");
    animator.manual(preset.angles);
    const seam = lbs.computeSeamStats("lbs");
    const lbsStrain = lbs.computeEdgeStrain("lbs");
    const vsThree = lbs.compareWithThreeSkinning();
    assert.ok(
      seam.boundaryGroups > 500,
      `Expected >500 boundary groups, got ${seam.boundaryGroups}`,
    );
    assert.ok(
      seam.maxGap < 1e-5,
      `Sentinel LBS seam gap exceeded threshold on ${preset.id}: ${seam.maxGap}`,
    );
    assert.ok(
      vsThree.maxDiff < 1e-6,
      `Sentinel LBS vs Three.js max diff exceeded threshold on ${preset.id}: ${vsThree.maxDiff}`,
    );
    if (preset.id === "torsoTwist" || preset.id === "maxArticulation") {
      assert.ok(
        lbsStrain.maxStrain > 0.05,
        `Expected measurable LBS edge strain (>5%) on ${preset.id}, got ${lbsStrain.maxStrain}`,
      );
    }
    seamMaxs.push(Number(seam.maxGap.toExponential(4)));
    vsThreeMaxs.push(Number(vsThree.maxDiff.toExponential(4)));
  }
  assert.equal(
    new Set(seamMaxs).size,
    TEST_POSES.length,
    `Expected Sentinel per-pose LBS seam gaps to differ across all 9 poses: ${seamMaxs.join(", ")}`,
  );
  assert.equal(
    new Set(vsThreeMaxs).size,
    TEST_POSES.length,
    `Expected Sentinel per-pose LBS vs Three.js diffs to differ across all 9 poses: ${vsThreeMaxs.join(", ")}`,
  );

  // Verify rear skirt secondary FK swings backward on hip extension (rightHip/leftHip < 0)
  lbs.setMode("rigid");
  animator.manual({ rightHip: -20, leftHip: -15 });
  const rearAngles = animator.skirtAngles();
  assert.ok(
    Math.abs(rearAngles.rearRightSkirt - Math.min(SKIRT_FK_CONFIG.rearMaxDeg, SKIRT_FK_CONFIG.rearK * 20)) < 1e-5,
    `Rear right skirt FK mismatch: got ${rearAngles.rearRightSkirt}`,
  );
  assert.ok(
    Math.abs(rearAngles.rearLeftSkirt - Math.min(SKIRT_FK_CONFIG.rearMaxDeg, SKIRT_FK_CONFIG.rearK * 15)) < 1e-5,
    `Rear left skirt FK mismatch: got ${rearAngles.rearLeftSkirt}`,
  );
  assert.equal(rearAngles.frontRightSkirt, 0);
  assert.equal(rearAngles.sideRightSkirt, 0);
});

test("swing automatically returns to idle while aim holds its final pose", () => {
  const r = rig(),
    a = new Animator(r);
  a.play("swing");
  assert.equal(a.action, "swing");
  assert.equal(a.status, "transitioning");
  for (let i = 0; i < 120; i++) a.update(1 / 60); // 2.0 s > 1.8 s swing duration
  assert.equal(a.action, "idle");
  assert.equal(a.playing, true);

  a.play("aim");
  assert.equal(a.action, "aim");
  for (let i = 0; i < 90; i++) a.update(1 / 60); // 1.5 s > 1.2 s aim duration
  assert.equal(a.action, "aim");
  assert.equal(a.status, "holding");
  assert.equal(a.playing, false);
  assert.ok(Math.abs(a.jointAngleDeg("rightShoulder") - 22) < 0.5);
  assert.ok(Math.abs(a.jointAngleDeg("torso") - 18) < 0.5);
  assert.ok(Math.abs(a.jointAngleDeg("rightKnee") - 28) < 0.5);
});

test("switching idle -> swing -> aim mid-swing blends smoothly in blend mode and jumps in cut mode", () => {
  const dt = 1 / 60;
  function runSwitch(mode: "blend" | "cut") {
    const r = rig(),
      a = new Animator(r);
    a.setTransitionMode(mode);
    a.play("idle");
    let prevShoulder = a.jointAngleDeg("rightShoulder");
    let prevTorso = a.jointAngleDeg("torso");
    let prevKnee = a.jointAngleDeg("rightKnee");
    let maxShoulderVel = 0;
    let maxTorsoVel = 0;
    let maxKneeVel = 0;
    for (let step = 1; step <= 150; step++) {
      if (step === 36) a.play("swing"); // t = 0.60 s: idle -> swing
      if (step === 87) a.play("aim"); // t = 1.45 s: mid-swing strike -> aim
      a.update(dt);
      const curShoulder = a.jointAngleDeg("rightShoulder");
      const curTorso = a.jointAngleDeg("torso");
      const curKnee = a.jointAngleDeg("rightKnee");
      maxShoulderVel = Math.max(
        maxShoulderVel,
        Math.abs(curShoulder - prevShoulder) / dt,
      );
      maxTorsoVel = Math.max(maxTorsoVel, Math.abs(curTorso - prevTorso) / dt);
      maxKneeVel = Math.max(maxKneeVel, Math.abs(curKnee - prevKnee) / dt);
      prevShoulder = curShoulder;
      prevTorso = curTorso;
      prevKnee = curKnee;
    }
    return { maxShoulderVel, maxTorsoVel, maxKneeVel };
  }

  const blendStats = runSwitch("blend");
  const cutStats = runSwitch("cut");
  assert.ok(
    cutStats.maxShoulderVel > blendStats.maxShoulderVel * 4,
    `Expected cut shoulder velocity spike (${cutStats.maxShoulderVel}) > 4x blend (${blendStats.maxShoulderVel})`,
  );
  assert.ok(
    cutStats.maxTorsoVel > blendStats.maxTorsoVel * 4,
    `Expected cut torso velocity spike (${cutStats.maxTorsoVel}) > 4x blend (${blendStats.maxTorsoVel})`,
  );
  assert.ok(
    cutStats.maxKneeVel > blendStats.maxKneeVel * 4,
    `Expected cut knee velocity spike (${cutStats.maxKneeVel}) > 4x blend (${blendStats.maxKneeVel})`,
  );
});
