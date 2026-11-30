"""Plot T15 angular speed: piecewise slerp vs squad spline.

Run from the repository root after `npm run eval:spline`:
    python scripts/plot_spline_evaluation.py
"""

import csv
import json
from pathlib import Path

import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "docs" / "results"
CSV_PATH = RESULTS / "t15-spline-angular-velocity.csv"
SUMMARY_PATH = RESULTS / "t15-spline-summary.json"
PNG_PATH = RESULTS / "t15-spline-angular-velocity.png"
SVG_PATH = RESULTS / "t15-spline-angular-velocity.svg"

SURFACE = "#ffffff"
INK = "#191919"
MUTED = "#666666"
GRID = "#e7e7e7"
AXIS = "#c2c2c2"
SLERP = "#257de0"
SPLINE = "#f47230"

plt.rcParams.update(
    {
        "font.family": "sans-serif",
        "font.sans-serif": ["Segoe UI", "DejaVu Sans", "Arial"],
        "svg.fonttype": "path",
    }
)

with CSV_PATH.open(newline="") as f:
    rows = list(csv.DictReader(f))
times = [float(r["time_s"]) for r in rows]
slerp = [float(r["slerp_deg_per_s"]) for r in rows]
spline = [float(r["spline_deg_per_s"]) for r in rows]

summary = json.loads(SUMMARY_PATH.read_text())
key_times = summary["internalKeysS"]
slerp_keys = summary["slerp"]["speedAtInternalKeysDegPerS"]
spline_keys = summary["spline"]["speedAtInternalKeysDegPerS"]
slerp_key_mean = sum(slerp_keys) / len(slerp_keys)
spline_key_mean = sum(spline_keys) / len(spline_keys)

fig, ax = plt.subplots(figsize=(10, 5.4), facecolor=SURFACE)
ax.set_facecolor(SURFACE)

for t in key_times:
    ax.axvline(t, color=GRID, linewidth=1.0, zorder=0)

ax.plot(
    times,
    slerp,
    color=SLERP,
    linewidth=2.0,
    label="Piecewise slerp + easeInOut (baseline)",
    zorder=3,
)
ax.plot(
    times,
    spline,
    color=SPLINE,
    linewidth=2.0,
    label="Squad spline (C¹)",
    zorder=3,
)
ax.plot(
    key_times,
    slerp_keys,
    "o",
    markersize=6,
    color=SLERP,
    markeredgecolor=SURFACE,
    markeredgewidth=1.4,
    zorder=4,
)
ax.plot(
    key_times,
    spline_keys,
    "o",
    markersize=6,
    color=SPLINE,
    markeredgecolor=SURFACE,
    markeredgewidth=1.4,
    zorder=4,
)

ax.set_xlim(0, summary["durationS"])
ax.set_ylim(0, 8.2)
ax.set_xticks([0, *key_times, summary["durationS"]])
ax.set_xticklabels(["0", *[f"{t:g}" for t in key_times], f"{summary['durationS']:g}"])
ax.set_yticks([0, 2, 4, 6, 8])
ax.set_xlabel("Time (s)", color=MUTED, fontsize=10)
ax.set_ylabel("Angular speed (°/s)", color=MUTED, fontsize=10)
ax.tick_params(colors=MUTED, labelsize=9, length=0)
ax.grid(axis="y", color=GRID, linewidth=0.8, linestyle="-")
ax.set_axisbelow(True)
for side in ("top", "right"):
    ax.spines[side].set_visible(False)
for side in ("left", "bottom"):
    ax.spines[side].set_color(AXIS)
    ax.spines[side].set_linewidth(0.8)

ax.legend(
    loc="upper right",
    frameon=False,
    fontsize=9.5,
    labelcolor=INK,
    handlelength=1.8,
    borderaxespad=0.2,
)
ax.text(
    0.012,
    0.96,
    f"At keyframes: slerp {slerp_key_mean:.2f}°/s, spline {spline_key_mean:.2f}°/s",
    transform=ax.transAxes,
    va="top",
    color=MUTED,
    fontsize=9,
)

fig.text(
    0.075,
    0.955,
    "Right-shoulder angular speed — idle clip",
    fontsize=15,
    fontweight="semibold",
    color=INK,
)
fig.text(
    0.075,
    0.912,
    "The slerp baseline stops at every keyframe. The squad spline keeps moving through them.",
    fontsize=10,
    color=MUTED,
)
fig.subplots_adjust(left=0.075, right=0.97, bottom=0.12, top=0.84)

fig.savefig(PNG_PATH, dpi=160, facecolor=SURFACE)
fig.savefig(SVG_PATH, facecolor=SURFACE)
print(f"Wrote {PNG_PATH}")
print(f"Wrote {SVG_PATH}")
