// Produce the CS184 final project video (1:45–2:00) for Gundam Hangar.
// Usage: npm run video:final
// Optional env vars:
//   HANGAR_URL=http://127.0.0.1:5174/   (skip auto-starting Vite server)
//   HANGAR_PORT=5181                    (port for auto-started Vite server)
//   HANGAR_BROWSER=auto|chrome|edge     (default: auto)
//   VIDEO_HEADLESS=1                    (fallback if no display is attached)
//
// Outputs (all under docs/results/video-raw/final/, ignored by git):
//   gundam-hangar-final.mp4   (1920x1080, 30 fps, H.264, silent stereo AAC)
//   showcase.gif              (960 px wide, 7 s seamless IK loop, <= 8 MB)
//   timeline.md               (section start/end, captions, voiceover slots)
//   thumbs/*.png              (one review thumbnail per section / sub-beat)
//   meta.json                 (probed durations, sizes, blackdetect check)
// Also updates docs/final-video-timeline.md (committed narration/timeline sheet).

import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const FINAL_DIR = path.resolve("docs/results/video-raw/final");
const CLIPS_DIR = path.join(FINAL_DIR, "clips");
const RAW_DIR = path.join(FINAL_DIR, "raw");
const THUMBS_DIR = path.join(FINAL_DIR, "thumbs");
const FINAL_MP4 = path.join(FINAL_DIR, "gundam-hangar-final.mp4");
const SHOWCASE_GIF = path.join(FINAL_DIR, "showcase.gif");
const TIMELINE_OUT = path.join(FINAL_DIR, "timeline.md");
const COMMITTED_TIMELINE = path.resolve("docs/final-video-timeline.md");
const META_OUT = path.join(FINAL_DIR, "meta.json");

const W = 1920;
const H = 1080;
const FPS = 30;
const XF = 0.4; // crossfade duration between top-level sections (s)

const DEMO_URL = "https://yufuchen0718.github.io/gundam-hangar/demo/";
const REPO_URL = "https://github.com/YufuChen0718/gundam-hangar";
const TEAM = "Yufu Chen · Zihan Wang · Junxiang You · Dongyang Dai";

// ── Server & Browser Helpers ────────────────────────────────────────────────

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

async function launchBrowser() {
  const requested = (process.env.HANGAR_BROWSER ?? "auto").toLowerCase();
  const headless = process.env.VIDEO_HEADLESS === "1";
  const channels =
    requested === "auto"
      ? ["chrome", "msedge"]
      : requested === "chrome"
        ? ["chrome"]
        : requested === "edge" || requested === "msedge"
          ? ["msedge"]
          : null;
  if (!channels) {
    throw new Error(`Unknown HANGAR_BROWSER=${requested}`);
  }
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

// ── FFmpeg / FFprobe Helpers ────────────────────────────────────────────────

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
      "stream=width,height,r_frame_rate,nb_frames:format=duration",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(out);
  const stream = parsed.streams?.[0] ?? {};
  const duration = Number(parsed.format?.duration ?? 0);
  return {
    width: Number(stream.width ?? 0),
    height: Number(stream.height ?? 0),
    rFrameRate: stream.r_frame_rate ?? "",
    duration,
  };
}

function detectBlackFrames(filePath) {
  try {
    const res = execFileSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-i",
        filePath,
        "-vf",
        "blackdetect=d=0.4:pix_th=0.05",
        "-an",
        "-f",
        "null",
        "-",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return res;
  } catch (err) {
    return String(err.stderr ?? "");
  }
}

function trimAndNormalizeClip(rawWebm, outMp4, targetDurSec, width = W, height = H) {
  const info = probeVideo(rawWebm);
  const tailPad = 0.2;
  const startSec = Math.max(0, info.duration - targetDurSec - tailPad);
  runFfmpeg([
    "-ss",
    startSec.toFixed(3),
    "-i",
    rawWebm,
    "-t",
    targetDurSec.toFixed(3),
    "-vf",
    `scale=${width}:${height}:flags=lanczos,fps=${FPS},setsar=1`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    outMp4,
  ]);
  return probeVideo(outMp4);
}

function extractThumb(videoPath, timeSec, outPng) {
  runFfmpeg([
    "-ss",
    timeSec.toFixed(3),
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    outPng,
  ]);
}

// ── Page Overlay & Cinema Framing Helpers ───────────────────────────────────

