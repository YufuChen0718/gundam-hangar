# Gundam Hangar — CS184 Final Project Video Timeline (With Voiceover)

- **Narrated MP4:** `docs/results/video-raw/final/gundam-hangar-final-vo.mp4` (1920×1080, 30 fps H.264 + AAC 192k 48 kHz stereo, **2:07.9** / 127.93 s, 24.27 MB, integrated -16.1 LUFS, true peak -1.1 dBFS)
- **Silent Master MP4:** `docs/results/video-raw/final/gundam-hangar-final.mp4`
- **Subtitles:** `docs/results/video-raw/final/captions.srt` (28 cues from `vo/script.md`)
- **Showcase GIF:** `docs/results/video-raw/final/showcase.gif` (960 px wide, 7.0 s closed-loop Arm IK)
- **Reproduce:** `npm run video:final && npm run video:vo`
- **Duration note:** Total runtime is **127.93 s** (**+7.93 s** over 2:00) because the 9 trimmed narration tracks alone total **120.56 s** of speech; zero speech was cut or time-stretched.

| # | Section Time | Sec Dur | Voice Time | Voice Dur | Margin to XF | Section | On-Screen Caption |
| ---: | --- | ---: | --- | ---: | ---: | --- | --- |
| 01 | `0:00.0 – 0:06.6` | 6.59 s | `0:00.3 – 0:06.1` | 5.76 s | 0.36 s | **Title card** | Gundam Hangar — CS184 Final Project |
| 02 | `0:06.6 – 0:14.9` | 8.35 s | `0:06.9 – 0:14.4` | 7.52 s | 0.36 s | **Sentinel bind-pose orbit** | A posable, equippable mecha running in the browser (Three.js) |
| 03 | `0:14.9 – 0:26.7` | 11.78 s | `0:15.2 – 0:26.2` | 10.94 s | 0.37 s | **High-to-low texture bake** | High-to-low texture bake: 30k-tri mesh keeps the high-poly detail |
| 04 | `0:26.7 – 0:49.9` | 23.18 s | `0:27.0 – 0:49.4` | 22.36 s | 0.35 s | **Smooth LBS vs. Rigid armor** | Linear blend skinning: armor bends like rubber → Rigid hard-surface rig: armor stays solid, cuts at seams → Edge strain: LBS up to 10.4% vs rigid ~0 |
| 05 | `0:49.9 – 1:00.9` | 10.98 s | `0:50.2 – 1:00.3` | 10.14 s | 0.37 s | **Socket equipment chain** | Socket chain: M_world = M_joint · M_socket · M_offset |
| 06 | `1:00.9 – 1:36.3` | 35.45 s | `1:01.2 – 1:35.8` | 34.62 s | 0.36 s | **Two-bone analytic IK & foot planting** | Two-bone analytic IK (law of cosines + pole vector) · Out-of-reach extension · FK crouch: feet slide ~93 mm · Foot planting IK: feet stay planted (0 mm) |
| 07 | `1:36.3 – 1:50.9` | 14.52 s | `1:36.6 – 1:50.3` | 13.68 s | 0.36 s | **Squad spline & Blend vs. Cut** | Squad spline + 0.3 s blend: cut peak 239°/s → blend 31°/s |
| 08 | `1:50.9 – 2:00.8` | 9.92 s | `1:51.2 – 2:00.2` | 9.06 s | 0.38 s | **Evaluation plots (T11)** | ~1 ms per frame on M4 Pro; IK adds ~0.1 ms · Cut vs 0.3 s blend: no velocity spike (239°/s → 31°/s) |
| 09 | `2:00.8 – 2:07.9` | 7.16 s | `2:01.1 – 2:07.6` | 6.48 s | 0.38 s | **Hero shot & end card** | Try the live demo in your browser + demo/repo URLs |
