// Add cleaned & normalized voiceover clips to the CS184 final project video.
// Usage: npm run video:vo
//
// Inputs (under docs/results/video-raw/final/, gitignored):
//   vo/vo-01-*.m4a .. vo/vo-09-*.m4a   (non-matching files are ignored)
//   vo/script.md                       (final narration text for captions.srt)
//   clips/*.mp4 & raw/*.png            (produced by npm run video:final)
//
// Outputs (under docs/results/video-raw/final/, gitignored):
//   gundam-hangar-final-vo.mp4         (1920x1080, 30 fps H.264 + AAC 192k 48kHz stereo)
//   captions.srt                       (SRT subtitles timed to each VO segment)
//   timeline.md                        (updated with actual voiceover-synced times)
//   vo-meta.json                       (per-clip loudness, peak, sync & verification report)
// Also updates docs/final-video-timeline.md (small committed timeline sheet).

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const FINAL_DIR = path.resolve("docs/results/video-raw/final");
const VO_DIR = path.join(FINAL_DIR, "vo");
const CLIPS_DIR = path.join(FINAL_DIR, "clips");
const RAW_DIR = path.join(FINAL_DIR, "raw");
const WORK_DIR = path.join(FINAL_DIR, "vo-work");

const OUT_MP4 = path.join(FINAL_DIR, "gundam-hangar-final-vo.mp4");
const OUT_SRT = path.join(FINAL_DIR, "captions.srt");
const OUT_TIMELINE = path.join(FINAL_DIR, "timeline.md");
const COMMITTED_TIMELINE = path.resolve("docs/final-video-timeline.md");
const OUT_META = path.join(FINAL_DIR, "vo-meta.json");

const W = 1920;
const H = 1080;
const FPS = 30;
const SR = 48000;
const XF = 0.35; // crossfade duration between top-level sections (s)
const LEAD_SEC = 0.3; // place each voiceover at sectionStart + 0.3 s
const MIN_TAIL_BEFORE_XF = 0.3; // voice ends >= 0.3 s before next crossfade starts

const SECTION_META = [
  {
    id: "01",
    name: "Title card",
    caption: "Gundam Hangar — CS184 Final Project",
    visual: "Dark hangar title card with course & team names",
  },
  {
    id: "02",
    name: "Sentinel bind-pose orbit",
    caption: "A posable, equippable mecha running in the browser (Three.js)",
    visual: "Live 180° orbit around Sentinel in bind pose",
  },
  {
    id: "03",
    name: "High-to-low texture bake",
    caption: "High-to-low texture bake: 30k-tri mesh keeps the high-poly detail",
    visual: "Animated before/after wipe on the shield star emblem",
  },
  {
    id: "04",
    name: "Smooth LBS vs. Rigid armor",
    caption:
      "Linear blend skinning: armor bends like rubber → Rigid hard-surface rig: armor stays solid, cuts at seams → Edge strain: LBS up to 10.4% vs rigid ~0",
    visual:
      "Live tight side-by-side knee bend (55°), waist/skirt twist crouch (±40°), and maxArticulation strain heatmap pair",
  },
  {
    id: "05",
    name: "Socket equipment chain",
    caption: "Socket chain: M_world = M_joint · M_socket · M_offset",
    visual: "Live swap Beam Saber → Rifle → Shield OFF/ON",
  },
  {
    id: "06",
    name: "Two-bone analytic IK & foot planting",
    caption:
      "Two-bone analytic IK (law of cosines + pole vector) · Out-of-reach extension · FK crouch: feet slide ~93 mm · Foot planting IK: feet stay planted (0 mm)",
    visual:
      "Full-screen Arm IK with live 0.00 mm HUD readout, unreachable clamp, then low-camera FK foot slide vs. planted Squat",
  },
  {
    id: "07",
    name: "Squad spline & Blend vs. Cut",
    caption: "Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s",
    visual: "Live Swing (Slerp vs. Squad spline) + idle→aim (Cut vs. 0.3 s Blend)",
  },
  {
    id: "08",
    name: "Evaluation plots (T11)",
    caption:
      "~1 ms per frame on M4 Pro; IK adds ~0.1 ms · Cut vs 0.3 s blend: no velocity spike (239°/s → 31°/s)",
    visual: "Ken-Burns zoom on uncapped frame-time/CPU/GPU plot and Cut-vs-Blend curve",
  },
  {
    id: "09",
    name: "Hero shot & end card",
    caption: "Try the live demo in your browser + demo/repo URLs",
    visual: "Live Rifle + R-arm aim hero push-in → dark end card with links",
  },
];

// ── FFmpeg / FFprobe Helpers ────────────────────────────────────────────────

function runFfmpeg(args) {
  execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], {
    stdio: "pipe",
  });
}

