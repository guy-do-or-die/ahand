"""Sim 2b. Which minClaimBps floor works best, by reward size (same model as Sim 2, DP only).

For each reward R (units: the most a giver may need = 1) sweep the floor and print the success
probability at every other floor, plus the range of floors whose success reaches 99% of the
reachable success."""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sim2_margin_tree import ahand_success, max_success, GRID

b, n, e, D = 3.0, 300, 0.002, 6
p = 1 / n
top = max_success(b, p, D)
print(f"b={b} n={n} e={e} D={D}; reachable success {top:.3f}")
print("R | 1/R (giver's need as share) | floor -> success ... | floors reaching 99% of reachable")
floors = np.round(np.arange(0.0, 0.96, 0.05), 2)
for R in [1.25, 1.5, 2.0, 3.0, 4.0, 10.0]:
    res = []
    for f in floors:
        s, _, _ = ahand_success(b, p, R, e, D, f)
        res.append(s)
    res = np.array(res)
    ok = floors[res >= 0.99 * top]
    best = f"{ok.min():.2f}..{ok.max():.2f}" if len(ok) else "none"
    print(f"{R} | {1 / R:.2f} | " + " ".join(f"{f:.2f}:{s:.2f}" for f, s in zip(floors[::2], res[::2])) + f" | {best}")
