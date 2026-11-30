"""Sim 3. Does a raiser's public record protect givers? Thank rate from Core facts vs. givers'
testimony, against raisers who never pay real givers and against defamation by fake givers.

Toy agent-based model (judgement; parameters assumed, not field data):
  - 1,000 raisers, 80% honest, 20% cheaters. Each raises 20 Hands one after another.
  - For each Hand a capable giver appears with probability 0.6. Before working it looks at the
    raiser's record and works only if P(raiser pays) * claim >= cost; claim/cost = 1.5, so it needs
    P(pays) >= 2/3. Prior P(honest) = 0.8.
  - Honest raisers thank a giver who worked; otherwise the Hand is refunded at expiry.
  - Cheaters never pay a real giver. "Naive" cheaters let the Hand be refunded. "Launderers" thank a
    second wallet of their own every time (Core cannot tell: GiverIsRaiser compares addresses), which
    costs only gas (under a cent on Base; the whitepaper's appendix A has the measured prices).
  - Metrics a giver may read:
      none        - prior only;
      thank-rate  - Bayesian update on thanked/refunded outcomes, which Core facts show;
      testimony   - a giver who worked and was not paid publishes a signed complaint that names the Give
                    it delivered (an app-level receipt: delivery timestamp). Honest raisers also get fake
                    complaints from Sybil "givers" on public Hands at rate s per Hand; a trust filter
                    (complaints only from accounts the reader's trust graph reaches) removes a share eta.
Outputs: share of real work that went unpaid; honest raisers' share of Hands that got help.
"""
import numpy as np

rng = np.random.default_rng(42)
NR, T, H = 1000, 20, 0.8
P_GIVER, NEED = 0.6, 2 / 3


def run(metric, cheater_kind, s=0.0, eta=0.0):
    honest = rng.random(NR) < H
    worked = unpaid = honest_helped = honest_hands = 0
    for r in range(NR):
        logodds = np.log(H / (1 - H))  # log P(honest)/P(cheat)
        for t in range(T):
            p_h = 1 / (1 + np.exp(-logodds))
            giver = rng.random() < P_GIVER
            works = giver and p_h >= NEED
            if honest[r]:
                honest_hands += 1
                honest_helped += works
            if works:
                worked += 1
                if not honest[r]:
                    unpaid += 1
            # what becomes public
            if honest[r]:
                thanked = works
                complaint = rng.random() < s * (1 - eta)
            else:
                thanked = cheater_kind == "launder"
                complaint = works or (rng.random() < s * (1 - eta))
            if metric == "thank-rate":
                # likelihoods the reader assumes: honest thanks iff helped (P_GIVER*works-rate),
                # a naive cheater never thanks. The reader cannot model launderers (they look honest).
                ph_thank = P_GIVER if p_h >= NEED else 0.0
                pc_thank = 0.0 + 1e-6
                if thanked:
                    logodds += np.log((ph_thank + 1e-6) / pc_thank)
                else:
                    logodds += np.log((1 - ph_thank + 1e-6) / (1 - pc_thank))
            elif metric == "testimony":
                eff = s * (1 - eta)
                ph_c = eff
                pc_c = (P_GIVER if works else 0) + (1 - (P_GIVER if works else 0)) * eff
                if complaint:
                    logodds += np.log((ph_c + 1e-6) / (pc_c + 1e-6))
                else:
                    logodds += np.log((1 - ph_c + 1e-6) / (1 - pc_c + 1e-6))
            logodds = float(np.clip(logodds, -30, 30))
    return unpaid / max(worked, 1), honest_helped / honest_hands


def main():
    rows = [
        ("none", "naive", 0, 0),
        ("none", "launder", 0, 0),
        ("thank-rate", "naive", 0, 0),
        ("thank-rate", "launder", 0, 0),
        ("testimony", "launder", 0, 0),
        ("testimony", "launder", 0.1, 0),
        ("testimony", "launder", 0.3, 0),
        ("testimony", "launder", 0.3, 0.9),
    ]
    print("metric | cheaters | fake complaints s | trust filter eta | unpaid share of real work | honest raisers' Hands helped")
    for m, k, s, eta in rows:
        u, hh = run(m, k, s, eta)
        print(f"{m} | {k} | {s} | {eta} | {u:.1%} | {hh:.1%}")


if __name__ == "__main__":
    main()
