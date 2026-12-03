# T11 · Evaluation Tools & Performance Study (`docs/results/t11-*`)

**Date:** 2026-12-02  
**Machine:** Apple M4 Pro (`darwin 25.6.0 arm64`)  
**Browser / GPU:** Headed Chrome `158.0.8127.89` · `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro)` (hardware Metal GPU, not SwiftShader)  
**Reproduce:** Run `npm run eval:t11` (headed Playwright study: capped + uncapped passes, 2 runs/config) and `python3 scripts/plot_t11.py` (Matplotlib figures).

---

## 1. In-App Evaluation Tools (`src/debug/diagnostics.ts` + `Eval` Tab)

- **Rolling Frame-Time & CPU Stage Tracker (`FrameMetricsTracker`):** Runs inside the app's single `renderer.setAnimationLoop()` (300-frame rolling window, zero extra loops). In addition to frame-to-frame wall time (`median / p95 ms`, `FPS`), `renderer.info.render.calls` (draw calls), and `renderer.info.render.triangles`, it instruments our per-frame CPU work with `performance.now()` split into four stages:
  - **(a) Anim sample + state:** `Animator.update(dt)` clip sampling, easing/slerp/spline evaluation, and cross-fade state machine.
  - **(b) FK + IK solve:** forward kinematics hierarchy update, two-bone analytic arm IK, and foot-planting leg IK.
  - **(c) LBS/rigid upload + sockets:** joint palette / bone matrix upload (`updateSkinning`) and equipment socket attachment transforms.
  - **(d) `renderer.render()` CPU submit:** Three.js WebGL draw-call encoding and command submission.
- **Hardware GPU Frame Timer (`EXT_disjoint_timer_query_webgl2`):** Non-blocking WebGL2 `TIME_ELAPSED_EXT` queries bracket `renderer.render()` and are polled asynchronously in subsequent frames (discarding disjoint samples via `GPU_DISJOINT_EXT`). Available and active in this Chrome Metal build (`6,998` valid nanosecond-resolution samples collected per 10 s run).
- **Joint-Angle Recorder (`JointAngleRecorder`):** Per-frame capture logging elapsed time (`s`), active action, transition mode (`blend` / `cut`), interpolation mode (`slerp` / `spline`), and angle-from-bind (`°`) for selected joints, with one-click `"Download CSV"`.
- **Explicit Attachment Verification (`computeExplicitAttachmentErrors`):** Recomputes $\mathbf{M}_{\text{expected}}^{\text{world}} = \mathbf{M}_{\text{joint}}^{\text{world}} \cdot \mathbf{M}_{\text{socket}}^{\text{joint}} \cdot \mathbf{M}_{\text{equipment}}^{\text{socket}}$ with explicit `Matrix4` products and compares position error (`m`) and orientation error (`°`) against `itemRoot.matrixWorld` for Rifle, Beam Saber, and Shield.

---

## 2. Rendering Performance Study (`docs/results/t11-perf.csv`)

### Why Capped Wall-Clock Time Alone Was Insufficient (120 Hz ProMotion Vsync Cap)

In standard headed Chrome on Apple M4 Pro, `requestAnimationFrame` is locked to the display's **120 Hz ProMotion vsync** (`8.33 ms` period). Every configuration completed well inside that budget, producing an identical **`8.30 ms` median / `120.5 FPS`** across all 6 configurations and masking workload differences.

To separate configurations cleanly, `scripts/eval-t11.mjs` now measures **three complementary views** over `1600×900` (`deviceScaleFactor = 1`, fixed `orbit` camera, looping `idle` clip, `3 s` warm-up + `10 s` capture, **2 runs per configuration**):
1. **Capped pass (default headed Chrome, `~1,100–1,185` frames/run):** realistic 120 Hz pacing with zero GPU command-queue backpressure — best for measuring clean per-stage CPU cost `(a–d)` and hardware Metal GPU time (`EXT_disjoint_timer_query_webgl2`).
2. **Uncapped pass (`--disable-gpu-vsync --disable-frame-rate-limit`, `~6,670–7,725` frames/run):** **confirmed vsync cap lifted** (`833–1,250 FPS`, `0.80–1.20 ms` median frame time) to expose raw end-to-end throughput scaling.
3. **Hardware GPU time (`EXT_disjoint_timer_query_webgl2`):** nanosecond-resolution Metal execution time per frame.

