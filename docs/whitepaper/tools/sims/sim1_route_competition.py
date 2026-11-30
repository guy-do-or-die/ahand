"""Sim 1. Competition between routes that reach the same giver.

Model (judgement: a stylised model, not Core):
  - A giver receives the same Hand through 1 + N routes, N ~ Poisson(lam), independent.
  - On each route one holder (the last one before the giver) chooses its margin m in [0, M],
    not knowing how many other routes reach the giver. M is the most the route can keep
    (claim that reached it minus what the giver needs, or minus minClaimBps).
  - The giver takes the route that leaves it the largest claim, i.e. the smallest margin.
  - The holder gets m if its route wins, 0 otherwise.

Claim (proved in the whitepaper, section 4.4): the unique symmetric equilibrium is mixed, with CDF
  F(m) = 1 - ln(M/m)/lam  on [M e^-lam, M],
expected payoff M e^-lam and expected margin M (1 - e^-lam)/lam.
This script checks it numerically: (a) the payoff of every pure margin against opponents drawn
from F is flat on the support and lower outside it; (b) the closed forms match Monte Carlo.
"""
import numpy as np

rng = np.random.default_rng(20261120)
M = 1.0


def sample_F(lam, size):
    # inverse CDF: F(m) = u  ->  m = M exp(-lam (1 - u))
    u = rng.random(size)
    return M * np.exp(-lam * (1.0 - u))


def payoff_of_pure(m, lam, trials=200_000):
    n = rng.poisson(lam, trials)
    wins = np.ones(trials, dtype=bool)
    maxn = n.max()
    if maxn > 0:
        opp = sample_F(lam, (trials, maxn))
        mask = np.arange(maxn)[None, :] < n[:, None]
        beaten = (opp < m) & mask  # an opponent with a smaller margin wins
        wins = ~beaten.any(axis=1)
    return m * wins.mean()


def main():
    print("lam | E[margin] formula | MC | payoff formula M e^-lam | payoff of pure m (support / outside)")
    for lam in [0.5, 1, 2, 3, 5, 10]:
        ef = M * (1 - np.exp(-lam)) / lam
        emc = sample_F(lam, 400_000).mean()
        pay = M * np.exp(-lam)
        lo = M * np.exp(-lam)
        inside = [payoff_of_pure(m, lam) for m in np.linspace(lo, M, 5)]
        outside = payoff_of_pure(lo / 2, lam)
        print(f"{lam:>4} | {ef:.4f} | {emc:.4f} | {pay:.4f} | "
              + " ".join(f"{p:.4f}" for p in inside) + f" / {outside:.4f}")

    # What the giver gets: the smallest margin among 1+N routes.
    print("\nlam | P(only one route) | E[margin the giver pays] | as share of M")
    for lam in [0.5, 1, 2, 3, 5, 10]:
        t = 200_000
        n = rng.poisson(lam, t)
        maxn = n.max()
        own = sample_F(lam, t)
        best = own.copy()
        if maxn > 0:
            opp = sample_F(lam, (t, maxn))
            opp[np.arange(maxn)[None, :] >= n[:, None]] = np.inf
            best = np.minimum(own, opp.min(axis=1))
        print(f"{lam:>4} | {np.exp(-lam):.3f} | {best.mean():.4f} | {best.mean() / M:.1%}")


if __name__ == "__main__":
    main()
