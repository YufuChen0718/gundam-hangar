/**
 * Build website/final-slides.pptx. Requires @oai/artifact-tool, sharp, jszip,
 * and Python with reportlab. Set SLIDES_NODE_MODULES for a bundled runtime,
 * SLIDES_PYTHON for its Python, and SLIDES_MEDIA to refresh ignored video assets
 * from another checkout. Existing final-img assets support a clean checkout.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const web = path.join(root, "website");
const assets = path.join(web, "final-img");
const results = path.join(root, "docs/results");
const media = process.env.SLIDES_MEDIA || path.join(results, "video-raw");
const deps = process.env.SLIDES_NODE_MODULES;
const require = createRequire(deps ? path.join(deps, "..", "package.json") : import.meta.url);
const { Presentation, PresentationFile } = await import(
  deps ? pathToFileURL(require.resolve("@oai/artifact-tool")).href : "@oai/artifact-tool"
);
const sharp = require("sharp");
const JSZip = require("jszip");
const python = process.env.SLIDES_PYTHON || "python3";
const demo = "https://yufuchen0718.github.io/gundam-hangar/demo/";
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "gundam-pptx-"));

const C = {
  background: "#161B22", panel: "#1E252D", grid: "#414B58",
  title: "#F2F0EA", text: "#D6DDE6", gold: "#E6B36A",
  blue: "#A0BDF1", teal: "#81C6B3", red: "#FF9582",
};
const body = "Inter";
const display = "Space Grotesk";
const none = { style: "solid", fill: "none", width: 0 };
const frame = (left, top, width, height) => ({ left, top, width, height });
const deck = Presentation.create({ slideSize: { width: 1280, height: 720 } });

function text(slide, name, value, x, y, w, h, style = {}) {
  const box = slide.shapes.add({
    name, geometry: "textbox", position: frame(x, y, w, h),
    fill: "none", line: none,
  });
  box.text = value;
  box.text.style = {
    typeface: body, fontSize: "20pt", color: C.text, wrap: "none",
    autoFit: "none", insets: 0, verticalAlignment: "middle", ...style,
  };
  return box;
}

function rect(slide, name, x, y, w, h, fill) {
  return slide.shapes.add({ name, geometry: "rect", position: frame(x, y, w, h), fill, line: none });
}

function heading(slide, name, value, x, y, w, h, size = 34, color = C.title) {
  return text(slide, name, value, x, y, w, h, { typeface: display, fontSize: size + "pt", bold: true, color });
}

function bullet(slide, value, x, y, w, h = 40) {
  const hangingIndent = 28 * 9525; // DrawingML uses EMUs, with 9,525 per CSS pixel.
  return text(slide, "Body", [{
    runs: [value], bulletCharacter: "•", marginLeft: hangingIndent, indent: -hangingIndent,
    paragraphStyle: { bulletCharacter: "•", bulletSizePercent: 110_000 },
  }], x, y, w, h);
}

function slide(section, title) {
  const page = deck.slides.add();
  page.background.fill = C.background;
  if (title) {
    text(page, "Section", section, 84, 49, 1112, 27, { fontSize: "14pt", bold: true, color: C.gold });
    heading(page, "Title", title, 84, 82, 1112, 61);
  }
  return page;
}

function notes(page, speaker, seconds, items) {
  const timing = seconds ? "Target " + seconds + " s" : "Q&A only";
  page.speakerNotes.text = ["[" + speaker + "] " + timing, ...items.map(item => "• " + item)];
}

async function has(file) {
  return fs.access(file).then(() => true, () => false);
}

async function jpeg(name, source, crop) {
  const file = path.join(assets, name + ".jpg");
  if (await has(source)) {
    let image = sharp(source);
    if (crop) {
      const [left, top, width, height] = crop;
      image = image.extract({ left, top, width, height });
    }
    await image.resize({ width: 1600, withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true }).toFile(file);
  }
  return fs.readFile(file);
}

const thumb = name => path.join(media, "final/thumbs", name + ".png");
const videoFrame = name => path.join(media, "frames", name + ".png");
const milestone = name => path.join(web, "milestone-img", name + ".jpg");

async function picture(page, bytes, alt, x, y, w, h, type = "image/jpeg") {
  const { width, height } = await sharp(bytes).metadata();
  const scale = Math.min(w / width, h / height);
  const visible = frame(x + (w - width * scale) / 2, y + (h - height * scale) / 2, width * scale, height * scale);
  const blob = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  page.images.add({ blob, contentType: type, alt, position: visible });
}

function readRows(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/).map(row => row.split(","));
  return rows.map(row => Object.fromEntries(header.map((field, index) => [field, row[index]])));
}

function curve(page, name, points, x, y, w, h, color) {
  page.shapes.add({
    geometry: "custom", name, position: frame(x, y, w, h), fill: "none",
    line: { style: "solid", fill: color, width: 3.5 },
    customPaths: [{
      width: w, height: h,
      commands: points.map(([x, y], index) => index ? { lineTo: { x, y } } : { moveTo: { x, y } }),
    }],
  });
}

function centered(page, name, value, x, y, w, h, style = {}) {
  return text(page, name, value, x, y, w, h, { alignment: "center", ...style });
}

function transitionPlot(page, rows) {
  const x = 642;
  const y = 248;
  const w = 542;
  const h = 255;
  const start = -0.6;
  const end = 0.6;
  const yMax = 250;
  const sx = time => w * (time - start) / (end - start);
  const sy = speed => h * (1 - speed / yMax);
  text(page, "Plot title", "Shoulder speed (°/s)", 575, 171, 340, 38, { bold: true });
  rect(page, "Cut legend", 937, 185, 24, 4, C.red);
  text(page, "Cut legend label", "Cut", 970, 169, 67, 36);
  rect(page, "Blend legend", 1050, 185, 24, 4, C.blue);
  text(page, "Blend legend label", "Blend", 1083, 169, 100, 36);
  rect(page, "Blend window (0–0.3 s)", x + sx(0), y, sx(0.3) - sx(0), h, "#292C2B");
  for (const tick of [0, 50, 100, 150, 200, 250]) {
    rect(page, "Speed gridline", x, y + sy(tick), w, 1, C.grid);
    text(page, "Speed tick", String(tick), x - 66, y + sy(tick) - 16, 55, 32, { alignment: "right" });
  }
  rect(page, "Action switch", x + sx(0), y, 1, h, "#AAA193");
  for (const [mode, color] of [["cut", C.red], ["blend", C.blue]]) {
    const points = rows.filter(row => row.mode === mode && +row.t_rel_switch_s >= start && +row.t_rel_switch_s <= end)
      .map(row => [sx(+row.t_rel_switch_s), sy(Math.abs(+row.rightShoulder_vel_deg_s))]);
    curve(page, mode + " shoulder speed", points, x, y, w, h, color);
  }
  for (const tick of [-0.6, -0.3, 0, 0.3, 0.6]) {
    centered(page, "Time tick", String(tick), x + sx(tick) - 28, y + h + 12, 56, 34);
  }
  centered(page, "Time axis", "Time from idle → aim switch (s)", x - 5, 562, w, 38);
}

const config = [
  ["sentinel_rigid", "Sentinel rigid"],
  ["sentinel_lbs", "Sentinel smooth LBS"],
  ["sentinel_ik_arm", "Rigid + arm IK"],
  ["sentinel_ik_arm_leg", "Rigid + arm and leg IK"],
  ["sentinel_shadows_off", "Rigid, shadows off"],
  ["legacy_lbs", "Legacy smooth LBS"],
];

function performance(rows, summary) {
  return Object.fromEntries(config.map(([id]) => {
    const average = (mode, key) => {
      const runs = rows.filter(row => row.mode === mode && row.config_id === id);
      if (runs.length !== 2) throw new Error("Expected two T11 runs for " + id);
      return runs.reduce((sum, row) => sum + Number(row[key]), 0) / runs.length;
    };
    const capped = summary.cappedConfigs.find(config => config.id === id);
    return [id, {
      frame: average("uncapped", "frame_median_ms"),
      p95: average("uncapped", "frame_p95_ms"),
      cpu: (capped.run1.cpuTotal.meanMs + capped.run2.cpuTotal.meanMs) / 2,
      gpu: (capped.run1.gpu.medianMs + capped.run2.gpu.medianMs) / 2,
      draw: average("capped", "draw_calls"),
    }];
  }));
}

function perfPlot(page, data) {
  const x = 284;
  const y = 251;
  const w = 503;
  const scale = w / 1.5;
  const series = [
    ["frame", "Frame time", C.gold], ["cpu", "CPU work", C.blue], ["gpu", "GPU time", C.teal],
  ];
  series.forEach(([, label, color], i) => {
    const left = x + i * 192;
    rect(page, label + " legend", left, 190, 22, 12, color);
    text(page, label + " legend label", label, left + 30, 176, 150, 40);
  });
  for (const tick of [0, 0.5, 1, 1.5]) {
    const left = x + tick * scale;
    rect(page, "Time gridline", left, y, 1, 288, C.grid);
    centered(page, "Time tick", String(tick), left - 28, 551, 56, 34);
  }
  text(page, "Time units", "ms", x + w + 37, 551, 50, 34);
  const summary = [
    ["sentinel_rigid", "Rigid"], ["sentinel_lbs", "Smooth LBS"], ["sentinel_ik_arm_leg", "Rigid + IK"],
  ];
  summary.forEach(([id, label], i) => {
    const top = y + 16 + i * 98;
    text(page, "Configuration", label, 84, top + 7, 183, 40, { bold: true });
    series.forEach(([key, , color], j) => rect(page, label + " " + key, x, top + 17 * j, data[id][key] * scale, 12, color));
  });
}

function fixed(value, places) {
  // Ensure decimal half-ties from two-run averages round up consistently.
  const factor = 10 ** places;
  return (Math.round((value + Number.EPSILON) * factor) / factor).toFixed(places);
}

function backupTable(page, data) {
  const values = [
    ["Configuration", "Frame med/p95", "CPU mean", "GPU med", "Draw calls"],
    ...config.map(([id, label]) => {
      // Table A reports 1.294 for LBS after rounding the run medians.
      const row = data[id];
      return [label, fixed(row.frame, 2) + " / " + fixed(row.p95, 2),
        fixed(row.cpu, 3), id === "sentinel_lbs" ? "1.294" : fixed(row.gpu, 3), String(row.draw)];
    }),
  ];
  const table = page.tables.add({
    rows: values.length, columns: values[0].length,
    left: 84, top: 151, width: 1112, height: 280,
    columnWidths: [325, 270, 170, 174, 173], values,
  });
  table.styleOptions = { headerRow: false, firstColumn: false, bandedRows: false };
  table.borders.assign({ style: "solid", fill: C.grid, width: 0.8 });
  values.forEach((row, i) => {
    table.rows[i].height = 40;
    row.forEach((_, j) => {
      const cell = table.getCell(i, j);
      cell.fill = i === 0 ? "#2D2924" : i % 2 ? C.panel : C.background;
      cell.text.style = {
        typeface: body, fontSize: "20pt", color: i === 0 ? C.gold : C.text,
        bold: i === 0, alignment: j ? "right" : "left", verticalAlignment: "middle",
        insets: { left: 13, right: 13, top: 0, bottom: 0 }, wrap: "none",
      };
    });
  });
}

async function addQR(page, x, y, size) {
  const matrix = JSON.parse(execFileSync(python, ["-c", [
    "import json, sys",
    "from reportlab.graphics.barcode.qrencoder import QRCode, QRErrorCorrectLevel",
    "qr = QRCode(None, QRErrorCorrectLevel.M)",
    "qr.addData(sys.argv[1])",
    "qr.make()",
    "print(json.dumps(qr.modules))",
  ].join("\n"), demo], { encoding: "utf8" }));
  const n = matrix.length + 8;
  const unit = 7;
  const pixels = Buffer.alloc(n * n, 255);
  matrix.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) pixels[(y + 4) * n + x + 4] = 0;
  }));
  const bytes = await sharp(pixels, { raw: { width: n, height: n, channels: 1 } })
    .resize(n * unit, n * unit, { kernel: "nearest" }).png().toBuffer();
  await picture(page, bytes, "QR code for the live Gundam Hangar demo", x, y, size, size, "image/png");
}

async function build() {
  await fs.mkdir(assets, { recursive: true });
  const gif = path.join(assets, "showcase.gif");
  const sourceGif = path.join(media, "final/showcase.gif");
  if (await has(sourceGif)) await fs.copyFile(sourceGif, gif);
  const showcase = await fs.readFile(gif);
  const poster = await sharp(showcase, { page: 0 }).png().toBuffer();
  const [orbit, before, after, knee, strain, equip, fk, ik, hero] = await Promise.all([
    jpeg("sentinel-orbit", thumb("02_orbit"), [375, 26, 1170, 973]),
    jpeg("bake-before", milestone("bake-before"), [20, 0, 492, 300]),
    jpeg("bake-after", milestone("bake-after"), [20, 0, 492, 300]),
    jpeg("knee-lbs-rigid", thumb("04a_lbs_vs_rigid_knee"), [0, 125, 1920, 843]),
    jpeg("strain-lbs-rigid", thumb("04c_strain_heatmap"), [96, 183, 1728, 627]),
    jpeg("equipment", thumb("05_equipment"), [505, 30, 910, 880]),
    jpeg("foot-fk", videoFrame("seg5a-foot-off-fk"), [305, 200, 1170, 623]),
    jpeg("foot-ik", videoFrame("seg5b-foot-on-ik"), [305, 200, 1170, 623]),
    jpeg("hero-aim", thumb("09a_hero_aim"), [390, 0, 1140, 970]),
  ]);
  const transition = readRows(await fs.readFile(path.join(results, "t11-transition.csv"), "utf8"));
  const summary = JSON.parse(await fs.readFile(path.join(results, "t11-summary.json"), "utf8"));
  const perf = performance(readRows(await fs.readFile(path.join(results, "t11-perf.csv"), "utf8")), summary);

  // 1. Cover
  let page = slide();
  await picture(page, poster, "Animated showcase of the Sentinel using arm IK", 548, 160, 648, 365, "image/png");
  text(page, "Course", "CS184 FALL 2026", 84, 153, 430, 33, { fontSize: "15pt", bold: true, color: C.gold });
  heading(page, "Title", "Gundam", 84, 207, 445, 101, 60);
  heading(page, "Title continued", "Hangar", 84, 296, 445, 101, 60);
  text(page, "Challenges", "Smaller mesh, rigid armor", 84, 416, 435, 39);
  text(page, "Challenges continued", "Weapon sockets, natural motion", 84, 458, 458, 39);
  text(page, "Subtitle", "A posable, equippable hard-surface mecha in the browser", 84, 554, 1112, 48,
    { fontSize: "25pt", color: C.title });
  text(page, "Team", "Yufu Chen, Zihan Wang, Junxiang You, Dongyang Dai", 84, 614, 1112, 41);
  notes(page, "Yufu", 30, [
    "Introduce the team and the browser hangar. Point out the arm following a target.",
    "The starting mesh was too heavy and smooth skinning bent the plates.",
    "We also needed swappable gear and natural motion.",
  ]);

  // 2. Asset pipeline
  page = slide("ASSET PIPELINE", "Texture baking restores the shield detail");
  await picture(page, before, "Shield texture after decimation, before baking", 84, 164, 540, 328);
  await picture(page, after, "Shield texture after the Cycles bake", 656, 164, 540, 328);
  text(page, "Before label", "Before baking", 84, 498, 540, 38, { bold: true });
  text(page, "After label", "After baking", 656, 498, 540, 38, { bold: true });
  heading(page, "Triangle count", "1.86M → 30k tris", 84, 564, 550, 65, 38, C.gold);
  text(page, "Bake steps", "Smart UV + high-to-low Cycles bake", 656, 555, 540, 39);
  text(page, "Baked maps", "Color, normal, metallic/roughness", 656, 599, 540, 39);
  notes(page, "Yufu", 30, [
    "Sentinel began at 1,859,487 triangles. Decimation before rigging left 29,999.",
    "Decimation smeared the star where UV seams collapsed.",
    "Smart UV rebuilt the atlas. Cycles transferred the high-poly maps.",
    "Source: docs/results/sentinel-evaluation.md and docs/asset-sources.md.",
  ]);

  // 3. Hard-surface rigging
  page = slide("RIGGING", "Rigid parts keep the armor plates solid");
  centered(page, "LBS label", "Smooth LBS", 84, 146, 542, 37, { bold: true });
  centered(page, "Rigid label", "Rigid armor", 654, 146, 542, 37, { bold: true });
  await picture(page, strain, "LBS and rigid strain heatmaps on the same color scale at max articulation",
    84, 188, 1112, 403);
  heading(page, "Mean edge strain", "10.4% → ≈0%", 84, 608, 395, 58, 36, C.gold);
  text(page, "Metric label", "Mean edge strain at", 456, 605, 310, 38);
  text(page, "Pose label", "max articulation", 456, 642, 310, 38);
  text(page, "Strain scale low", "0%", 811, 616, 50, 40);
  const scale = ["#3C65B8", "#4EC3B4", "#F4DC60", "#EF543B"];
  scale.forEach((color, index) => rect(page, "Strain color", 869 + index * 43, 632, 43, 9, color));
  text(page, "Strain scale high", "≥5% strain", 1054, 616, 142, 40);
  notes(page, "Zihan", 35, [
    "Point to the strain on the LBS waist and thighs. The rigid plates barely stretch.",
    "Cut along armor seams. Use planes at the waist and knees, with inner-frame fillers.",
    "At max articulation, LBS mean edge strain was 10.36%. Rigid mean was 1.52 × 10⁻⁸ as a ratio.",
    "Source: docs/results/rigid-evaluation.md, section 5.",
  ]);

  // 4. Equipment and animation
  page = slide("SOCKETS & ANIMATION", "Weapons follow joints as poses blend");
  await picture(page, equip, "Beam saber in the hand socket and shield on the forearm", 84, 155, 435, 258);
  text(page, "Attachment equation", [["M", "world", " = M", "joint", " · M", "socket", " · M", "offset"]
      .map(run => ({ run }))], 84, 421, 461, 44,
    { typeface: display, bold: true, color: C.title });
  text(page, "Attachment error", "≤5 × 10⁻¹⁶ m position error", 84, 469, 461, 41);
  heading(page, "Peak shoulder speed", "239 → 31 °/s", 84, 524, 474, 72, 40, C.gold);
  text(page, "Interpolation", "Squad + 0.3 s smoothstep blend", 84, 611, 490, 41);
  transitionPlot(page, transition);
  notes(page, "Junxiang", 35, [
    "Explain the joint, socket and item-local offset. T11 max position delta: 4.871 × 10⁻¹⁶ m.",
    "Squad smooths rotations within a clip. Smoothstep cross-fades across clips.",
    "Within ±0.6 s of the switch, cut peaks at 238.53 °/s and blend at 30.59 °/s.",
    "Sources: docs/results/t11-evaluation.md, sections 3–4, and t15-evaluation.md.",
  ]);

  // 5. IK
  page = slide("TWO-BONE IK", "Foot planting keeps the ankles in place");
  text(page, "Solver", "Law of cosines sets the bend. The pole vector sets the bend plane.", 84, 153, 1112, 42);
  text(page, "Panel heading", "FK crouch", 84, 211, 540, 38, { bold: true });
  text(page, "Panel heading", "IK with foot planting", 656, 211, 540, 38, { bold: true });
  await picture(page, fk, "FK crouch with sliding feet", 84, 253, 540, 295);
  await picture(page, ik, "Crouch with foot planting enabled", 656, 253, 540, 295);
  heading(page, "Foot slide", "92.8 mm → ≈0 mm", 84, 556, 575, 60, 35, C.gold);
  text(page, "Foot slide label", "Maximum horizontal foot slide", 84, 618, 565, 36);
  heading(page, "Max reachable wrist error", "7.6 × 10⁻¹⁶ m", 656, 556, 540, 60, 35, C.gold);
  text(page, "Precision", "(floating-point exact)", 656, 618, 550, 35);
  text(page, "Wrist error label", "Max wrist error on reachable targets", 656, 654, 550, 35);
  notes(page, "Dongyang", 35, [
    "Use the law of cosines to find the bend and the pole to pick the bend plane.",
    "Arm test: maximum wrist error over 500 reachable targets.",
    "Compare FK slide with planted ankles. IK drift was 2.24 × 10⁻¹⁶ m on reachable drops.",
    "The deepest tested FK drop exceeded the IK limit. Source: docs/results/t16-evaluation.md.",
  ]);

  // 6. Rendering performance
  page = slide("PERFORMANCE / T11", "Rigid armor costs more CPU submission time");
  perfPlot(page, perf);
  heading(page, "Frame time", "≈1 ms", 901, 184, 294, 68, 44, C.gold);
  text(page, "Frame context", "Per frame on M4 Pro", 901, 254, 294, 37);
  heading(page, "IK CPU cost", "+0.11 ms", 901, 326, 294, 60, 39, C.gold);
  text(page, "IK context", "Mean CPU with both IKs", 901, 392, 307, 37);
  heading(page, "Draw calls", "123 vs 49", 901, 463, 294, 61, 39, C.gold);
  text(page, "Draw call context", "Rigid vs smooth LBS", 901, 528, 294, 37);
  text(page, "GPU comparison", "Both ≈1.3 ms GPU", 901, 572, 299, 37);
  text(page, "Frame budget", "All configurations took about 1 ms per frame, well under the 8.3 ms budget at 120 Hz.",
    84, 608, 1112, 43);
  notes(page, "Zihan", 35, [
    "M4 Pro, headed Chrome. Uncapped frame medians were 0.85–1.15 ms. CPU means and GPU medians are from capped runs.",
    "Rigid vs LBS: CPU submit means 0.475 vs 0.355 ms. GPU medians 1.307 vs 1.294 ms.",
    "Arm and leg IK add 1.018 − 0.910 = 0.108 ms mean CPU work.",
    "Source: docs/results/t11-evaluation.md, Tables A–B.",
  ]);

  // 7. Live demo
  page = slide("GUNDAM HANGAR", "Live demo · 1 min");
  await picture(page, orbit, "Sentinel in the live model viewer", 84, 152, 593, 430);
  await addQR(page, 786, 178, 374);
  const link = text(page, "Live demo URL", demo, 84, 608, 1112, 53,
    { color: C.gold, underline: "sng", fontSize: "26pt" });
  link.text.get(demo).link = { uri: demo, isExternal: true };
  link.text.get(demo).color = C.gold;
  notes(page, "Yufu", 60, [
    "0:00–0:08 | Orbit the Sentinel.",
    "0:08–0:20 | Equip the rifle, then swap to the beam saber.",
    "0:20–0:50 | Drag the arm IK target, then play Squat with foot planting.",
    "0:50–1:00 | Open the Eval tab and point out the FPS.",
  ]);

  // 8. Limitations and closing
  page = slide("LIMITATIONS", "What we learned");
  heading(page, "Takeaway", "Where we cut the armor mattered most", 84, 170, 835, 52, 25);
  bullet(page, "No self-collision. The arm can clip the chest.", 84, 251, 735);
  text(page, "Shoulder limitation", "Targets outside the shoulder cone are unreachable.", 112, 294, 704, 40);
  bullet(page, "LBS loses volume at bent or twisted joints.", 84, 359, 735);
  const headset = bullet(page, "Vision Pro (windowed Safari) <WE WILL FILL IN>", 84, 426, 735);
  headset.text.get("<WE WILL FILL IN>").color = C.red;
  await picture(page, hero, "Sentinel aiming a rifle", 805, 227, 391, 361);
  heading(page, "Closing", "Thank you", 84, 600, 690, 56, 30);
  notes(page, "Yufu", 35, [
    "Cut placement mattered most for keeping the plates solid.",
    "Mention clipping, shoulder limits, and LBS volume loss.",
    "Give the team's Vision Pro update and thank the audience.",
  ]);

  // 9. Backup, outside the timed talk
  page = slide("Q&A BACKUP", "T11 results and 55° knee bend");
  backupTable(page, perf);
  centered(page, "LBS label", "Smooth LBS", 84, 450, 245, 38, { bold: true });
  centered(page, "Rigid label", "Rigid armor", 338, 450, 245, 38, { bold: true });
  await picture(page, knee, "55° knee bend, smooth LBS on the left and rigid armor on the right", 84, 488, 499, 207);
  heading(page, "Unit tests", "38/38", 672, 473, 200, 57, 36, C.gold);
  text(page, "Unit tests label", "Unit tests", 672, 531, 215, 41);
  heading(page, "Browser checks", "12/12", 931, 473, 200, 57, 36, C.gold);
  text(page, "Browser check label", "Browser checks", 931, 531, 265, 41);
  text(page, "Browser check detail", "Zero console or HTTP errors", 672, 590, 522, 41);
  text(page, "Benchmark detail", "All table times in ms", 672, 637, 522, 41);
  notes(page, "Zihan", null, [
    "On the left knee the plate bends. The rigid cut keeps its edge and exposes the inner frame.",
    "T11 uses M4 Pro and two runs per config. Capped CPU is the mean. GPU and uncapped frame time use medians.",
    "Sources: docs/results/t11-evaluation.md, Table A, and docs/progress.md.",
  ]);

  const draft = path.join(temp, "draft.pptx");
  await (await PresentationFile.exportPptx(deck)).save(draft);
  await finishPackage(draft, showcase);
}

async function finishPackage(draft, showcase) {
  // The exporter receives a still for safe image parsing. Store the exact
  // animated source as the cover's image so PowerPoint can play the loop.
  const zip = await JSZip.loadAsync(await fs.readFile(draft));
  const relsPath = "ppt/slides/_rels/slide1.xml.rels";
  let rels = await zip.file(relsPath).async("string");
  const imageRelation = rels.match(/Target="(\/ppt\/media\/[^"]+\.png)"/);
  if (!imageRelation) throw new Error("Missing cover image relationship: " + rels);
  const [target, oldImage] = imageRelation;
  rels = rels.replace(target, 'Target="/ppt/media/showcase.gif"');
  zip.file(relsPath, rels);
  zip.remove(oldImage.slice(1));
  zip.file("ppt/media/showcase.gif", showcase);

  // DrawingML baseline offsets give the socket equation editable subscripts.
  const equationSlide = "ppt/slides/slide4.xml";
  const slideXml = await zip.file(equationSlide).async("string");
  let subscriptCount = 0;
  const equationRun = /<a:r>(?:(?!<\/a:r>).)*<a:t>(?:world|joint|socket|offset)<\/a:t><\/a:r>/gs;
  zip.file(equationSlide, slideXml.replace(equationRun, run => {
    subscriptCount += 1;
    return run.replace("<a:rPr", '<a:rPr baseline="-25000"');
  }));
  if (subscriptCount !== 4) throw new Error("Expected four equation subscripts, applied " + subscriptCount);

  // Reuse the milestone deck's embedded Inter and Space Grotesk faces.
  const ref = await JSZip.loadAsync(await fs.readFile(path.join(root, "docs/milestone/milestone-slides.pptx")));
  const refPresentation = await ref.file("ppt/presentation.xml").async("string");
  const refRels = await ref.file("ppt/_rels/presentation.xml.rels").async("string");
  let fontList = refPresentation.match(/<p:embeddedFontLst>.*?<\/p:embeddedFontLst>/s)?.[0];
  if (!fontList) throw new Error("Reference is missing embedded fonts");
  fontList = fontList.replace("<p:embeddedFontLst>",
    '<p:embeddedFontLst xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
  const presRelsPath = "ppt/_rels/presentation.xml.rels";
  let presRels = await zip.file(presRelsPath).async("string");
  for (const match of refRels.matchAll(/<Relationship\b[^>]*Target="fonts\/[^"]+"[^>]*\/>/g)) {
    const entry = match[0];
    const id = entry.match(/Id="([^"]+)"/)[1];
    const file = entry.match(/Target="([^"]+)"/)[1];
    const newId = "rIdFinalFont" + id.slice(3);
    fontList = fontList.replace('r:id="' + id + '"', 'r:id="' + newId + '"');
    presRels = presRels.replace("</Relationships>", entry.replace('Id="' + id + '"', 'Id="' + newId + '"') + "</Relationships>");
    zip.file("ppt/" + file, await ref.file("ppt/" + file).async("nodebuffer"));
  }
  zip.file(presRelsPath, presRels);
  const presPath = "ppt/presentation.xml";
  let pres = await zip.file(presPath).async("string");
  pres = pres.replace("<p:presentation ", '<p:presentation embedTrueTypeFonts="1" ');
  if (pres.includes("<p:defaultTextStyle")) {
    pres = pres.replace("<p:defaultTextStyle", fontList + "<p:defaultTextStyle");
  } else {
    pres = pres.replace("</p:presentation>", fontList + "</p:presentation>");
  }
  zip.file(presPath, pres);
  const types = await zip.file("[Content_Types].xml").async("string");
  zip.file("[Content_Types].xml", types.replace("</Types>",
    '<Default Extension="gif" ContentType="image/gif"/><Default Extension="fntdata" ContentType="application/x-fontdata"/></Types>'));
  const props = "docProps/core.xml";
  const core = await zip.file(props).async("string");
  zip.file(props, core.replace(/<dc:creator\s*\/>|<dc:creator>.*?<\/dc:creator>/s, "")
    .replace(/<lastModifiedBy\s*\/>|<lastModifiedBy>.*?<\/lastModifiedBy>/s, "")
    .replace(/<dc:title>.*?<\/dc:title>/s, "<dc:title>Gundam Hangar</dc:title>")
    .replace("</coreProperties>", "<dc:creator>Yufu Chen</dc:creator><lastModifiedBy>Yufu Chen</lastModifiedBy></coreProperties>"));

  await fs.writeFile(path.join(web, "final-slides.pptx"), await zip.generateAsync({
    type: "nodebuffer", compression: "DEFLATE",
  }));
}

try {
  await build();
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