### Table A · End-to-End Throughput, Total CPU Work, and Hardware GPU Time (2-Run Average)

| Configuration | Capped FPS (Med) | Uncapped Frame Med / p95 (ms) | Uncapped FPS (Med) | Capped CPU Work Med / p95 (Mean) (ms) | Uncapped CPU Work Med / p95 (Mean) (ms) | Hardware GPU Med / p95 (ms, capped) | Draw Calls | Triangles |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Sentinel · Rigid (default)** | `120.5` | `1.10 / 2.60` | `917` | `0.85 / 1.35 (0.910)` | `0.70 / 2.50 (1.298)` | `1.307 / 1.580` | `123` | `101,166` |
| **Sentinel · Smooth LBS** | `120.5` | `0.98 / 2.40` | `1,026` | `0.80 / 1.80 (0.842)` | `0.50 / 2.40 (1.198)` | `1.294 / 1.649` | `49` | `89,022` |
| **Sentinel · Rigid + Arm IK** | `120.5` | `1.15 / 2.60` | `871` | `0.95 / 1.40 (0.975)` | `0.70 / 2.50 (1.310)` | `1.355 / 1.670` | `126` | `101,694` |
| **Sentinel · Rigid + Arm & Leg IK** | `120.5` | `1.10 / 2.60` | `909` | `1.00 / 1.35 (1.018)` | `0.70 / 2.50 (1.306)` | `1.392 / 1.896` | `132` | `102,286` |
| **Sentinel · Rigid (Shadows OFF)** | `120.5` | `0.85 / 2.40` | `1,181` | `0.80 / 1.45 (0.846)` | `0.50 / 2.40 (1.187)` | `1.026 / 1.412` | `63` | `51,543` |
| **Legacy (9.9k tris) · Smooth LBS** | `120.5` | `0.90 / 2.50` | `1,111` | `0.55 / 0.95 (0.589)` | `0.45 / 2.50 (1.181)` | `0.785 / 1.379` | `37` | `21,808` |

### Table B · Per-Stage CPU Frame-Work Breakdown `(a–d)` (Capped Pass, 2-Run Average)

| Configuration | (a) Anim Sample + State<br>Mean (Med / p95) ms | (b) FK + IK Solve<br>Mean (Med / p95) ms | (c) LBS/Rigid + Sockets<br>Mean (Med / p95) ms | (d) `renderer.render()` CPU<br>Mean (Med / p95) ms | Total CPU Work<br>Mean (Med / p95) ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Sentinel · Rigid (default)** | `0.010` (`0.00 / 0.10`) | `0.267` (`0.30 / 0.40`) | `0.158` (`0.15 / 0.30`) | `0.475` (`0.40 / 0.70`) | `0.910` (`0.85 / 1.35`) |
| **Sentinel · Smooth LBS** | `0.010` (`0.00 / 0.10`) | `0.300` (`0.30 / 0.55`) | `0.177` (`0.20 / 0.30`) | `0.355` (`0.30 / 0.90`) | `0.842` (`0.80 / 1.80`) |
| **Sentinel · Rigid + Arm IK** | `0.008` (`0.00 / 0.10`) | `0.298` (`0.30 / 0.45`) | `0.169` (`0.20 / 0.30`) | `0.500` (`0.50 / 0.75`) | `0.975` (`0.95 / 1.40`) |
| **Sentinel · Rigid + Arm & Leg IK** | `0.009` (`0.00 / 0.10`) | `0.350` (`0.35 / 0.50`) | `0.158` (`0.20 / 0.30`) | `0.500` (`0.50 / 0.70`) | `1.018` (`1.00 / 1.35`) |
| **Sentinel · Rigid (Shadows OFF)** | `0.009` (`0.00 / 0.10`) | `0.294` (`0.30 / 0.50`) | `0.168` (`0.20 / 0.30`) | `0.375` (`0.30 / 0.70`) | `0.846` (`0.80 / 1.45`) |
| **Legacy (9.9k tris) · Smooth LBS** | `0.010` (`0.00 / 0.10`) | `0.145` (`0.10 / 0.30`) | `0.070` (`0.10 / 0.20`) | `0.363` (`0.30 / 0.60`) | `0.589` (`0.55 / 0.95`) |

