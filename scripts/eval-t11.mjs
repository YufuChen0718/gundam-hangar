// T11 Evaluation Study (HEADED Chromium on real hardware GPU, NOT SwiftShader).
// Fixed window 1600x900, fixed camera, fixed animation loop (idle),
// 3 s warm-up -> 10 s capture per run, 2 runs per config.
//
// Runs BOTH:
//   1. Capped (default headed Chromium, vsync-paced) + CPU frame-work breakdown (a–d) + GPU timer
//   2. Uncapped Chromium (--disable-gpu-vsync, --disable-frame-rate-limit)
// Plus Cut vs Blend transition recording and 9-pose × 2-loadout explicit Matrix4 attachment errors.
//
// Usage: npm run eval:t11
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

async function launchHeadedBrowser(extraArgs = []) {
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
          ...extraArgs,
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

function summarize(samples) {
  const n = samples.length;
  if (n === 0) return { samples: 0, meanMs: 0, medianMs: 0, p95Ms: 0, minMs: 0, maxMs: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const meanMs = samples.reduce((a, b) => a + b, 0) / n;
  const medianMs =
    n % 2 === 1
      ? sorted[(n - 1) >> 1]
      : 0.5 * (sorted[(n >> 1) - 1] + sorted[n >> 1]);
  const p95Ms = sorted[Math.min(n - 1, Math.floor(0.95 * (n - 1)))];
  return { samples: n, meanMs, medianMs, p95Ms, minMs: sorted[0], maxMs: sorted[n - 1] };
}

function pctDiff(a, b) {
  const denom = 0.5 * (a + b);
  if (denom < 1e-6) return 0;
  return Number(((Math.abs(a - b) / denom) * 100).toFixed(2));
}

function csv(header, rows) {
  return [header.join(","), ...rows.map((r) => r.join(","))].join("\n") + "\n";
}

async function runPerfPass(modeName, url, extraBrowserArgs) {
  const { browser, channel } = await launchHeadedBrowser(extraBrowserArgs);
  const errors = [];
  const failedRequests = [];
  const perfRows = [];
  const sampleRows = [];
  const configSummaries = [];
  let gpuInfo = null;
  let browserVersion = "";
  let transitionRows = [];
  let transitionSummary = null;
  let attachmentRows = [];
  let attachmentSummary = null;
  let evalDom = null;
  let gpuTimerAvailable = false;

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

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__hangar?.getState().ready === true, {
      timeout: 45000,
    });

    gpuInfo = await page.evaluate(() => window.__hangar.evalTools.getGpuInfo());
    browserVersion = await browser.version();
    console.log(
      `[${modeName}] Headed Browser: ${channel} ${browserVersion} | GPU: ${gpuInfo.renderer}`,
    );
    assert.ok(
      !/swiftshader/i.test(gpuInfo.renderer),
      `Expected hardware GPU, got software renderer: ${gpuInfo.renderer}`,
    );

    await page.getByRole("tab", { name: "Eval", exact: true }).click();

    for (const cfg of PERF_CONFIGS) {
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
          h.commands.setIkTargetWorld(
            s[0] - 0.04,
            Math.min(1.46, s[1] - 0.16),
            s[2] + 0.38,
          );
        }
        h.commands.setTransitionMode("blend");
        h.commands.playAction("idle");
      }, cfg);

      await page.waitForFunction(
        (model) =>
          window.__hangar.getState().mode === model &&
          !window.__hangar.getState().loading,
        cfg.model,
      );

      const runs = [];
      for (let run = 1; run <= 2; run++) {
        await page.waitForTimeout(WARMUP_MS);
        const cap = await page.evaluate(async (captureMs) => {
          const h = window.__hangar;
          h.evalTools.resetPerfWindow();
          h.evalTools.startPerfCapture();
          await new Promise((r) => setTimeout(r, captureMs));
          return h.evalTools.stopPerfCapture();
        }, CAPTURE_MS);

        if (cap.gpuTimerAvailable) gpuTimerAvailable = true;
        const frames = cap.frames;
        const frameStats = summarize(frames.map((f) => f.frameMs));
        const cpuTotal = summarize(frames.map((f) => f.cpuTotalMs));
        const anim = summarize(frames.map((f) => f.animMs));
        const fkIk = summarize(frames.map((f) => f.fkIkMs));
        const skinEquip = summarize(frames.map((f) => f.skinEquipMs));
        const render = summarize(frames.map((f) => f.renderMs));
        const gpu = summarize(cap.gpuSamplesMs);
        const fps = frameStats.medianMs > 0 ? 1000 / frameStats.medianMs : 0;

        runs.push({
          run,
          samples: frameStats.samples,
          frame: frameStats,
          fps,
          cpuTotal,
          stages: { anim, fkIk, skinEquip, render },
          gpu,
          drawCalls: cap.drawCalls,
          triangles: cap.triangles,
        });

        perfRows.push([
          modeName,
          cfg.id,
          cfg.label,
          run,
          frameStats.samples,
          frameStats.medianMs.toFixed(3),
          frameStats.p95Ms.toFixed(3),
          frameStats.meanMs.toFixed(3),
          fps.toFixed(2),
          cpuTotal.medianMs.toFixed(3),
          cpuTotal.p95Ms.toFixed(3),
          cpuTotal.meanMs.toFixed(3),
          anim.medianMs.toFixed(3),
          anim.p95Ms.toFixed(3),
          anim.meanMs.toFixed(4),
          fkIk.medianMs.toFixed(3),
          fkIk.p95Ms.toFixed(3),
          fkIk.meanMs.toFixed(4),
          skinEquip.medianMs.toFixed(3),
          skinEquip.p95Ms.toFixed(3),
          skinEquip.meanMs.toFixed(4),
          render.medianMs.toFixed(3),
          render.p95Ms.toFixed(3),
          render.meanMs.toFixed(4),
          gpu.samples,
          gpu.medianMs.toFixed(3),
          gpu.p95Ms.toFixed(3),
          gpu.meanMs.toFixed(3),
          cap.drawCalls,
          cap.triangles,
        ]);

        for (let i = 0; i < frames.length; i++) {
          const f = frames[i];
          sampleRows.push([
            modeName,
            cfg.id,
            run,
            i,
            f.frameMs.toFixed(4),
            f.cpuTotalMs.toFixed(4),
            f.animMs.toFixed(4),
            f.fkIkMs.toFixed(4),
            f.skinEquipMs.toFixed(4),
            f.renderMs.toFixed(4),
            f.gpuMs === null ? "" : f.gpuMs.toFixed(4),
          ]);
        }

        console.log(
          `[${modeName}] ${cfg.id} r${run}: frame=${frameStats.medianMs.toFixed(2)}/${frameStats.p95Ms.toFixed(2)}ms (${fps.toFixed(1)} FPS) | CPU=${cpuTotal.medianMs.toFixed(2)}/${cpuTotal.p95Ms.toFixed(2)}ms (mean ${cpuTotal.meanMs.toFixed(3)}ms: a=${anim.meanMs.toFixed(3)} b=${fkIk.meanMs.toFixed(3)} c=${skinEquip.meanMs.toFixed(3)} d=${render.meanMs.toFixed(3)}) | GPU=${gpu.samples > 0 ? `${gpu.medianMs.toFixed(3)}/${gpu.p95Ms.toFixed(3)}ms (n=${gpu.samples})` : "N/A"} | calls=${cap.drawCalls} tris=${cap.triangles}`,
        );
      }

      const [r1, r2] = runs;
      configSummaries.push({
        id: cfg.id,
        label: cfg.label,
        run1: r1,
        run2: r2,
        frameMedianDiffPct: pctDiff(r1.frame.medianMs, r2.frame.medianMs),
        frameP95DiffPct: pctDiff(r1.frame.p95Ms, r2.frame.p95Ms),
        cpuMedianDiffPct: pctDiff(r1.cpuTotal.medianMs, r2.cpuTotal.medianMs),
        cpuMeanDiffPct: pctDiff(r1.cpuTotal.meanMs, r2.cpuTotal.meanMs),
        cpuP95DiffPct: pctDiff(r1.cpuTotal.p95Ms, r2.cpuTotal.p95Ms),
        gpuMedianDiffPct:
          r1.gpu.samples > 0 && r2.gpu.samples > 0
            ? pctDiff(r1.gpu.medianMs, r2.gpu.medianMs)
            : null,
        drawCalls: r1.drawCalls,
        triangles: r1.triangles,
      });
    }

    if (modeName === "capped") {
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

      // Cut vs Blend transition study (idle -> aim using JointAngleRecorder)
      transitionSummary = {};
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
          peakRightShoulderAngularVelDegPerSec: Number(
            peakVelDegPerSec.toFixed(2),
          ),
        };
      }

      // Explicit attachment error across all 9 test poses × equipment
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
      assert.ok(maxPosErrM < 1e-7, `Attachment pos error too large: ${maxPosErrM} m`);
      assert.ok(
        maxAngleErrDeg < 1e-4,
        `Attachment angle error too large: ${maxAngleErrDeg} deg`,
      );
      attachmentSummary = {
        checks: attachmentRows.length,
        maxPositionErrorM: maxPosErrM,
        maxAngleErrorDeg: maxAngleErrDeg,
      };

      evalDom = await page.evaluate(() => ({
        median: document.getElementById("eval-median-ms")?.textContent ?? "",
        cpu: document.getElementById("eval-cpu-ms")?.textContent ?? "",
        gpu: document.getElementById("eval-gpu-ms")?.textContent ?? "",
        drawCalls: document.getElementById("eval-draw-calls")?.textContent ?? "",
        attachRifle:
          document.getElementById("eval-attach-rifle")?.textContent ?? "",
      }));
    }

    assert.deepEqual(errors, [], `[${modeName}] Console/page errors: ${errors.join(" | ")}`);
    assert.deepEqual(
      failedRequests,
      [],
      `[${modeName}] Failed requests: ${JSON.stringify(failedRequests)}`,
    );

    return {
      channel,
      browserVersion,
      gpuInfo,
      gpuTimerAvailable,
      perfRows,
      sampleRows,
      configSummaries,
      transitionRows,
      transitionSummary,
      attachmentRows,
      attachmentSummary,
      evalDom,
    };
  } finally {
    await browser.close();
  }
}

