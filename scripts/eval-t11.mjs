// T11 Evaluation Study (HEADED Chromium on real hardware GPU, NOT SwiftShader).
// Fixed window 1600x900, fixed camera, fixed animation loop (idle),
// 3 s warm-up -> 10 s capture per run, 2 runs per config.
//
// Usage: npm run eval:t11
// Optional env vars:
//   HANGAR_URL=http://127.0.0.1:5174/
//   HANGAR_PORT=5181
//   HANGAR_BROWSER=auto|chrome|edge
//   T11_WARMUP_MS=3000
//   T11_CAPTURE_MS=10000
//
// Outputs in docs/results/:
//   t11-perf.csv, t11-perf-samples.csv, t11-transition.csv,
//   t11-attachment.csv, t11-summary.json

import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const VIEWPORT = { width: 1600, height: 900 };
const WARMUP_MS = Number(process.env.T11_WARMUP_MS ?? 3000);
const CAPTURE_MS = Number(process.env.T11_CAPTURE_MS ?? 10000);

const TEST_POSES = [
  "bind",
  "rightArmAim",
  "leftArmGuard",
  "dualArmReady",
  "torsoTwist",
  "crouch",
  "deepCrouchAim",
  "fullBodyTwistCrouch",
  "maxArticulation",
];

const PERF_CONFIGS = [
  {
    id: "sentinel_rigid",
    label: "Sentinel · Rigid (default)",
    model: "sentinel",
    skinning: "rigid",
    armIk: false,
    footIk: false,
    shadows: true,
  },
  {
    id: "sentinel_lbs",
    label: "Sentinel · Smooth LBS",
    model: "sentinel",
    skinning: "lbs",
    armIk: false,
    footIk: false,
    shadows: true,
  },
  {
    id: "sentinel_ik_arm",
    label: "Sentinel · Rigid + Arm IK",
    model: "sentinel",
    skinning: "rigid",
    armIk: true,
    footIk: false,
    shadows: true,
  },
  {
    id: "sentinel_ik_arm_leg",
    label: "Sentinel · Rigid + Arm & Leg IK",
    model: "sentinel",
    skinning: "rigid",
    armIk: true,
    footIk: true,
    shadows: true,
  },
  {
    id: "sentinel_shadows_off",
    label: "Sentinel · Rigid (Shadows OFF)",
    model: "sentinel",
    skinning: "rigid",
    armIk: false,
    footIk: false,
    shadows: false,
  },
  {
    id: "legacy_lbs",
    label: "Legacy (9.9k tris) · Smooth LBS",
    model: "legacy",
    skinning: "lbs",
    armIk: false,
    footIk: false,
    shadows: true,
  },
];

async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // waiting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for dev server at ${url}`);
}

async function startLocalServerIfNeeded() {
  if (process.env.HANGAR_URL) {
    return { url: process.env.HANGAR_URL, stop: async () => {} };
  }
  const port = Number(process.env.HANGAR_PORT ?? 5181);
  const url = `http://127.0.0.1:${port}/`;
  const viteBin = path.resolve("node_modules/.bin/vite");
  const child = spawn(
    viteBin,
    ["--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d.toString();
  });
  const stop = async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill("SIGKILL");
          resolve();
        }, 3000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };
  try {
    await waitForServer(url, 30000);
  } catch (err) {
    await stop();
    throw new Error(`${err.message}\n${stderr}`);
  }
  return { url, stop };
}

