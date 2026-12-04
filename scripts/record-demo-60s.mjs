// Record a 60-second SILENT live-demo clip with real app UI + visible mouse cursor.
// Usage: npm run video:demo60
//
// Outputs (under docs/results/video-raw/final/, gitignored):
//   demo-60s.mp4                     (1920x1080, 30 fps, H.264 crf 20, faststart, silent)
//   thumbs/demo60-01-orbit.png       (0:04)
//   thumbs/demo60-02-loadout.png     (0:15)
//   thumbs/demo60-03-arm-ik.png      (0:28)
//   thumbs/demo60-04-foot-ik.png     (0:43)
//   thumbs/demo60-05-eval.png        (0:56)
//   thumbs/demo60-poster.png         (0:00.2, first frame for slides poster)
//   demo-60s-meta.json

import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const FINAL_DIR = path.resolve("docs/results/video-raw/final");
const RAW_DIR = path.join(FINAL_DIR, "raw");
const THUMBS_DIR = path.join(FINAL_DIR, "thumbs");
const OUT_MP4 = path.join(FINAL_DIR, "demo-60s.mp4");
const OUT_META = path.join(FINAL_DIR, "demo-60s-meta.json");

const W = 1920;
const H = 1080;
const FPS = 30;
const TARGET_DUR_SEC = 60.0;