await fs.mkdir("docs/results", { recursive: true });
const server = await startLocalServerIfNeeded();
try {
  const capped = await runPerfPass("capped", server.url, []);
  const uncapped = await runPerfPass("uncapped", server.url, [
    "--disable-gpu-vsync",
    "--disable-frame-rate-limit",
  ]);

  const maxUncappedFps = Math.max(
    ...uncapped.configSummaries.map((c) => Math.max(c.run1.fps, c.run2.fps)),
  );
  const uncappedCapLifted = maxUncappedFps > 125;
  const gpuSamplesCollected = Math.max(
    ...capped.configSummaries.map((c) => Math.max(c.run1.gpu.samples, c.run2.gpu.samples)),
    ...uncapped.configSummaries.map((c) => Math.max(c.run1.gpu.samples, c.run2.gpu.samples)),
  );

  await fs.writeFile(
    "docs/results/t11-perf.csv",
    csv(
      [
        "mode",
        "config_id",
        "label",
        "run",
        "samples",
        "frame_median_ms",
        "frame_p95_ms",
        "frame_mean_ms",
        "fps",
        "cpu_total_median_ms",
        "cpu_total_p95_ms",
        "cpu_total_mean_ms",
        "anim_median_ms",
        "anim_p95_ms",
        "anim_mean_ms",
        "fk_ik_median_ms",
        "fk_ik_p95_ms",
        "fk_ik_mean_ms",
        "skin_equip_median_ms",
        "skin_equip_p95_ms",
        "skin_equip_mean_ms",
        "render_median_ms",
        "render_p95_ms",
        "render_mean_ms",
        "gpu_samples",
        "gpu_median_ms",
        "gpu_p95_ms",
        "gpu_mean_ms",
        "draw_calls",
        "triangles",
      ],
      [...capped.perfRows, ...uncapped.perfRows],
    ),
  );

  await fs.writeFile(
    "docs/results/t11-perf-samples.csv",
    csv(
      [
        "mode",
        "config_id",
        "run",
        "frame_idx",
        "frame_ms",
        "cpu_total_ms",
        "anim_ms",
        "fk_ik_ms",
        "skin_equip_ms",
        "render_ms",
        "gpu_ms",
      ],
      [...capped.sampleRows, ...uncapped.sampleRows],
    ),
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
      capped.transitionRows,
    ),
  );

  await fs.writeFile(
    "docs/results/t11-attachment.csv",
    csv(
      ["pose", "loadout", "item", "position_error_m", "angle_error_deg"],
      capped.attachmentRows,
    ),
  );

  const summary = {
    generatedAt: new Date().toISOString(),
    machine: {
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      cpu: os.cpus()[0]?.model ?? "Apple Silicon",
      browser: `${capped.channel} ${capped.browserVersion}`,
      gpuVendor: capped.gpuInfo.vendor,
      gpuRenderer: capped.gpuInfo.renderer,
    },
    protocol: {
      viewport: VIEWPORT,
      headed: true,
      warmupMs: WARMUP_MS,
      captureMs: CAPTURE_MS,
      runsPerConfig: 2,
      camera: "orbit (fixed)",
      animation: "idle (looping)",
      uncappedFlags: ["--disable-gpu-vsync", "--disable-frame-rate-limit"],
    },
    uncappedCapLifted,
    maxUncappedFps: Number(maxUncappedFps.toFixed(2)),
    gpuTimerAvailable: capped.gpuTimerAvailable || uncapped.gpuTimerAvailable,
    gpuSamplesCollected,
    cappedConfigs: capped.configSummaries,
    uncappedConfigs: uncapped.configSummaries,
    transition: capped.transitionSummary,
    attachment: capped.attachmentSummary,
    evalDomSample: capped.evalDom,
  };
  await fs.writeFile(
    "docs/results/t11-summary.json",
    JSON.stringify(summary, null, 2),
  );
  console.log(
    `Done. uncappedCapLifted=${uncappedCapLifted} (maxUncappedFps=${maxUncappedFps.toFixed(1)}), gpuTimerAvailable=${summary.gpuTimerAvailable} (maxSamples=${gpuSamplesCollected})`,
  );
} finally {
  await server.stop();
}