function probeMedia(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels,bit_rate:format=duration,size",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(out);
  const v = parsed.streams?.find((s) => s.codec_type === "video") ?? {};
  const a = parsed.streams?.find((s) => s.codec_type === "audio") ?? {};
  return {
    duration: Number(parsed.format?.duration ?? 0),
    size: Number(parsed.format?.size ?? 0),
    width: Number(v.width ?? 0),
    height: Number(v.height ?? 0),
    rFrameRate: v.r_frame_rate ?? "",
    audioCodec: a.codec_name ?? "",
    sampleRate: Number(a.sample_rate ?? 0),
    channels: Number(a.channels ?? 0),
    audioBitRate: Number(a.bit_rate ?? 0),
  };
}

function measureLoudnorm(filePath, preFilter = "") {
  const af = [
    ...(preFilter ? [preFilter] : []),
    "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
  ].join(",");
  const res = spawnSync("ffmpeg", ["-hide_banner", "-i", filePath, "-af", af, "-f", "null", "-"], {
    encoding: "utf8",
  });
  const m = res.stderr.match(/\{[\s\S]*"input_i"[\s\S]*\}/);
  if (!m) {
    throw new Error(`loudnorm measurement failed for ${filePath}:\n${res.stderr}`);
  }
  return JSON.parse(m[0]);
}

function measureEbuR128(filePath) {
  const res = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-i", filePath, "-af", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const summaryIdx = res.stderr.lastIndexOf("Summary:");
  const tail = summaryIdx >= 0 ? res.stderr.slice(summaryIdx) : res.stderr;
  const integrated = tail.match(/I:\s*([-\d.]+)\s*LUFS/);
  const truePeak = tail.match(/Peak:\s*([-\d.]+)\s*dBFS/);
  return {
    integratedLufs: integrated ? Number(integrated[1]) : null,
    truePeakDbfs: truePeak ? Number(truePeak[1]) : null,
  };
}

function detectBlackFrames(filePath) {
  const res = spawnSync(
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
    { encoding: "utf8" },
  );
  return [...res.stderr.matchAll(/black_duration:([0-9.]+)/g)].map((m) => Number(m[1]));
}

// ── Audio Analysis & Cleaning (No Time-Stretching) ──────────────────────────

