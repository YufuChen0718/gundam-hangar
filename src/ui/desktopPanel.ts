import type { Store } from "../app/state";
import type { Commands } from "../app/commands";
import { JOINTS } from "../mecha/types";
import type {
  JointName,
  ModelMode,
  PosePresetName,
  RightHandItem,
  SkinningMode,
} from "../mecha/types";
import type {
  ActionName,
  Interpolation,
  TransitionMode,
} from "../animation/clips";
import { FOOT_IK_CONFIG, JOINT_LIMITS, TEST_POSES } from "../mecha/rigConfig";
import { DEFAULT_RECORDED_JOINTS } from "../debug/diagnostics";

const EVAL_JOINT_OPTIONS: [JointName, string][] = [
  ["rightShoulder", "R.Shoulder"],
  ["rightElbow", "R.Elbow"],
  ["torso", "Torso"],
  ["rightKnee", "R.Knee"],
  ["leftShoulder", "L.Shoulder"],
  ["rightHip", "R.Hip"],
];

const JOINT_GROUPS: {
  title: string;
  subtitle: string;
  joints: [JointName, string, string][];
}[] = [
  {
    title: "CORE & HEAD",
    subtitle: "Pelvis root · torso · head",
    joints: [
      ["pelvis", "Pelvis (root)", "Pelvis Yaw"],
      ["torso", "Torso", "Torso Twist"],
      ["head", "Head", "Head Yaw"],
    ],
  },
  {
    title: "RIGHT ARM",
    subtitle: "Right arm (beam saber / rifle)",
    joints: [
      ["rightShoulder", "Right shoulder", "R.Shoulder"],
      ["rightElbow", "Right elbow", "R.Elbow"],
      ["rightWrist", "Right wrist", "R.Wrist"],
    ],
  },
  {
    title: "LEFT ARM",
    subtitle: "Left arm (shield)",
    joints: [
      ["leftShoulder", "Left shoulder", "L.Shoulder"],
      ["leftElbow", "Left elbow", "L.Elbow"],
      ["leftWrist", "Left wrist", "L.Wrist"],
    ],
  },
  {
    title: "RIGHT LEG",
    subtitle: "Right leg (one-way knee)",
    joints: [
      ["rightHip", "Right hip", "R.Hip"],
      ["rightKnee", "Right knee", "R.Knee"],
      ["rightAnkle", "Right ankle", "R.Ankle"],
    ],
  },
  {
    title: "LEFT LEG",
    subtitle: "Left leg (one-way knee)",
    joints: [
      ["leftHip", "Left hip", "L.Hip"],
      ["leftKnee", "Left knee", "L.Knee"],
      ["leftAnkle", "Left ankle", "L.Ankle"],
    ],
  },
];

/** Joints foot planting drives; their 1-axis sliders are read-only while it is on. */
const LEG_IK_JOINTS: JointName[] = [
  "rightHip",
  "rightKnee",
  "rightAnkle",
  "leftHip",
  "leftKnee",
  "leftAnkle",
];

/** IK target slider ranges in model (displayRoot) space, meters. */
const IK_AXES: ["x" | "y" | "z", number, number][] = [
  ["x", -1.2, 1.2],
  ["y", 0, 2.4],
  ["z", -1.2, 1.2],
];

