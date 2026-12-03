# T15 Evaluation — Quaternion Spline Interpolation (Method M4)

## Result in three sentences

Piecewise slerp is smooth inside one segment, but each segment carries its own velocity, so the current easeInOut baseline brings the right shoulder to a full stop at every keyframe (`0.00 °/s`). We implement Shoemake's **squad**: each key gets a control quaternion built from the incoming and outgoing time-scaled tangents, adjacent quaternions are sign-aligned (`q` vs `-q`), and the segment is sampled as two blended slerps. The 480 Hz plot below shows slerp touching zero at `0.8`, `1.6`, `2.4` and `3.2 s`, while the spline keeps `0.63 °/s` through those keys and changes speed smoothly.

![Right-shoulder angular speed for slerp and spline](t15-spline-angular-velocity.png)

## Method

**Problem.** Slerp interpolates between `q_i` and `q_{i+1}` with a constant-speed geodesic. It passes through the keys but does not share a tangent with the next segment, so the joint stops (with easeInOut) or changes speed abruptly (with linear easing) at every key.

**Squad.** For a segment `i -> i+1`, let `u ∈ [0,1]`:

```
slerp(q0, q1, u) = q0 * exp(u * log(q0^-1 q1))
squad(q0, q1, s0, s1, u) =
    slerp( slerp(q0, q1, u), slerp(s0, s1, u), 2u(1-u) )
```

The control quaternions `s0`, `s1` are not authored poses. They encode the tangent at each end of the segment.

**Uneven key spacing.** A single control per key is enough only when every segment has the same duration. Our clips have uneven keys (`aim`, `swing`), so we compute a time tangent at each key and use separate controls for the incoming and outgoing segment:

```
T_i        = ( log(q_i^-1 q_{i+1}) / di  -  log(q_i^-1 q_{i-1}) / d_{i-1} ) / 2
s_i^out    = q_i     * exp( ( T_i    * di - A_i ) / 2 )
s_{i+1}^in = q_{i+1} * exp( ( A_i - T_{i+1} * di ) / 2 )
A_i        = log(q_i^-1 q_{i+1})
```

With equal durations this reduces exactly to Shoemake's standard squad controls. Because the controls are scaled by segment duration, `dq/dt` matches on both sides of every key even when the key times are uneven. Loop clips wrap to the second and second-to-last key; open clips duplicate the endpoint.

**Sign handling.** `q` and `-q` are the same rotation. Before computing tangents we flip each key quaternion onto the same hemisphere as its predecessor (`dot(q_i, q_{i-1}) >= 0`), and every relative rotation is aligned to the shorter arc before taking the logarithm. Without this, a key stored as `-q` makes the tangent take the long way around.

**Integration.**

| File | Change |
|---|---|
| `src/animation/samplePose.ts` | `squad`, quaternion `log` / `exp`, sign alignment, time-aware controls, spline sampling |
| `src/animation/clips.ts` | `interpolation: 'slerp' \| 'spline'` on `Clip`, default `'slerp'` |
| `src/animation/animator.ts` | `setInterpolation()` applies to every clip; `interpolation` getter |
| `src/app/state.ts`, `commands.ts` | shared state and `setInterpolation` command |
| `src/ui/desktopPanel.ts` | **Slerp (baseline) / Spline (squad)** toggle in the Pose tab |
| `tests/animation.test.ts` | keyframe pass-through, C1 velocity, `q`/`-q`, frame-rate independence, all clips |

## Evaluation

- Clip: `idle` (`3.2 s`, looping, keys every `0.8 s`).
- Joint: `rightShoulder`.
- Sampling: `480 Hz` (`1,536` samples); angular speed is the angle of the relative quaternion between consecutive samples divided by `dt`.
- Data: `docs/results/t15-spline-angular-velocity.csv`
- Summary: `docs/results/t15-spline-summary.json`

| Quantity | Slerp + easeInOut | Squad spline |
|---|---:|---:|
| Mean angular speed | `3.75 °/s` | `3.77 °/s` |
| Maximum angular speed | `7.50 °/s` | `7.19 °/s` |
| Speed at internal keyframes (mean) | `0.00 °/s` | `0.63 °/s` |
| Maximum angular acceleration (finite difference) | `37.31 °/s²` | `32.64 °/s²` |

The mean and peak speeds are almost identical because both curves travel the same rotations. The difference is at the keyframes: slerp repeats a stop four times per loop, while the spline keeps a nonzero, continuous velocity. The acceleration table is a secondary check; the visible artifact is the repeated zero-speed dip in the plot.

A separate check on the unevenly spaced `aim` and `swing` clips shows that the time-aware controls reduce the left/right angular-speed difference at internal keys to `0.003–0.15 °/s` (finite-difference error), so the C1 property holds in seconds, not only in the normalized segment parameter.

## Reproduce

```bash
npm run eval:spline                     # writes the CSV and summary JSON
python scripts/plot_spline_evaluation.py  # writes the PNG and SVG
```

The plotting script needs Python with `matplotlib`; it is only for regenerating the figure. The app, tests, and build do not depend on it.

## Limitations

- Slerp still overshoots less than the spline near sharp direction changes; the spline can pass slightly outside the authored key values (normal Catmull-Rom behavior). Joint limits are applied after sampling, so a large overshoot would be clamped.
- The current action clips are short and hand-authored; the spline is not tested on long motion-capture clips with many closely spaced keys.
- Endpoint tangents are one-sided (duplicated endpoint), so a non-looping clip starts and ends with half the first/last segment's average speed rather than at rest. The `0.3 s` blend in the Animator hides this at action switches.