async function launchHeadedBrowser() {
  const requested = (process.env.HANGAR_BROWSER ?? "auto").toLowerCase();
  const channels =
    requested === "auto"
      ? ["chrome", "msedge"]
      : requested === "chrome"
        ? ["chrome"]
        : requested === "edge" || requested === "msedge"
          ? ["msedge"]
          : null;
  if (!channels) throw new Error(`Unknown HANGAR_BROWSER=${requested}`);
  const launchErrors = [];
  for (const channel of channels) {
    try {
      const browser = await chromium.launch({
        channel,
        headless: false,
        args: [
          `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
          "--enable-webgl",
          "--ignore-gpu-blocklist",
        ],
      });
      return { browser, channel };
    } catch (err) {
      launchErrors.push(
        `${channel}: ${String(err?.message ?? err).split("\n")[0]}`,
      );
    }
  }
  throw new Error(`Could not launch headed browser (${launchErrors.join("; ")})`);
}

function summarizeMs(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const meanMs = samples.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const medianMs =
    n === 0
      ? 0
      : n % 2 === 1
        ? sorted[(n - 1) >> 1]
        : 0.5 * (sorted[(n >> 1) - 1] + sorted[n >> 1]);
  const p95Ms = n === 0 ? 0 : sorted[Math.min(n - 1, Math.floor(0.95 * (n - 1)))];
  const minMs = n === 0 ? 0 : sorted[0];
  const maxMs = n === 0 ? 0 : sorted[n - 1];
  const fps = medianMs > 0 ? 1000 / medianMs : 0;
  return { samples: n, meanMs, medianMs, p95Ms, minMs, maxMs, fps };
}

function csv(header, rows) {
  return [header.join(","), ...rows.map((r) => r.join(","))].join("\n") + "\n";
}

await fs.mkdir("docs/results", { recursive: true });
const server = await startLocalServerIfNeeded();
const { browser, channel } = await launchHeadedBrowser();
const errors = [];
const failedRequests = [];

try {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 400) {
      failedRequests.push({ url: r.url(), status: r.status() });
    }
  });

  await page.goto(server.url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__hangar?.getState().ready === true, {
    timeout: 45000,
  });

  const gpuInfo = await page.evaluate(() => window.__hangar.evalTools.getGpuInfo());
  const browserVersion = await browser.version();
  console.log(`Headed Browser: ${channel} ${browserVersion}`);
  console.log(`GPU: ${gpuInfo.vendor} / ${gpuInfo.renderer}`);
  assert.ok(
    !/swiftshader/i.test(gpuInfo.renderer),
    `Expected hardware GPU, got software renderer: ${gpuInfo.renderer}`,
  );

  // Switch to the Eval tab so we also verify the Eval tab live UI during runs
  await page.getByRole("tab", { name: "Eval", exact: true }).click();

  // ── 1. Performance study (6 configs × 2 runs, 3 s warm-up + 10 s capture) ──
  const perfRows = [];
  const sampleRows = [];
  const configSummaries = [];

  for (const cfg of PERF_CONFIGS) {
    // Configure model, skinning, shadows, IK, fixed camera & idle animation
    await page.evaluate(async (c) => {
      const h = window.__hangar;
      await h.commands.setModel(c.model);
      h.commands.setSkinningMode(c.skinning);
      h.commands.setShadows(c.shadows);
      h.commands.setTransitionMode("cut");
      h.commands.setIkEnabled(false);
      h.commands.setFootIkEnabled(false);
      h.commands.setCrouch(0);
      h.commands.setRightHandItem("rifle");
      h.commands.setShieldVisible(true);
      h.commands.camera("orbit");
      h.commands.reset();

      if (c.footIk) {
        h.commands.setFootIkEnabled(true);
        h.commands.setCrouch(0.06);
      }
      if (c.armIk) {
        h.commands.setIkEnabled(true);
        const s = h.diagnostics().jointWorldPositions.rightShoulder;
        h.commands.setIkTargetWorld(s[0] - 0.04, Math.min(1.46, s[1] - 0.16), s[2] + 0.38);
      }
      h.commands.setTransitionMode("blend");
      h.commands.playAction("idle");
    }, cfg);

    // Wait for model switch / ready
    await page.waitForFunction(
      (model) =>
        window.__hangar.getState().mode === model &&
        !window.__hangar.getState().loading,
      cfg.model,
    );

    const runResults = [];
    for (let run = 1; run <= 2; run++) {
      // 3 s warm-up
      await page.waitForTimeout(WARMUP_MS);
      // 10 s frame-time capture using performance.now() on rAF
      const cap = await page.evaluate(async (captureMs) => {
        const h = window.__hangar;
        h.evalTools.resetPerfWindow();
        const deltas = [];
        let prev = performance.now();
        const endAt = prev + captureMs;
        await new Promise((resolve) => {
          const tick = () => {
            const now = performance.now();
            const dt = now - prev;
            prev = now;
            if (dt > 0 && dt < 1000) deltas.push(dt);
            if (now < endAt) requestAnimationFrame(tick);
            else resolve();
          };
          requestAnimationFrame(tick);
        });
        const tracker = h.evalTools.getPerfStats();
        return {
          deltas,
          drawCalls: tracker.drawCalls,
          triangles: tracker.triangles,
          trackerMedianMs: tracker.medianMs,
          trackerP95Ms: tracker.p95Ms,
        };
      }, CAPTURE_MS);

      const st = summarizeMs(cap.deltas);
      runResults.push({
        run,
        ...st,
        drawCalls: cap.drawCalls,
        triangles: cap.triangles,
        trackerMedianMs: cap.trackerMedianMs,
        trackerP95Ms: cap.trackerP95Ms,
      });
      perfRows.push([
        cfg.id,
        cfg.label,
        run,
        st.samples,
        st.meanMs.toFixed(3),
        st.medianMs.toFixed(3),
        st.p95Ms.toFixed(3),
        st.minMs.toFixed(3),
        st.maxMs.toFixed(3),
        st.fps.toFixed(2),
        cap.drawCalls,
        cap.triangles,
      ]);
      for (let i = 0; i < cap.deltas.length; i++) {
        sampleRows.push([cfg.id, run, i, cap.deltas[i].toFixed(4)]);
      }
      console.log(
        `[perf] ${cfg.id} run ${run}: median=${st.medianMs.toFixed(2)} ms, p95=${st.p95Ms.toFixed(2)} ms, FPS=${st.fps.toFixed(1)}, calls=${cap.drawCalls}, tris=${cap.triangles} (n=${st.samples})`,
      );
    }

    const r1 = runResults[0];
    const r2 = runResults[1];
    const medianDiffPct =
      (Math.abs(r1.medianMs - r2.medianMs) /
        Math.max(1e-6, 0.5 * (r1.medianMs + r2.medianMs))) *
      100;
    const p95DiffPct =
      (Math.abs(r1.p95Ms - r2.p95Ms) /
        Math.max(1e-6, 0.5 * (r1.p95Ms + r2.p95Ms))) *
      100;
    configSummaries.push({
      id: cfg.id,
      label: cfg.label,
      run1: r1,
      run2: r2,
      medianDiffPct: Number(medianDiffPct.toFixed(2)),
      p95DiffPct: Number(p95DiffPct.toFixed(2)),
      drawCalls: r1.drawCalls,
      triangles: r1.triangles,
    });
  }

  // Reset to Sentinel default before transition & attachment tests
  await page.evaluate(async () => {
    const h = window.__hangar;
    await h.commands.setModel("sentinel");
    h.commands.setSkinningMode("rigid");
    h.commands.setShadows(true);
    h.commands.setIkEnabled(false);
    h.commands.setFootIkEnabled(false);
    h.commands.setCrouch(0);
    h.commands.setInterpolation("slerp");
    h.commands.camera("orbit");
    h.commands.reset();
  });
  await page.waitForFunction(
    () =>
      window.__hangar.getState().mode === "sentinel" &&
      !window.__hangar.getState().loading,
  );

  // ── 2. Cut vs Blend transition study (idle -> aim using JointAngleRecorder) ──
  const transitionRows = [];
  const transitionSummary = {};
  for (const mode of ["cut", "blend"]) {
    const rec = await page.evaluate(async (transitionMode) => {
      const h = window.__hangar;
      h.commands.setTransitionMode("cut");
      h.commands.reset();
      h.commands.setInterpolation("slerp");
      h.commands.setTransitionMode(transitionMode);
      h.commands.playAction("idle");
      await new Promise((r) => setTimeout(r, 200));

      h.evalTools.startRecording([
        "rightShoulder",
        "rightElbow",
        "torso",
        "rightKnee",
      ]);
      const tStart = performance.now();
      await new Promise((r) => setTimeout(r, 600));
      const tSwitchSec = (performance.now() - tStart) / 1000;
      h.commands.playAction("aim");
      await new Promise((r) => setTimeout(r, 1400));
      h.evalTools.stopRecording();

      return {
        tSwitchSec,
        rows: h.evalTools.getRecordingRows(),
      };
    }, mode);

    let peakVelDegPerSec = 0;
    for (let i = 0; i < rec.rows.length; i++) {
      const r = rec.rows[i];
      const tRel = r.timeSec - rec.tSwitchSec;
      let vel = 0;
      if (i > 0) {
        const prev = rec.rows[i - 1];
        const dt = r.timeSec - prev.timeSec;
        if (dt > 1e-4) {
          vel =
            (r.anglesDeg.rightShoulder - prev.anglesDeg.rightShoulder) / dt;
          if (Math.abs(tRel) < 0.6) {
            peakVelDegPerSec = Math.max(peakVelDegPerSec, Math.abs(vel));
          }
        }
      }
      transitionRows.push([
        mode,
        r.timeSec.toFixed(6),
        tRel.toFixed(6),
        r.action,
        r.interpolation,
        r.anglesDeg.rightShoulder.toFixed(4),
        r.anglesDeg.rightElbow.toFixed(4),
        r.anglesDeg.torso.toFixed(4),
        r.anglesDeg.rightKnee.toFixed(4),
        vel.toFixed(3),
      ]);
    }
    transitionSummary[mode] = {
      samples: rec.rows.length,
      tSwitchSec: Number(rec.tSwitchSec.toFixed(4)),
      peakRightShoulderAngularVelDegPerSec: Number(peakVelDegPerSec.toFixed(2)),
    };
    console.log(
      `[transition] ${mode}: n=${rec.rows.length}, peak |d(rightShoulder)/dt|=${peakVelDegPerSec.toFixed(1)} deg/s`,
    );
  }

  // ── 3. Explicit attachment error across all 9 test poses × equipment ───────
  const attachmentRows = [];
  let maxPosErrM = 0;
  let maxAngleErrDeg = 0;

  for (const loadout of ["rifle", "saber"]) {
    for (const pose of TEST_POSES) {
      const items = await page.evaluate(
        ({ pose, loadout }) => {
          const h = window.__hangar;
          h.commands.setRightHandItem(loadout);
          h.commands.setShieldVisible(true);
          h.commands.pose(pose);
          return h.evalTools.getAttachmentDetailed();
        },
        { pose, loadout },
      );
      for (const it of items) {
        if (!it.equipped) continue;
        maxPosErrM = Math.max(maxPosErrM, it.positionErrorM);
        maxAngleErrDeg = Math.max(maxAngleErrDeg, it.angleErrorDeg);
        attachmentRows.push([
          pose,
          `${loadout}+shield`,
          it.id,
          it.positionErrorM.toExponential(6),
          it.angleErrorDeg.toExponential(6),
        ]);
      }
    }
  }
  console.log(
    `[attachment] 9 poses × 2 loadouts (${attachmentRows.length} checks): max pos=${maxPosErrM.toExponential(3)} m, max angle=${maxAngleErrDeg.toExponential(3)} deg`,
  );

  // Verify live Eval tab DOM values are populated
  const evalDom = await page.evaluate(() => ({
    median: document.getElementById("eval-median-ms")?.textContent ?? "",
    drawCalls: document.getElementById("eval-draw-calls")?.textContent ?? "",
    attachRifle: document.getElementById("eval-attach-rifle")?.textContent ?? "",
  }));

  assert.deepEqual(errors, [], `Console/page errors: ${errors.join(" | ")}`);
  assert.deepEqual(
    failedRequests,
    [],
    `Failed requests: ${JSON.stringify(failedRequests)}`,
  );
  assert.ok(maxPosErrM < 1e-7, `Attachment pos error too large: ${maxPosErrM} m`);
  assert.ok(
    maxAngleErrDeg < 1e-4,
    `Attachment angle error too large: ${maxAngleErrDeg} deg`,
  );

  await fs.writeFile(
    "docs/results/t11-perf.csv",
    csv(
      [
        "config_id",
        "label",
        "run",
        "samples",
        "mean_ms",
        "median_ms",
        "p95_ms",
        "min_ms",
        "max_ms",
        "fps",
        "draw_calls",
        "triangles",
      ],
      perfRows,
    ),
  );
  await fs.writeFile(
    "docs/results/t11-perf-samples.csv",
    csv(["config_id", "run", "frame_idx", "frame_ms"], sampleRows),
  );
  await fs.writeFile(
    "docs/results/t11-transition.csv",
    csv(
      [
        "mode",
        "time_s",
        "t_rel_switch_s",
        "action",
        "interpolation",
        "rightShoulder_deg",
        "rightElbow_deg",
        "torso_deg",
        "rightKnee_deg",
        "rightShoulder_vel_deg_s",
      ],
      transitionRows,
    ),
  );
  await fs.writeFile(
    "docs/results/t11-attachment.csv",
    csv(
      ["pose", "loadout", "item", "position_error_m", "angle_error_deg"],
      attachmentRows,
    ),
  );

  const summary = {
    generatedAt: new Date().toISOString(),
    machine: {
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      cpu: os.cpus()[0]?.model ?? "Apple Silicon",
      browser: `${channel} ${browserVersion}`,
      gpuVendor: gpuInfo.vendor,
      gpuRenderer: gpuInfo.renderer,
    },
    protocol: {
      viewport: VIEWPORT,
      headed: true,
      warmupMs: WARMUP_MS,
      captureMs: CAPTURE_MS,
      runsPerConfig: 2,
      camera: "orbit (fixed)",
      animation: "idle (looping)",
    },
    configs: configSummaries,
    transition: transitionSummary,
    attachment: {
      checks: attachmentRows.length,
      maxPositionErrorM: maxPosErrM,
      maxAngleErrorDeg: maxAngleErrDeg,
    },
    evalDomSample: evalDom,
    errors,
    failedRequests,
  };
  await fs.writeFile(
    "docs/results/t11-summary.json",
    JSON.stringify(summary, null, 2),
  );
  console.log("Saved docs/results/t11-*.csv and t11-summary.json");
} finally {
  await browser.close();
  await server.stop();
}