export function createLayout(root: HTMLElement) {
  root.innerHTML = `<header class="topbar"><a class="brand" href="#"><span class="brand-mark">GH</span><span>GUNDAM <b>HANGAR</b><small>CS184 / FULL-BODY FK &amp; EQUIPMENT WORKBENCH</small></span></a><div class="project-meta"><span class="live-dot"></span> DESKTOP PROTOTYPE <span class="version">15-JOINT · M6 SOCKETS</span></div></header>
 <main class="workspace"><aside class="loadout-drawer" id="loadout-drawer" aria-label="Loadout"><div class="loadout-header"><div class="loadout-title"><span class="eyebrow">M6 SOCKETS</span><h3>Loadout</h3></div><button id="loadout-collapse-btn" class="loadout-toggle-btn" aria-expanded="true" title="Collapse / expand loadout">◀</button></div>
 <div class="loadout-body" id="loadout-body"><div class="section-caption">RIGHT HAND <span>rightHandSocket (one item at a time)</span></div>
 <div class="loadout-cards" role="radiogroup" aria-label="Right-hand weapon">
   <button type="button" class="loadout-card" data-right-hand="none" disabled><img src="./assets/thumbs/thumb-none.png" alt="None"/><div class="loadout-card-meta"><strong>None</strong><small>Empty hand</small></div></button>
   <button type="button" class="loadout-card" data-right-hand="saber" disabled><img src="./assets/thumbs/thumb-saber.png" alt="Beam Saber"/><div class="loadout-card-meta"><strong>Beam Saber</strong><small>Violet blade · +Z</small></div></button>
   <button type="button" class="loadout-card active" data-right-hand="rifle" disabled><img src="./assets/thumbs/thumb-rifle.png" alt="Rifle"/><div class="loadout-card-meta"><strong>Rifle</strong><small>Beam rifle · aim</small></div></button>
 </div>
 <div class="section-caption">SABER BLADE <span>separate saberBlade mesh</span></div>
 <label class="toggle-row loadout-switch-row"><span>Blade glow<small>Available when the beam saber is equipped</small></span><input id="saber-blade-toggle" type="checkbox" checked disabled/></label>
 <div class="section-caption">LEFT ARM <span>leftForearmSocket</span></div>
 <div class="loadout-shield-card"><img src="./assets/thumbs/thumb-shield.png" alt="Shield"/><label class="toggle-row"><span>Crimson Shield<small>Mounted on the outer forearm</small></span><input id="loadout-shield-toggle" type="checkbox" checked disabled/></label></div>
 <div class="note"><span>M6 attachment chain</span><code>M_world = M_joint · M_socket · M_offset</code>. <b>Aim</b> auto-equips the rifle; <b>Swing</b> auto-equips the beam saber.</div></div></aside>
 <section class="stage"><div id="viewport" aria-label="Rotatable 3D model"></div><div class="stage-top"><div><div class="eyebrow">MODEL STUDY / T13–M6</div><h1>Full-body 15-joint FK, rigid armor and socket equipment.</h1><p>Pelvis-rooted hierarchy · rigid hard-surface armor · beam saber / rifle in the right hand, shield on the left forearm.</p></div><span class="stage-badge" id="model-badge">SENTINEL 15-JOINT · GLB</span></div>
 <div id="loading" role="status"><span class="loader"></span><strong>Loading the hangar</strong><span>Loading the rigged model and equipment…</span></div><div class="camera-tools" aria-label="Camera controls"><button data-orbit="left" title="Rotate left" aria-label="Rotate view left">↺</button><button data-orbit="right" title="Rotate right" aria-label="Rotate view right">↻</button><button data-orbit="up" title="Tilt up" aria-label="Tilt view up">↑</button><button data-orbit="down" title="Tilt down" aria-label="Tilt view down">↓</button><span></span><button data-camera="orbit" title="Reset view (three-quarter orbit)" aria-label="Reset view">◈</button><button data-camera="front">Front</button><button data-camera="side">Side</button><span></span><button data-zoom="in" aria-label="Zoom in">＋</button><button data-zoom="out" aria-label="Zoom out">−</button></div>
 <div class="stage-bottom"><span><i class="live-dot"></i> <b id="stage-status">Waiting for model</b></span><span>Drag to rotate · scroll to zoom · right-drag to pan</span></div>
 <div class="timeline"><button id="play" class="play-button" disabled aria-label="Play full-body animation">▶</button><div class="timeline-body"><div><strong>Full-body motion test</strong><span id="time-label">0.00 / 6.00 s</span></div><input id="timeline" type="range" min="0" max="6" step="0.01" value="0" aria-label="Animation time" disabled/><div class="timeline-ticks"><span>Rest</span><span>Raise</span><span>Hold</span><span>Return</span></div></div><button id="reset-pose" class="text-button" disabled>Reset pose ↺</button></div>
 </section><aside class="inspector"><div class="panel-heading"><div class="eyebrow">CONTROL DECK</div><h2>Model Lab <span>15J</span></h2><p>15-joint hierarchical FK rooted at the pelvis, with a library of test poses.</p></div>
 <div class="model-switch" role="group" aria-label="Model version"><button data-model="sentinel" class="active" disabled>Sentinel (new)</button><button data-model="legacy" disabled>Legacy</button></div>
 <div class="tabs" role="tablist"><button role="tab" aria-selected="true" aria-controls="panel-pose" data-tab="pose" class="active">Pose</button><button role="tab" aria-selected="false" aria-controls="panel-equipment" data-tab="equipment">Equipment</button><button role="tab" aria-selected="false" aria-controls="panel-inspect" data-tab="inspect">Inspect</button><button role="tab" aria-selected="false" aria-controls="panel-eval" data-tab="eval">Eval</button></div>
 <div class="panel-content"><section id="panel-pose" role="tabpanel"><div class="section-caption">ACTIONS <span>idle / aim / swing / squat</span></div><div class="presets"><button data-action="idle" disabled>Idle</button><button data-action="aim" disabled>Aim</button><button data-action="swing" disabled>Swing</button><button data-action="squat" disabled title="Keys the pelvis height; Leg IK keeps the feet planted">Squat</button></div><div class="section-caption">TRANSITION <span>M5 switching mode</span></div><div class="model-switch" style="margin:10px 0 18px" role="group" aria-label="Transition mode"><button data-transition="blend" class="active" disabled>Blend (0.3s)</button><button data-transition="cut" disabled>Cut</button></div><div class="section-caption">INTERPOLATION <span>M4 keyframe curve</span></div><div class="model-switch" style="margin:10px 0 18px" role="group" aria-label="Interpolation mode"><button data-interpolation="slerp" class="active" disabled>Slerp (baseline)</button><button data-interpolation="spline" disabled>Spline (squad)</button></div>
 <div class="section-caption">TWO-BONE IK <span>M7 · right hand reaches a target</span></div><label class="toggle-row"><span>Right-arm IK<small>Drag the orange target in the viewport · cyan = elbow pole</small></span><input id="ik-toggle" type="checkbox" disabled/></label>
 ${IK_AXES.map(
   ([axis, min, max]) =>
     `<label class="slider-label" for="ik-${axis}"><span>Target ${axis.toUpperCase()}<small>model space (m)</small></span><output id="ik-${axis}-value">0.00</output></label><input id="ik-${axis}" type="range" min="${min}" max="${max}" step="0.005" value="0" disabled/>`,
 ).join("")}
 <button id="ik-reset" class="reset-pose-btn" title="Snap target back to hand" disabled>Reset target</button><div class="note"><span>IK status</span><b id="ik-status">Off</b></div>
 <div class="section-caption">FOOT PLANTING <span>M7 · hip–knee IK keeps the ankles put</span></div><label class="toggle-row"><span>Leg IK<small>Drag green = foot (step forward/back, lift up), purple = knee direction · joint limits apply</small></span><input id="foot-toggle" type="checkbox" disabled/></label>
 <label class="slider-label" for="crouch"><span>Crouch depth<small>pelvis drop (m)</small></span><output id="crouch-value">0.000</output></label><input id="crouch" type="range" min="0" max="${FOOT_IK_CONFIG.maxCrouch}" step="0.005" value="0" disabled/>
 <label class="slider-label" for="foot-r-z"><span>R.Foot step<small>forward / back (m)</small></span><output id="foot-r-z-value">0.000</output></label><input id="foot-r-z" type="range" min="-0.16" max="0.16" step="0.005" value="0" disabled/>
 <label class="slider-label" for="foot-r-y"><span>R.Foot lift<small>height (m)</small></span><output id="foot-r-y-value">0.000</output></label><input id="foot-r-y" type="range" min="0" max="0.14" step="0.005" value="0" disabled/>
 <label class="slider-label" for="foot-l-z"><span>L.Foot step<small>forward / back (m)</small></span><output id="foot-l-z-value">0.000</output></label><input id="foot-l-z" type="range" min="-0.16" max="0.16" step="0.005" value="0" disabled/>
 <label class="slider-label" for="foot-l-y"><span>L.Foot lift<small>height (m)</small></span><output id="foot-l-y-value">0.000</output></label><input id="foot-l-y" type="range" min="0" max="0.14" step="0.005" value="0" disabled/>
 <label class="slider-label" for="foot-knee-spread"><span>Knee pole turn<small>outward / inward (°)</small></span><output id="foot-knee-spread-value">0°</output></label><input id="foot-knee-spread" type="range" min="-15" max="15" step="1" value="0" disabled/>
 <button id="foot-reset" class="reset-pose-btn" disabled>Re-plant feet · reset knees</button><div class="note"><span>Leg IK status</span><b id="foot-status">Off</b></div>
 <div class="section-caption">TEST POSES <span>9 full-body test poses</span></div><div class="presets presets-grid">${TEST_POSES.map(
   (p) =>
     `<button data-pose="${p.id}" title="${p.label}" disabled>${p.shortLabel}</button>`,
 ).join(
   "",
 )}</div><button id="reset-pose-panel" class="reset-pose-btn" disabled>Reset pose · back to bind pose</button>
 ${JOINT_GROUPS.map(
   (g) => `<div class="joint-group"><div class="section-caption">${g.title} <span>${g.subtitle}</span></div>${g.joints
     .map(([id, label, en]) => {
       const [min, max] = JOINT_LIMITS[id];
       return `<label class="slider-label" for="${id}"><span>${label}<small>${en}</small></span><output id="${id}-value">0°</output></label><input id="${id}" type="range" min="${min}" max="${max}" step="1" value="0" disabled/><div class="range-limits"><span>${min}°</span><span>${max}°</span></div>`;
     })
     .join("")}</div>`,
 ).join("")}
 <div class="note"><span>Hierarchy &amp; limits</span>The pelvis is the root of the whole body; knees and elbows bend one way only, and both feet stay on the platform when crouching.</div></section>
 <section id="panel-equipment" role="tabpanel" hidden><div class="section-caption">ATTACHMENTS <span>follow the joints</span></div><label class="toggle-row"><span>Right-hand weapon<small>rightHandSocket</small></span><input id="weapon" type="checkbox" checked disabled/></label><label class="toggle-row"><span>Left-arm shield<small>leftForearmSocket</small></span><input id="shield" type="checkbox" checked disabled/></label><div class="note"><span>Attachment check</span>Use the Loadout panel on the left to switch the beam saber, rifle, blade glow and shield.</div></section>
 <section id="panel-inspect" role="tabpanel" hidden><div class="section-caption">SKINNING <span>M3 skinning mode</span></div><div class="model-switch" style="margin:10px 0 18px" role="group" aria-label="Skinning mode"><button data-skinning="rigid" class="active" disabled>Rigid armor (default)</button><button data-skinning="lbs" disabled>Smooth LBS</button><button data-skinning="three" disabled>Three.js</button></div><div class="section-caption">DIAGNOSTICS <span>structure &amp; appearance</span></div><label class="toggle-row"><span>Wireframe<small>Show mesh density</small></span><input id="wireframe" type="checkbox" disabled/></label><label class="toggle-row"><span>Part colors<small>Show the rigid part segmentation</small></span><input id="parts" type="checkbox" disabled/></label><label class="toggle-row"><span>Joint axes<small>All 15 joints and sockets</small></span><input id="joints" type="checkbox" disabled/></label><div class="legend"><span style="--c:#68829e">Pelvis</span><span style="--c:#4f7cac">Torso</span><span style="--c:#e8c547">Head</span><span style="--c:#f2a44d">Upper arm</span><span style="--c:#46c9c1">Forearm</span><span style="--c:#f5d442">Skirt</span><span style="--c:#5c9ead">Thigh</span><span style="--c:#82b366">Shin</span><span style="--c:#d96b6b">Foot</span></div><div class="note"><span>Rigid hard-surface armor</span>The default Rigid armor mode splits the body along natural seams, caps the cuts and adds dark inner-frame joint fillers; skirts follow the hip angle and no triangle stretches. Switch to Smooth LBS to compare.</div></section>
 <section id="panel-eval" role="tabpanel" hidden>
   <div class="section-caption">FRAME TIME <span>300-frame rolling window</span></div>
   <dl class="eval-metrics">
     <div><dt>Median</dt><dd id="eval-median-ms">—</dd></div>
     <div><dt>p95</dt><dd id="eval-p95-ms">—</dd></div>
     <div><dt>FPS</dt><dd id="eval-fps">—</dd></div>
     <div><dt>Samples</dt><dd id="eval-samples">0 / 300</dd></div>
     <div><dt>CPU work (med/p95)</dt><dd id="eval-cpu-ms">—</dd></div>
     <div><dt>GPU time (med/p95)</dt><dd id="eval-gpu-ms">—</dd></div>
     <div><dt>Draw calls</dt><dd id="eval-draw-calls">—</dd></div>
     <div><dt>Triangles</dt><dd id="eval-triangles">—</dd></div>
   </dl>
   <label class="toggle-row"><span>Directional shadows<small>Compare shadow map cost</small></span><input id="eval-shadows-toggle" type="checkbox" checked disabled/></label>
   <button id="eval-perf-reset" class="reset-pose-btn" disabled>Reset rolling window</button>
   <div class="section-caption">JOINT-ANGLE RECORDER <span>CSV export</span></div>
   <div class="eval-joint-grid">${EVAL_JOINT_OPTIONS.map(
     ([id, label]) =>
       `<label class="eval-joint-chip"><input type="checkbox" data-eval-joint="${id}"${DEFAULT_RECORDED_JOINTS.includes(id) ? " checked" : ""}/><span>${label}</span></label>`,
   ).join("")}</div>
   <div class="eval-btn-row">
     <button id="eval-rec-toggle" class="reset-pose-btn" disabled>Start recording</button>
     <button id="eval-rec-download" class="reset-pose-btn" disabled>Download CSV</button>
   </div>
   <div class="note"><span>Recorder status</span><b id="eval-rec-status">Idle</b></div>
   <div class="section-caption">ATTACHMENT ERROR <span>explicit M_joint·M_socket·M_offset</span></div>
   <dl class="eval-attach-list">
     <div><dt>Rifle</dt><dd id="eval-attach-rifle">—</dd></div>
     <div><dt>Beam Saber</dt><dd id="eval-attach-saber">—</dd></div>
     <div><dt>Shield</dt><dd id="eval-attach-shield">—</dd></div>
   </dl>
 </section>
 <div id="original-note" class="note" hidden><span>Original asset</span>This version has no skeleton, so pose and equipment controls are disabled. Switch back to the rigged model to continue.</div><div id="error" class="error" role="alert" hidden></div></div>
 <div class="asset-info"><div class="section-caption">SOURCE ASSET <span>MESHY · 15 JOINTS</span></div><dl><div><dt>Triangles</dt><dd id="asset-triangles">29,999</dd></div><div><dt>Joints</dt><dd>15 (Pelvis Root)</dd></div><div><dt>Shared boundary groups</dt><dd id="asset-boundaries">731</dd></div><div><dt>Attachment error</dt><dd id="attachment-error">—</dd></div><div><dt>Seam error</dt><dd id="seam-error">—</dd></div><div><dt>Frame time</dt><dd id="frame-time">—</dd></div></dl><a id="download-glb" href="./assets/models/gundam-sentinel.glb" download>Download processed GLB <span>↗</span></a></div></aside></main><footer>GUNDAM HANGAR <span>CS184 Final Project · 15-joint full-body rig · M6 socket equipment</span></footer>`;
  return document.querySelector<HTMLElement>("#viewport")!;
}