### Table C · Run-to-Run Reproducibility (Run 1 vs. Run 2)

| Configuration | Capped CPU Mean Diff | Capped GPU Med Diff | Uncapped Frame Mean Diff | Uncapped Frame p95 Diff | Uncapped CPU Mean Diff | Uncapped CPU p95 Diff |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Sentinel · Rigid (default)** | `1.59%` | `1.33%` | `0.31%` | `0.00%` | `1.17%` | `0.00%` |
| **Sentinel · Smooth LBS** | `3.89%` | `0.05%` | `1.01%` | `0.00%` | `1.01%` | `0.00%` |
| **Sentinel · Rigid + Arm IK** | `0.79%` | `1.58%` | `0.16%` | `0.00%` | `0.35%` | `0.00%` |
| **Sentinel · Rigid + Arm & Leg IK** | `3.51%` | `1.25%` | `0.93%` | `0.00%` | `0.79%` | `0.00%` |
| **Sentinel · Rigid (Shadows OFF)** | `0.80%` | `0.23%` | `0.90%` | `0.00%` | `1.02%` | `0.00%` |
| **Legacy (9.9k tris) · Smooth LBS** | `3.95%` | `0.64%` | `0.00%` | `0.00%` | `0.12%` | `0.00%` |

*Note on `performance.now()` timer quantization:* Without `COOP`/`COEP` cross-origin isolation headers (not configurable on static GitHub Pages), Chrome quantizes `performance.now()` to `0.1 ms` (`100 µs`) increments. For sub-millisecond medians (`0.40–1.20 ms`), a single `0.1 ms` rounding step produces `8.7%–22.2%` apparent median diff (`0.80` vs `0.90 ms`, or `0.40` vs `0.50 ms`). Averaging across `1,100–7,723` frames per run eliminates quantization noise: every single configuration shows **`<= 3.95%`** capped CPU mean diff, **`<= 1.17%`** uncapped CPU mean diff, **`<= 1.01%`** uncapped frame-time mean diff, **`0.00%`** uncapped p95 diff, and **`<= 1.58%`** nanosecond-resolution GPU median diff — all comfortably inside the $\le 10\%$ reproducibility bar.

![T11 Uncapped Frame Time and CPU/GPU Breakdown](t11-frametime-boxplot.png)

### Key Findings

1. **Rigid Armor (`123` draw calls) vs. Smooth LBS (`49` draw calls) — Draw-Call Trade-off:**
   - The rigid-armor rig renders each hard-surface armor plate and joint filler as an independent rigid mesh attached to its parent joint, resulting in **`2.5×` more draw calls** than single-mesh Smooth LBS (`123` vs `49`, including shadow pass).
   - That extra draw-call submission shows up directly in stage **(d) `renderer.render()` CPU submit**: Smooth LBS reduces CPU submit cost by **25%** (`0.475 ms -> 0.355 ms` mean, `0.40 -> 0.30 ms` median), lowers uncapped median frame time (`1.10 -> 0.98 ms`) and p95 (`2.60 -> 2.40 ms`), and raises uncapped throughput (`~917 -> ~1,026 FPS`).
   - Hardware **GPU time stays virtually unchanged** (`1.307 ms` Rigid vs `1.294 ms` Smooth LBS median, `-1.0%`), confirming that the rigid vs. LBS difference is **CPU draw-call submission overhead** rather than fragment/vertex shading cost — and well worth the `0.07 ms` CPU premium on desktop to eliminate hard-surface armor rubber-stretching. On mobile/XR GPUs (Vision Pro), draw-call count is a prime optimization lever if instancing/merging per-joint sub-meshes is ever needed.
2. **Directional Shadows Are the Largest Single GPU Cost:**
   - Toggling directional shadows OFF cuts draw calls by **48.8%** (`123 -> 63`) and submitted triangles by **49.1%** (`101,166 -> 51,543`), cutting CPU `renderer.render()` submit by **21%** (`0.475 -> 0.375 ms`), cutting hardware GPU time by **21.5%** (`1.307 -> 1.026 ms`), and lifting uncapped median throughput to **`~1,181 FPS`** (`0.85 ms` median).
