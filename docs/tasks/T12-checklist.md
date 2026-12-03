# T12 · Apple Vision Pro Safari Manual Test Checklist

Use this checklist when testing the deployed Gundam Hangar demo on Apple Vision Pro in **windowed Safari** (no mouse, keyboard, or scroll wheel — eye-gaze + pinch-to-click only).

---

## 1. Environment & Version Record

Open the deployed demo URL in Vision Pro Safari:

- **URL:** `https://yufuchen0718.github.io/gundam-hangar/demo/`
- **Also verify landing page link:** `https://yufuchen0718.github.io/gundam-hangar/` → tap **"Launch Gundam Hangar Demo"** (and `milestone.html` → **"Live demo"**).

Record the following details in `docs/progress.md` under a new T12 entry:

- [ ] **Device:** Apple Vision Pro (storage / model)
- [ ] **visionOS version:** Settings → General → About → Software Version (`visionOS x.y`)
- [ ] **Safari / WebKit version:** (e.g., from `navigator.userAgent` or Settings)
- [ ] **Window size / layout:** Default Safari window vs. widened window; note whether left Loadout drawer, 3D stage, and right Control Deck all fit comfortably without horizontal clipping.
- [ ] **Load check:** Loading overlay clears cleanly, Sentinel 15-joint mecha + Rifle + Crimson Shield render with PBR textures and lighting, no error banner.

---

## 2. Viewport Camera Buttons (Pinch-to-Click Only — No Drag / Scroll)

Verify every button in the bottom-right `.camera-tools` cluster responds reliably to pinch-to-click (`≥ 44×44 px` hit targets under `@media (pointer: coarse)`):

- [ ] **Rotate Left (`↺`)** — orbits camera counter-clockwise (~20° per pinch)
- [ ] **Rotate Right (`↻`)** — orbits camera clockwise (~20° per pinch)
- [ ] **Tilt Up (`↑`)** — raises camera elevation smoothly without flipping over the pole
- [ ] **Tilt Down (`↓`)** — lowers camera elevation smoothly down toward platform level
- [ ] **Front** — snaps to front elevation
- [ ] **Side** — snaps to side elevation
- [ ] **Zoom In (`＋`)** and **Zoom Out (`−`)** — zooms cleanly without scroll wheel
- [ ] **Reset View (`◈`)** — returns to the default three-quarter orbit view

---

## 3. Actions, Transitions, Interpolation & Test Poses (`Pose` Tab)

- [ ] **Actions:** Pinch **Idle**, **Aim** (verify Rifle auto-equips), **Swing** (verify Beam Saber auto-equips with violet blade and returns to Idle), and **Squat** (verify Leg IK turns on and feet stay planted).
- [ ] **Transition mode:** Toggle **Blend (0.3s)** vs **Cut** while switching `Idle → Aim` and `Swing → Aim`.
- [ ] **Interpolation mode:** Toggle **Slerp (baseline)** vs **Spline (squad)** while playing `Idle` and `Swing`.
- [ ] **Test poses:** Pinch at least 3 presets (`R-arm aim`, `Torso twist`, `Deep crouch`), then pinch **Reset pose · back to bind pose**.
- [ ] **Play / Pause & Timeline:** Pinch the bottom timeline play/pause button and drag/tap the timeline scrubber.

---

## 4. Loadout Drawer & Equipment (`Left Drawer` + `Equipment` Tab)

- [ ] Collapse/expand the Loadout drawer (`◀` / `▶` button).
- [ ] Switch right-hand item: **None** → **Beam Saber** → **Rifle**.
- [ ] With Beam Saber equipped, toggle **Blade glow** off and on.
- [ ] Toggle **Crimson Shield** off and on.

---

## 5. Two-Bone IK & Foot Planting (Pinch-Only Sliders & Buttons)

Verify the complete IK workflow works via panel sliders/buttons without 3D viewport dragging:

- [ ] **Right-arm IK:** Switch right hand to **None**, toggle **Right-arm IK** ON, verify orange target and cyan pole appear.
- [ ] Slide **Target X**, **Target Y**, and **Target Z** — verify the hand follows smoothly and the live status reads `Reachable · IK error: 0.00 mm`.
- [ ] Push **Target Z** to maximum (`1.200`) — verify arm extends straight toward the target without flipping and status reads `Out of reach · clamped · IK error: ... mm`.
- [ ] Pinch **Reset target** — verify target snaps back onto the wrist (`IK error: 0.00 mm`), then toggle **Right-arm IK** OFF.
- [ ] **Foot planting (Leg IK):** Toggle **Leg IK** ON (green ankle markers + purple knee poles appear).
- [ ] Slide **Crouch depth** (`0 → 0.09 m`) — verify ankles stay planted (`Feet planted · ankle error 0.000 mm`).
- [ ] Slide **R.Foot step**, **R.Foot lift**, **L.Foot step**, **L.Foot lift**, and **Knee pole turn** — verify legs respond cleanly within limits.
- [ ] Pinch **Re-plant feet · reset knees**, then toggle **Leg IK** OFF.

---

## 6. Performance & Evaluation (`Eval` Tab + `Inspect` Tab)

Switch to the **Eval** tab and let the 300-frame rolling window fill (`300 / 300` samples) while **Idle** plays in the default 3/4 orbit view:

- [ ] Record **Sentinel · Rigid (default, Shadows ON):** Median ms, p95 ms, FPS, Draw calls, Triangles.
- [ ] Toggle **Directional shadows** OFF → pinch **Reset rolling window** → wait for `300 / 300` → record Median ms, p95 ms, FPS, Draw calls, Triangles.
- [ ] Switch to **Inspect** tab → switch skinning to **Smooth LBS** → return to **Eval** tab, reset window, record Median ms / p95 ms / FPS.
- [ ] Switch model to **Legacy** (9.9k tris) → return to **Eval** tab, reset window, record Median ms / p95 ms / FPS.
- [ ] Check live **Attachment Error** rows (`Rifle`, `Beam Saber`, `Shield`) — verify position error is `~1e-16 m` (`0.00e+0`) and angle error is `0.0000°`.
- [ ] Test **Joint-Angle Recorder:** pinch **Start recording** → play `Idle → Aim` → pinch **Stop recording** → confirm sample count updates and **Download CSV** triggers a download.

> Note: Separate Vision Pro browser `requestAnimationFrame` cadence (typically 60 Hz or 90 Hz depending on visionOS Safari) from the headset's 90 Hz display refresh rate when reporting numbers in `docs/progress.md` and the final report.

---

## 7. Required Captures (Save to `docs/results/vision-pro/` or Team Drive)

1. `vp-overview.png` — Full Safari window in Vision Pro showing the mecha, Loadout drawer, and Control Deck.
2. `vp-ik-sliders.png` — Right-arm IK active with `Target X/Y/Z` sliders adjusted and live `IK error: 0.00 mm` visible.
3. `vp-eval-tab.png` — `Eval` tab showing `300 / 300` rolling Median/p95 ms, FPS, draw calls, triangles, and attachment error.
4. `vp-demo-clip.mov` — Short 15–30 s Vision Pro screen recording demonstrating pinch-only orbit buttons, equipment swap, action playback, and IK slider control.