async function uiClick(page, selector) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Missing UI control: ${sel}`);
    if (el.disabled) throw new Error(`UI control is disabled: ${sel}`);
    el.click();
  }, selector);
}

async function uiCheck(page, selector, checked) {
  await page.evaluate(
    ({ sel, checked }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`Missing checkbox control: ${sel}`);
      if (el.disabled) throw new Error(`Checkbox control is disabled: ${sel}`);
      if (el.checked !== checked) {
        el.checked = checked;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    },
    { sel: selector, checked },
  );
}

async function waitForAppReady(page, url) {
  await page.goto(url, { waitUntil: "networkidle" });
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
  await page.waitForTimeout(300);
}

/**
 * Inject recording-only layout CSS (zero app code changes).
 * mode = "full": hides topbar, left loadout, right inspector, footer, stage chrome
 *                so the WebGL canvas fills 100% of the viewport.
 * mode = "inspector": keeps right inspector visible (for live IK error readout),
 *                     hides topbar, left loadout, footer, and stage chrome.
 */
async function applyCinemaLayout(page, mode = "full") {
  await page.evaluate((m) => {
    const id = "__video-cinema-css";
    let style = document.getElementById(id);
    if (!style) {
      style = document.createElement("style");
      style.id = id;
      document.head.appendChild(style);
    }
    const cols = m === "inspector" ? "minmax(0, 1fr) 338px" : "minmax(0, 1fr)";
    const hideInspector = m === "inspector" ? "" : ".inspector,";
    style.textContent = `
      html, body, #app { width: 100vw; height: 100vh; overflow: hidden; background: #171d24; }
      .topbar, .loadout-drawer, ${hideInspector} footer,
      .stage-top, .camera-tools, .stage-bottom, .timeline {
        display: none !important;
      }
      .workspace {
        display: grid !important;
        grid-template-columns: ${cols} !important;
        height: 100vh !important;
        min-height: 100vh !important;
      }
      .stage {
        position: relative !important;
        height: 100vh !important;
      }
      #viewport {
        width: 100% !important;
        height: 100% !important;
      }
    `;
    window.dispatchEvent(new Event("resize"));
  }, mode);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.waitForTimeout(180);
}

async function setCaption(page, text, badge = "") {
  await page.evaluate(
    ({ text, badge }) => {
      const capId = "__video-caption";
      let cap = document.getElementById(capId);
      if (!text) {
        if (cap) cap.remove();
      } else {
        if (!cap) {
          cap = document.createElement("div");
          cap.id = capId;
          Object.assign(cap.style, {
            position: "fixed",
            left: "40px",
            bottom: "36px",
            zIndex: "100",
            maxWidth: "1180px",
            padding: "14px 22px",
            borderRadius: "10px",
            background: "rgba(15, 20, 27, 0.86)",
            border: "1px solid rgba(255, 255, 255, 0.14)",
            borderLeft: "5px solid #e6b36a",
            boxShadow: "0 12px 32px rgba(0, 0, 0, 0.48)",
            color: "#f2f5f9",
            fontFamily:
              'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            fontSize: "26px",
            fontWeight: "600",
            letterSpacing: "0.005em",
            lineHeight: "1.3",
            pointerEvents: "none",
            backdropFilter: "blur(8px)",
          });
          document.body.appendChild(cap);
        }
        cap.textContent = text;
      }

      const badgeId = "__video-badge";
      let bEl = document.getElementById(badgeId);
      if (!badge) {
        if (bEl) bEl.remove();
      } else {
        if (!bEl) {
          bEl = document.createElement("div");
          bEl.id = badgeId;
          Object.assign(bEl.style, {
            position: "fixed",
            top: "32px",
            left: "40px",
            zIndex: "100",
            padding: "10px 18px",
            borderRadius: "8px",
            background: "rgba(15, 20, 27, 0.82)",
            border: "1px solid rgba(230, 179, 106, 0.45)",
            color: "#edf0f3",
            fontFamily:
              'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            fontSize: "20px",
            fontWeight: "600",
            letterSpacing: "0.02em",
            pointerEvents: "none",
            backdropFilter: "blur(8px)",
          });
          document.body.appendChild(bEl);
        }
        bEl.textContent = badge;
      }
    },
    { text, badge },
  );
}

async function mountLiveIkHud(page) {
  await page.evaluate(() => {
    const id = "__video-ik-hud";
    if (document.getElementById(id)) return;
    const hud = document.createElement("div");
    hud.id = id;
    Object.assign(hud.style, {
      position: "fixed",
      top: "32px",
      right: "40px",
      zIndex: "110",
      minWidth: "360px",
      padding: "14px 20px",
      borderRadius: "10px",
      background: "rgba(15, 20, 27, 0.88)",
      border: "2px solid #e6b36a",
      boxShadow: "0 12px 32px rgba(0, 0, 0, 0.48)",
      fontFamily:
        'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      pointerEvents: "none",
      backdropFilter: "blur(8px)",
    });
    const lbl = document.createElement("div");
    lbl.textContent = "RIGHT-ARM TWO-BONE IK";
    Object.assign(lbl.style, {
      fontSize: "13px",
      fontWeight: "700",
      letterSpacing: "0.1em",
      color: "#e6b36a",
      marginBottom: "6px",
    });
    const val = document.createElement("div");
    val.id = "__video-ik-hud-val";
    Object.assign(val.style, {
      fontSize: "21px",
      fontWeight: "600",
      color: "#f4f7fb",
      fontVariantNumeric: "tabular-nums",
    });
    hud.append(lbl, val);
    document.body.appendChild(hud);

    const tick = () => {
      const src = document.getElementById("ik-status");
      if (src) {
        const txt = src.textContent?.trim() || "Off";
        val.textContent = txt;
        const out = /Out of reach/i.test(txt);
        hud.style.borderColor = out ? "#ef7b5c" : "#e6b36a";
        lbl.style.color = out ? "#ef7b5c" : "#e6b36a";
      }
      if (document.getElementById(id)) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function setTopCenterPill(page, label, accent = false) {
  await page.evaluate(
    ({ label, accent }) => {
      const id = "__video-split-pill";
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement("div");
        el.id = id;
        Object.assign(el.style, {
          position: "fixed",
          top: "32px",
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: "100",
          padding: "10px 22px",
          borderRadius: "999px",
          background: "rgba(15, 20, 27, 0.86)",
          color: "#f2f5f9",
          fontFamily:
            'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          fontSize: "22px",
          fontWeight: "600",
          letterSpacing: "0.02em",
          whiteSpace: "nowrap",
          pointerEvents: "none",
          boxShadow: "0 8px 24px rgba(0, 0, 0, 0.42)",
        });
        document.body.appendChild(el);
      }
      el.style.border = accent
        ? "2px solid #e6b36a"
        : "1px solid rgba(255, 255, 255, 0.22)";
      el.textContent = label;
    },
    { label, accent },
  );
}

async function smoothOrbitArc(
  page,
  target,
  radius,
  height,
  startAzDeg,
  endAzDeg,
  durationMs,
) {
  await page.evaluate(
    async ({ target, radius, height, startAzDeg, endAzDeg, durationMs }) => {
      const smooth = (u) => u * u * (3 - 2 * u);
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const raw = Math.min(1, Math.max(0, (now - t0) / durationMs));
          const u = smooth(raw);
          const az = ((startAzDeg + (endAzDeg - startAzDeg) * u) * Math.PI) / 180;
          const x = target[0] + radius * Math.sin(az);
          const z = target[2] + radius * Math.cos(az);
          window.__hangar.commands.focusCamera(target, [x, height, z]);
          if (raw < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    },
    { target, radius, height, startAzDeg, endAzDeg, durationMs },
  );
}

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

async function animateIkSliders(page, waypoints, segmentDurationsMs) {
  await page.evaluate(
    async ({ waypoints, segmentDurationsMs }) => {
      const ix = document.getElementById("ik-x");
      const iy = document.getElementById("ik-y");
      const iz = document.getElementById("ik-z");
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

async function animateFkCrouch(page, fromKneeDeg, toKneeDeg, durationMs) {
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
      const els = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
      const setS = (id, val) => {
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
          const h = k * 0.5;
          setS("rightHip", h);
          setS("leftHip", h);
          setS("rightKnee", k);
          setS("leftKnee", k);
          setS("rightAnkle", h);
          setS("leftAnkle", h);
          if (raw < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    },
    { fromKneeDeg, toKneeDeg, durationMs },
  );
}

async function animateTorsoYaw(page, fromDeg, toDeg, durationMs) {
  await page.evaluate(
    async ({ fromDeg, toDeg, durationMs }) => {
      const el = document.getElementById("torso");
      const smooth = (u) => u * u * (3 - 2 * u);
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const raw = Math.min(1, Math.max(0, (now - t0) / durationMs));
          const u = smooth(raw);
          el.value = String(fromDeg + (toDeg - fromDeg) * u);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          if (raw < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    },
    { fromDeg, toDeg, durationMs },
  );
}

/**
 * Record one live clip in its own clean browser context, wait until the
 * mecha is 100% loaded + settled, execute setupFn, settle 450 ms, then
 * execute actionFn() and close. Returns trimmed normalized MP4 path + info.
 */
async function recordLiveClip({
  browser,
  url,
  name,
  width = W,
  height = H,
  layout = "full",
  targetDurSec,
  setupFn,
  actionFn,
  allErrors,
  allFailedRequests,
}) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    recordVideo: { dir: RAW_DIR, size: { width, height } },
  });
  const page = await ctx.newPage();
  const video = page.video();
  page.on("pageerror", (e) => allErrors.push(`${name}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") allErrors.push(`${name}: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) {
      allFailedRequests.push({ clip: name, url: r.url(), status: r.status() });
    }
  });

  await waitForAppReady(page, url);
  await applyCinemaLayout(page, layout);
  if (setupFn) await setupFn(page);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.waitForTimeout(450);

  const tStart = Date.now();
  await actionFn(page);
  const elapsedMs = Date.now() - tStart;
  const targetMs = Math.round(targetDurSec * 1000);
  if (elapsedMs < targetMs) {
    await page.waitForTimeout(targetMs - elapsedMs);
  }
  await page.waitForTimeout(220);

  await ctx.close();
  const savedWebm = await video.path();
  const rawPath = path.join(RAW_DIR, `${name}.webm`);
  await fs.rm(rawPath, { force: true });
  await fs.rename(savedWebm, rawPath);

  const outMp4 = path.join(CLIPS_DIR, `${name}.mp4`);
  const info = trimAndNormalizeClip(rawPath, outMp4, targetDurSec, width, height);
  console.log(
    `  [clip] ${name}: ${info.width}x${info.height}, ${info.duration.toFixed(2)}s (action ${(elapsedMs / 1000).toFixed(2)}s)`,
  );
  return { outMp4, rawPath, info };
}

// ── Static Card / Transparent Caption PNG Renderer ──────────────────────────

async function renderHtmlPng(browser, html, outPng, transparent = false) {
  const ctx = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
  });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.screenshot({ path: outPng, omitBackground: transparent });
  await ctx.close();
}