export function bindPanel(store: Store, c: Commands) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach(
    (b) =>
      (b.onclick = () => {
        document
          .querySelectorAll<HTMLButtonElement>("[data-tab]")
          .forEach((t) => {
            const active = t === b;
            t.classList.toggle("active", active);
            t.setAttribute("aria-selected", String(active));
            el(`panel-${t.dataset.tab}`).hidden = !active;
          });
      }),
  );
  document
    .querySelectorAll<HTMLButtonElement>("[data-model]")
    .forEach(
      (b) =>
        (b.onclick = () => void c.setModel(b.dataset.model as ModelMode)),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-right-hand]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          c.setRightHandItem(b.dataset.rightHand as RightHandItem)),
    );
  el("loadout-collapse-btn").onclick = () => c.toggleLoadoutCollapsed();
  el<HTMLInputElement>("saber-blade-toggle").onchange = (e) =>
    c.setSaberBladeVisible((e.target as HTMLInputElement).checked);
  el<HTMLInputElement>("loadout-shield-toggle").onchange = (e) =>
    c.setShieldVisible((e.target as HTMLInputElement).checked);

  document
    .querySelectorAll<HTMLButtonElement>("[data-skinning]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          c.setSkinningMode(b.dataset.skinning as SkinningMode)),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-pose]")
    .forEach(
      (b) => (b.onclick = () => c.pose(b.dataset.pose as PosePresetName)),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-action]")
    .forEach(
      (b) => (b.onclick = () => c.playAction(b.dataset.action as ActionName)),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-transition]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          c.setTransitionMode(b.dataset.transition as TransitionMode)),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-interpolation]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          c.setInterpolation(b.dataset.interpolation as Interpolation)),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-camera]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          c.camera(b.dataset.camera as "front" | "side" | "orbit")),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-orbit]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          c.orbitCamera(
            b.dataset.orbit as "left" | "right" | "up" | "down",
          )),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-zoom]")
    .forEach((b) => (b.onclick = () => c.zoom(b.dataset.zoom as "in" | "out")));
  for (const j of JOINTS)
    el<HTMLInputElement>(j).oninput = (e) =>
      c.setJoint(j, Number((e.target as HTMLInputElement).value));
  for (const [id, fn] of [
    ["weapon", c.setWeaponVisible],
    ["shield", c.setShieldVisible],
    ["wireframe", c.setWireframe],
    ["parts", c.setPartColors],
    ["joints", c.setJointsVisible],
  ] as const)
    el<HTMLInputElement>(id).onchange = (e) =>
      fn((e.target as HTMLInputElement).checked);
  el<HTMLInputElement>("ik-toggle").onchange = (e) =>
    c.setIkEnabled((e.target as HTMLInputElement).checked);
  IK_AXES.forEach(([axis], i) => {
    el<HTMLInputElement>(`ik-${axis}`).oninput = (e) => {
      const t = [...store.get().ikTarget] as [number, number, number];
      t[i] = Number((e.target as HTMLInputElement).value);
      c.setIkTarget(t[0], t[1], t[2]);
    };
  });
  el("ik-reset").onclick = c.resetIkTarget;
  el<HTMLInputElement>("foot-toggle").onchange = (e) =>
    c.setFootIkEnabled((e.target as HTMLInputElement).checked);
  el<HTMLInputElement>("crouch").oninput = (e) =>
    c.setCrouch(Number((e.target as HTMLInputElement).value));
  el<HTMLInputElement>("foot-r-z").oninput = (e) =>
    c.setFootSliderOffset(
      0,
      Number((e.target as HTMLInputElement).value),
      store.get().footOffsets[0][1],
    );
  el<HTMLInputElement>("foot-r-y").oninput = (e) =>
    c.setFootSliderOffset(
      0,
      store.get().footOffsets[0][0],
      Number((e.target as HTMLInputElement).value),
    );
  el<HTMLInputElement>("foot-l-z").oninput = (e) =>
    c.setFootSliderOffset(
      1,
      Number((e.target as HTMLInputElement).value),
      store.get().footOffsets[1][1],
    );
  el<HTMLInputElement>("foot-l-y").oninput = (e) =>
    c.setFootSliderOffset(
      1,
      store.get().footOffsets[1][0],
      Number((e.target as HTMLInputElement).value),
    );
  el<HTMLInputElement>("foot-knee-spread").oninput = (e) =>
    c.setFootKneeSpread(Number((e.target as HTMLInputElement).value));
  el("foot-reset").onclick = c.resetFootPlant;
  el<HTMLInputElement>("eval-shadows-toggle").onchange = (e) =>
    c.setShadows((e.target as HTMLInputElement).checked);
  el("eval-perf-reset").onclick = c.resetPerfWindow;
  const selectedEvalJoints = (): JointName[] => {
    const checked = Array.from(
      document.querySelectorAll<HTMLInputElement>("[data-eval-joint]:checked"),
    ).map((i) => i.dataset.evalJoint as JointName);
    return checked.length > 0 ? checked : [...DEFAULT_RECORDED_JOINTS];
  };
  document
    .querySelectorAll<HTMLInputElement>("[data-eval-joint]")
    .forEach(
      (cb) => (cb.onchange = () => c.setRecordedJoints(selectedEvalJoints())),
    );
  el("eval-rec-toggle").onclick = () => {
    if (store.get().evalRecording) c.stopRecording();
    else c.startRecording(selectedEvalJoints());
  };
  el("eval-rec-download").onclick = c.downloadRecordingCsv;
  el("play").onclick = c.play;
  el("reset-pose").onclick = c.reset;
  el("reset-pose-panel").onclick = c.reset;
  el<HTMLInputElement>("timeline").oninput = (e) =>
    c.seek(Number((e.target as HTMLInputElement).value));

  store.subscribe((s) => {
    const disabled = !s.ready || s.loading,
      armDisabled = disabled || s.mode === "original";
    for (const id of [
      ...JOINTS,
      "weapon",
      "shield",
      "loadout-shield-toggle",
      "parts",
      "joints",
      "play",
      "reset-pose",
      "reset-pose-panel",
      "timeline",
    ])
      (el(id) as HTMLInputElement).disabled = armDisabled;
    // While IK drives the right arm, its 1-axis sliders cannot represent the 3D
    // shoulder, so they become read-only.
    el<HTMLInputElement>("rightShoulder").disabled = armDisabled || s.ik;
    el<HTMLInputElement>("rightElbow").disabled = armDisabled || s.ik;
    el<HTMLInputElement>("ik-toggle").disabled = armDisabled;
    el<HTMLInputElement>("ik-toggle").checked = s.ik;
    el<HTMLButtonElement>("ik-reset").disabled = armDisabled || !s.ik;
    IK_AXES.forEach(([axis], i) => {
      const input = el<HTMLInputElement>(`ik-${axis}`);
      input.disabled = armDisabled || !s.ik;
      input.value = String(s.ikTarget[i]);
      el<HTMLOutputElement>(`ik-${axis}-value`).value = s.ikTarget[i].toFixed(3);
    });
    el("ik-status").textContent = !s.ik
      ? "Off"
      : `${s.ikReachable ? "Reachable" : "Out of reach · clamped"}${s.ikLimited ? " · shoulder limit" : ""} · IK error: ${(s.ikError * 1000).toFixed(2)} mm`;
    // Foot planting re-solves hips and knees and overrides the ankles.
    for (const j of LEG_IK_JOINTS)
      el<HTMLInputElement>(j).disabled = armDisabled || s.footIk;
    el<HTMLInputElement>("foot-toggle").disabled = armDisabled;
    el<HTMLInputElement>("foot-toggle").checked = s.footIk;
    el<HTMLInputElement>("crouch").disabled = armDisabled || !s.footIk;
    el<HTMLInputElement>("crouch").value = String(s.crouch);
    el<HTMLOutputElement>("crouch-value").value = s.crouch.toFixed(3);
    const footSliderPairs: [string, number][] = [
      ["foot-r-z", s.footOffsets[0][0]],
      ["foot-r-y", s.footOffsets[0][1]],
      ["foot-l-z", s.footOffsets[1][0]],
      ["foot-l-y", s.footOffsets[1][1]],
    ];
    for (const [id, val] of footSliderPairs) {
      el<HTMLInputElement>(id).disabled = armDisabled || !s.footIk;
      el<HTMLInputElement>(id).value = String(val);
      el<HTMLOutputElement>(`${id}-value`).value = val.toFixed(3);
    }
    el<HTMLInputElement>("foot-knee-spread").disabled = armDisabled || !s.footIk;
    el<HTMLInputElement>("foot-knee-spread").value = String(s.footKneeSpreadDeg);
    el<HTMLOutputElement>("foot-knee-spread-value").value =
      `${Math.round(s.footKneeSpreadDeg)}°`;
    el<HTMLButtonElement>("foot-reset").disabled = armDisabled || !s.footIk;
    el("foot-status").textContent = !s.footIk
      ? "Off"
      : `${s.footReachable ? "Feet planted" : "Too deep · legs clamped"}${s.footLimited ? " · hip limit" : ""} · ankle error ${(s.footError * 1000).toFixed(3)} mm`;
    el<HTMLInputElement>("wireframe").disabled = disabled;
    el<HTMLInputElement>("eval-shadows-toggle").disabled = disabled;
    el<HTMLInputElement>("eval-shadows-toggle").checked = s.shadows;
    el<HTMLButtonElement>("eval-perf-reset").disabled = disabled;
    el<HTMLButtonElement>("eval-rec-toggle").disabled = armDisabled;
    el<HTMLButtonElement>("eval-rec-toggle").textContent = s.evalRecording
      ? "Stop recording"
      : "Start recording";
    el<HTMLInputElement>("saber-blade-toggle").disabled =
      armDisabled || s.mode === "legacy" || s.rightHandItem !== "saber";
    el<HTMLInputElement>("saber-blade-toggle").checked = s.saberBlade;
    el<HTMLInputElement>("loadout-shield-toggle").checked = s.shield;

    const drawer = el("loadout-drawer");
    drawer.classList.toggle("collapsed", s.loadoutCollapsed);
    const collapseBtn = el("loadout-collapse-btn");
    collapseBtn.setAttribute("aria-expanded", String(!s.loadoutCollapsed));
    collapseBtn.textContent = s.loadoutCollapsed ? "▶" : "◀";

    document
      .querySelectorAll<HTMLButtonElement>("[data-right-hand]")
      .forEach((b) => {
        const item = b.dataset.rightHand as RightHandItem;
        b.disabled = armDisabled || (s.mode === "legacy" && item === "saber");
        b.classList.toggle("active", item === s.rightHandItem);
      });

    document
      .querySelectorAll<HTMLButtonElement>("[data-pose]")
      .forEach((b) => (b.disabled = armDisabled));
    document
      .querySelectorAll<HTMLButtonElement>("[data-action]")
      .forEach((b) => {
        b.disabled = armDisabled;
        b.classList.toggle("active", b.dataset.action === s.action);
      });
    document
      .querySelectorAll<HTMLButtonElement>("[data-transition]")
      .forEach((b) => {
        b.disabled = armDisabled;
        b.classList.toggle(
          "active",
          b.dataset.transition === s.transitionMode,
        );
      });
    document
      .querySelectorAll<HTMLButtonElement>("[data-interpolation]")
      .forEach((b) => {
        b.disabled = armDisabled;
        b.classList.toggle(
          "active",
          b.dataset.interpolation === s.interpolation,
        );
      });
    document
      .querySelectorAll<HTMLButtonElement>("[data-model]")
      .forEach((b) => {
        b.disabled = disabled;
        b.classList.toggle("active", b.dataset.model === s.mode);
      });
    document
      .querySelectorAll<HTMLButtonElement>("[data-skinning]")
      .forEach((b) => {
        b.disabled = armDisabled;
        b.classList.toggle("active", b.dataset.skinning === s.skinning);
      });
    for (const j of JOINTS) {
      el<HTMLOutputElement>(`${j}-value`).value = `${Math.round(s.angles[j])}°`;
      el<HTMLInputElement>(j).value = String(s.angles[j]);
    }
    for (const id of [
      "weapon",
      "shield",
      "parts",
      "wireframe",
      "joints",
    ] as const)
      el<HTMLInputElement>(id).checked = s[id];
    el("play").textContent = s.playing ? "Ⅱ" : "▶";
    el("play").setAttribute(
      "aria-label",
      s.playing ? "Pause animation" : "Play full-body animation",
    );
    el<HTMLInputElement>("timeline").max = String(s.duration);
    el<HTMLInputElement>("timeline").value = String(s.time);
    el("time-label").textContent =
      `${s.time.toFixed(2)} / ${s.duration.toFixed(2)} s`;
    el("stage-status").textContent = s.loading
      ? "Switching model"
      : s.mode === "original"
        ? "Original model · static"
        : s.playing
          ? "Running full-body motion"
          : s.mode === "legacy"
            ? "Legacy · ready"
            : "Sentinel (new) · ready";
    el("model-badge").textContent =
      s.mode === "original"
        ? "ORIGINAL · GLB"
        : s.mode === "legacy"
          ? "LEGACY 15-JOINT · GLB"
          : "SENTINEL 15-JOINT · GLB";
    el("asset-triangles").textContent =
      s.mode === "legacy" ? "9,944" : "29,999";
    el("asset-boundaries").textContent =
      s.mode === "legacy" ? "367" : "731";
    el<HTMLAnchorElement>("download-glb").href =
      s.mode === "legacy"
        ? "./assets/models/gundam-rigged.glb"
        : "./assets/models/gundam-sentinel.glb";
    el("original-note").hidden = s.mode !== "original";
    el("error").hidden = !s.error;
    el("error").textContent = s.error;
  });
}
