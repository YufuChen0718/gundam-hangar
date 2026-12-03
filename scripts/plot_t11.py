#!/usr/bin/env python3
"""Plot T11 evaluation figures from docs/results/t11-*.csv and t11-summary.json.

Outputs:
  - docs/results/t11-frametime-boxplot.png
  - docs/results/t11-transition-cut-vs-blend.png
"""

from __future__ import annotations

import csv
import json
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
    ("sentinel_rigid", "Sentinel\nRigid\n(123 calls)"),
    ("sentinel_lbs", "Sentinel\nSmooth LBS\n(49 calls)"),
    ("sentinel_ik_arm", "Sentinel\n+ Arm IK\n(126 calls)"),
    ("sentinel_ik_arm_leg", "Sentinel\n+ Arm & Leg IK\n(132 calls)"),
    ("sentinel_shadows_off", "Sentinel\nShadows OFF\n(63 calls)"),
    ("legacy_lbs", "Legacy (9.9k)\nSmooth LBS\n(37 calls)"),
]


def plot_frametime_boxplot() -> None:
    summary = json.loads((RESULTS / "t11-summary.json").read_text())
    cap_lifted = bool(summary.get("uncappedCapLifted", False))
    has_gpu = bool(summary.get("gpuTimerAvailable", False)) and int(
        summary.get("gpuSamplesCollected", 0)
    ) > 20

    # If --disable-gpu-vsync lifted the 120 Hz cap, plot uncapped frame time in
    # the top panel; otherwise plot CPU frame-work time (from capped pass) so the
    # boxplot separates configurations instead of showing a flat 8.30 ms vsync wall.
    primary_mode = "uncapped" if cap_lifted else "capped"
    primary_col = "frame_ms" if cap_lifted else "cpu_total_ms"

    primary_by_cfg: dict[str, list[float]] = defaultdict(list)
    stages_by_cfg: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: defaultdict(list)
    )
    gpu_by_cfg: dict[str, list[float]] = defaultdict(list)

    with (RESULTS / "t11-perf-samples.csv").open("r", newline="") as f:
        for row in csv.DictReader(f):
            cfg = row["config_id"]
            if row["mode"] == primary_mode:
                primary_by_cfg[cfg].append(float(row[primary_col]))
            if row["mode"] == "capped":
                for col in ("anim_ms", "fk_ik_ms", "skin_equip_ms", "render_ms", "cpu_total_ms"):
                    stages_by_cfg[cfg][col].append(float(row[col]))
                if row["gpu_ms"]:
                    gpu_by_cfg[cfg].append(float(row["gpu_ms"]))

    labels: list[str] = []
    data: list[np.ndarray] = []
    cfgs_present: list[str] = []
    for cfg_id, label in CONFIG_ORDER:
        vals = primary_by_cfg.get(cfg_id, [])
        if vals:
            cfgs_present.append(cfg_id)
            labels.append(label)
            data.append(np.array(vals, dtype=float))

    fig, (ax1, ax2) = plt.subplots(
        2, 1, figsize=(11.0, 8.2), dpi=180, gridspec_kw={"height_ratios": [1.25, 1.0]}
    )

    ax1.boxplot(
        data,
        tick_labels=labels,
        showfliers=False,
        whis=(5, 95),
        patch_artist=True,
        widths=0.48,
        medianprops=dict(color="#d94f3d", linewidth=2.0),
        boxprops=dict(facecolor="#4c78a8", alpha=0.75, edgecolor="#1f3b5c"),
        whiskerprops=dict(color="#1f3b5c", linewidth=1.3),
        capprops=dict(color="#1f3b5c", linewidth=1.3),
    )

    for idx, arr in enumerate(data, start=1):
        med = float(np.median(arr))
        p95 = float(np.percentile(arr, 95))
        ax1.text(
            idx,
            p95 + max(0.06, p95 * 0.05),
            f"med {med:.2f} ms\np95 {p95:.2f} ms",
            ha="center",
            va="bottom",
            fontsize=8.5,
            color="#222222",
        )

    y_max = max(float(np.percentile(arr, 95)) for arr in data)
    if cap_lifted:
        ax1.set_ylabel("Uncapped frame time (ms)\n[whiskers = 5th–95th pct]")
        ax1.set_title(
            "T11 Uncapped Frame Time Across Configurations (Headed Chrome, Apple M4 Pro, 1600×900)"
        )
        ax1.axhline(
            8.33,
            color="#4e9a62",
            linestyle=":",
            linewidth=1.1,
            label="120 Hz budget (8.33 ms)",
        )
        ax1.legend(loc="upper right", fontsize=8.5)
        ax1.set_ylim(0, max(y_max * 1.32, 2.0))
    else:
        ax1.set_ylabel("CPU frame-work time (ms)\n[whiskers = 5th–95th pct]")
        ax1.set_title(
            "T11 Per-Frame CPU Work Time Across Configurations (120 Hz Vsync-Bound Display, Apple M4 Pro)"
        )
        ax1.set_ylim(0, max(y_max * 1.38, 1.0))
    ax1.grid(axis="y", alpha=0.28)

    # Bottom panel: mean CPU stage breakdown (a–d) + optional hardware GPU time
    x = np.arange(len(cfgs_present))
    w = 0.36 if has_gpu else 0.50
    means_a = np.array([np.mean(stages_by_cfg[c]["anim_ms"]) for c in cfgs_present])
    means_b = np.array([np.mean(stages_by_cfg[c]["fk_ik_ms"]) for c in cfgs_present])
    means_c = np.array([np.mean(stages_by_cfg[c]["skin_equip_ms"]) for c in cfgs_present])
    means_d = np.array([np.mean(stages_by_cfg[c]["render_ms"]) for c in cfgs_present])

    cpu_x = x - w * 0.52 if has_gpu else x
    ax2.bar(cpu_x, means_a, width=w, label="(a) Anim sample + state", color="#72b7b2")
    ax2.bar(cpu_x, means_b, width=w, bottom=means_a, label="(b) FK + IK solve", color="#f58518")
    ax2.bar(
        cpu_x,
        means_c,
        width=w,
        bottom=means_a + means_b,
        label="(c) LBS/rigid upload + sockets",
        color="#e45756",
    )
    ax2.bar(
        cpu_x,
        means_d,
        width=w,
        bottom=means_a + means_b + means_c,
        label="(d) renderer.render() CPU submit",
        color="#4c78a8",
    )
    cpu_totals = means_a + means_b + means_c + means_d
    for xi, tot in zip(cpu_x, cpu_totals):
        ax2.text(xi, tot + 0.02, f"{tot:.2f}", ha="center", va="bottom", fontsize=8)

    if has_gpu:
        gpu_meds = np.array(
            [np.median(gpu_by_cfg[c]) if gpu_by_cfg[c] else 0.0 for c in cfgs_present]
        )
        gpu_x = x + w * 0.52
        ax2.bar(
            gpu_x,
            gpu_meds,
            width=w,
            label="GPU render time (EXT_disjoint_timer_query_webgl2, median)",
            color="#54a24b",
            alpha=0.85,
        )
        for xi, gv in zip(gpu_x, gpu_meds):
            ax2.text(xi, gv + 0.02, f"{gv:.2f}", ha="center", va="bottom", fontsize=8, color="#245c20")

    ax2.set_xticks(x)
    ax2.set_xticklabels(labels)
    ax2.set_ylabel("Time per frame (ms)")
    ax2.set_title(
        "Mean CPU Stage Breakdown (a–d)"
        + (" vs. Hardware GPU Time" if has_gpu else "")
    )
    ax2.grid(axis="y", alpha=0.28)
    ax2.legend(loc="upper right", ncol=2, fontsize=8)
    top2 = max(
        float(np.max(cpu_totals)),
        float(np.max([np.median(gpu_by_cfg[c]) for c in cfgs_present if gpu_by_cfg[c]]))
        if has_gpu
        else 0.0,
    )
    ax2.set_ylim(0, max(top2 * 1.38, 0.8))

    fig.tight_layout()
    out = RESULTS / "t11-frametime-boxplot.png"
    fig.savefig(out)
    plt.close(fig)
    print(f"Wrote {out} (cap_lifted={cap_lifted}, has_gpu={has_gpu})")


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

    ax1.axvline(
        0.0,
        color="#666666",
        linestyle="--",
        linewidth=1.0,
        label="Switch idle → aim (t = 0 s)",
    )
    ax1.axvspan(0.0, 0.3, color="#e6b36a", alpha=0.16, label="Blend window (0.30 s)")
    ax1.plot(
        series["cut"]["t"],
        series["cut"]["ang"],
        color="#d94f3d",
        linewidth=1.8,
        label="Cut (instant)",
    )
    ax1.plot(
        series["blend"]["t"],
        series["blend"]["ang"],
        color="#2e6fba",
        linewidth=2.1,
        label="Blend (0.3 s smoothstep slerp)",
    )
    ax1.set_ylabel("rightShoulder angle (°)")
    ax1.set_title("T11 Transition Continuity: Cut vs. Blend (idle → aim)")
    ax1.grid(alpha=0.28)
    ax1.legend(loc="lower right", fontsize=8.5)

    ax2.axvline(0.0, color="#666666", linestyle="--", linewidth=1.0)
    ax2.axvspan(0.0, 0.3, color="#e6b36a", alpha=0.16)
    ax2.plot(
        series["cut"]["t"],
        series["cut"]["vel"],
        color="#d94f3d",
        linewidth=1.6,
        label="Cut angular velocity",
    )
    ax2.plot(
        series["blend"]["t"],
        series["blend"]["vel"],
        color="#2e6fba",
        linewidth=1.9,
        label="Blend angular velocity",
    )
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