async function fileToDataUrl(filePath) {
  const buf = await fs.readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === ".png" ? "image/png" : "image/jpeg";
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function captionOverlayHtml(text) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
    .cap {
      position: fixed;
      left: 40px;
      bottom: 36px;
      max-width: 1180px;
      padding: 14px 22px;
      border-radius: 10px;
      background: rgba(15, 20, 27, 0.86);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-left: 5px solid #e6b36a;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.48);
      color: #f2f5f9;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 26px;
      font-weight: 600;
      letter-spacing: 0.005em;
      line-height: 1.3;
    }
  </style></head><body><div class="cap">${text}</div></body></html>`;
}

// ── Section Builders ────────────────────────────────────────────────────────

async function buildSection01Title(browser) {
  const png = path.join(RAW_DIR, "s01_title.png");
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${W}px; height: ${H}px; overflow: hidden;
      background:
        radial-gradient(circle at 50% 44%, rgba(230, 179, 106, 0.11), transparent 55%),
        linear-gradient(180deg, #11161b 0%, #171d24 60%, #10151a 100%);
      color: #edf0f3;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: grid; place-items: center;
    }
    .grid-bg {
      position: fixed; inset: 0;
      background-image:
        linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px),
        linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px);
      background-size: 64px 64px;
    }
    .card {
      position: relative; z-index: 2;
      text-align: center;
      padding: 64px 96px;
      max-width: 1460px;
    }
    .mark {
      display: inline-grid; place-items: center;
      width: 72px; height: 72px;
      margin-bottom: 30px;
      border: 2px solid #e6b36a;
      color: #e6b36a;
      font-size: 26px; font-weight: 800;
      transform: skew(-5deg);
    }
    .course {
      font-size: 20px; letter-spacing: 0.18em; text-transform: uppercase;
      color: #9aa7b6; margin-bottom: 22px; font-weight: 600;
    }
    h1 {
      font-family: Charter, "Iowan Old Style", Georgia, serif;
      font-size: 64px; font-weight: 700; line-height: 1.14;
      letter-spacing: -0.01em; color: #f6f8fa;
      margin-bottom: 28px;
      white-space: nowrap;
    }
    .rule {
      width: 160px; height: 4px; background: #e6b36a;
      margin: 0 auto 30px; border-radius: 2px;
    }
    .team {
      font-size: 30px; font-weight: 500; color: #d6dfe8;
      letter-spacing: 0.01em;
    }
    .sub {
      margin-top: 22px;
      font-size: 20px; color: #8c99a8;
    }
  </style></head><body>
    <div class="grid-bg"></div>
    <div class="card">
      <div class="mark">GH</div>
      <div class="course">UC Berkeley · CS184 Computer Graphics &amp; Imaging · Fall 2026</div>
      <h1>Gundam Hangar — CS184 Final Project</h1>
      <div class="rule"></div>
      <div class="team">${TEAM}</div>
      <div class="sub">Interactive rigid-armor rigging, socket equipment, two-bone IK, and quaternion splines in WebGL</div>
    </div>
  </body></html>`;
  await renderHtmlPng(browser, html, png);

  const outMp4 = path.join(CLIPS_DIR, "s01_title.mp4");
  const dur = 6.4;
  runFfmpeg([
    "-loop",
    "1",
    "-i",
    png,
    "-t",
    dur.toFixed(3),
    "-vf",
    `fps=${FPS},fade=t=in:st=0:d=0.35:color=#11161b,setsar=1`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    outMp4,
  ]);
  const info = probeVideo(outMp4);
  console.log(`  [clip] s01_title: ${info.width}x${info.height}, ${info.duration.toFixed(2)}s`);
  return { outMp4, info };
}

async function buildSection03BakeWipe(browser) {
  const beforeData = await fileToDataUrl(path.resolve("website/milestone-img/bake-before.jpg"));
  const afterData = await fileToDataUrl(path.resolve("website/milestone-img/bake-after.jpg"));

  const cardHtml = (imgData, tagText, tagAccent) => `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${W}px; height: ${H}px; overflow: hidden;
      background: #11161b;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .frame {
      position: fixed;
      left: 220px; top: 88px;
      width: 1480px; height: 830px;
      border-radius: 14px;
      overflow: hidden;
      border: 2px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
      background: #171d24;
    }
    .frame img {
      position: absolute;
      /* Slight zoom shifted top-left cleanly crops out the tiny bottom-right legacy camera pill */
      width: 114%; height: 114%;
      left: -2%; top: -4%;
      object-fit: cover;
    }
    .tag {
      position: absolute;
      top: 24px;
      ${tagAccent ? "right: 28px;" : "left: 28px;"}
      padding: 10px 20px;
      border-radius: 999px;
      background: rgba(15, 20, 27, 0.88);
      border: 2px solid ${tagAccent ? "#e6b36a" : "rgba(255,255,255,0.28)"};
      color: #f4f7fb;
      font-size: 21px; font-weight: 600; letter-spacing: 0.015em;
    }
    .meta {
      position: fixed;
      top: 30px; left: 220px; right: 220px;
      display: flex; justify-content: space-between; align-items: baseline;
      color: #9ba8b7; font-size: 19px; font-weight: 500;
    }
    .meta strong { color: #edf0f3; font-weight: 600; }
  </style></head><body>
    <div class="meta">
      <div><strong>Asset Pipeline</strong> · 2.0M → 30.0k triangles · Smart UV + Cycles Selected-to-Active Bake</div>
      <div>Shield emblem close-up</div>
    </div>
    <div class="frame">
      <img src="${imgData}" alt="" />
      <div class="tag">${tagText}</div>
    </div>
  </body></html>`;

  const beforePng = path.join(RAW_DIR, "s03_before.png");
  const afterPng = path.join(RAW_DIR, "s03_after.png");
  const capPng = path.join(RAW_DIR, "s03_cap.png");
  await renderHtmlPng(browser, cardHtml(beforeData, "Before bake · decimated UVs", false), beforePng);
  await renderHtmlPng(browser, cardHtml(afterData, "After bake · Cycles high-to-low", true), afterPng);
  await renderHtmlPng(
    browser,
    captionOverlayHtml("High-to-low texture bake: 30k-tri mesh keeps the high-poly detail"),
    capPng,
    true,
  );

  // Animated vertical wipe across the frame [x=220..1700] over 12.4 s:
  //   0.0–1.8s: hold Before (divider at x=1700)
  //   1.8–5.2s: wipe right→left revealing After (1700 -> 220)
  //   5.2–7.0s: hold After (x=220)
  //   7.0–9.0s: sweep back to 50% split (220 -> 960)
  //   9.0–10.4s: pause at 50/50 split on the yellow star
  //  10.4–11.8s: sweep to full After (960 -> 220) and hold until 12.4s
  const dur = 12.4;
  const xExpr =
    "if(lt(t,1.8),1700," +
    "if(lt(t,5.2),1700-1480*(t-1.8)/3.4," +
    "if(lt(t,7.0),220," +
    "if(lt(t,9.0),220+740*(t-7.0)/2.0," +
    "if(lt(t,10.4),960," +
    "if(lt(t,11.8),960-740*(t-10.4)/1.4,220))))))";

  // Build an animated white/black mask by sliding a 1920px white block across a black canvas
  // so pixels with X >= x(t) show After and X < x(t) show Before, plus a crisp 4px amber/white divider!
  const outMp4 = path.join(CLIPS_DIR, "s03_bake_wipe.mp4");
  const filterComplex = [
    `[0:v]fps=${FPS},format=rgba[bef]`,
    `[1:v]fps=${FPS},format=rgba[aft]`,
    `color=c=black:s=${W}x${H}:r=${FPS}:d=${dur}[mbg]`,
    `color=c=white:s=${W}x${H}:r=${FPS}:d=${dur}[mfg]`,
    `[mbg][mfg]overlay=x='${xExpr}':y=0:shortest=1,format=gray[mask]`,
    `[aft][mask]alphamerge[aft_masked]`,
    `[bef][aft_masked]overlay=0:0:shortest=1[wiped]`,
    `color=c=#e6b36a:s=4x830:r=${FPS}:d=${dur}[bar]`,
    `[wiped][bar]overlay=x='${xExpr}-2':y=88:shortest=1[withbar]`,
    `[2:v]fps=${FPS},format=rgba[cap]`,
    `[withbar][cap]overlay=0:0:shortest=1,format=yuv420p,setsar=1[out]`,
  ].join(";");

  runFfmpeg([
    "-loop",
    "1",
    "-t",
    dur.toFixed(3),
    "-i",
    beforePng,
    "-loop",
    "1",
    "-t",
    dur.toFixed(3),
    "-i",
    afterPng,
    "-loop",
    "1",
    "-t",
    dur.toFixed(3),
    "-i",
    capPng,
    "-filter_complex",
    filterComplex,
    "-map",
    "[out]",
    "-t",
    dur.toFixed(3),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    outMp4,
  ]);
  const info = probeVideo(outMp4);
  console.log(`  [clip] s03_bake_wipe: ${info.width}x${info.height}, ${info.duration.toFixed(2)}s`);
  return { outMp4, info };
}

