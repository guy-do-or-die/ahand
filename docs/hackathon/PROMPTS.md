# Prompts

ETHGlobal asks for the prompts and planning files behind AI-written work. This page gives the chain
of prompts that produced the sealed reader, in the order they ran, and the brief one build session
received, as an example of all of them. Personal paths, private notes and the author's own words
are left out; where a prompt pointed at a private file, the file is named by what it holds.

## The chain

1. **Ideas.** The author asked for what aHand should build for this hackathon. A multi-agent
   workflow (about 45 agents: scouting, a dozen ideas, eight concepts, three judges per concept, a
   red team on the top three) recommended a first direction; the author did not take it as it was.
2. **Weaknesses.** A second workflow (about 40 agents: six finders, a map of aHand's weak points,
   one analysis per weakness, three candidate builds, four judges, a red team) asked where agents
   actually help aHand. Its answer was the first weakness: a raiser can read an answer and refund.
   The sealed reader is the build it proposed for that.
3. **Scouting.** Six sessions, one part of the design each, every claim marked as run (an anvil
   fork, `cast`, a read-only call, a benchmark), read in code or docs, or unchecked: the TEE and the
   model gateway on Phala, ENSv2 on Sepolia, the guard on Base, the spam filter, the raiser's page,
   the costs.
4. **Merge.** One session merged the six reports into one design.
5. **Red teams.** Five sessions attacked the merged design, each from one side, among them a raiser
   who wants to read for free, the operator, and someone with power over the ENS names.
6. **Specification.** One session wrote the final specification from the design and the attacks:
   the trust model, every attack and how it is closed or why it remains a limit, the flow, the ENS
   tree, the contracts, the verifier, the helper's check, the demo, the ladder with cut lines, the
   sessions, and four decisions for the author. A critic session reviewed it; the author answered
   the four decisions ([the plan](PLAN.md#decisions-taken-before-the-build)).
7. **Build.** The integrating session split the specification into sessions with files that do not
   overlap ([who built what](PLAN.md#who-built-what)) and gave each the brief below, with its own
   task.

## One brief, as given (session S7, demo and docs)

The shared background every build session received:

> ETHGlobal Agentic Markets hackathon, Continuity track, deadline Sun 6 Dec 17:00 UTC. aHand
> (public repo) builds "Sealed Reader": in an opt-in guarded Hand, answers are sealed to the
> asker's verifier agent in a TEE (Phala) that checks hidden-fact fields by code, shows
> content-free cards, and a per-person guard clone pays on the asker's Pick or the verifier's award
> at the deadline; words reveal only after Thanked. ENS (Ethereum Sepolia v2) gives discovery and
> per-Hand names. The owner accepted all spec recommendations on 5 Dec ~11:30 UTC. Branch
> `sealed-reader` (pushed; already has the guard contracts and shared interfaces
> `packages/judge/src/api.ts`, `packages/sdk/src/guard-names.ts`) is the integration branch; the
> parent session merges every session's branch without squash. Rules: commits small, one line
> `type: sentence`, NO Co-Authored-By or any attribution trailer; public repo: no owner quotes, no
> home paths, no knowledge files copied; never push, never checkout/stash/switch branches outside
> your worktree; fresh worktree set-up: `bun install`; if you rename tests, ids or paths run
> `bun run test:docs`. Reply to the owner in Russian; code and commits in English.

The task:

> You are session S7 of the "Sealed Reader" build. Read the spec (§9, §10.3 "Continuity hygiene",
> §11, §2) and the prize notes. Your files only: `tools/sealed/**` (demo scripts: the Aigerim
> search with an impostor, the Lima scenario, a flood of 200 junk answers, reverting attacks, the
> «invalid MAC» shot where the asker's own key cannot open a sealed answer), `docs/guard.md`,
> `docs/hackathon/{PLAN,AI,PROMPTS}.md`, the README section (compare links `bdd6de08...0f4129e3`
> = site work in the window, not claimed, and `0f4129e3...sealed-reader` = this submission;
> ahand.eth registration commit `c57f12b7` after the rebase, author date 3 Dec 21:39 UTC;
> three-part table code / attested compose / ENS at runtime; honest limits; predecessors). AI
> attribution: tools, models, what AI wrote, what the human decided; the runtime verifier model is
> separate from AI help in code. The video script goes to the private notes. The agent's public
> name is being chosen (now `judge` in code; candidates hold/glove/vouch): in docs, write it
> through one term you can replace in a single pass. Done = scripts run against S3's stand when it
> exists, docs written, small commits, report.

The other build sessions received the same background and a task of the same shape: their files,
what done means, the hours they had.
