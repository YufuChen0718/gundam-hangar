#!/usr/bin/env python3
"""Plot T11 evaluation figures from docs/results/t11-*.csv.

Outputs:
  - docs/results/t11-frametime-boxplot.png
  - docs/results/t11-transition-cut-vs-blend.png
"""

from __future__ import annotations

import csv
import os
from collections import defaultdict
from pathlib import Path

os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib-gundam-hangar")

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

RESULTS = Path("docs/results")

CONFIG_ORDER = [
    ("sentinel_rigid", "Sentinel\nRigid"),
    ("sentinel_lbs", "Sentinel\nSmooth LBS"),
    ("sentinel_ik_arm", "Sentinel\n+ Arm IK"),
    ("sentinel_ik_arm_leg", "Sentinel\n+ Arm & Leg IK"),
    ("sentinel_shadows_off", "Sentinel\nShadows OFF"),
    ("legacy_lbs", "Legacy (9.9k)\nSmooth LBS"),
]


def plot_frametime_boxplot() -> None:
    samples_by_cfg: dict[str, list[float]] = defaultdict(list)
    with (RESULTS / "t11-perf-samples.csv").open("r", newline="") as f:
        for row in csv.DictReader(f):
            samples_by_cfg[row["config_id"]].append(float(row["frame_ms"]))

    labels: list[str] = []
    data: list[np.ndarray] = []
    for cfg_id, label in CONFIG_ORDER:
        vals = samples_by_cfg.get(cfg_id, [])
        if vals:
            labels.append(label)
            data.append(np.array(vals, dtype=float))

    fig, ax = plt.subplots(figsize=(10.5, 5.2), dpi=180)
    bp = ax.boxplot(
        data,
        tick_labels=labels,
        showfliers=False,
        whis=(5, 95),
        patch_artist=True,
        widths=0.52,
        medianprops=dict(color="#d94f3d", linewidth=2.0),
        boxprops=dict(facecolor="#4c78a8", alpha=0.72, edgecolor="#1f3b5c"),
        whiskerprops=dict(color="#1f3b5c", linewidth=1.3),
        capprops=dict(color="#1f3b5c", linewidth=1.3),
    )
    _ = bp

    for idx, arr in enumerate(data, start=1):
        med = float(np.median(arr))
        p95 = float(np.percentile(arr, 95))
        y_top = float(np.percentile(arr, 95))
        ax.text(
            idx,
            y_top + 0.35,
            f"med {med:.2f} ms\np95 {p95:.2f} ms",
            ha="center",
            va="bottom",
            fontsize=8.5,
            color="#222222",
        )

    ax.axhline(16.67, color="#888888", linestyle="--", linewidth=1.0, label="60 Hz budget (16.67 ms)")
    ax.axhline(8.33, color="#4e9a62", linestyle=":", linewidth=1.0, label="120 Hz budget (8.33 ms)")
    ax.set_ylabel("Frame time (ms)  [whiskers = 5th–95th percentile]")
    ax.set_title("T11 Rendering Performance Across Configurations (Headed Chrome, 1600×900, 2×10 s)")
    ax.grid(axis="y", alpha=0.28)
    ax.legend(loc="upper right", frameon=True, fontsize=8.5)
    y_max = max(float(np.percentile(arr, 95)) for arr in data)
    ax.set_ylim(0, max(20.0, y_max + 3.2))
    fig.tight_layout()
    out = RESULTS / "t11-frametime-boxplot.png"
    fig.savefig(out)
    plt.close(fig)
    print(f"Wrote {out}")


def plot_transition_cut_vs_blend() -> None:
    series: dict[str, dict[str, list[float]]] = {
        "cut": {"t": [], "ang": [], "vel": []},
        "blend": {"t": [], "ang": [], "vel": []},
    }
    with (RESULTS / "t11-transition.csv").open("r", newline="") as f:
        for row in csv.DictReader(f):
            mode = row["mode"]
            if mode not in series:
                continue
            series[mode]["t"].append(float(row["t_rel_switch_s"]))
            series[mode]["ang"].append(float(row["rightShoulder_deg"]))
            series[mode]["vel"].append(float(row["rightShoulder_vel_deg_s"]))

    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(9.6, 6.2), dpi=180, sharex=True)

    ax1.axvline(0.0, color="#666666", linestyle="--", linewidth=1.0, label="Switch idle → aim (t = 0 s)")
    ax1.axvspan(0.0, 0.3, color="#e6b36a", alpha=0.16, label="Blend window (0.30 s)")
    ax1.plot(series["cut"]["t"], series["cut"]["ang"], color="#d94f3d", linewidth=1.8, label="Cut (instant)")
    ax1.plot(series["blend"]["t"], series["blend"]["ang"], color="#2e6fba", linewidth=2.1, label="Blend (0.3 s smoothstep slerp)")
    ax1.set_ylabel("rightShoulder angle (°)")
    ax1.set_title("T11 Transition Continuity: Cut vs. Blend (idle → aim)")
    ax1.grid(alpha=0.28)
    ax1.legend(loc="lower right", fontsize=8.5)

    ax2.axvline(0.0, color="#666666", linestyle="--", linewidth=1.0)
    ax2.axvspan(0.0, 0.3, color="#e6b36a", alpha=0.16)
    ax2.plot(series["cut"]["t"], series["cut"]["vel"], color="#d94f3d", linewidth=1.6, label="Cut angular velocity")
    ax2.plot(series["blend"]["t"], series["blend"]["vel"], color="#2e6fba", linewidth=1.9, label="Blend angular velocity")
    ax2.set_xlabel("Time relative to action switch (s)")
    ax2.set_ylabel("Angular velocity (°/s)")
    ax2.grid(alpha=0.28)
    ax2.legend(loc="upper right", fontsize=8.5)
    ax2.set_xlim(-0.55, 1.35)

    fig.tight_layout()
    out = RESULTS / "t11-transition-cut-vs-blend.png"
    fig.savefig(out)
    plt.close(fig)
    print(f"Wrote {out}")


if __name__ == "__main__":
    plot_frametime_boxplot()
    plot_transition_cut_vs_blend()
