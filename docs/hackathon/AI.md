# How AI was used

ETHGlobal asks every team to say how it used AI. Two different things are called "AI" in this
project, and they are kept apart here:

1. **AI help in building it:** coding agents that wrote most of the code, tests, scripts and docs.
2. **The model inside the product:** the language model the mod calls at run time to veto a pass.

## 1. AI help in building

**Tools.** Claude Code (Anthropic), in its desktop app, running Claude models (Claude Opus 5.5 for
the build sessions). Several sessions ran in parallel, each in its own git worktree with its own
files and its own branch; one integrating session replayed their commits one by one onto `am` as
a linear history, each step its own commit.

**What AI did:**

- **Research and design, before code.** Reading the prize pages and rules; two multi-agent
  workflows, one for ideas and one for aHand's weaknesses; six scouting reports on the parts of the
  design (among them Phala's TEE and model gateway, ENSv2 on Sepolia and the raiser's page); a merged design; five red-team reviews attacking it, among them from the side of the
  raiser, the operator and the ENS names; then the final specification, reviewed by a critic.
  Claims were marked as run (on an anvil fork, with `cast`, a read-only call or a benchmark), read
  in code or docs, or unchecked. The [prompts](PROMPTS.md) give the chain.
- **Prototypes in a private scratch folder,** run against forks: registering and freezing ENSv2
  names and checking who may write what; a spawner for per-Hand names; reading a TDX quote and the
  model gateway's receipts; the cost of a flood of 200 gift wraps; a triage of answers. None of
  these files is in the repository. Their results were rewritten into the repository in small
  commits by the sessions that own those files.
- **The code of the submission:** the guard contracts and their tests, the AHandSpawner and ENS
  scripts, the mod's service and core, the SDK's guarded parts, the envelope's fields, the raiser's
  page, the guarded raise screen, the configuration and CSP, the demo scripts, and these docs. The
  guard's ENS name reader and the app's Ethereum Sepolia configuration were written the same way,
  and so was the build that turns the names off and pins the mod's records on Base Sepolia
  ([what was cut](PLAN.md#what-was-cut-and-why)). The commit history between `0f4129e3` and `am` is
  that work.
- **Review.** A session that did not write the code reads the whole branch for bugs before the
  freeze.

**What the human decided and did:**

- The problem to solve (reading for free) and that the fix must be opt-in and leave Core unchanged.
- Every design decision in the specification: accepted, changed or rejected. Among them: a guard
  clone per person with payout by the agent at the deadline; hidden facts as fields checked by
  code; no custom ENS resolver and no names for users this weekend; ready-made products over
  custom protocols and relays.
- Everything that holds money or keys: the ENS set-up under `ahand.eth` and the guard factory's
  deploy, sent from the owner's own keystore; the Phala account and its API key. Keys and
  passwords were typed by the human only.
- Review of each session's work as it landed on `am`, the demo, the video (recorded in the
  owner's own voice) and the submission.

**Before the window.** aHand itself (Core, the SDK, the app, the site) existed before the
hackathon and was also built with AI help. That work is not claimed here; the README's section
says where the line is.

## 2. The model inside the product

The mod calls a language model for one narrow job: given an answer's text with every
hidden value removed, and the public rule, return enums about the answer's form (is each public
item met; who speaks; any contradiction; any instruction to the mod). Code decides the hidden
facts; the model can only turn a pass into a fail or "cannot be checked".

- **Model:** `google/gemma-4-31b-it` (the compose's `MODEL_ID`) through Phala's confidential AI
  gateway, in a GPU TEE, with a signed receipt for every call (no receipt, no verdict). On a
  held-out set of 80 requests it ranked the paid answers highest of the three measured, beside
  `openai/gpt-oss-120b` and `qwen/qwen4-35b-a3b`, which `MODEL_ID` may also name. Reserve: Venice's
  end-to-end encrypted endpoint.
- **Settings:** temperature 0, a seed, a strict JSON schema with no free text; a pass is asked
  twice and a split becomes "cannot be checked". The model's reasoning is dropped inside the
  enclave and never written.
- **Budget:** per Hand and per day; past it, the mod decides by code alone and says so on the card.
- **What it sees:** the gateway and the model's TEE see the answer's text. That is a limit of the
  design, listed in [the guarded Hand's limits](../guard.md#honest-limits).

The run-time model is part of what is being judged as a product. It is not the AI that helped write
the code, and nothing it outputs ends up in the repository.
