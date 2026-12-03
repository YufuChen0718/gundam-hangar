// Auto-record a 1920x1080 T16 IK + T15 spline demo video via Playwright.
// Usage: npm run record:ik
// Optional env vars:
//   HANGAR_URL=http://127.0.0.1:5174/   (skip auto-starting Vite server)
//   HANGAR_PORT=5179                    (port for auto-started Vite server)
//   HANGAR_BROWSER=auto|chrome|edge     (default: auto)
//
// Outputs (ignored by git):
//   docs/results/video-raw/t16-ik-demo.webm
//   docs/results/video-raw/t16-ik-demo.mp4   (when ffmpeg is installed)
//   docs/results/video-raw/t16-ik-demo-meta.json

import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const OUT_DIR = path.resolve("docs/results/video-raw");
const WEBM_OUT = path.join(OUT_DIR, "t16-ik-demo.webm");
const MP4_OUT = path.join(OUT_DIR, "t16-ik-demo.mp4");
const META_OUT = path.join(OUT_DIR, "t16-ik-demo-meta.json");
const VIEWPORT = { width: 1920, height: 1080 };

async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // server not ready yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for dev server at ${url}`);
}

async function startLocalServerIfNeeded() {
  if (process.env.HANGAR_URL) {
    return { url: process.env.HANGAR_URL, stop: async () => {} };
  }
  const port = Number(process.env.HANGAR_PORT ?? 5179);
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

async function launchBrowser() {
  const requested = (process.env.HANGAR_BROWSER ?? "auto").toLowerCase();
  const channels =
    requested === "auto"
      ? ["chrome", "msedge"]
      : requested === "chrome"
        ? ["chrome"]
        : requested === "edge" || requested === "msedge"
          ? ["msedge"]
          : null;
  if (!channels) {
    throw new Error(
      `Unknown HANGAR_BROWSER=${requested}; use auto, chrome, or edge.`,
    );
  }
  const launchErrors = [];
  for (const channel of channels) {
    try {
      const browser = await chromium.launch({
        channel,
        headless: true,
        args: ["--enable-webgl", "--ignore-gpu-blocklist"],
      });
      return { browser, channel };
    } catch (err) {
      launchErrors.push(
        `${channel}: ${String(err?.message ?? err).split("\n")[0]}`,
      );
    }
  }
  throw new Error(`Could not launch browser (${launchErrors.join("; ")})`);
}

async function requireControl(page, selectorOrLocator, label) {
  const loc =
    typeof selectorOrLocator === "string"
      ? page.locator(selectorOrLocator)
      : selectorOrLocator;
  const count = await loc.count();
  if (count === 0) {
    throw new Error(`Required UI control not found: ${label}`);
  }
  await loc.first().waitFor({ state: "visible", timeout: 10000 });
  return loc.first();
}

async function setCaption(page, title, subtitle = "") {
  await page.evaluate(
    ({ title, subtitle }) => {
      const id = "__demo-caption-overlay";
      let el = document.getElementById(id);
      if (!title) {
        if (el) el.remove();
        return;
      }
      if (!el) {
        const host = document.querySelector(".stage") ?? document.body;
        el = document.createElement("div");
        el.id = id;
        Object.assign(el.style, {
          position: "absolute",
          left: "24px",
          bottom: "92px",
          zIndex: "50",
          maxWidth: "700px",
          padding: "12px 18px",
          borderRadius: "10px",
          background: "rgba(13, 18, 26, 0.86)",
          border: "1px solid rgba(255, 255, 255, 0.16)",
          borderLeft: "4px solid #e8a848",
          boxShadow: "0 10px 28px rgba(0, 0, 0, 0.45)",
          color: "#f4f7fb",
          fontFamily:
            'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          pointerEvents: "none",
          backdropFilter: "blur(6px)",
          lineHeight: "1.35",
        });
        host.appendChild(el);
      }
      el.innerHTML = "";
      const h = document.createElement("div");
      h.textContent = title;
      Object.assign(h.style, {
        fontSize: "20px",
        fontWeight: "600",
        letterSpacing: "0.01em",
      });
      el.appendChild(h);
      if (subtitle) {
        const p = document.createElement("div");
        p.textContent = subtitle;
        Object.assign(p.style, {
          marginTop: "4px",
          fontSize: "14px",
          color: "#c8d4e3",
        });
        el.appendChild(p);
      }
    },
    { title, subtitle },
  );
}

/**
 * Smoothly animate the three IK target sliders (#ik-x, #ik-y, #ik-z) along
 * waypoints in model space at rAF cadence using real input events.
 */
async function animateIkSliders(page, waypoints, segmentDurationsMs) {
  await page.evaluate(
    async ({ waypoints, segmentDurationsMs }) => {
      const ix = document.getElementById("ik-x");
      const iy = document.getElementById("ik-y");
      const iz = document.getElementById("ik-z");
      if (!ix || !iy || !iz) {
        throw new Error("Missing IK target sliders (#ik-x, #ik-y, #ik-z)");
      }
      const setSlider = (el, val) => {
        el.value = String(val);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const smooth = (u) => u * u * (3 - 2 * u);

      for (let s = 0; s < waypoints.length - 1; s++) {
        const a = waypoints[s];
        const b = waypoints[s + 1];
        const dur = segmentDurationsMs[s];
        const t0 = performance.now();
        await new Promise((resolve) => {
          const step = (now) => {
            const raw = Math.min(1, Math.max(0, (now - t0) / dur));
            const u = smooth(raw);
            setSlider(ix, a[0] + (b[0] - a[0]) * u);
            setSlider(iy, a[1] + (b[1] - a[1]) * u);
            setSlider(iz, a[2] + (b[2] - a[2]) * u);
            if (raw < 1) requestAnimationFrame(step);
            else resolve();
          };
          requestAnimationFrame(step);
        });
      }
    },
    { waypoints, segmentDurationsMs },
  );
}

/**
 * Smoothly animate real leg FK sliders (#rightHip, #leftHip, #rightKnee,
 * #leftKnee, #rightAnkle, #leftAnkle) for the FK crouch foot-slide baseline.
 */
async function animateFkCrouchSliders(
  page,
  fromKneeDeg,
  toKneeDeg,
  durationMs,
) {
  await page.evaluate(
    async ({ fromKneeDeg, toKneeDeg, durationMs }) => {
      const ids = [
        "rightHip",
        "leftHip",
        "rightKnee",
        "leftKnee",
        "rightAnkle",
        "leftAnkle",
      ];
      const els = Object.fromEntries(
        ids.map((id) => {
          const el = document.getElementById(id);
          if (!el) throw new Error(`Missing leg joint slider #${id}`);
          return [id, el];
        }),
      );
      const setSlider = (id, val) => {
        els[id].value = String(val);
        els[id].dispatchEvent(new Event("input", { bubbles: true }));
      };
      const smooth = (u) => u * u * (3 - 2 * u);
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const raw = Math.min(1, Math.max(0, (now - t0) / durationMs));
          const u = smooth(raw);
          const k = fromKneeDeg + (toKneeDeg - fromKneeDeg) * u;
          const half = k * 0.5;
          setSlider("rightHip", half);
          setSlider("leftHip", half);
          setSlider("rightKnee", k);
          setSlider("leftKnee", k);
          setSlider("rightAnkle", half);
          setSlider("leftAnkle", half);
          if (raw < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    },
    { fromKneeDeg, toKneeDeg, durationMs },
  );
}

/** Smoothly move camera via commands.focusCamera along a smoothstep path. */
async function smoothCameraTo(
  page,
  fromTarget,
  fromPos,
  toTarget,
  toPos,
  durationMs,
) {
  await page.evaluate(
    async ({ fromTarget, fromPos, toTarget, toPos, durationMs }) => {
      const smooth = (u) => u * u * (3 - 2 * u);
      const lerp3 = (a, b, u) => [
        a[0] + (b[0] - a[0]) * u,
        a[1] + (b[1] - a[1]) * u,
        a[2] + (b[2] - a[2]) * u,
      ];
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const raw = Math.min(1, Math.max(0, (now - t0) / durationMs));
          const u = smooth(raw);
          window.__hangar.commands.focusCamera(
            lerp3(fromTarget, toTarget, u),
            lerp3(fromPos, toPos, u),
          );
          if (raw < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    },
    { fromTarget, fromPos, toTarget, toPos, durationMs },
  );
}

function hasFfmpeg() {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function probeDurationSec(filePath) {
  try {
    const out = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      { encoding: "utf8" },
    ).trim();
    const val = Number(out);
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

await fs.mkdir(OUT_DIR, { recursive: true });
// Clean stale temporary playwright webms in OUT_DIR before recording
for (const f of await fs.readdir(OUT_DIR)) {
  if (f.endsWith(".webm") && f !== "t16-ik-demo.webm") {
    await fs.rm(path.join(OUT_DIR, f), { force: true });
  }
}

const server = await startLocalServerIfNeeded();
const { browser, channel } = await launchBrowser();
const errors = [];
const failedRequests = [];
const marks = {};
let video = null;
let recordingStartMs = 0;

const mark = (name) => {
  marks[name] = Number(((Date.now() - recordingStartMs) / 1000).toFixed(2));
};

try {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    recordVideo: { dir: OUT_DIR, size: VIEWPORT },
  });
  const page = await context.newPage();
  video = page.video();
  recordingStartMs = Date.now();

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
  await page.waitForFunction(
    () => document.getElementById("loading")?.hidden === true,
    { timeout: 15000 },
  );
  // Wait a couple of rendered frames so PBR textures and shadows settle
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.waitForTimeout(450);

  // Verify core UI controls exist up front with clear error messages
  const ikToggle = await requireControl(page, "#ik-toggle", "Right-arm IK toggle (#ik-toggle)");
  const ikResetBtn = await requireControl(
    page,
    page.getByRole("button", { name: "Reset target", exact: true }),
    'Reset target button ("Reset target")',
  );
  const ikStatusEl = await requireControl(page, "#ik-status", "IK error readout (#ik-status)");
  const footToggle = await requireControl(page, "#foot-toggle", "Foot planting toggle (#foot-toggle)");
  const squatBtn = await requireControl(
    page,
    page.getByRole("button", { name: "Squat", exact: true }),
    'Squat action button ("Squat")',
  );
  const swingBtn = await requireControl(
    page,
    page.getByRole("button", { name: "Swing", exact: true }),
    'Swing action button ("Swing")',
  );
  const slerpBtn = await requireControl(
    page,
    page.getByRole("button", { name: "Slerp (baseline)", exact: true }),
    'Slerp interpolation button ("Slerp (baseline)")',
  );
  const splineBtn = await requireControl(
    page,
    page.getByRole("button", { name: "Spline (squad)", exact: true }),
    'Spline interpolation button ("Spline (squad)")',
  );
  const noneBtn = await requireControl(
    page,
    '[data-right-hand="none"]',
    'Loadout None button ([data-right-hand="none"])',
  );
  const rifleBtn = await requireControl(
    page,
    '[data-right-hand="rifle"]',
    'Loadout Rifle button ([data-right-hand="rifle"])',
  );
  const aimPoseBtn = await requireControl(
    page,
    '[data-pose="rightArmAim"]',
    'R-arm aim pose button ([data-pose="rightArmAim"])',
  );
  const resetPoseBtn = await requireControl(
    page,
    "#reset-pose-panel",
    "Reset pose button (#reset-pose-panel)",
  );
  const orbitBtn = await requireControl(
    page,
    '[data-camera="orbit"]',
    'Orbit camera button ([data-camera="orbit"])',
  );
  const canvas = await requireControl(
    page,
    "#viewport canvas",
    "3D viewport canvas (#viewport canvas)",
  );

  // ── SEGMENT 1 (~5.5 s): Bind pose + slow ~120° camera orbit ─────────────
  mark("seg1_start");
  await setCaption(
    page,
    "Gundam Sentinel · Bind pose",
    "15-joint full-body rig · rigid hard-surface armor · socket equipment",
  );
  await page.waitForTimeout(1100);

  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 400 && box.height > 400, "Viewport canvas invalid");
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.52;
  const dragSteps = 75;
  const dragDx = 420; // ~120° orbit around the mecha
  await page.mouse.move(cx - dragDx * 0.35, cy);
  await page.mouse.down({ button: "left" });
  for (let i = 1; i <= dragSteps; i++) {
    const u = i / dragSteps;
    const smooth = u * u * (3 - 2 * u);
    await page.mouse.move(cx - dragDx * 0.35 + dragDx * smooth, cy);
    await page.waitForTimeout(36);
  }
  await page.mouse.up({ button: "left" });
  mark("seg1_mid");
  await page.waitForTimeout(1000);

  // Return smoothly to front-right 3/4 view so right arm + IK gizmo are framed cleanly
  await orbitBtn.click();
  await page.waitForTimeout(400);

  // ── SEGMENT 2 (~15 s): Right-arm two-bone IK smooth arc ─────────────────
  // Unequip right-hand weapon so the arm/hand stays unobstructed through segments 2–4
  await noneBtn.click();
  await page.waitForTimeout(300);
  // Ensure Pose panel shows TWO-BONE IK and live "IK error: x.xx mm" readout
  await page.evaluate(() => {
    const panel = document.querySelector(".panel-content");
    if (panel) panel.scrollTop = 90;
  });
  await ikStatusEl.scrollIntoViewIfNeeded();
  mark("seg2_start");
  await setCaption(
    page,
    "Two-bone IK: hand follows target",
    "Analytic law of cosines + pole vector · live IK error readout on right",
  );
  await ikToggle.check();
  await page.waitForTimeout(1200);

  // Read shoulder and initial hand target in model space
  const armGeom = await page.evaluate(() => {
    const h = window.__hangar;
    const s = h.diagnostics().jointWorldPositions.rightShoulder;
    const t0 = h.getState().ikTarget;
    return { shoulder: s, start: t0 };
  });
  const [sx, sy, sz] = armGeom.shoulder;
  const clampY = (y) => Math.min(1.48, y);
  // Smooth reachable arc in front/side of the chest (Target Y <= 1.5 m, dist ~0.42–0.45 m)
  const arcWaypoints = [
    armGeom.start,
    [sx - 0.16, clampY(sy - 0.34), sz + 0.24],
    [sx - 0.14, clampY(sy - 0.16), sz + 0.36],
    [sx + 0.02, clampY(sy - 0.14), sz + 0.40],
    [sx + 0.08, clampY(sy - 0.28), sz + 0.32],
    [sx - 0.04, clampY(sy - 0.18), sz + 0.38],
  ];
  await animateIkSliders(page, arcWaypoints, [2000, 2300, 2400, 2200, 2000]);
  mark("seg2_peak");
  const seg2Status = await ikStatusEl.textContent();
  assert.match(
    seg2Status ?? "",
    /Reachable.*IK error: \d+\.\d{2} mm/,
    `Segment 2 IK error readout not visible/reachable: ${seg2Status}`,
  );
  await page.waitForTimeout(1500);

  // ── SEGMENT 3 (~8 s): Unreachable target → full extension, no elbow flip ─
  mark("seg3_start");
  await setCaption(
    page,
    "Unreachable target: arm extends, no elbow flip",
    "Target moves past max reach (0.54 m) → clamped along shoulder→target ray",
  );
  const lastArc = arcWaypoints[arcWaypoints.length - 1];
  const farTarget = [sx - 0.06, clampY(sy - 0.16), sz + 0.92];
  await animateIkSliders(page, [lastArc, farTarget], [4200]);
  mark("seg3_peak");
  const seg3Status = await ikStatusEl.textContent();
  assert.match(
    seg3Status ?? "",
    /Out of reach.*IK error: \d+\.\d{2} mm/,
    `Segment 3 expected Out of reach status, got: ${seg3Status}`,
  );
  await page.waitForTimeout(2500);

  // ── SEGMENT 4 (~3.5 s): Click "Reset target" ────────────────────────────
  mark("seg4_start");
  await setCaption(
    page,
    "Reset target: snaps IK target back to hand",
    'Clicking "Reset target" re-centers target on the current wrist position',
  );
  await ikResetBtn.click();
  await page.waitForTimeout(1800);
  mark("seg4_peak");
  await ikToggle.uncheck();
  await page.waitForTimeout(700);

  // ── SEGMENT 5 (~16 s): Foot planting OFF (FK) vs ON (Leg IK) ────────────
  // Move camera low & close to the feet so foot slide vs planted feet is unmistakable
  const footCamTarget = [0.0, 0.34, 0.05];
  const footCamPos = [-1.45, 0.40, 1.55];
  await smoothCameraTo(
    page,
    [0, 0.96, 0],
    [-2.5, 1.85, 4.4],
    footCamTarget,
    footCamPos,
    1000,
  );
  await page.locator("#foot-status").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);

  // 5A: Foot planting OFF (FK crouch) -> feet slide forward ~93 mm
  if (await footToggle.isChecked()) {
    await footToggle.uncheck();
    await page.waitForTimeout(400);
  }
  mark("seg5_fk_start");
  await setCaption(
    page,
    "Foot planting OFF (FK crouch) → feet slide",
    "Pelvis grounding fixes height only · ankles slide ~93 mm across platform",
  );
  await page.waitForTimeout(900);
  await animateFkCrouchSliders(page, 0, 54, 2200);
  mark("seg5_fk_peak");
  await page.waitForTimeout(1200);
  await animateFkCrouchSliders(page, 54, 0, 1900);
  await page.waitForTimeout(800);

  // 5B: Foot planting ON (Leg IK) -> Squat action keeps ankles locked in place
  await footToggle.check();
  await page.waitForTimeout(900);
  mark("seg5_ik_start");
  await setCaption(
    page,
    "Foot planting ON (Leg IK) → feet stay planted",
    "Hip–knee two-bone IK locks both ankles to green markers (0.00 mm slide)",
  );
  await squatBtn.scrollIntoViewIfNeeded();
  await squatBtn.click();
  await page.locator("#foot-status").scrollIntoViewIfNeeded();
  // Peak of squatClip is at t ≈ 0.9–1.5 s (plus 0.3 s blend)
  await page.waitForTimeout(1450);
  mark("seg5_ik_peak");
  await page.waitForTimeout(2350);
  await footToggle.scrollIntoViewIfNeeded();
  await footToggle.uncheck();
  await page.waitForTimeout(700);

  // ── SEGMENT 6 (~11 s): Linear/Slerp vs. Squad spline (T15) ──────────────
  await resetPoseBtn.scrollIntoViewIfNeeded();
  await resetPoseBtn.click();
  await smoothCameraTo(
    page,
    footCamTarget,
    footCamPos,
    [0, 0.96, 0],
    [-2.5, 1.85, 4.4],
    900,
  );
  await page.evaluate(() => {
    const panel = document.querySelector(".panel-content");
    if (panel) panel.scrollTop = 0;
  });
  await page.waitForTimeout(400);

  // 6A: Slerp (baseline)
  await slerpBtn.click();
  mark("seg6_slerp_start");
  await setCaption(
    page,
    "Interpolation: Slerp (baseline)",
    "Piecewise spherical linear interpolation · stops/kinks at keyframes",
  );
  await page.waitForTimeout(800);
  await swingBtn.click();
  await page.waitForTimeout(1150);
  mark("seg6_slerp_peak");
  await page.waitForTimeout(2150);

  // 6B: Squad spline (T15)
  await resetPoseBtn.scrollIntoViewIfNeeded();
  await resetPoseBtn.click();
  await page.evaluate(() => {
    const panel = document.querySelector(".panel-content");
    if (panel) panel.scrollTop = 0;
  });
  await page.waitForTimeout(450);
  await splineBtn.click();
  mark("seg6_spline_start");
  await setCaption(
    page,
    "Interpolation: Squad spline (T15)",
    "Shoemake quaternion spline · C1-continuous angular velocity through keyframes",
  );
  await page.waitForTimeout(800);
  await swingBtn.click();
  await page.waitForTimeout(1150);
  mark("seg6_spline_peak");
  await page.waitForTimeout(2150);

  // ── SEGMENT 7 (~5 s): Equip rifle + R-arm aim ending shot ───────────────
  mark("seg7_start");
  await setCaption(
    page,
    "Equipment & Pose: Beam Rifle + R-arm aim",
    "M6 socket attachment chain · ready for inspection",
  );
  await rifleBtn.click();
  await aimPoseBtn.scrollIntoViewIfNeeded();
  await aimPoseBtn.click();
  await smoothCameraTo(
    page,
    [0, 0.96, 0],
    [-2.5, 1.85, 4.4],
    [0, 1.0, 0],
    [-2.05, 1.62, 3.85],
    1000,
  );
  await page.waitForTimeout(2200);
  mark("seg7_peak");
  await setCaption(page, "");
  await page.waitForTimeout(1200);

  assert.deepEqual(errors, [], `Console/page errors: ${errors.join(" | ")}`);
  assert.deepEqual(
    failedRequests,
    [],
    `Failed HTTP requests: ${JSON.stringify(failedRequests)}`,
  );

  await context.close();
  const rawPath = await video.path();
  await fs.rm(WEBM_OUT, { force: true });
  await fs.rename(rawPath, WEBM_OUT);

  let mp4Path = null;
  if (hasFfmpeg()) {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        WEBM_OUT,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        MP4_OUT,
      ],
      { stdio: "pipe" },
    );
    mp4Path = MP4_OUT;
  }

  const webmStat = await fs.stat(WEBM_OUT);
  const mp4Stat = mp4Path ? await fs.stat(mp4Path) : null;
  const durationSec =
    (mp4Path ? probeDurationSec(mp4Path) : null) ??
    probeDurationSec(WEBM_OUT) ??
    Number(((Date.now() - recordingStartMs) / 1000).toFixed(2));

  const meta = {
    generatedAt: new Date().toISOString(),
    browser: channel,
    viewport: VIEWPORT,
    durationSec,
    webmPath: WEBM_OUT,
    webmBytes: webmStat.size,
    mp4Path,
    mp4Bytes: mp4Stat?.size ?? null,
    marksSec: marks,
    errors,
    failedRequests,
  };
  await fs.writeFile(META_OUT, JSON.stringify(meta, null, 2));
  console.log(JSON.stringify(meta, null, 2));
} finally {
  await browser.close();
  await server.stop();
}