async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for dev server at ${url}`);
}

async function startLocalServerIfNeeded() {
  if (process.env.HANGAR_URL) {
    return { url: process.env.HANGAR_URL, stop: async () => {} };
  }
  const port = Number(process.env.HANGAR_PORT ?? 5183);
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
  const headless = process.env.VIDEO_HEADLESS === "1";
  const channels = ["chrome", "msedge"];
  const errs = [];
  for (const channel of channels) {
    try {
      const browser = await chromium.launch({
        channel,
        headless,
        args: [
          "--enable-webgl",
          "--ignore-gpu-blocklist",
          `--window-size=${W},${H}`,
          "--force-device-scale-factor=1",
        ],
      });
      return { browser, channel, headless };
    } catch (err) {
      errs.push(`${channel}: ${String(err?.message ?? err).split("\n")[0]}`);
    }
  }
  throw new Error(`Could not launch browser (${errs.join("; ")})`);
}

function runFfmpeg(args) {
  execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], {
    stdio: "pipe",
  });
}

function probeVideo(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate,codec_name,pix_fmt:format=duration,size",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(out);
  const s = parsed.streams?.[0] ?? {};
  return {
    width: Number(s.width ?? 0),
    height: Number(s.height ?? 0),
    codec: s.codec_name ?? "",
    pixFmt: s.pix_fmt ?? "",
    rFrameRate: s.r_frame_rate ?? "",
    duration: Number(parsed.format?.duration ?? 0),
    size: Number(parsed.format?.size ?? 0),
  };
}

// ── Visible Mouse Cursor + Click Ripple Overlay (Presentation Aid) ──────────

async function installCursorOverlay(page) {
  await page.evaluate(() => {
    if (document.getElementById("__demo-cursor")) return;
    const style = document.createElement("style");
    style.textContent = `
      #__demo-cursor {
        position: fixed;
        left: 0;
        top: 0;
        width: 28px;
        height: 28px;
        z-index: 99999;
        pointer-events: none;
        transform: translate(-2px, -2px);
        filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.65));
        transition: transform 0.06s ease-out;
      }
      #__demo-cursor.down {
        transform: translate(-2px, -2px) scale(0.88);
      }
      .__demo-ripple {
        position: fixed;
        width: 14px;
        height: 14px;
        margin-left: -7px;
        margin-top: -7px;
        border-radius: 50%;
        border: 3px solid #e6b36a;
        background: rgba(230, 179, 106, 0.25);
        z-index: 99998;
        pointer-events: none;
        animation: __demoRipple 0.48s ease-out forwards;
      }
      @keyframes __demoRipple {
        0% { transform: scale(0.5); opacity: 1; }
        100% { transform: scale(3.4); opacity: 0; }
      }
    `;
    document.head.appendChild(style);

    const cur = document.createElement("div");
    cur.id = "__demo-cursor";
    cur.innerHTML = `<svg viewBox="0 0 28 28" width="28" height="28" xmlns="http://www.w3.org/2000/svg">
      <path d="M4 2 L4 22 L9.5 16.8 L13.4 24.6 L16.4 23.2 L12.4 15.4 L19.8 15.4 Z"
            fill="#ffffff" stroke="#0d1117" stroke-width="2" stroke-linejoin="round"/>
    </svg>`;
    document.body.appendChild(cur);

    const move = (x, y) => {
      cur.style.left = `${x}px`;
      cur.style.top = `${y}px`;
    };
    window.addEventListener("mousemove", (e) => move(e.clientX, e.clientY), true);
    window.addEventListener("pointermove", (e) => move(e.clientX, e.clientY), true);
    window.addEventListener(
      "mousedown",
      (e) => {
        move(e.clientX, e.clientY);
        cur.classList.add("down");
        const r = document.createElement("div");
        r.className = "__demo-ripple";
        r.style.left = `${e.clientX}px`;
        r.style.top = `${e.clientY}px`;
        document.body.appendChild(r);
        setTimeout(() => r.remove(), 520);
      },
      true,
    );
    window.addEventListener(
      "mouseup",
      () => {
        cur.classList.remove("down");
      },
      true,
    );
  });
}

// Track cursor coordinates across helper calls for smooth gliding
let curX = W * 0.5;
let curY = H * 0.5;

async function glideTo(page, tx, ty, durationMs = 320) {
  const sx = curX;
  const sy = curY;
  const steps = Math.max(4, Math.min(12, Math.round(durationMs / 45)));
  const tStart = Date.now();
  for (let i = 1; i <= steps; i++) {
    const targetElapsed = (durationMs * i) / steps;
    const u = i / steps;
    const ease = u * u * (3 - 2 * u);
    curX = sx + (tx - sx) * ease;
    curY = sy + (ty - sy) * ease;
    await page.mouse.move(curX, curY);
    const rem = targetElapsed - (Date.now() - tStart);
    if (rem > 5) await page.waitForTimeout(rem);
  }
}

async function smoothClick(page, selector, glideMs = 280) {
  const box = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }, selector);
  assert.ok(box && box.width > 0 && box.height > 0, `Element not visible: ${selector}`);
  const tx = box.x + box.width * 0.5;
  const ty = box.y + box.height * 0.5;
  await glideTo(page, tx, ty, glideMs);
  await page.mouse.down({ button: "left" });
  await page.waitForTimeout(60);
  await page.mouse.up({ button: "left" });
}

async function smoothDragSlider(page, selector, targetVal, glideMs = 200, dragMs = 1500) {
  const meta = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const r = el.getBoundingClientRect();
    return {
      x: r.left,
      y: r.top + r.height * 0.5,
      w: r.width,
      min: Number(el.min),
      max: Number(el.max),
      cur: Number(el.value),
    };
  }, selector);
  assert.ok(meta && meta.w > 0, `Slider not visible: ${selector}`);
  const clamp01 = (v) => Math.max(0.02, Math.min(0.98, v));
  const f0 = clamp01((meta.cur - meta.min) / (meta.max - meta.min));
  const f1 = clamp01((targetVal - meta.min) / (meta.max - meta.min));
  const x0 = meta.x + meta.w * f0;
  const x1 = meta.x + meta.w * f1;
  await glideTo(page, x0, meta.y, glideMs);
  await page.mouse.down({ button: "left" });
  await page.evaluate(
    async ({ selector, startVal, targetVal, x0, x1, y, dragMs }) => {
      const el = document.querySelector(selector);
      const cur = document.getElementById("__demo-cursor");
      const smooth = (u) => u * u * (3 - 2 * u);
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const raw = Math.min(1, Math.max(0, (now - t0) / dragMs));
          const u = smooth(raw);
          const v = startVal + (targetVal - startVal) * u;
          el.value = String(v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          if (cur) {
            cur.style.left = `${x0 + (x1 - x0) * u}px`;
            cur.style.top = `${y}px`;
          }
          if (raw < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    },
    { selector, startVal: meta.cur, targetVal, x0, x1, y: meta.y, dragMs },
  );
  curX = x1;
  curY = meta.y;
  await page.mouse.move(curX, curY);
  await page.mouse.up({ button: "left" });
}

async function smoothCameraTo(page, fromTarget, fromPos, toTarget, toPos, durationMs) {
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

// ── Main Recording ──────────────────────────────────────────────────────────

await fs.mkdir(RAW_DIR, { recursive: true });
await fs.mkdir(THUMBS_DIR, { recursive: true });

const server = await startLocalServerIfNeeded();
const { browser, channel, headless } = await launchBrowser();
const errors = [];
const failedRequests = [];

console.log(
  `Recording 60s silent live demo with ${channel} (${headless ? "headless" : "headed"} GPU) at ${W}x${H}...`,
);

try {
  const ctx = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    recordVideo: { dir: RAW_DIR, size: { width: W, height: H } },
  });
  const page = await ctx.newPage();
  const video = page.video();

  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 400) failedRequests.push({ url: r.url(), status: r.status() });
  });

  await page.goto(server.url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__hangar?.getState().ready === true, {
    timeout: 45000,
  });
  await page.waitForFunction(
    () => document.getElementById("loading")?.hidden === true,
    { timeout: 15000 },
  );
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await installCursorOverlay(page);

  const canvas = page.locator("#viewport canvas").first();
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 500 && box.height > 400, "Canvas bounding box invalid");
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.52;

  // Position cursor cleanly on stage before starting the 60s timer
  curX = cx - 180;
  curY = cy;
  await page.mouse.move(curX, curY);
  await page.waitForTimeout(550);

  const t0 = Date.now();
  const logStep = (lbl) =>
    console.log(`  [${((Date.now() - t0) / 1000).toFixed(1)}s] ${lbl}`);
  const waitUntilSec = async (targetSec) => {
    const rem = targetSec * 1000 - (Date.now() - t0);
    if (rem > 15) await page.waitForTimeout(rem);
  };

  // ── 0:00 – 0:08: Orbit the Sentinel slowly ──────────────────────────────
  logStep("0:00-0:08 Orbit");
  await page.waitForTimeout(300);
  await page.mouse.down({ button: "left" });
  await glideTo(page, cx + 260, cy - 10, 4400);
  await glideTo(page, cx + 110, cy + 4, 1500);
  await page.mouse.up({ button: "left" });
  await waitUntilSec(8.0);

  // ── 0:08 – 0:20: Equip Rifle, then swap to Beam Saber (blade glow on) ───
  logStep("0:08-0:20 Rifle -> Beam Saber");
  await smoothClick(page, '[data-camera="orbit"]', 260);
  await smoothClick(page, '[data-right-hand="rifle"]', 280);
  await smoothClick(page, '[data-pose="rightArmAim"]', 300);
  await waitUntilSec(13.2);

  await smoothClick(page, '[data-right-hand="saber"]', 300);
  // Blade glow is ON by default; pulse OFF -> ON briefly so viewers notice the glow
  await page.waitForTimeout(1600);
  await smoothClick(page, "#saber-blade-toggle", 260);
  await page.waitForTimeout(650);
  await smoothClick(page, "#saber-blade-toggle", 220);
  await waitUntilSec(19.0);
  await smoothClick(page, "#reset-pose-panel", 260);
  await waitUntilSec(20.0);

  // ── 0:20 – 0:35: Right-arm IK, drag target in front of chest, 0.00 mm ───
  logStep("0:20-0:35 Right-arm IK");
  await smoothClick(page, '[data-right-hand="none"]', 260);
  await page.evaluate(() => {
    document.getElementById("ik-status")?.scrollIntoView({ block: "center" });
  });
  await smoothClick(page, "#ik-toggle", 260);
  await page.waitForTimeout(300);

  const shoulder = await page.evaluate(
    () => window.__hangar.diagnostics().jointWorldPositions.rightShoulder,
  );
  const [sx, sy, sz] = shoulder;
  const clampY = (y) => Math.min(1.44, y);

  // Smooth chest-level drag arc (~5.5 s total so segment 3 finishes cleanly by 0:35)
  await smoothDragSlider(page, "#ik-z", sz + 0.34, 180, 1300);
  await smoothDragSlider(page, "#ik-y", clampY(sy - 0.16), 160, 1300);
  await smoothDragSlider(page, "#ik-x", sx + 0.05, 160, 1500);

  const ikText = await page.locator("#ik-status").textContent();
  assert.match(ikText ?? "", /Reachable.*IK error: 0\.00 mm/);
  const statusBox = await page.evaluate(() => {
    const r = document.getElementById("ik-status")?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, w: r.width } : null;
  });
  if (statusBox) {
    await glideTo(page, statusBox.x + statusBox.w * 0.72, statusBox.y + 8, 260);
  }
  await waitUntilSec(34.0);
  await smoothClick(page, "#ik-toggle", 220);
  await waitUntilSec(35.0);

  // ── 0:35 – 0:50: Leg IK on, Squat with foot planting, low camera on feet ─
  logStep("0:35-0:50 Leg IK & Squat");
  await page.evaluate(() => {
    document.getElementById("foot-status")?.scrollIntoView({ block: "center" });
  });
  await smoothClick(page, "#foot-toggle", 240);
  await smoothCameraTo(
    page,
    [0, 0.96, 0],
    [-2.5, 1.85, 4.4],
    [0.0, 0.35, 0.06],
    [-1.48, 0.42, 1.65],
    850,
  );
  await page.evaluate(() => {
    const p = document.querySelector(".panel-content");
    if (p) p.scrollTop = 0;
  });
  await smoothClick(page, '[data-action="squat"]', 240);
  await waitUntilSec(43.0);

  await smoothDragSlider(page, "#crouch", 0.09, 200, 1200);
  await page.waitForTimeout(700);
  await smoothDragSlider(page, "#crouch", 0.0, 160, 1000);
  await smoothClick(page, "#foot-toggle", 220);
  await waitUntilSec(50.0);

  // ── 0:50 – 1:00: Deep crouch knee+waist close-up, toggle Rigid ↔ Smooth LBS ─
  logStep("0:50-1:00 Deep crouch Rigid <-> Smooth LBS");
  await smoothClick(page, '[data-pose="deepCrouchAim"]', 220);
  await smoothCameraTo(
    page,
    [0.0, 0.35, 0.06],
    [-1.48, 0.42, 1.65],
    [-0.04, 0.72, 0.04],
    [-1.18, 0.86, 1.72],
    550,
  );
  await smoothClick(page, '[data-tab="inspect"]', 220);
  await smoothClick(page, '[data-skinning="lbs"]', 200);
  await waitUntilSec(53.8);
  await smoothClick(page, '[data-skinning="rigid"]', 200);
  await waitUntilSec(55.9);
  await smoothClick(page, '[data-skinning="lbs"]', 200);
  await waitUntilSec(58.0);
  await smoothClick(page, '[data-skinning="rigid"]', 200);
  await waitUntilSec(TARGET_DUR_SEC);
  const totalElapsedSec = (Date.now() - t0) / 1000;
  logStep(`Done recording (elapsed ${totalElapsedSec.toFixed(2)}s), encoding MP4`);
  assert.ok(
    totalElapsedSec <= TARGET_DUR_SEC + 0.8,
    `Demo choreography overran 60s budget: ${totalElapsedSec.toFixed(2)}s`,
  );
  await page.waitForTimeout(250);

  assert.deepEqual(errors, [], `Console/page errors: ${errors.join(" | ")}`);
  assert.deepEqual(
    failedRequests,
    [],
    `Failed HTTP requests: ${JSON.stringify(failedRequests)}`,
  );

  await ctx.close();
  const savedWebm = await video.path();
  const rawWebm = path.join(RAW_DIR, "demo-60s.webm");
  await fs.rm(rawWebm, { force: true });
  await fs.rename(savedWebm, rawWebm);

  // Trim from the end to exact 60.00 s (guaranteed zero loading frames)
  const rawInfo = probeVideo(rawWebm);
  const startSec = Math.max(0, rawInfo.duration - TARGET_DUR_SEC - 0.18);
  runFfmpeg([
    "-ss",
    startSec.toFixed(3),
    "-i",
    rawWebm,
    "-t",
    TARGET_DUR_SEC.toFixed(3),
    "-vf",
    `scale=${W}:${H}:flags=lanczos,fps=${FPS},setsar=1`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    OUT_MP4,
  ]);

  const outInfo = probeVideo(OUT_MP4);
  const thumbSpecs = [
    ["demo60-poster.png", 0.2],
    ["demo60-01-orbit.png", 4.0],
    ["demo60-02-loadout.png", 15.2],
    ["demo60-03-arm-ik.png", 32.5],
    ["demo60-04-foot-ik.png", 43.0],
    ["demo60-05-lbs.png", 53.0],
    ["demo60-05-rigid.png", 55.2],
  ];
  for (const [name, t] of thumbSpecs) {
    runFfmpeg([
      "-ss",
      t.toFixed(2),
      "-i",
      OUT_MP4,
      "-frames:v",
      "1",
      "-q:v",
      "2",
      path.join(THUMBS_DIR, name),
    ]);
  }

  const meta = {
    generatedAt: new Date().toISOString(),
    browser: channel,
    headless,
    outputMp4: {
      path: OUT_MP4,
      width: outInfo.width,
      height: outInfo.height,
      fps: FPS,
      codec: outInfo.codec,
      pixFmt: outInfo.pixFmt,
      durationSec: Number(outInfo.duration.toFixed(2)),
      bytes: outInfo.size,
    },
    thumbs: thumbSpecs.map(([name]) => path.join(THUMBS_DIR, name)),
  };
  await fs.writeFile(OUT_META, JSON.stringify(meta, null, 2));
  console.log(JSON.stringify(meta, null, 2));
} finally {
  await browser.close();
  await server.stop();
}
