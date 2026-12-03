# Gundam Hangar — CS184 Final Project Video Timeline & Voiceover Guide

- **Output:** `docs/results/video-raw/final/gundam-hangar-final.mp4` (1920×1080, 30 fps, **1:52.6** / 112.6 s, 22.39 MB, silent stereo AAC track ready for narration)
- **Showcase GIF:** `docs/results/video-raw/final/showcase.gif` (960 px wide, 7.0 s closed-loop Arm IK, 1.12 MB @ 20 fps)
- **Reproduce:** `npm run video:final`

| # | Time | Dur (s) | Section | On-Screen Caption | Voiceover Slot (~150 wpm) |
| ---: | --- | ---: | --- | --- | --- |
| 01 | `0:00.0 – 0:06.2` | 6.2 | **Title card** | Gundam Hangar — CS184 Final Project | ~16 words (Dark hangar title card with course & team names) |
| 02 | `0:06.2 – 0:16.2` | 10.0 | **Sentinel bind-pose orbit** | A posable, equippable mecha running in the browser (Three.js) | ~25 words (Live 180° orbit around Sentinel in bind pose) |
| 03 | `0:16.2 – 0:28.2` | 12.0 | **High-to-low texture bake** | High-to-low texture bake: 30k-tri mesh keeps the high-poly detail | ~30 words (Animated before/after wipe on the shield star emblem) |
| 04 | `0:28.2 – 0:44.9` | 16.7 | **Smooth LBS vs. Rigid armor** | Linear blend skinning: armor bends like rubber → Rigid hard-surface rig: armor stays solid, cuts at seams → Edge strain: LBS up to 10.4% vs rigid ~0 | ~42 words (Live tight side-by-side knee bend (55°), waist/skirt twist crouch (±40°), and maxArticulation strain heatmap pair) |
| 05 | `0:44.9 – 0:54.9` | 10.0 | **Socket equipment chain** | Socket chain: M_world = M_joint · M_socket · M_offset | ~25 words (Live swap Beam Saber → Rifle → Shield OFF/ON) |
| 06 | `0:54.9 – 1:23.6` | 28.7 | **Two-bone analytic IK & foot planting** | Two-bone analytic IK (law of cosines + pole vector) · Out-of-reach extension · FK crouch: feet slide ~93 mm · Foot planting IK: feet stay planted (0 mm) | ~72 words (Full-screen Arm IK with live 0.00 mm HUD readout, unreachable clamp, then low-camera FK foot slide vs. planted Squat) |
| 07 | `1:23.6 – 1:35.6` | 12.0 | **Squad spline & Blend vs. Cut** | Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s | ~30 words (Live Swing (Slerp vs. Squad spline) + idle→aim (Cut vs. 0.3 s Blend)) |
| 08 | `1:35.6 – 1:45.6` | 10.0 | **Evaluation plots (T11)** | ~1 ms per frame on M4 Pro; IK adds ~0.1 ms · Cut vs 0.3 s blend: no velocity spike (239°/s → 31°/s) | ~25 words (Ken-Burns zoom on uncapped frame-time/CPU/GPU plot and Cut-vs-Blend curve) |
| 09 | `1:45.6 – 1:52.6` | 7.0 | **Hero shot & end card** | Try the live demo in your browser + demo/repo URLs | ~18 words (Live Rifle + R-arm aim hero push-in → dark end card with links) |

## Voiceover Tips (~150 wpm, ~275–285 words total)
- Leave ~0.4 s of breathing room around each crossfade.
- Audio track is already silent 48 kHz stereo AAC, so drop narration directly onto Track 2 in iMovie, Premiere, or DaVinci Resolve, or mux via:
  `ffmpeg -i gundam-hangar-final.mp4 -i voiceover.m4a -c:v copy -map 0:v:0 -map 1:a:0 -shortest gundam-hangar-narrated.mp4`
