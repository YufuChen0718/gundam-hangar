# T11 · Evaluation Tools & Performance Study (`docs/results/t11-*`)

**Date:** 2026-12-02  
**Machine:** Apple M4 Pro (`darwin 25.6.0 arm64`)  
**Browser / GPU:** Headed Chrome `158.0.8127.89` · `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro)` (hardware Metal GPU, not SwiftShader)  
**Reproduce:** Run `npm run eval:t11` (headed Playwright study) and `python3 scripts/plot_t11.py` (Matplotlib figures).

---

## 1. In-App Evaluation Tools (`src/debug/diagnostics.ts` + `Eval` Tab)

- **Rolling Frame-Time Tracker (`FrameMetricsTracker`):** Samples frame-to-frame `performance.now()` intervals inside the app's single `renderer.setAnimationLoop()` (300-frame rolling window, no extra loops), reporting median ms, p95 ms, FPS, `renderer.info.render.calls` (draw calls), and `renderer.info.render.triangles`. Includes a directional shadow toggle and rolling-window reset button.
- **Joint-Angle Recorder (`JointAngleRecorder`):** Start/stop per-frame capture logging elapsed time (`s`), active action, transition mode (`blend` / `cut`), interpolation mode (`slerp` / `spline`), and angle-from-bind (`°`) for selected joints, with one-click `"Download CSV"`.
- **Explicit Attachment Verification (`computeExplicitAttachmentErrors`):** Recomputes $\mathbf{M}_{\text{expected}}^{\text{world}} = \mathbf{M}_{\text{joint}}^{\text{world}} \cdot \mathbf{M}_{\text{socket}}^{\text{joint}} \cdot \mathbf{M}_{\text{equipment}}^{\text{socket}}$ with explicit `Matrix4` products and compares position error (`m`) and orientation error (`°`) against the scene-graph `itemRoot.matrixWorld` for Rifle, Beam Saber, and Shield.

---

## 2. Rendering Performance Study (`docs/results/t11-perf.csv`)

**Protocol:** Fixed headed window `1600×900` (`deviceScaleFactor = 1`), fixed `orbit` camera, looping `idle` clip, `3 s` warm-up followed by `10 s` capture per run, **2 runs per configuration** (~1,100–1,190 frames/run).

| Configuration | Run 1 Median / p95 (ms) | Run 2 Median / p95 (ms) | Median Diff (%) | p95 Diff (%) | FPS (Median) | Draw Calls | Triangles |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| **Sentinel · Rigid (default)** | `8.30 / 10.40` | `8.30 / 9.50` | `0.00%` | `9.05%` | `120.5` | `123` | `101,166` |
| **Sentinel · Smooth LBS** | `8.30 / 9.70` | `8.30 / 9.70` | `0.00%` | `0.00%` | `120.5` | `49` | `89,022` |
| **Sentinel · Rigid + Arm IK** | `8.30 / 9.50` | `8.30 / 10.00` | `0.00%` | `5.13%` | `120.5` | `126` | `101,694` |
| **Sentinel · Rigid + Arm & Leg IK** | `8.30 / 9.60` | `8.30 / 9.80` | `0.00%` | `2.06%` | `120.5` | `132` | `102,286` |
| **Sentinel · Rigid (Shadows OFF)** | `8.30 / 9.60` | `8.30 / 9.70` | `0.00%` | `1.04%` | `120.5` | `63` | `51,543` |
| **Legacy (9.9k tris) · Smooth LBS** | `8.30 / 9.40` | `8.30 / 9.40` | `0.00%` | `0.00%` | `120.5` | `37` | `21,808` |

![T11 Frame-Time Boxplot](t11-frametime-boxplot.png)

### Key Observations
- **Reproducibility:** Run-to-run median difference is **`0.00%`** across all 6 configurations and run-to-run p95 difference is **`0.00%–9.05%`** (every configuration meets the $\le 10\%$ reproducibility target).
- **Workload scaling:** On Apple M4 Pro, all six configurations saturate the display's 120 Hz ProMotion refresh cap (`median = 8.30 ms`, `p95 = 9.40–10.40 ms`). Turning directional shadows off cuts draw calls nearly in half (`123 -> 63`) and rendered triangles by `49.1%` (`101,166 -> 51,543`), while switching from Sentinel Rigid to Legacy LBS reduces draw calls by `70%` (`123 -> 37`) and triangles by `78.4%` (`101,166 -> 21,808`) and tightens mean frame time (`9.07 ms -> 8.43 ms`) and worst-case spikes (`~64 ms -> ~34 ms`).
- **IK overhead:** Enabling analytic two-bone arm IK and foot planting adds negligible CPU cost (`+3` to `+9` gizmo draw calls, `p95` stays `9.50–10.00 ms` at `120.5 FPS`).

---

## 3. Transition Continuity: Cut vs. Blend (`docs/results/t11-transition.csv`)

Recorded `rightShoulder` (with `rightElbow`, `torso`, `rightKnee`) via the in-app `JointAngleRecorder` during an `idle -> aim` action switch (`t = 0.60 s` into capture):

| Mode | Samples | Peak $|d\theta_{\text{rightShoulder}}/dt|$ near switch | Reduction |
| --- | ---: | ---: | ---: |
| **Cut (instant)** | `218` | **`244.38 °/s`** | baseline |
| **Blend (`0.3 s` smoothstep slerp)** | `223` | **`32.92 °/s`** | **`7.4×` lower** |

![T11 Transition Cut vs Blend](t11-transition-cut-vs-blend.png)

---

## 4. Explicit Attachment Error (`docs/results/t11-attachment.csv`)

Verified across all **9 test poses × 2 loadouts** (`rifle + shield` and `saber + shield`, **36 equipped-item checks**) using `computeExplicitAttachmentErrors()`:

- **Max position error:** **`4.871 × 10⁻¹⁶ m`** (float64 machine precision, well under `1e-7 m`).
- **Max orientation angle error:** **`2.415 × 10⁻⁶ °`** (`< 0.000003°`).

---

## 5. Limitations

- **Browser vsync / display refresh cap:** Chrome aligns `requestAnimationFrame` to the MacBook Pro's 120 Hz ProMotion vsync (`8.33 ms` cadence), so all six desktop configurations are vsync-bound at `8.30 ms` median and do not expose raw sub-millisecond GPU kernel time (WebGL timer queries are restricted in browsers).
- **Headed OS compositor noise:** Periodic macOS window-server / GC pauses produce isolated single-frame outliers (`33–67 ms` max) and slight run-to-run p95 variance (`0%–9.05%`); median and 95th-percentile metrics over 1,100+ frames per run filter out single-frame spikes cleanly.
- **Vision Pro numbers pending hardware run:** Desktop M4 Pro measurements establish the baseline; Vision Pro Safari frame rates and draw-call sensitivity (especially shadows ON vs OFF) will be recorded directly on device using the `Eval` tab and `docs/tasks/T12-checklist.md`.