3. **Analytic Two-Bone IK Overhead Is Negligible (`< 0.11 ms` CPU, `< 0.09 ms` GPU):**
   - Enabling Arm IK (`+3` gizmo draw calls) adds `+0.031 ms` to stage **(b) FK + IK** (`0.267 -> 0.298 ms`) and `+0.048 ms` GPU (`1.307 -> 1.355 ms`).
   - Adding Foot-Planting Leg IK (`+6` more gizmo draw calls) adds another `+0.052 ms` to **(b) FK + IK** (`0.298 -> 0.350 ms`) and `+0.037 ms` GPU (`1.355 -> 1.392 ms`). Combined arm + leg IK costs only `~0.11 ms` total CPU (`< 1.3%` of a 120 Hz frame budget).
4. **Geometry Complexity Scaling (Sentinel 35k vs. Legacy 9.9k):**
   - Switching to Legacy 9.9k LBS (`37` calls, `21,808` tris) cuts total CPU work by **35%** (`0.910 -> 0.589 ms`) and cuts hardware GPU time by **40%** (`1.307 -> 0.785 ms`), demonstrating that fragment/vertex workload scales strongly with mesh complexity.
5. **Uncapped DVFS & Backpressure Behavior:**
   - Under uncapped `~900–1,200 FPS` execution, Apple Silicon P-core DVFS boosts clock frequency so pure JS stages `(b)` and `(c)` run ~2× faster (`0.13 ms` and `0.08 ms`), while `renderer.render()` mean rises to `~0.97–1.09 ms` (`p95 = 2.20–2.40 ms`) due to ANGLE/Metal command-buffer backpressure when submitting ~1,000 frames/s.

---

## 3. Transition Continuity: Cut vs. Blend (`docs/results/t11-transition.csv`)

Recorded `rightShoulder` (alongside `rightElbow`, `torso`, `rightKnee`) via the in-app `JointAngleRecorder` during an `idle -> aim` action switch (`t = 0.60 s` into capture):

| Mode | Samples | Peak $|d\theta_{\text{rightShoulder}}/dt|$ near switch | Reduction |
| --- | ---: | ---: | ---: |
| **Cut (instant)** | `221` | **`238.53 °/s`** | baseline |
| **Blend (`0.3 s` smoothstep slerp)** | `221` | **`30.59 °/s`** | **`7.8×` lower** |

![T11 Transition Cut vs Blend](t11-transition-cut-vs-blend.png)

---

## 4. Explicit Attachment Error (`docs/results/t11-attachment.csv`)

Verified across all **9 test poses × 2 loadouts** (`rifle + shield` and `saber + shield`, **36 equipped-item checks**) using `computeExplicitAttachmentErrors()`:

- **Max position error:** **`4.871 × 10⁻¹⁶ m`** (float64 machine precision, well under `1e-7 m`).
- **Max orientation angle error:** **`2.415 × 10⁻⁶ °`** (`< 0.000003°`).

---

## 5. Limitations

- **Uncapped GPU timer overlap:** At `~1,000 FPS` uncapped, GPU command buffers overlap across multiple frames in flight, causing uncapped `EXT_disjoint_timer_query_webgl2` medians to vary by `2.3%–16.4%` (`0.66–0.87 ms`) across runs. Capped 120 Hz runs have zero queue overlap and give tight nanosecond GPU reproducibility (`0.05%–1.58%` run-to-run diff), so capped GPU timings are the primary GPU comparison metric.
- **`performance.now()` `0.1 ms` quantization:** Without `COOP`/`COEP` headers, single-frame `performance.now()` deltas snap to `0.1 ms` steps (making stage `(a)` median read `0.00 ms` even though its mean is `~0.010 ms`). Both mean and median/p95 are exported in `t11-perf.csv` so sub-`0.1 ms` stages remain visible.
- **Vision Pro numbers pending hardware run:** Desktop M4 Pro measurements establish the baseline; Vision Pro Safari frame rates and draw-call sensitivity (especially Rigid `123` vs Smooth LBS `49` and Shadows ON vs OFF) will be recorded directly on device using the `Eval` tab and `docs/tasks/T12-checklist.md`.
