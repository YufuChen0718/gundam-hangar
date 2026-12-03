import "./style.css";
import { createScene } from "./scene/createScene";
import { loadPrepared } from "./mecha/loadMecha";
import { EquipmentManager } from "./mecha/equipment";
import { createStore } from "./app/state";
import { createCommands } from "./app/commands";
import { createLayout, bindPanel } from "./ui/desktopPanel";
import { attachIkDrag } from "./scene/ikGizmo";

const viewport = createLayout(document.getElementById("app")!);
const store = createStore();

async function start() {
  const world = createScene(viewport);
  const rig = await loadPrepared("sentinel");
  const equipment = new EquipmentManager(rig);
  await equipment.loadExternalEquipment();
  world.scene.add(rig.displayRoot);
  world.scene.updateMatrixWorld(true);
  const app = createCommands(store, rig, world, equipment);
  bindPanel(store, app.commands);
  attachIkDrag(world, app.ikGizmo, {
    target: (p) => app.commands.setIkTargetWorld(p.x, p.y, p.z),
    pole: (p) => app.commands.setIkPoleWorld(p.x, p.y, p.z),
    foot: (leg, p) => app.commands.setFootPlantWorld(leg, p.x, p.y, p.z),
    footPlaneNormal: (leg) => app.commands.footDragPlaneNormal(leg),
    knee: (leg, p) => app.commands.setFootPoleWorld(leg, p.x, p.y, p.z),
  });
  store.set({ ready: true });
  document.getElementById("loading")!.hidden = true;
  let last: number | undefined;
  let statsTime = 0;
  world.renderer.setAnimationLoop((time: number) => {
    const dt = last === undefined ? 0 : Math.max(0, (time - last) / 1000);
    last = time;
    world.controls.update();
    app.update(dt);
    const renderStart = performance.now();
    app.beginGpuFrame();
    world.renderer.render(world.scene, world.camera);
    app.endGpuFrame();
    const renderMs = performance.now() - renderStart;
    app.onFrameRendered(performance.now(), renderMs);
    statsTime += dt;
    if (statsTime > 0.5) {
      statsTime = 0;
      const snap = app.evalSnapshot();
      const p = snap.perf;
      document.getElementById("frame-time")!.textContent =
        p.samples < 10 ? "Sampling…" : `${p.medianMs.toFixed(1)} ms`;
      document.getElementById("seam-error")!.textContent =
        `${(app.diagnostics().skinSeamGap * 1000).toFixed(4)} mm`;
      document.getElementById("attachment-error")!.textContent =
        `${(app.diagnostics().attachmentError * 1000).toFixed(4)} mm`;

      // Live T11 Eval tab readouts
      const setText = (id: string, text: string) => {
        const node = document.getElementById(id);
        if (node) node.textContent = text;
      };
      setText(
        "eval-median-ms",
        p.samples < 5 ? "—" : `${p.medianMs.toFixed(2)} ms`,
      );
      setText(
        "eval-p95-ms",
        p.samples < 5 ? "—" : `${p.p95Ms.toFixed(2)} ms`,
      );
      setText("eval-fps", p.samples < 5 ? "—" : `${p.fps.toFixed(1)} FPS`);
      setText(
        "eval-cpu-ms",
        p.samples < 5
          ? "—"
          : `${p.cpuTotal.medianMs.toFixed(2)} / ${p.cpuTotal.p95Ms.toFixed(2)} ms`,
      );
      setText(
        "eval-gpu-ms",
        !p.gpuTimerAvailable
          ? "N/A"
          : p.gpuSamples < 5
            ? "Sampling…"
            : `${p.gpu.medianMs.toFixed(2)} / ${p.gpu.p95Ms.toFixed(2)} ms`,
      );
      setText("eval-samples", `${p.samples} / ${p.windowSize}`);
      setText("eval-draw-calls", String(p.drawCalls));
      setText("eval-triangles", p.triangles.toLocaleString());
      setText(
        "eval-rec-status",
        snap.recording
          ? `Recording… ${snap.recordedSamples} frames`
          : snap.recordedSamples > 0
            ? `Captured ${snap.recordedSamples} frames`
            : "Idle",
      );
      const dlBtn = document.getElementById(
        "eval-rec-download",
      ) as HTMLButtonElement | null;
      if (dlBtn) dlBtn.disabled = snap.recordedSamples === 0;
      for (const item of snap.attachmentDetailed) {
        setText(
          `eval-attach-${item.id}`,
          `${item.equipped ? "On" : "Off"} · ${item.positionErrorM.toExponential(2)} m · ${item.angleErrorDeg.toFixed(4)}°`,
        );
      }
    }
  });
  document.addEventListener("visibilitychange", () => {
    last = undefined;
    app.resetFrameTimer();
    if (document.hidden && store.get().playing) app.commands.play();
  });
  Object.assign(window, {
    __hangar: {
      commands: app.commands,
      getState: store.get,
      diagnostics: app.diagnostics,
      evalTools: app.evalTools,
    },
  });
}

start().catch((e) => {
  console.error(e);
  const msg = e instanceof Error ? e.message : String(e);
  store.set({ error: msg });
  document.getElementById("loading")!.innerHTML =
    `<strong>Model failed to load</strong><span></span><button onclick="location.reload()">Retry</button>`;
  document.querySelector("#loading span")!.textContent = msg;
});