async function buildSection04LbsVsRigid(browser, url, allErrors, allFailedRequests) {
  const halfW = W / 2; // 960
  const liveDur = 13.6; // 6.8 s knee + 6.8 s waist/skirt twist crouch
  const heatDur = 3.8;  // strain heatmap pair (total after 0.3 s xfade = 17.1 s <= 18 s)

  const runSide = async (mode, label, accent) =>
    recordLiveClip({
      browser,
      url,
      name: `s04_${mode}`,
      width: halfW,
      height: H,
      layout: "full",
      targetDurSec: liveDur,
      setupFn: async (page) => {
        await uiClick(page, '[data-tab="inspect"]');
        await uiClick(page, `[data-skinning="${mode}"]`);
        await uiClick(page, '[data-tab="pose"]');
        await uiClick(page, '[data-right-hand="none"]');
        await uiCheck(page, "#loadout-shield-toggle", false);
        // Tight close-up on right knee (matching browser-check rigid-compare-knee)
        await page.evaluate(() => {
          const [kx, ky, kz] =
            window.__hangar.diagnostics().jointWorldPositions.rightKnee;
          window.__hangar.commands.focusCamera(
            [kx, ky - 0.02, kz + 0.02],
            [kx - 0.56, ky + 0.07, kz + 0.54],
          );
        });
        await setTopCenterPill(page, label, accent);
      },
      actionFn: async (page) => {
        // Beat 4a (0.0–6.8 s): extreme knee crouch 0° -> 55° (hold + pulse)
        await page.waitForTimeout(350);
        await animateFkCrouch(page, 0, 55, 1900);
        await page.evaluate(() => {
          const [kx, ky, kz] =
            window.__hangar.diagnostics().jointWorldPositions.rightKnee;
          window.__hangar.commands.focusCamera(
            [kx, ky - 0.02, kz + 0.02],
            [kx - 0.56, ky + 0.07, kz + 0.54],
          );
        });
        await page.waitForTimeout(2150);
        await animateFkCrouch(page, 55, 42, 1100);
        await animateFkCrouch(page, 42, 55, 1100);
        await page.waitForTimeout(200);

        // Beat 4b (6.8–13.6 s): extreme waist twist + crouch (fullBodyTwistCrouch / maxArticulation style)
        // Hip flexion 27° lifts front skirts in Rigid mode while LBS stretches skirts & abdomen at ±40°!
        await page.evaluate(() => {
          const c = window.__hangar.commands;
          c.setPoseAngles({
            pelvis: -18,
            torso: 40,
            head: -22,
            rightShoulder: 22,
            rightElbow: 16,
            leftShoulder: 22,
            leftElbow: 16,
            rightHip: 27,
            rightKnee: 55,
            rightAnkle: 27,
            leftHip: 27,
            leftKnee: 55,
            leftAnkle: 27,
          });
          const [tx, ty, tz] =
            window.__hangar.diagnostics().jointWorldPositions.torso;
          c.focusCamera(
            [tx, ty - 0.06, tz + 0.02],
            [tx - 0.14, ty + 0.04, tz + 0.88],
          );
        });
        await page.waitForTimeout(2200);
        await animateTorsoYaw(page, 40, -40, 2200);
        await page.waitForTimeout(1400);
        await animateTorsoYaw(page, -40, 40, 1000);
      },
      allErrors,
      allFailedRequests,
    });

  const left = await runSide("lbs", "Smooth LBS", false);
  const right = await runSide("rigid", "Rigid Armor", true);

  const cap1Png = path.join(RAW_DIR, "s04_cap1.png");
  const cap2Png = path.join(RAW_DIR, "s04_cap2.png");
  await renderHtmlPng(
    browser,
    captionOverlayHtml("Linear blend skinning: armor bends like rubber"),
    cap1Png,
    true,
  );
  await renderHtmlPng(
    browser,
    captionOverlayHtml("Rigid hard-surface rig: armor stays solid, cuts at seams"),
    cap2Png,
    true,
  );

  const liveMp4 = path.join(CLIPS_DIR, "s04_live.mp4");
  const filterComplex = [
    `[0:v][1:v]hstack=inputs=2[stacked]`,
    `color=c=#e6b36a:s=3x${H}:r=${FPS}:d=${liveDur}[div]`,
    `[stacked][div]overlay=x=${halfW - 1}:y=0:shortest=1[withdiv]`,
    `[2:v]fps=${FPS},format=rgba[c1]`,
    `[3:v]fps=${FPS},format=rgba[c2]`,
    `[withdiv][c1]overlay=0:0:enable='lt(t,6.8)'[p1]`,
    `[p1][c2]overlay=0:0:enable='gte(t,6.8)',format=yuv420p,setsar=1[out]`,
  ].join(";");

  runFfmpeg([
    "-i",
    left.outMp4,
    "-i",
    right.outMp4,
    "-loop",
    "1",
    "-t",
    liveDur.toFixed(3),
    "-i",
    cap1Png,
    "-loop",
    "1",
    "-t",
    liveDur.toFixed(3),
    "-i",
    cap2Png,
    "-filter_complex",
    filterComplex,
    "-map",
    "[out]",
    "-t",
    liveDur.toFixed(3),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    liveMp4,
  ]);

  // Beat 4c (3.8 s): Still pair of existing strain heatmaps (cropped cleanly to 3D viewport only)
  const lbsHeatCrop = path.join(RAW_DIR, "s04c_lbs_crop.png");
  const rigidHeatCrop = path.join(RAW_DIR, "s04c_rigid_crop.png");
  // Source PNGs are 1520x1000; crop x=300..930 (w=630), y=195..855 (h=660) to exclude legacy UI
  runFfmpeg([
    "-i",
    path.resolve("docs/results/rigid-strain-heatmap-maxArticulation.png"),
    "-vf",
    "crop=630:660:300:195",
    lbsHeatCrop,
  ]);
  runFfmpeg([
    "-i",
    path.resolve("docs/results/rigid-strain-heatmap-rigid-maxArticulation.png"),
    "-vf",
    "crop=630:660:300:195",
    rigidHeatCrop,
  ]);
  const lbsHeatData = await fileToDataUrl(lbsHeatCrop);
  const rigidHeatData = await fileToDataUrl(rigidHeatCrop);

  const heatPng = path.join(RAW_DIR, "s04c_heatmap_pair.png");
  const heatHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${W}px; height: ${H}px; overflow: hidden;
      background: #11161b;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .top {
      position: fixed; top: 24px; left: 96px; right: 96px;
      display: flex; justify-content: space-between; align-items: center;
      color: #9ba8b7; font-size: 19px;
    }
    .top strong { color: #edf0f3; font-weight: 600; }
    .legend {
      display: flex; align-items: center; gap: 12px;
      background: rgba(20, 26, 33, 0.9);
      border: 1px solid rgba(255,255,255,0.14);
      padding: 6px 14px; border-radius: 999px;
      font-size: 16px; color: #d5dee8;
    }
    .grad {
      width: 150px; height: 12px; border-radius: 6px;
      background: linear-gradient(90deg, #3c65b8 0%, #4ec3b4 35%, #f4dc60 68%, #ef543b 100%);
    }
    .pair {
      position: fixed;
      left: 96px; top: 74px;
      width: 1728px; height: 830px;
      display: grid; grid-template-columns: 1fr 1fr; gap: 24px;
    }
    .pane {
      position: relative;
      border-radius: 14px; overflow: hidden;
      background: #171d24;
      border: 2px solid rgba(255,255,255,0.14);
      box-shadow: 0 20px 56px rgba(0,0,0,0.5);
    }
    .pane.accent { border-color: #e6b36a; }
    .pane img {
      width: 100%; height: 100%;
      object-fit: cover;
    }
    .pill {
      position: absolute; top: 22px; left: 22px;
      padding: 10px 20px; border-radius: 999px;
      background: rgba(15, 20, 27, 0.88);
      border: 1px solid rgba(255,255,255,0.25);
      color: #f4f7fb; font-size: 21px; font-weight: 600;
    }
    .pane.accent .pill { border: 2px solid #e6b36a; }
    .stat {
      position: absolute; bottom: 22px; right: 22px;
      padding: 8px 16px; border-radius: 8px;
      background: rgba(15, 20, 27, 0.88);
      border: 1px solid rgba(255,255,255,0.18);
      color: #f4f7fb; font-size: 18px; font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .cap {
      position: fixed; left: 40px; bottom: 36px;
      padding: 14px 22px; border-radius: 10px;
      background: rgba(15, 20, 27, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-left: 5px solid #e6b36a;
      color: #f2f5f9; font-size: 26px; font-weight: 600;
    }
  </style></head><body>
    <div class="top">
      <div><strong>Per-Triangle Edge-Length Strain |l' − l| / l</strong> · Max Articulation Pose</div>
      <div class="legend"><span>0%</span><span class="grad"></span><span>≥ 5% stretch</span></div>
    </div>
    <div class="pair">
      <div class="pane">
        <img src="${lbsHeatData}" alt="" />
        <div class="pill">Smooth LBS</div>
        <div class="stat">Mean 10.4% · 4,813 tris &gt; 1%</div>
      </div>
      <div class="pane accent">
        <img src="${rigidHeatData}" alt="" />
        <div class="pill">Rigid Armor</div>
        <div class="stat">Max 3.4 × 10⁻⁸ (~0%)</div>
      </div>
    </div>
    <div class="cap">Edge strain: LBS up to 10.4% vs rigid ~0</div>
  </body></html>`;
  await renderHtmlPng(browser, heatHtml, heatPng);

  const heatMp4 = path.join(CLIPS_DIR, "s04c_heatmap.mp4");
  runFfmpeg([
    "-loop",
    "1",
    "-i",
    heatPng,
    "-t",
    heatDur.toFixed(3),
    "-vf",
    `fps=${FPS},setsar=1`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    heatMp4,
  ]);

  const outMp4 = path.join(CLIPS_DIR, "s04_lbs_vs_rigid.mp4");
  runFfmpeg([
    "-i",
    liveMp4,
    "-i",
    heatMp4,
    "-filter_complex",
    `[0:v][1:v]xfade=transition=fade:duration=0.3:offset=${(liveDur - 0.3).toFixed(3)},format=yuv420p,setsar=1[out]`,
    "-map",
    "[out]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    outMp4,
  ]);
  const info = probeVideo(outMp4);
  console.log(`  [clip] s04_lbs_vs_rigid (stitched + heatmap): ${info.width}x${info.height}, ${info.duration.toFixed(2)}s`);
  return { outMp4, info };
}

async function buildSection08Plots(browser) {
  const boxData = await fileToDataUrl(path.resolve("docs/results/t11-frametime-boxplot.png"));
  const transData = await fileToDataUrl(path.resolve("docs/results/t11-transition-cut-vs-blend.png"));

  const plotCardHtml = (imgData, headerTitle, headerSub) => `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${W}px; height: ${H}px; overflow: hidden;
      background: #11161b;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .top {
      position: fixed; top: 24px; left: 120px; right: 120px;
      display: flex; justify-content: space-between; align-items: baseline;
      color: #9ba8b7; font-size: 19px;
    }
    .top strong { color: #edf0f3; font-weight: 600; }
    .card {
      position: fixed;
      left: 120px; top: 68px;
      width: 1680px; height: 836px;
      border-radius: 14px;
      background: #ffffff;
      padding: 16px 24px;
      overflow: hidden;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
      border: 2px solid rgba(255, 255, 255, 0.14);
    }
    .card img {
      width: 100%; height: 100%;
      object-fit: contain;
    }
  </style></head><body>
    <div class="top">
      <div><strong>${headerTitle}</strong></div>
      <div>${headerSub}</div>
    </div>
    <div class="card"><img src="${imgData}" alt="" /></div>
  </body></html>`;

  const p1 = path.join(RAW_DIR, "s08a_boxplot.png");
  const p2 = path.join(RAW_DIR, "s08b_transition.png");
  const cap1Png = path.join(RAW_DIR, "s08a_cap.png");
  const cap2Png = path.join(RAW_DIR, "s08b_cap.png");
  await renderHtmlPng(
    browser,
    plotCardHtml(
      boxData,
      "Performance Study · Uncapped Frame Time & CPU/GPU Breakdown",
      "Headed Chrome · Apple M4 Pro · 1600×900 · 2 × 10 s runs",
    ),
    p1,
  );
  await renderHtmlPng(
    browser,
    plotCardHtml(
      transData,
      "Transition Continuity · Cut vs. 0.3 s Smoothstep Blend",
      "idle → aim · rightShoulder angle & angular velocity",
    ),
    p2,
  );
  await renderHtmlPng(
    browser,
    captionOverlayHtml("~1 ms per frame on M4 Pro; IK adds ~0.1 ms"),
    cap1Png,
    true,
  );
  await renderHtmlPng(
    browser,
    captionOverlayHtml("Cut vs 0.3 s blend: no velocity spike (239°/s → 31°/s)"),
    cap2Png,
    true,
  );

  const subDur = 5.4;
  const frames = Math.round(subDur * FPS);
  const makeZoomClip = (inPng, capPng, outPath) => {
    // Supersample 2x before zoompan to prevent sub-pixel jitter, then overlay stationary caption
    const fc = [
      `[0:v]scale=${W * 2}:${H * 2}:flags=lanczos,` +
        `zoompan=z='1+0.045*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}[zp]`,
      `[1:v]fps=${FPS},format=rgba[cap]`,
      `[zp][cap]overlay=0:0:shortest=1,format=yuv420p,setsar=1[out]`,
    ].join(";");
    runFfmpeg([
      "-i",
      inPng,
      "-loop",
      "1",
      "-t",
      subDur.toFixed(3),
      "-i",
      capPng,
      "-filter_complex",
      fc,
      "-map",
      "[out]",
      "-t",
      subDur.toFixed(3),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "17",
      "-pix_fmt",
      "yuv420p",
      "-video_track_timescale",
      "30000",
      "-an",
      outPath,
    ]);
  };

  const c1 = path.join(CLIPS_DIR, "s08a_boxplot.mp4");
  const c2 = path.join(CLIPS_DIR, "s08b_transition.mp4");
  makeZoomClip(p1, cap1Png, c1);
  makeZoomClip(p2, cap2Png, c2);

  const outMp4 = path.join(CLIPS_DIR, "s08_plots.mp4");
  runFfmpeg([
    "-i",
    c1,
    "-i",
    c2,
    "-filter_complex",
    `[0:v][1:v]xfade=transition=fade:duration=${XF}:offset=${(subDur - XF).toFixed(3)},format=yuv420p,setsar=1[out]`,
    "-map",
    "[out]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    outMp4,
  ]);
  const info = probeVideo(outMp4);
  console.log(`  [clip] s08_plots: ${info.width}x${info.height}, ${info.duration.toFixed(2)}s`);
  return { outMp4, info };
}

async function buildSection09HeroAndEnd(browser, url, allErrors, allFailedRequests) {
  const heroDur = 3.8;
  const endDur = 3.8;

  const hero = await recordLiveClip({
    browser,
    url,
    name: "s09a_hero",
    layout: "full",
    targetDurSec: heroDur,
    setupFn: async (page) => {
      await uiClick(page, '[data-right-hand="rifle"]');
      await uiCheck(page, "#loadout-shield-toggle", true);
      await uiClick(page, '[data-pose="rightArmAim"]');
      await page.evaluate(() => {
        window.__hangar.commands.focusCamera([0, 1.0, 0], [-2.35, 1.65, 4.15]);
      });
      await setCaption(page, "Try the live demo in your browser");
    },
    actionFn: async (page) => {
      await smoothCameraTo(
        page,
        [0, 1.0, 0],
        [-2.35, 1.65, 4.15],
        [0, 1.02, 0.04],
        [-1.82, 1.48, 3.35],
        3400,
      );
    },
    allErrors,
    allFailedRequests,
  });

  const endPng = path.join(RAW_DIR, "s09b_end.png");
  const endHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${W}px; height: ${H}px; overflow: hidden;
      background:
        radial-gradient(circle at 50% 42%, rgba(230, 179, 106, 0.10), transparent 55%),
        linear-gradient(180deg, #11161b 0%, #171d24 60%, #10151a 100%);
      color: #edf0f3;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: grid; place-items: center;
    }
    .grid-bg {
      position: fixed; inset: 0;
      background-image:
        linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px),
        linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px);
      background-size: 64px 64px;
    }
    .card {
      position: relative; z-index: 2;
      text-align: center;
      padding: 64px 96px;
      max-width: 1460px;
    }
    h1 {
      font-family: Charter, "Iowan Old Style", Georgia, serif;
      font-size: 68px; font-weight: 700; color: #f6f8fa;
      margin-bottom: 18px;
    }
    .rule {
      width: 140px; height: 4px; background: #e6b36a;
      margin: 0 auto 38px; border-radius: 2px;
    }
    .links {
      display: grid; gap: 22px;
      margin: 0 auto 42px;
      text-align: left;
      background: rgba(15, 20, 27, 0.72);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 14px;
      padding: 32px 46px;
    }
    .row {
      display: flex; align-items: baseline; gap: 24px;
      font-size: 27px;
    }
    .lbl {
      min-width: 155px;
      color: #e6b36a;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      font-size: 20px;
    }
    .url {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: #f0f4f8;
      font-size: 26px;
    }
    .team { font-size: 25px; color: #c7d2de; }
    .course { margin-top: 12px; font-size: 19px; color: #8c99a8; }
  </style></head><body>
    <div class="grid-bg"></div>
    <div class="card">
      <h1>Gundam Hangar</h1>
      <div class="rule"></div>
      <div class="links">
        <div class="row"><span class="lbl">Live Demo</span><span class="url">${DEMO_URL}</span></div>
        <div class="row"><span class="lbl">Source Repo</span><span class="url">${REPO_URL}</span></div>
      </div>
      <div class="team">${TEAM}</div>
      <div class="course">UC Berkeley · CS184 Computer Graphics &amp; Imaging · Fall 2026</div>
    </div>
  </body></html>`;
  await renderHtmlPng(browser, endHtml, endPng);

  const endMp4 = path.join(CLIPS_DIR, "s09b_end.mp4");
  runFfmpeg([
    "-loop",
    "1",
    "-i",
    endPng,
    "-t",
    endDur.toFixed(3),
    "-vf",
    `fps=${FPS},setsar=1`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    endMp4,
  ]);

  const outMp4 = path.join(CLIPS_DIR, "s09_hero_end.mp4");
  runFfmpeg([
    "-i",
    hero.outMp4,
    "-i",
    endMp4,
    "-filter_complex",
    `[0:v][1:v]xfade=transition=fade:duration=${XF}:offset=${(heroDur - XF).toFixed(3)},format=yuv420p,setsar=1[out]`,
    "-map",
    "[out]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    outMp4,
  ]);
  const info = probeVideo(outMp4);
  console.log(`  [clip] s09_hero_end: ${info.width}x${info.height}, ${info.duration.toFixed(2)}s`);
  return { outMp4, info };
}

function buildShowcaseGif(srcMp4, outGif) {
  const palette = path.join(RAW_DIR, "showcase_palette.png");
  for (const fps of [20, 16, 14]) {
    runFfmpeg([
      "-i",
      srcMp4,
      "-vf",
      `fps=${fps},scale=960:-1:flags=lanczos,palettegen=stats_mode=diff`,
      palette,
    ]);
    runFfmpeg([
      "-i",
      srcMp4,
      "-i",
      palette,
      "-lavfi",
      `fps=${fps},scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3`,
      outGif,
    ]);
    const size = execFileSync("stat", ["-f%z", outGif], { encoding: "utf8" }).trim();
    const bytes = Number(size);
    if (bytes <= 8 * 1024 * 1024) {
      return { bytes, fps };
    }
  }
  const bytes = Number(execFileSync("stat", ["-f%z", outGif], { encoding: "utf8" }).trim());
  return { bytes, fps: 14 };
}

function fmtTime(sec) {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${mins}:${rem.toFixed(1).padStart(4, "0")}`;
}

// ── Main Orchestrator ───────────────────────────────────────────────────────

await fs.mkdir(CLIPS_DIR, { recursive: true });
await fs.mkdir(RAW_DIR, { recursive: true });
await fs.mkdir(THUMBS_DIR, { recursive: true });

const server = await startLocalServerIfNeeded();
const { browser, channel, headless } = await launchBrowser();
const allErrors = [];
const allFailedRequests = [];

console.log(
  `Recording final video with ${channel} (${headless ? "headless" : "headed"} GPU) at ${W}x${H}...`,
);

try {
  // 1. Title card (6.4 s)
  const s01 = await buildSection01Title(browser);

  // 2. Live: Sentinel slow 180° orbit in bind pose (10.4 s)
  const s02 = await recordLiveClip({
    browser,
    url: server.url,
    name: "s02_orbit",
    layout: "full",
    targetDurSec: 10.4,
    setupFn: async (page) => {
      await page.evaluate(() => {
        const az = (-80 * Math.PI) / 180;
        window.__hangar.commands.focusCamera(
          [0, 0.96, 0],
          [4.25 * Math.sin(az), 1.55, 4.25 * Math.cos(az)],
        );
      });
      await setCaption(
        page,
        "A posable, equippable mecha running in the browser (Three.js)",
      );
    },
    actionFn: async (page) => {
      await page.waitForTimeout(450);
      await smoothOrbitArc(page, [0, 0.96, 0], 4.25, 1.55, -80, 100, 9300);
      await page.waitForTimeout(450);
    },
    allErrors,
    allFailedRequests,
  });

  // 3. Stills: High-to-low bake wipe (12.4 s)
  const s03 = await buildSection03BakeWipe(browser);

  // 4. Live side-by-side: Smooth LBS vs Rigid (knee + waist, 16.4 s)
  const s04 = await buildSection04LbsVsRigid(
    browser,
    server.url,
    allErrors,
    allFailedRequests,
  );

  // 5. Live: Equipment sockets (Beam Saber -> Rifle -> Shield toggle, 10.4 s)
  const s05 = await recordLiveClip({
    browser,
    url: server.url,
    name: "s05_equipment",
    layout: "full",
    targetDurSec: 10.4,
    setupFn: async (page) => {
      await uiClick(page, '[data-pose="dualArmReady"]');
      await uiClick(page, '[data-right-hand="saber"]');
      await uiCheck(page, "#loadout-shield-toggle", true);
      await page.evaluate(() => {
        window.__hangar.commands.focusCamera([0.0, 1.18, 0.05], [-2.15, 1.60, 4.05]);
      });
      await setCaption(
        page,
        "Socket chain: M_world = M_joint · M_socket · M_offset",
        "rightHandSocket · Beam Saber",
      );
    },
    actionFn: async (page) => {
      await smoothCameraTo(
        page,
        [0.0, 1.18, 0.05],
        [-2.15, 1.60, 4.05],
        [0.0, 1.14, 0.05],
        [-1.55, 1.52, 3.85],
        3300,
      );
      await uiClick(page, '[data-right-hand="rifle"]');
      await setCaption(
        page,
        "Socket chain: M_world = M_joint · M_socket · M_offset",
        "rightHandSocket · Beam Rifle",
      );
      await smoothCameraTo(
        page,
        [0.0, 1.14, 0.05],
        [-1.55, 1.52, 3.85],
        [0.0, 1.10, 0.05],
        [-0.45, 1.46, 3.75],
        3300,
      );
      await uiCheck(page, "#loadout-shield-toggle", false);
      await setCaption(
        page,
        "Socket chain: M_world = M_joint · M_socket · M_offset",
        "leftForearmSocket · Shield OFF",
      );
      await page.waitForTimeout(1500);
      await uiCheck(page, "#loadout-shield-toggle", true);
      await setCaption(
        page,
        "Socket chain: M_world = M_joint · M_socket · M_offset",
        "leftForearmSocket · Shield ON",
      );
      await smoothCameraTo(
        page,
        [0.0, 1.10, 0.05],
        [-0.45, 1.46, 3.75],
        [0.0, 1.10, 0.05],
        [0.72, 1.46, 3.65],
        2000,
      );
    },
    allErrors,
    allFailedRequests,
  });

  // 6. Live IK (29.1 s = Arm IK reachable+unreachable 16.6 s + Foot FK vs IK 12.8 s)
  const s06a = await recordLiveClip({
    browser,
    url: server.url,
    name: "s06a_arm_ik",
    layout: "full",
    targetDurSec: 16.6,
    setupFn: async (page) => {
      await uiClick(page, '[data-right-hand="none"]');
      await page.evaluate(() => {
        window.__hangar.commands.focusCamera([0, 1.02, 0.04], [-2.05, 1.56, 3.75]);
      });
      await uiCheck(page, "#ik-toggle", true);
      await mountLiveIkHud(page);
      await setCaption(
        page,
        "Two-bone analytic IK (law of cosines + pole vector)",
      );
    },
    actionFn: async (page) => {
      const geom = await page.evaluate(() => {
        const h = window.__hangar;
        return {
          shoulder: h.diagnostics().jointWorldPositions.rightShoulder,
          start: h.getState().ikTarget,
        };
      });
      const [sx, sy, sz] = geom.shoulder;
      const clampY = (y) => Math.min(1.48, y);
      const arc = [
        geom.start,
        [sx - 0.15, clampY(sy - 0.30), sz + 0.26],
        [sx - 0.10, clampY(sy - 0.14), sz + 0.38],
        [sx + 0.05, clampY(sy - 0.18), sz + 0.38],
        [sx - 0.03, clampY(sy - 0.22), sz + 0.36],
      ];
      await page.waitForTimeout(500);
      await animateIkSliders(page, arc, [2100, 2300, 2300, 2100]);
      const reachText = await page.locator("#ik-status").textContent();
      assert.match(reachText ?? "", /Reachable.*IK error: 0\.00 mm/);
      await page.waitForTimeout(1100);

      // Unreachable extension (past 0.54 m max reach)
      await setCaption(
        page,
        "Out-of-reach target: arm extends cleanly, no elbow flip",
      );
      const farTarget = [sx - 0.05, clampY(sy - 0.16), sz + 0.90];
      await animateIkSliders(page, [arc[arc.length - 1], farTarget], [2800]);
      const farText = await page.locator("#ik-status").textContent();
      assert.match(farText ?? "", /Out of reach/);
      await page.waitForTimeout(2100);
      await uiClick(page, "#ik-reset");
      await page.waitForTimeout(700);
    },
    allErrors,
    allFailedRequests,
  });

  const s06b = await recordLiveClip({
    browser,
    url: server.url,
    name: "s06b_foot_ik",
    layout: "full",
    targetDurSec: 12.8,
    setupFn: async (page) => {
      await uiClick(page, '[data-right-hand="none"]');
      await page.evaluate(() => {
        window.__hangar.commands.focusCamera([0.0, 0.34, 0.06], [-1.42, 0.38, 1.52]);
      });
      await setCaption(page, "FK crouch: feet slide ~93 mm", "Foot planting OFF");
    },
    actionFn: async (page) => {
      await page.waitForTimeout(600);
      await animateFkCrouch(page, 0, 54, 2100);
      await page.waitForTimeout(1100);
      await animateFkCrouch(page, 54, 0, 1800);
      await page.waitForTimeout(600);

      // Turn Foot planting ON and run Squat
      await uiCheck(page, "#foot-toggle", true);
      await setCaption(
        page,
        "Foot planting IK: feet stay planted (0 mm)",
        "Foot planting ON (Leg IK)",
      );
      await page.waitForTimeout(700);
      await uiClick(page, '[data-action="squat"]');
      await page.waitForTimeout(4800);
    },
    allErrors,
    allFailedRequests,
  });

  // Concatenate s06a + s06b with a short 0.3 s crossfade into s06_ik.mp4
  const s06Out = path.join(CLIPS_DIR, "s06_ik.mp4");
  runFfmpeg([
    "-i",
    s06a.outMp4,
    "-i",
    s06b.outMp4,
    "-filter_complex",
    `[0:v][1:v]xfade=transition=fade:duration=0.3:offset=${(s06a.info.duration - 0.3).toFixed(3)},format=yuv420p,setsar=1[out]`,
    "-map",
    "[out]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "30000",
    "-an",
    s06Out,
  ]);
  const s06 = { outMp4: s06Out, info: probeVideo(s06Out) };
  console.log(`  [clip] s06_ik (combined): ${s06.info.width}x${s06.info.height}, ${s06.info.duration.toFixed(2)}s`);

  // 7. Live: Swing Slerp vs Squad spline + Cut vs Blend idle->aim (12.4 s)
  const s07 = await recordLiveClip({
    browser,
    url: server.url,
    name: "s07_spline_blend",
    layout: "full",
    targetDurSec: 12.4,
    setupFn: async (page) => {
      await page.evaluate(() => {
        window.__hangar.commands.focusCamera([0, 0.98, 0], [-2.15, 1.65, 3.85]);
      });
      await uiClick(page, '[data-interpolation="slerp"]');
      await uiClick(page, '[data-transition="blend"]');
      await setCaption(
        page,
        "Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s",
        "Swing · Slerp (baseline)",
      );
    },
    actionFn: async (page) => {
      await page.waitForTimeout(300);
      await uiClick(page, '[data-action="swing"]');
      await page.waitForTimeout(2900);

      await uiClick(page, "#reset-pose-panel");
      await uiClick(page, '[data-interpolation="spline"]');
      await setCaption(
        page,
        "Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s",
        "Swing · Squad spline",
      );
      await page.waitForTimeout(250);
      await uiClick(page, '[data-action="swing"]');
      await page.waitForTimeout(2950);

      // Cut idle -> aim
      await uiClick(page, '[data-transition="cut"]');
      await uiClick(page, '[data-action="idle"]');
      await setCaption(
        page,
        "Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s",
        "idle → aim · Cut (instant)",
      );
      await page.waitForTimeout(950);
      await uiClick(page, '[data-action="aim"]');
      await page.waitForTimeout(1900);

      // Blend (0.3 s) idle -> aim
      await uiClick(page, '[data-transition="blend"]');
      await uiClick(page, '[data-action="idle"]');
      await setCaption(
        page,
        "Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s",
        "idle → aim · Blend (0.3 s)",
      );
      await page.waitForTimeout(950);
      await uiClick(page, '[data-action="aim"]');
      await page.waitForTimeout(2000);
    },
    allErrors,
    allFailedRequests,
  });

  // 8. Stills: T11 plots with Ken-Burns slow zoom (10.4 s)
  const s08 = await buildSection08Plots(browser);

  // 9. Live Hero shot (Rifle + R-arm aim) + End card (7.2 s)
  const s09 = await buildSection09HeroAndEnd(
    browser,
    server.url,
    allErrors,
    allFailedRequests,
  );

  // Dedicated 7.0 s seamless closed-loop Arm IK clip (no captions) for showcase.gif
  const showcaseClip = await recordLiveClip({
    browser,
    url: server.url,
    name: "showcase_ik_loop",
    layout: "full",
    targetDurSec: 7.0,
    setupFn: async (page) => {
      await uiClick(page, '[data-right-hand="none"]');
      await page.evaluate(() => {
        window.__hangar.commands.focusCamera([0, 1.04, 0.04], [-1.95, 1.52, 3.55]);
      });
      await uiCheck(page, "#ik-toggle", true);
      await page.waitForTimeout(350);
      // Pre-position smoothly to start of closed loop
      const s = await page.evaluate(
        () => window.__hangar.diagnostics().jointWorldPositions.rightShoulder,
      );
      const startPt = [s[0] - 0.12, Math.min(1.46, s[1] - 0.24), s[2] + 0.30];
      await page.evaluate((pt) => {
        const set = (id, v) => {
          const el = document.getElementById(id);
          el.value = String(v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        set("ik-x", pt[0]);
        set("ik-y", pt[1]);
        set("ik-z", pt[2]);
      }, startPt);
    },
    actionFn: async (page) => {
      const s = await page.evaluate(
        () => window.__hangar.diagnostics().jointWorldPositions.rightShoulder,
      );
      const clampY = (y) => Math.min(1.46, y);
      const p0 = [s[0] - 0.12, clampY(s[1] - 0.24), s[2] + 0.30];
      const p1 = [s[0] - 0.14, clampY(s[1] - 0.12), s[2] + 0.38];
      const p2 = [s[0] + 0.06, clampY(s[1] - 0.14), s[2] + 0.38];
      const p3 = [s[0] + 0.04, clampY(s[1] - 0.28), s[2] + 0.32];
      await animateIkSliders(page, [p0, p1, p2, p3, p0], [1750, 1750, 1750, 1750]);
    },
    allErrors,
    allFailedRequests,
  });

  assert.deepEqual(allErrors, [], `Console/page errors: ${allErrors.join(" | ")}`);
  assert.deepEqual(
    allFailedRequests,
    [],
    `Failed HTTP requests: ${JSON.stringify(allFailedRequests)}`,
  );

  // ── Stitch all 9 sections with 0.4 s crossfades + silent stereo audio ─────
  const sections = [
    { id: "01", name: "Title card", clip: s01, caption: "Gundam Hangar — CS184 Final Project", visual: "Dark hangar title card with course & team names" },
    { id: "02", name: "Sentinel bind-pose orbit", clip: s02, caption: "A posable, equippable mecha running in the browser (Three.js)", visual: "Live 180° orbit around Sentinel in bind pose" },
    { id: "03", name: "High-to-low texture bake", clip: s03, caption: "High-to-low texture bake: 30k-tri mesh keeps the high-poly detail", visual: "Animated before/after wipe on the shield star emblem" },
    { id: "04", name: "Smooth LBS vs. Rigid armor", clip: s04, caption: "Linear blend skinning: armor bends like rubber → Rigid hard-surface rig: armor stays solid, cuts at seams → Edge strain: LBS up to 10.4% vs rigid ~0", visual: "Live tight side-by-side knee bend (55°), waist/skirt twist crouch (±40°), and maxArticulation strain heatmap pair" },
    { id: "05", name: "Socket equipment chain", clip: s05, caption: "Socket chain: M_world = M_joint · M_socket · M_offset", visual: "Live swap Beam Saber → Rifle → Shield OFF/ON" },
    { id: "06", name: "Two-bone analytic IK & foot planting", clip: s06, caption: "Two-bone analytic IK (law of cosines + pole vector) · Out-of-reach extension · FK crouch: feet slide ~93 mm · Foot planting IK: feet stay planted (0 mm)", visual: "Full-screen Arm IK with live 0.00 mm HUD readout, unreachable clamp, then low-camera FK foot slide vs. planted Squat" },
    { id: "07", name: "Squad spline & Blend vs. Cut", clip: s07, caption: "Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s", visual: "Live Swing (Slerp vs. Squad spline) + idle→aim (Cut vs. 0.3 s Blend)" },
    { id: "08", name: "Evaluation plots (T11)", clip: s08, caption: "~1 ms per frame on M4 Pro; IK adds ~0.1 ms · Cut vs 0.3 s blend: no velocity spike (239°/s → 31°/s)", visual: "Ken-Burns zoom on uncapped frame-time/CPU/GPU plot and Cut-vs-Blend curve" },
    { id: "09", name: "Hero shot & end card", clip: s09, caption: "Try the live demo in your browser + demo/repo URLs", visual: "Live Rifle + R-arm aim hero push-in → dark end card with links" },
  ];

  const inputArgs = [];
  for (const s of sections) {
    inputArgs.push("-i", s.clip.outMp4);
  }
  // Silent stereo 48 kHz audio track so voiceover can be dropped in cleanly
  inputArgs.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");

  const fcParts = [];
  let runningEnd = sections[0].clip.info.duration;
  const timelineRows = [
    {
      ...sections[0],
      startSec: 0,
      endSec: runningEnd - XF * 0.5,
    },
  ];

  let prevLabel = "[0:v]";
  for (let i = 1; i < sections.length; i++) {
    const offset = runningEnd - XF;
    const outLabel = i === sections.length - 1 ? "[vout]" : `[vx${i}]`;
    fcParts.push(
      `${prevLabel}[${i}:v]xfade=transition=fade:duration=${XF.toFixed(2)}:offset=${offset.toFixed(3)}${outLabel}`,
    );
    const startSec = offset + XF * 0.5;
    runningEnd = offset + sections[i].clip.info.duration;
    const endSec = i === sections.length - 1 ? runningEnd : runningEnd - XF * 0.5;
    timelineRows.push({
      ...sections[i],
      startSec,
      endSec,
    });
    prevLabel = outLabel;
  }

  console.log("Stitching final MP4 with ffmpeg...");
  runFfmpeg([
    ...inputArgs,
    "-filter_complex",
    fcParts.join(";"),
    "-map",
    "[vout]",
    "-map",
    `${sections.length}:a`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    "-movflags",
    "+faststart",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-shortest",
    FINAL_MP4,
  ]);

  const finalInfo = probeVideo(FINAL_MP4);
  const finalBytes = (await fs.stat(FINAL_MP4)).size;

  // Build showcase.gif (<= 8 MB, 960 px wide)
  console.log("Encoding showcase.gif (palettegen/paletteuse)...");
  const gifResult = buildShowcaseGif(showcaseClip.outMp4, SHOWCASE_GIF);

  // Extract review thumbnails (1 per section + key sub-beats) and 4x4 contact sheet
  console.log("Extracting review thumbnails and contact sheet...");
  const thumbSpecs = [
    ["01_title.png", s01.outMp4, 2.5],
    ["02_orbit.png", s02.outMp4, 5.2],
    ["03_bake_wipe.png", s03.outMp4, 9.6],
    ["04a_lbs_vs_rigid_knee.png", s04.outMp4, 3.2],
    ["04b_lbs_vs_rigid_waist.png", s04.outMp4, 8.2],
    ["04c_strain_heatmap.png", s04.outMp4, 15.2],
    ["05_equipment.png", s05.outMp4, 2.0],
    ["06a_arm_ik.png", s06a.outMp4, 7.0],
    ["06b_arm_ik_unreachable.png", s06a.outMp4, 14.2],
    ["06c_foot_fk_slide.png", s06b.outMp4, 3.1],
    ["06d_foot_ik_planted.png", s06b.outMp4, 9.5],
    ["07_spline_blend.png", s07.outMp4, 4.6],
    ["08a_perf_boxplot.png", s08.outMp4, 2.5],
    ["08b_transition_plot.png", s08.outMp4, 8.0],
    ["09a_hero_aim.png", s09.outMp4, 2.0],
    ["09b_end_card.png", s09.outMp4, 5.6],
  ];
  const thumbPaths = [];
  for (const [fname, vid, t] of thumbSpecs) {
    const out = path.join(THUMBS_DIR, fname);
    extractThumb(vid, t, out);
    thumbPaths.push(out);
  }
  const contactSheetPath = path.join(THUMBS_DIR, "contact-sheet.png");
  const csInputs = thumbPaths.flatMap((p) => ["-i", p]);
  const csScale = thumbPaths
    .map((_, i) => `[${i}:v]scale=480:270:flags=lanczos[t${i}]`)
    .join(";");
  const csStack =
    thumbPaths.map((_, i) => `[t${i}]`).join("") +
    `xstack=inputs=${thumbPaths.length}:layout=` +
    thumbPaths
      .map((_, i) => `${(i % 4) * 480}_${Math.floor(i / 4) * 270}`)
      .join("|") +
    "[grid]";
  runFfmpeg([
    ...csInputs,
    "-filter_complex",
    `${csScale};${csStack}`,
    "-map",
    "[grid]",
    "-frames:v",
    "1",
    contactSheetPath,
  ]);

  // Black frame check
  const blackLog = detectBlackFrames(FINAL_MP4);
  const blackMatches = [...blackLog.matchAll(/black_duration:([0-9.]+)/g)].map((m) =>
    Number(m[1]),
  );

  // Generate timeline.md (both in final/ and docs/final-video-timeline.md)
  const timelineMd = [
    "# Gundam Hangar — CS184 Final Project Video Timeline & Voiceover Guide",
    "",
    `- **Output:** \`docs/results/video-raw/final/gundam-hangar-final.mp4\` (${finalInfo.width}×${finalInfo.height}, ${FPS} fps, **${fmtTime(finalInfo.duration)}** / ${finalInfo.duration.toFixed(1)} s, ${(finalBytes / (1024 * 1024)).toFixed(2)} MB, silent stereo AAC track ready for narration)`,
    `- **Showcase GIF:** \`docs/results/video-raw/final/showcase.gif\` (960 px wide, 7.0 s closed-loop Arm IK, ${(gifResult.bytes / (1024 * 1024)).toFixed(2)} MB @ ${gifResult.fps} fps)`,
    `- **Reproduce:** \`npm run video:final\``,
    "",
    "| # | Time | Dur (s) | Section | On-Screen Caption | Voiceover Slot (~150 wpm) |",
    "| ---: | --- | ---: | --- | --- | --- |",
    ...timelineRows.map((r) => {
      const dur = r.endSec - r.startSec;
      const words = Math.round((dur / 60) * 150);
      return `| ${r.id} | \`${fmtTime(r.startSec)} – ${fmtTime(r.endSec)}\` | ${dur.toFixed(1)} | **${r.name}** | ${r.caption} | ~${words} words (${r.visual}) |`;
    }),
    "",
    "## Voiceover Tips (~150 wpm, ~275–285 words total)",
    "- Leave ~0.4 s of breathing room around each crossfade.",
    "- Audio track is already silent 48 kHz stereo AAC, so drop narration directly onto Track 2 in iMovie, Premiere, or DaVinci Resolve, or mux via:",
    "  `ffmpeg -i gundam-hangar-final.mp4 -i voiceover.m4a -c:v copy -map 0:v:0 -map 1:a:0 -shortest gundam-hangar-narrated.mp4`",
    "",
  ].join("\n");

  await fs.writeFile(TIMELINE_OUT, timelineMd);
  await fs.writeFile(COMMITTED_TIMELINE, timelineMd);

  const meta = {
    generatedAt: new Date().toISOString(),
    browser: channel,
    headless,
    finalMp4: {
      path: FINAL_MP4,
      width: finalInfo.width,
      height: finalInfo.height,
      fps: FPS,
      durationSec: Number(finalInfo.duration.toFixed(2)),
      bytes: finalBytes,
      blackSegmentsOver04s: blackMatches,
    },
    showcaseGif: {
      path: SHOWCASE_GIF,
      width: 960,
      fps: gifResult.fps,
      bytes: gifResult.bytes,
    },
    sections: timelineRows.map((r) => ({
      id: r.id,
      name: r.name,
      startSec: Number(r.startSec.toFixed(2)),
      endSec: Number(r.endSec.toFixed(2)),
      clipDurSec: Number(r.clip.info.duration.toFixed(2)),
    })),
    thumbs: thumbSpecs.map(([fname]) => path.join(THUMBS_DIR, fname)),
  };
  await fs.writeFile(META_OUT, JSON.stringify(meta, null, 2));
  console.log(JSON.stringify(meta, null, 2));
} finally {
  await browser.close();
  await server.stop();
}