function decodeMonoFloat32(filePath) {
  const buf = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", filePath, "-ac", "1", "-ar", String(SR), "-f", "f32le", "pipe:1"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

/**
 * Analyze a voiceover file to find:
 * - normalized noise floor (to decide whether gentle afftdn is warranted)
 * - exact speech start/end (ignoring isolated button clicks / trailing exhales)
 * - internal pauses > 0.60 s (to shorten cleanly to 0.40 s)
 */
function analyzeVoiceClip(filePath) {
  const ln = measureLoudnorm(filePath);
  const gainDb = -16 - Number(ln.input_i);
  const gainLin = Math.pow(10, gainDb / 20);
  const samples = decodeMonoFloat32(filePath);
  const rawDur = samples.length / SR;

  const hopSec = 0.02;
  const hop = Math.round(SR * hopSec);
  const rmsDb = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let sum = 0;
    for (let j = 0; j < hop; j++) {
      const v = samples[i + j] * gainLin;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / hop);
    rmsDb.push(rms > 1e-9 ? 20 * Math.log10(rms) : -120);
  }

  const sorted = [...rmsDb].sort((a, b) => a - b);
  const noiseP10dB = sorted[Math.floor(sorted.length * 0.1)];
  // Apply gentle afftdn ONLY when amplified hiss is audible (> -49 dBFS after -16 LUFS gain)
  const needsDenoise = noiseP10dB > -49.0;

  // Speech activity threshold relative to normalized noise floor
  const thresh = Math.max(-41.0, noiseP10dB + 10.0);
  const active = rmsDb.map((v) => v > thresh);

  // Strip isolated leading/trailing clicks or faint exhales (peak < -30 dB or <= 120 ms)
  // separated from main speech by >= 220 ms of silence
  const stripEdgeArtifacts = () => {
    // Find contiguous active islands
    const islands = [];
    for (let i = 0; i < active.length; ) {
      if (!active[i]) {
        i++;
        continue;
      }
      let j = i;
      let maxDb = -120;
      while (j < active.length && active[j]) {
        if (rmsDb[j] > maxDb) maxDb = rmsDb[j];
        j++;
      }
      islands.push({ start: i, end: j, dur: (j - i) * hopSec, maxDb });
      i = j;
    }
    if (islands.length <= 1) return;
    // Trim leading artifact islands
    while (islands.length > 1) {
      const first = islands[0];
      const gap = (islands[1].start - first.end) * hopSec;
      if (gap >= 0.22 && (first.dur <= 0.14 || first.maxDb < -30.0)) {
        for (let k = first.start; k < first.end; k++) active[k] = false;
        islands.shift();
      } else {
        break;
      }
    }
    // Trim trailing artifact islands (e.g. button click or soft exhale after final word)
    while (islands.length > 1) {
      const last = islands[islands.length - 1];
      const prev = islands[islands.length - 2];
      const gap = (last.start - prev.end) * hopSec;
      if (gap >= 0.2 && (last.dur <= 0.14 || (last.dur <= 0.5 && last.maxDb < -29.0))) {
        for (let k = last.start; k < last.end; k++) active[k] = false;
        islands.pop();
      } else {
        break;
      }
    }
  };
  stripEdgeArtifacts();

  const firstIdx = active.findIndex(Boolean);
  let lastIdx = active.length - 1;
  while (lastIdx >= 0 && !active[lastIdx]) lastIdx--;
  assert.ok(firstIdx >= 0 && lastIdx >= firstIdx, `No speech detected in ${filePath}`);

  // Detect internal pauses > 0.60 s (merge micro-blips < 40 ms inside silence)
  const pauses = [];
  for (let i = firstIdx; i <= lastIdx; ) {
    if (active[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j <= lastIdx && !active[j]) j++;
    const pStart = i * hopSec;
    const pEnd = j * hopSec;
    const pDur = pEnd - pStart;
    if (pDur > 0.6) {
      pauses.push({ start: pStart, end: pEnd, dur: pDur });
    }
    i = j;
  }

  const pad = 0.05;
  const trimStart = Math.max(0, firstIdx * hopSec - pad);
  const trimEnd = Math.min(rawDur, (lastIdx + 1) * hopSec + pad);

  return {
    rawDur,
    inputLufs: Number(ln.input_i),
    gainDb: Number(gainDb.toFixed(1)),
    noiseP10dB: Number(noiseP10dB.toFixed(1)),
    needsDenoise,
    threshDb: Number(thresh.toFixed(1)),
    trimStart,
    trimEnd,
    pauses,
  };
}

/**
 * Clean one voiceover file:
 * 1. Optional gentle afftdn (only if hiss audible) + 70 Hz highpass
 * 2. Trim leading/trailing silence and shorten internal pauses > 0.6 s to 0.4 s
 *    (keeping exact speech playback speed — NEVER time-stretching!)
 * 3. Two-pass EBU R128 loudnorm to -16 LUFS / -1.5 dBTP, 48 kHz stereo WAV
 */
function processVoiceClip(inFile, outWav, id) {
  const analysis = analyzeVoiceClip(inFile);
  const preWav = path.join(WORK_DIR, `vo-${id}-pre.wav`);
  const splicedWav = path.join(WORK_DIR, `vo-${id}-spliced.wav`);

  // Step 1: gentle highpass + optional gentle afftdn, convert to 48kHz stereo WAV
  const denoiseChain = analysis.needsDenoise
    ? "highpass=f=70,afftdn=nr=8:nf=-40:tn=1"
    : "highpass=f=70";
  runFfmpeg([
    "-i",
    inFile,
    "-af",
    denoiseChain,
    "-ar",
    String(SR),
    "-ac",
    "2",
    "-c:a",
    "pcm_f32le",
    preWav,
  ]);

  // Step 2: build kept segments [trimStart .. trimEnd] with each pause > 0.6 s shortened to 0.4 s
  // Keep 0.20 s of natural room tone on each side of the cut so the splice sits in silence!
  const segments = [];
  let cursor = analysis.trimStart;
  for (const p of analysis.pauses) {
    const keepEnd = Math.min(analysis.trimEnd, p.start + 0.2);
    const nextStart = Math.max(keepEnd, p.end - 0.2);
    if (keepEnd > cursor) {
      segments.push([cursor, keepEnd]);
    }
    cursor = nextStart;
  }
  if (analysis.trimEnd > cursor) {
    segments.push([cursor, analysis.trimEnd]);
  }

  // Splice segments with 20 ms triangular crossfade (sitting in silence -> zero clicks)
  const fcParts = [];
  const segLabels = [];
  for (let i = 0; i < segments.length; i++) {
    const [s, e] = segments[i];
    const lbl = `[s${i}]`;
    fcParts.push(`[0:a]atrim=start=${s.toFixed(4)}:end=${e.toFixed(4)},asetpts=PTS-STARTPTS${lbl}`);
    segLabels.push(lbl);
  }
  let chainOut = segLabels[0];
  for (let i = 1; i < segLabels.length; i++) {
    const nextOut = i === segLabels.length - 1 ? "[spliced]" : `[m${i}]`;
    fcParts.push(`${chainOut}${segLabels[i]}acrossfade=d=0.02:c1=tri:c2=tri${nextOut}`);
    chainOut = nextOut;
  }
  const totalSplicedEst =
    segments.reduce((acc, [s, e]) => acc + (e - s), 0) - 0.02 * (segments.length - 1);
  const fadeOutStart = Math.max(0, totalSplicedEst - 0.03);
  fcParts.push(
    `${chainOut}afade=t=in:st=0:d=0.025,afade=t=out:st=${fadeOutStart.toFixed(4)}:d=0.03[trimmed]`,
  );

  runFfmpeg([
    "-i",
    preWav,
    "-filter_complex",
    fcParts.join(";"),
    "-map",
    "[trimmed]",
    "-ar",
    String(SR),
    "-ac",
    "2",
    "-c:a",
    "pcm_f32le",
    splicedWav,
  ]);

  // Step 3: two-pass loudnorm to -16 LUFS / -1.5 dBTP (linear mode preserves dynamics)
  const stats = measureLoudnorm(splicedWav);
  const lnFilter = [
    "loudnorm=I=-16:TP=-1.5:LRA=11",
    `measured_I=${stats.input_i}`,
    `measured_TP=${stats.input_tp}`,
    `measured_LRA=${stats.input_lra}`,
    `measured_thresh=${stats.input_thresh}`,
    `offset=${stats.target_offset}`,
    "linear=true",
  ].join(":");

  runFfmpeg([
    "-i",
    splicedWav,
    "-af",
    lnFilter,
    "-ar",
    String(SR),
    "-ac",
    "2",
    "-c:a",
    "pcm_s24le",
    outWav,
  ]);

  const outInfo = probeMedia(outWav);
  const ebu = measureEbuR128(outWav);
  return {
    ...analysis,
    segments,
    cleanedDur: outInfo.duration,
    outputLufs: ebu.integratedLufs,
    outputPeakDbfs: ebu.truePeakDbfs,
  };
}

// ── Video Retiming Helpers (Keep Existing On-Screen Captions Intact) ────────

function retimeVideoClip(inMp4, outMp4, targetDurSec) {
  const srcDur = probeMedia(inMp4).duration;
  const ratio = targetDurSec / srcDur;
  // Use smooth PTS retiming when stretching/compressing, or exact trim when ratio is very close to 1
  const vf =
    Math.abs(ratio - 1.0) < 0.01
      ? `fps=${FPS},setsar=1`
      : `setpts=${ratio.toFixed(6)}*PTS,fps=${FPS},setsar=1`;
  runFfmpeg([
    "-i",
    inMp4,
    "-t",
    targetDurSec.toFixed(4),
    "-vf",
    vf,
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
  return probeMedia(outMp4);
}

function renderStillClip(inPng, outMp4, targetDurSec, fadeInSec = 0) {
  const vf = fadeInSec > 0
    ? `fps=${FPS},fade=t=in:st=0:d=${fadeInSec.toFixed(3)}:color=#11161b,setsar=1`
    : `fps=${FPS},setsar=1`;
  runFfmpeg([
    "-loop",
    "1",
    "-i",
    inPng,
    "-t",
    targetDurSec.toFixed(4),
    "-vf",
    vf,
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
  return probeMedia(outMp4);
}

function xfadeTwoClips(c1, c2, outMp4, xfDur) {
  const d1 = probeMedia(c1).duration;
  const offset = Math.max(0.1, d1 - xfDur);
  runFfmpeg([
    "-i",
    c1,
    "-i",
    c2,
    "-filter_complex",
    `[0:v][1:v]xfade=transition=fade:duration=${xfDur.toFixed(3)}:offset=${offset.toFixed(4)},format=yuv420p,setsar=1[out]`,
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
  return probeMedia(outMp4);
}

function buildRetimedSectionClip(id, targetClipDur) {
  const outMp4 = path.join(WORK_DIR, `v${id}.mp4`);

  if (id === "01") {
    return renderStillClip(path.join(RAW_DIR, "s01_title.png"), outMp4, targetClipDur, 0.35);
  }
  if (id === "02") {
    // Slightly accelerate the 180° orbit so the full arc finishes cleanly within shorter duration
    return retimeVideoClip(path.join(CLIPS_DIR, "s02_orbit.mp4"), outMp4, targetClipDur);
  }
  if (id === "03") {
    // Keep full wipe animation; trim minor tail hold (or gently slow if target > src)
    const src = path.join(CLIPS_DIR, "s03_bake_wipe.mp4");
    const srcDur = probeMedia(src).duration;
    if (targetClipDur <= srcDur) {
      runFfmpeg([
        "-i",
        src,
        "-t",
        targetClipDur.toFixed(4),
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
        outMp4,
      ]);
      return probeMedia(outMp4);
    }
    return retimeVideoClip(src, outMp4, targetClipDur);
  }
  if (id === "04") {
    // Sync heatmap reveal with "The strain map shows it..." (~14.5 s into VO)
    // Live knee+waist (13.6 s -> ~15.0 s gentle 1.10x slow), heatmap still holds remainder (~7.6 s)
    const subXf = 0.3;
    const liveDur = Math.min(15.2, Math.max(13.6, targetClipDur * 0.66));
    const heatDur = targetClipDur - liveDur + subXf;
    const liveOut = path.join(WORK_DIR, "v04_live.mp4");
    const heatOut = path.join(WORK_DIR, "v04_heat.mp4");
    retimeVideoClip(path.join(CLIPS_DIR, "s04_live.mp4"), liveOut, liveDur);
    renderStillClip(path.join(RAW_DIR, "s04c_heatmap_pair.png"), heatOut, heatDur);
    return xfadeTwoClips(liveOut, heatOut, outMp4, subXf);
  }
  if (id === "05") {
    return retimeVideoClip(path.join(CLIPS_DIR, "s05_equipment.mp4"), outMp4, targetClipDur);
  }
  if (id === "06") {
    // Sync Arm IK -> Foot IK cut right around "We also used the same solver for the legs" (~57% of VO)
    const subXf = 0.3;
    const armDur = Number(((targetClipDur + subXf) * 0.565).toFixed(3));
    const footDur = Number((targetClipDur + subXf - armDur).toFixed(3));
    const armOut = path.join(WORK_DIR, "v06a_arm.mp4");
    const footOut = path.join(WORK_DIR, "v06b_foot.mp4");
    retimeVideoClip(path.join(CLIPS_DIR, "s06a_arm_ik.mp4"), armOut, armDur);
    retimeVideoClip(path.join(CLIPS_DIR, "s06b_foot_ik.mp4"), footOut, footDur);
    return xfadeTwoClips(armOut, footOut, outMp4, subXf);
  }
  if (id === "07") {
    return retimeVideoClip(path.join(CLIPS_DIR, "s07_spline_blend.mp4"), outMp4, targetClipDur);
  }
  if (id === "08") {
    const subXf = 0.35;
    const half = Number(((targetClipDur + subXf) / 2).toFixed(3));
    const p1 = path.join(WORK_DIR, "v08a.mp4");
    const p2 = path.join(WORK_DIR, "v08b.mp4");
    retimeVideoClip(path.join(CLIPS_DIR, "s08a_boxplot.mp4"), p1, half);
    retimeVideoClip(path.join(CLIPS_DIR, "s08b_transition.mp4"), p2, targetClipDur + subXf - half);
    return xfadeTwoClips(p1, p2, outMp4, subXf);
  }
  if (id === "09") {
    // Keep hero shot at 3.80 s and hold end card to cover full outro speech + tail
    const subXf = 0.35;
    const heroDur = 3.8;
    const endDur = Math.max(3.2, targetClipDur + subXf - heroDur);
    const endOut = path.join(WORK_DIR, "v09b_end.mp4");
    renderStillClip(path.join(RAW_DIR, "s09b_end.png"), endOut, endDur);
    return xfadeTwoClips(path.join(CLIPS_DIR, "s09a_hero.mp4"), endOut, outMp4, subXf);
  }
  throw new Error(`Unknown section id: ${id}`);
}

// ── SRT Subtitle Builder from script.md ─────────────────────────────────────

async function parseNarrationScript(scriptPath) {
  const raw = await fs.readFile(scriptPath, "utf8");
  const map = new Map();
  let currentId = null;
  const buf = [];
  const flush = () => {
    if (currentId && buf.length) {
      map.set(currentId, buf.join(" ").replace(/\s+/g, " ").trim());
    }
    buf.length = 0;
  };
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^##\s*(\d{2})\b/);
    if (m) {
      flush();
      currentId = m[1];
    } else if (currentId && line.trim() && !line.trim().startsWith(">")) {
      buf.push(line.trim());
    }
  }
  flush();
  return map;
}

function fmtSrtTime(sec) {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const hrs = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return (
    String(hrs).padStart(2, "0") +
    ":" +
    String(mins).padStart(2, "0") +
    ":" +
    String(secs).padStart(2, "0") +
    "," +
    String(ms).padStart(3, "0")
  );
}

function splitIntoSubtitleCues(text, startSec, endSec) {
  // Split at real sentence boundaries (punctuation followed by whitespace or end-of-string),
  // never on decimal numbers like "0.3-second" or "0.1 milliseconds".
  const rawSentences = text
    .split(/(?<=[.!?])(?:\s+|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks = [];
  for (const s of rawSentences) {
    if (s.length <= 88) {
      chunks.push(s);
    } else {
      const mid = Math.floor(s.length / 2);
      // Find comma or space nearest midpoint
      let splitIdx = -1;
      for (let d = 0; d < 28; d++) {
        if (s[mid + d] === "," || s[mid + d] === ":") {
          splitIdx = mid + d + 1;
          break;
        }
        if (mid - d > 15 && (s[mid - d] === "," || s[mid - d] === ":")) {
          splitIdx = mid - d + 1;
          break;
        }
      }
      if (splitIdx < 0) {
        splitIdx = s.indexOf(" ", mid);
      }
      if (splitIdx > 10 && splitIdx < s.length - 10) {
        chunks.push(s.slice(0, splitIdx).trim());
        chunks.push(s.slice(splitIdx).trim());
      } else {
        chunks.push(s);
      }
    }
  }

  const totalWeight = chunks.reduce((acc, c) => acc + Math.max(8, c.length), 0);
  const span = Math.max(0.4, endSec - startSec);
  const cues = [];
  let t = startSec;
  for (let i = 0; i < chunks.length; i++) {
    const w = Math.max(8, chunks[i].length);
    const dur = i === chunks.length - 1 ? endSec - t : (span * w) / totalWeight;
    const cEnd = i === chunks.length - 1 ? endSec : Math.max(t + 0.4, t + dur - 0.04);
    // Wrap long cue into 2 balanced lines (~44 chars/line) for clean player display
    let lineText = chunks[i];
    if (lineText.length > 46) {
      const half = Math.floor(lineText.length / 2);
      const sp = lineText.indexOf(" ", half);
      const spPrev = lineText.lastIndexOf(" ", half);
      const cut =
        sp > 0 && (spPrev < 0 || sp - half <= half - spPrev) ? sp : spPrev;
      if (cut > 8 && cut < lineText.length - 8) {
        lineText = `${lineText.slice(0, cut)}\n${lineText.slice(cut + 1)}`;
      }
    }
    cues.push({ start: t, end: cEnd, text: lineText });
    t = t + dur;
  }
  return cues;
}

function fmtMinSec(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, "0")}`;
}

// ── Main Pipeline ───────────────────────────────────────────────────────────

await fs.mkdir(WORK_DIR, { recursive: true });

// Discover ONLY files matching vo-XX-*.m4a (explicitly ignore non-matching files)
const voEntries = (await fs.readdir(VO_DIR))
  .filter((f) => /^vo-\d{2}-.*\.m4a$/i.test(f))
  .sort();
assert.equal(
  voEntries.length,
  9,
  `Expected 9 vo-XX-*.m4a files in ${VO_DIR}, found ${voEntries.length}: ${voEntries.join(", ")}`,
);

const scriptMap = await parseNarrationScript(path.join(VO_DIR, "script.md"));
assert.equal(scriptMap.size, 9, `Expected 9 sections in vo/script.md, got ${scriptMap.size}`);

console.log("1. Cleaning and normalizing 9 voiceover clips (-16 LUFS / -1.5 dBTP)...");
const voClips = [];
for (let i = 0; i < 9; i++) {
  const meta = SECTION_META[i];
  const file = voEntries.find((f) => f.startsWith(`vo-${meta.id}-`));
  assert.ok(file, `Missing voiceover file for section ${meta.id}`);
  const inPath = path.join(VO_DIR, file);
  const outWav = path.join(WORK_DIR, `vo-${meta.id}-clean.wav`);
  const res = processVoiceClip(inPath, outWav, meta.id);
  console.log(
    `  [vo-${meta.id}] ${file}: raw ${res.rawDur.toFixed(2)}s -> clean ${res.cleanedDur.toFixed(2)}s ` +
      `(afftdn=${res.needsDenoise ? "on" : "off"}, pausesCut=${res.pauses.length}, ` +
      `I=${res.outputLufs} LUFS, TP=${res.outputPeakDbfs} dBFS)`,
  );
  voClips.push({ ...meta, voFile: file, wavPath: outWav, vo: res });
}

// Compute exact section durations & clip durations so EVERY voiceover fits cleanly:
// - voice starts at sectionStart + 0.30 s
// - voice ends >= 0.30 s before next crossfade starts (which is at sectionEnd - XF/2)
// -> visible sectionDur >= voDur + LEAD_SEC + MIN_TAIL_BEFORE_XF + XF/2
// -> for last section 09 (no outgoing crossfade): sectionDur >= voDur + LEAD_SEC + 0.35
const frameSnap = (s) => Math.ceil(s * FPS) / FPS;

const planned = voClips.map((item, idx) => {
  const isFirst = idx === 0;
  const isLast = idx === voClips.length - 1;
  const minVisibleDur = isLast
    ? item.vo.cleanedDur + LEAD_SEC + 0.35
    : item.vo.cleanedDur + LEAD_SEC + MIN_TAIL_BEFORE_XF + XF / 2 + 0.02;
  const visibleDur = frameSnap(minVisibleDur);
  const clipDur = frameSnap(
    isFirst || isLast ? visibleDur + XF / 2 : visibleDur + XF,
  );
  return { ...item, visibleDur, clipDur };
});

console.log("2. Retiming video sections to match voiceover cleanly...");
const retimedClips = [];
for (const p of planned) {
  const vInfo = buildRetimedSectionClip(p.id, p.clipDur);
  console.log(
    `  [vid-${p.id}] target clip ${p.clipDur.toFixed(2)}s -> actual ${vInfo.duration.toFixed(2)}s (voice ${p.vo.cleanedDur.toFixed(2)}s)`,
  );
  retimedClips.push({ ...p, videoPath: path.join(WORK_DIR, `v${p.id}.mp4`), videoDur: vInfo.duration });
}

// Compute exact crossfade offsets & section/voice timestamps on the stitched master timeline
const vInputArgs = [];
for (const c of retimedClips) vInputArgs.push("-i", c.videoPath);

const vFcParts = [];
let runningEnd = retimedClips[0].videoDur;
const schedule = [
  {
    ...retimedClips[0],
    sectionStart: 0,
    nextXfStart: runningEnd - XF,
    sectionEnd: runningEnd - XF / 2,
  },
];

let prevV = "[0:v]";
for (let i = 1; i < retimedClips.length; i++) {
  const offset = runningEnd - XF;
  const outV = i === retimedClips.length - 1 ? "[vout]" : `[vx${i}]`;
  vFcParts.push(
    `${prevV}[${i}:v]xfade=transition=fade:duration=${XF.toFixed(3)}:offset=${offset.toFixed(4)}${outV}`,
  );
  const sectionStart = offset + XF / 2;
  runningEnd = offset + retimedClips[i].videoDur;
  const isLast = i === retimedClips.length - 1;
  const nextXfStart = isLast ? runningEnd : runningEnd - XF;
  const sectionEnd = isLast ? runningEnd : runningEnd - XF / 2;
  schedule.push({
    ...retimedClips[i],
    sectionStart,
    nextXfStart,
    sectionEnd,
  });
  prevV = outV;
}
const totalVideoDur = runningEnd;

// Assign exact VO start/end and verify zero overlaps and >= 0.3 s clearance before next crossfade!
for (let i = 0; i < schedule.length; i++) {
  const s = schedule[i];
  s.voStart = s.sectionStart + LEAD_SEC;
  s.voEnd = s.voStart + s.vo.cleanedDur;
  s.marginBeforeNextXf = s.nextXfStart - s.voEnd;
  assert.ok(
    s.marginBeforeNextXf >= MIN_TAIL_BEFORE_XF - 0.02,
    `Section ${s.id} voiceover ends too close to next crossfade (margin ${s.marginBeforeNextXf.toFixed(3)}s)`,
  );
  if (i > 0) {
    assert.ok(
      s.voStart > schedule[i - 1].voEnd + 0.25,
      `Overlap between VO ${schedule[i - 1].id} and VO ${s.id}`,
    );
  }
}

// Mix all 9 voiceover WAVs onto a single 48 kHz stereo timeline with exact adelay placement
console.log("3. Mixing master voiceover audio track (48 kHz stereo, peak <= -1.2 dBFS)...");
const aInputArgs = [
  "-f",
  "lavfi",
  "-t",
  totalVideoDur.toFixed(4),
  "-i",
  `anullsrc=r=${SR}:cl=stereo`,
];
for (const s of schedule) aInputArgs.push("-i", s.wavPath);

const aFcParts = [];
const mixLabels = ["[0:a]"];
for (let i = 0; i < schedule.length; i++) {
  const delayMs = Math.round(schedule[i].voStart * 1000);
  const lbl = `[a${i + 1}]`;
  aFcParts.push(`[${i + 1}:a]adelay=${delayMs}|${delayMs},apad=whole_dur=${totalVideoDur.toFixed(4)}${lbl}`);
  mixLabels.push(lbl);
}
// normalize=0 preserves exact -16 LUFS per voice clip (zero overlap means zero summing gain);
// alimiter enforces a hard ceiling <= -1.2 dBFS so true peak stays strictly <= -1.0 dB
aFcParts.push(
  `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:normalize=0:dropout_transition=0,` +
    `alimiter=limit=0.87:attack=5:release=50:level=false[aout]`,
);

const masterAudioWav = path.join(WORK_DIR, "master-vo.wav");
runFfmpeg([
  ...aInputArgs,
  "-filter_complex",
  aFcParts.join(";"),
  "-map",
  "[aout]",
  "-t",
  totalVideoDur.toFixed(4),
  "-ar",
  String(SR),
  "-ac",
  "2",
  "-c:a",
  "pcm_s24le",
  masterAudioWav,
]);

// Stitch video + mux master audio into final/gundam-hangar-final-vo.mp4
console.log("4. Stitching final video + muxing AAC 192k 48 kHz stereo...");
runFfmpeg([
  ...vInputArgs,
  "-i",
  masterAudioWav,
  "-filter_complex",
  vFcParts.join(";"),
  "-map",
  "[vout]",
  "-map",
  `${retimedClips.length}:a`,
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
  "192k",
  "-ar",
  String(SR),
  "-ac",
  "2",
  "-shortest",
  OUT_MP4,
]);

// Export captions.srt from vo/script.md timed cleanly to each section's actual [voStart, voEnd]
console.log("5. Generating captions.srt and updating timeline.md...");
const allCues = [];
for (const s of schedule) {
  const narration = scriptMap.get(s.id);
  const cues = splitIntoSubtitleCues(narration, s.voStart, s.voEnd);
  allCues.push(...cues);
}
const srtContent =
  allCues
    .map(
      (c, i) =>
        `${i + 1}\n${fmtSrtTime(c.start)} --> ${fmtSrtTime(c.end)}\n${c.text}\n`,
    )
    .join("\n") + "\n";
await fs.writeFile(OUT_SRT, srtContent);

// Verify final muxed MP4
const finalInfo = probeMedia(OUT_MP4);
const finalEbu = measureEbuR128(OUT_MP4);
const blackSegs = detectBlackFrames(OUT_MP4);
assert.ok(
  finalEbu.truePeakDbfs !== null && finalEbu.truePeakDbfs <= -1.0,
  `Final audio peak exceeded -1.0 dBFS: ${finalEbu.truePeakDbfs} dBFS`,
);
assert.equal(finalInfo.width, W);
assert.equal(finalInfo.height, H);
assert.equal(finalInfo.sampleRate, SR);
assert.equal(finalInfo.channels, 2);
assert.equal(finalInfo.audioCodec, "aac");
assert.deepEqual(blackSegs, [], `Unexpected black segments >0.4s: ${blackSegs.join(", ")}`);

const overTwoMin = Math.max(0, finalInfo.duration - 120);

const timelineMd = [
  "# Gundam Hangar — CS184 Final Project Video Timeline (With Voiceover)",
  "",
  `- **Narrated MP4:** \`docs/results/video-raw/final/gundam-hangar-final-vo.mp4\` (${finalInfo.width}×${finalInfo.height}, ${FPS} fps H.264 + AAC 192k 48 kHz stereo, **${fmtMinSec(finalInfo.duration)}** / ${finalInfo.duration.toFixed(2)} s, ${(finalInfo.size / (1024 * 1024)).toFixed(2)} MB, integrated ${finalEbu.integratedLufs} LUFS, true peak ${finalEbu.truePeakDbfs} dBFS)`,
  `- **Silent Master MP4:** \`docs/results/video-raw/final/gundam-hangar-final.mp4\``,
  `- **Subtitles:** \`docs/results/video-raw/final/captions.srt\` (${allCues.length} cues from \`vo/script.md\`)`,
  `- **Showcase GIF:** \`docs/results/video-raw/final/showcase.gif\` (960 px wide, 7.0 s closed-loop Arm IK)`,
  `- **Reproduce:** \`npm run video:final && npm run video:vo\``,
  ...(overTwoMin > 0
    ? [
        `- **Duration note:** Total runtime is **${finalInfo.duration.toFixed(2)} s** (**+${overTwoMin.toFixed(2)} s** over 2:00) because the 9 trimmed narration tracks alone total **${schedule.reduce((a, s) => a + s.vo.cleanedDur, 0).toFixed(2)} s** of speech; zero speech was cut or time-stretched.`,
      ]
    : []),
  "",
  "| # | Section Time | Sec Dur | Voice Time | Voice Dur | Margin to XF | Section | On-Screen Caption |",
  "| ---: | --- | ---: | --- | ---: | ---: | --- | --- |",
  ...schedule.map((s) => {
    const secDur = s.sectionEnd - s.sectionStart;
    return (
      `| ${s.id} | \`${fmtMinSec(s.sectionStart)} – ${fmtMinSec(s.sectionEnd)}\` | ${secDur.toFixed(2)} s ` +
      `| \`${fmtMinSec(s.voStart)} – ${fmtMinSec(s.voEnd)}\` | ${s.vo.cleanedDur.toFixed(2)} s ` +
      `| ${s.marginBeforeNextXf.toFixed(2)} s | **${s.name}** | ${s.caption} |`
    );
  }),
  "",
].join("\n");

await fs.writeFile(OUT_TIMELINE, timelineMd);
await fs.writeFile(COMMITTED_TIMELINE, timelineMd);

const report = {
  generatedAt: new Date().toISOString(),
  outputMp4: {
    path: OUT_MP4,
    width: finalInfo.width,
    height: finalInfo.height,
    fps: FPS,
    durationSec: Number(finalInfo.duration.toFixed(2)),
    overTwoMinSec: Number(overTwoMin.toFixed(2)),
    bytes: finalInfo.size,
    audioCodec: finalInfo.audioCodec,
    sampleRate: finalInfo.sampleRate,
    channels: finalInfo.channels,
    audioBitRate: finalInfo.audioBitRate,
    integratedLufs: finalEbu.integratedLufs,
    truePeakDbfs: finalEbu.truePeakDbfs,
    blackSegmentsOver04s: blackSegs,
  },
  captionsSrt: {
    path: OUT_SRT,
    cueCount: allCues.length,
  },
  totalSpeechSec: Number(
    schedule.reduce((acc, s) => acc + s.vo.cleanedDur, 0).toFixed(2),
  ),
  sections: schedule.map((s) => ({
    id: s.id,
    name: s.name,
    voFile: s.voFile,
    afftdnApplied: s.vo.needsDenoise,
    pausesShortened: s.vo.pauses.length,
    rawVoDurSec: Number(s.vo.rawDur.toFixed(2)),
    cleanVoDurSec: Number(s.vo.cleanedDur.toFixed(2)),
    sectionStartSec: Number(s.sectionStart.toFixed(2)),
    sectionEndSec: Number(s.sectionEnd.toFixed(2)),
    sectionDurSec: Number((s.sectionEnd - s.sectionStart).toFixed(2)),
    voStartSec: Number(s.voStart.toFixed(2)),
    voEndSec: Number(s.voEnd.toFixed(2)),
    marginBeforeNextXfSec: Number(s.marginBeforeNextXf.toFixed(2)),
    outputLufs: s.vo.outputLufs,
    outputPeakDbfs: s.vo.outputPeakDbfs,
  })),
};

await fs.writeFile(OUT_META, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
