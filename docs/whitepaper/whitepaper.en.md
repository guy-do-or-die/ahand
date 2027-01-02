---
title: "aHand: help that travels hand to hand"
subtitle: "Studies, decisions and game theory behind a protocol of thanks along a chain of people"
version: "0.1.1"
date: "2026-12-31"
status: "Draft"
authors: "The aHand project"
license: "CC BY 4.0"
abstract: "People have always found help through people they know, but chains of acquaintances often break: people stop passing a request on for lack of interest or of a reason to. aHand locks a reward for a request in an immutable contract, lets every person who passes the link on set their own margin, and pays everyone on the route with one thank, if the raiser decides to thank. This paper gathers the studies aHand relies on, from the small-world experiments and query incentive networks to the gift and Sybil-proof reputation, the game-theoretic analysis of the protocol and its record layer, the decisions taken on that basis, what aHand does not solve, and the measurements the first experiment will make."
---

This document gathers everything aHand stands on: the studies, the models and measurements, the decisions taken on their basis, and the game-theory reasoning. It will grow with the experiment. Every version says what changed (appendix B).

**How to read the labels.** **[study]** is a published result checked against its primary source (list in section 9). **[proved]** is a claim with a proof under the stated assumptions. **[measured]** is a test on the real contract. **[simulation]** is a number from our own model with chosen parameters: it shows order and direction, not a forecast. The models and their outputs are in `docs/whitepaper/tools/sims`. **[judgement]** is a conclusion without proof, or taste. **[web]** is a fact from news or public pages, not from a study. **[Core's code]** and **[Signals' code]** are read from that contract's source. A tag may add a note after a comma: **[study, abstract]** means only the abstract was read, **[study, secondary]** that the original was not accessible and a reliable secondary account was used. Money is priced at 3 December 2026: ETH \$1,563, Base 0.006 gwei, Ethereum 0.2 gwei (the median of that day's blocks). The Base fee for L1 data is not included.

**Terms.** This paper uses the protocol's own names. aHand's screens use plainer words, listed on the right.

| Term | What it is | On aHand's screens |
|---|---|---|
| Hand | a request with a reward locked in Core | hand |
| raise, raiser | to put up a Hand, and the person who put it up | Raise a hand, raiser |
| Shake, shaker | one pass of the link, signed with the link's key, and the person who made it | Pass it on, — |
| margin | what a shaker keeps from the reward | the screen's phrase "keep a share" |
| route | the chain of Shakes from the raiser to the giver | route |
| public, unlisted, hidden | who can see a Hand. A public Hand's words may be read and listed by anyone. An unlisted or hidden one is listed nowhere and travels only by its link: an unlisted link's preview shows the title, a hidden one's shows nothing | Who can see it: Public, Unlisted, Hidden |
| Give, giver | the giver's signed acceptance of a route, and the person who helps (in Core, the Give's `signer`) | I can help, helper |
| claim, `minClaimBps` | the fraction of the reward, in basis points, that reaches a point of the route. `minClaimBps` is the giver's minimum claim | — |
| thank | the raiser's one transaction that pays everyone on the route | Say thanks |
| refund | the whole reward going back to the raiser from expiry on | Send the reward back |
| Signals ✋ 🤝 🙏 🙌 👍 👎 | the records of the Signals contract: ✋, 🤝, 🙏 and 🙌 for taking part, 👍 only from a donation, 👎 only when paid for | — |
| tip, Tip | money anyone adds for a route and the Give at its end, from their own wallet, split as a thank splits a reward, and the add-on contract that sends it | Tip 🫰 |
| donation, donee, measure | money a side of a thanked Hand gives away, the raiser's or the giver's, the listed address it goes to, and the token it is measured in (USDC today) | — |


## 0. In short

1. **People have always found each other through people they know.** Word of mouth, six degrees of separation, pay it forward. aHand does it with one link: a request with a reward travels from person to person, and if the raiser decides to thank, one thank pays everyone on the way.
2. **Short paths are common, but chains break.** Letter and email experiments showed that short paths between people exist, yet only a few chains reach the target: people simply stop passing them on. This is the problem aHand works on. People already pass requests on out of reciprocity, reputation and curiosity. aHand adds one more reason, a claim on the reward that pays itself, and creates no new connections.
3. **The reward pays for the chain, not for the work.** Core, the immutable contract at the base, holds the reward and pays exactly for the introduction: each shaker gets their margin, the giver gets the rest. The work that starts after the introduction is agreed and paid separately, as in life. Add-ons built over Core serve that.
4. **Each shaker sets their own margin.** This makes fake middlemen useless: splitting one's margin over several addresses earns not a cent more. The giver is protected by one promise the raiser makes in advance: the giver's minimum claim.
5. **Thanks are voluntary.** A contract cannot force the raiser to pay once help is received. In a one-off meeting honesty rests on conscience. In a repeated one it pays, if the raiser values future help more than the reward: $\delta \ge R/V$. What stops a raiser from reading a Give and not paying depends on its kind. When the Give is the giver themself ("that's me": a vet, a translator, someone with a room) or a thing to return, the giver has a free lever: thanks first, then the work. When the Give is information, there is none, since what was read cannot be taken back. That case needs a commitment before work (section 3.2). A helper the raiser replied to and passed over can leave on the raiser a 👎 it pays for (section 3.3). In short, the reward is locked but not promised: it can leave only along the signed route or back to the raiser, and which of the two is the raiser's choice. Whether shakers take part without having to trust the raiser is the first question of the experiment (section 7).
6. **Reputation built from Core's facts alone costs less than a cent.** Any count of "how often they thanked" is inflated by a Hand raised and thanked to one's own second wallet, \$0.0022–0.0030 on Base. No design of Core can prevent this (section 4.6). Only two things resist it: a price that leaves the circle of collusion, and trust that the reader computes from people they know.
7. **That is why 👍 in aHand cost money.** They come only from a donation to a listed donee. An address's number of 👍 is the integer part of the square root of the dollars counted for it. However many fake addresses there are, each 👍 costs at least a dollar that went to a donee.
8. **Participation Signals are free.** ✋ says "raised a Hand". 🤝, 🙏 and 🙌 say "was in a thanked Hand in this role". None of them says "a good person".
9. **There is no global trust score, and there will not be one.** Published theorems say a shared score cannot be protected from fake identities without checking who people are. aHand keeps facts, and the reader weighs them: an app that computes trust from the people its user knows.
10. **Limits.** Thanking one's own second wallet looks on record exactly like honestly choosing the best Give. A fresh address is free and wipes any record. Information, once revealed, cannot be taken back. Code does not fix these. Add-ons, the reader's lens (how an app weighs the facts for its user) and culture do.


## 1. Where this comes from

The aHand home page has three lines: word of mouth, six degrees of separation, pay it forward. And a fourth: "Now in one link." This document is what stands behind the fourth line.

All three are old, tested ways of helping strangers:

- **Word of mouth.** The best things reach us through people we know. People find work, housing and doctors through people more often than through ads (section 2.5).
- **Six degrees of separation.** A short chain of acquaintances links any two people. Experiments confirmed it and showed the main obstacle: chains break because people have no reason to pass them on (sections 2.1 and 2.2).
- **Pay it forward.** Help received for nothing is gladly passed on to the next person. But so is greed (section 2.6).

All three share one weakness: the reasons to pass a request on are soft (kindness, reputation, curiosity) and fade with every step away from the person who asked. Whoever passed a job opening to a friend got nothing for it, and whoever did not lost nothing. aHand adds one thing to the old mechanism: **everyone who passed the request on and so helped solve it has a rightful claim on the thanks**, and that claim pays itself, in one transaction, with no middleman holding the money.

What it looks like. Someone in Cairo is looking for a vet who treats tortoises. They raise a Hand: write the request and lock a reward in the contract. A friend gets the link, knows someone at the zoo and passes it to them, keeping 10%. That person passes it to a vet they know and keeps 5%. The vet answers: "That's me." The raiser reads the answer and thanks. The friend gets 10% of the reward, the zoo contact 5%, the vet 85%, all in one transaction. Treating the tortoise is a separate agreement between two people who now know each other.

![Diagram 1. One Hand from request to thanks](figures/diagram-1-chain-en.svg)


## 2. What the research says

Every item has the same shape: what was found, what aHand takes from it, and where its limit or counterexample is. Full references are in section 9. The check against primary sources was done for this version. Where only a secondary account could be found, it says so.

### 2.1 Small world: paths are short, chains break

**What was found.** Travers and Milgram (1969) gave a folder to 296 people in Nebraska and Boston, asking them to get it through acquaintances to a stockbroker in Massachusetts. 217 of them sent it on, and 64 chains arrived: 29% of those started. Completed chains had 5.2 intermediaries on average, median 5. The authors estimated that without dropouts the median would rise from 5 to 7: longer chains broke more often on the way.

Dodds, Muhamad and Watts (2003) repeated the experiment by email at world scale: 61,168 people from 166 countries, 24,163 chains, 18 targets in 13 countries. 384 chains arrived, about 1.6%. After the first step, about 63% of the people who held a message dropped out at each step (60 to 68% for 17 of the 18 targets, 54% for one). Why did they drop out? Fewer than 0.3% said they could not think of whom to send it to. The authors conclude that chains died from **lack of interest or incentive, not difficulty**. Without attrition the median length would be 5 within a country and 7 across countries. In their model, a 15% lower attrition rate, compounded over chains of median ideal length 6, could raise the share of completed chains by 800%.

In existing networks the path is even shorter. Among 721 million Facebook users in 2011 the average distance was 4.74 hops (Backstrom et al., 2012), and in 2016 among 1.59 billion it was 4.57 hops, or 3.57 intermediaries (Facebook Research blog). But that is distance in a graph the company sees. A person does not see it.

**What aHand takes.** Goel, Muhamad and Watts (2009) reanalysed the email data: corrected for attrition, roughly half of all chains could be completed in 6 to 7 steps, while for some people the world is not small in the sense of a path one can find. So short paths are common, and the bottleneck is the will to pass it on. If each shaker passes the link on with probability $q$, a chain of $L$ steps arrives with probability

$$
P(L) = q^{L}.
$$

![Figure 1. How many chains reach their target](figures/fig-1-chains-en.svg)

*Figure 1. With 37% passing it on, as in the 2003 study, a six-step chain arrives fewer than three times in a thousand. If three in four pass it on, 18 times in a hundred. If nineteen in twenty, 74 times in a hundred.*

aHand changes $q$, not $L$: everyone who passed the request on and so helped has a rightful claim on the thanks. This is a hypothesis the experiment will test (section 7).

**The limit.** Kleinfeld (2002) found an unpublished Milgram study from Wichita in his archive: of 60 people asked to start, 3 got the folder through. She also showed that the Nebraska starting lists were skewed towards higher incomes, and that in a study with targets of different races, chains reached Black targets 13% of the time against 33% for white targets. She concluded that the world is not "small" but lumpy, divided by race and class. A short path existing does not mean people will find it or want to walk it. And the people most valuable for search, those who know many others, get the most requests.

### 2.2 Navigation: finding a path without seeing the network

**What was found.** Watts and Strogatz (1998) showed that a few random long links in a dense local network make paths short while keeping the dense circles. Kleinberg (2000) asked a different question: how do people find a short path knowing only their neighbours? Kleinberg showed that if a long link joins points at distance $d$ with probability proportional to $d^{-r}$, decentralised search is fast (time of order $(\log N)^2$) only when $r$ equals the dimension of the space, $r=2$ on a plane. For any other $r$, every local algorithm needs time that grows as a power of $N$.

**What aHand takes.** A person does not pass the link to everyone, but to whoever they think is closer to the target (Tag Challenge participants did exactly this, section 2.3). Whoever is asked for a tortoise vet in Cairo thinks of a friend who works at the zoo. People's knowledge of their own circle is the navigation. That is why by default the link travels addressed, hand to hand, and is not published. A public Hand is a separate choice with a different game (section 4.8).

**The limit.** Kleinberg's navigation needs a particular law of long links. People do not know whether their network is built that way, and in another city or country navigation is worse.

### 2.3 What passing costs: query incentive networks and red balloons

**What was found.** Kleinberg and Raghavan (2005) modelled the money side of aHand. The root asks a question with a reward. Each node offers its children part of what it was offered and keeps the difference. One node in $n$ has the answer. Each node passes to $b$ people on average. They proved that for $b > 2$ a reward of order $\log n$ is enough, and for $b < 2$ the reward needed grows as a power of $n$. Between 1 and 2 short paths exist, but the reward grows exponentially with their length: queries get "bogged down" by the friction of many intermediaries. So the threshold of 2 is created by the incentives, not by the network: without margins, short paths exist for any $b > 1$.

Arcaute and co-authors (2007) showed that the threshold does not depend on the shape of the branching process, but is fragile to the required reliability: if near-certain success is needed, the reward grows exponentially with depth for any branching [study, abstract].

On 5 December 2009 DARPA placed ten red weather balloons across the United States and promised \$40,000 to the team that first found them all. The MIT team found them in 8 hours 52 minutes. Its scheme (Pickard et al., 2011): \$4,000 per balloon, \$2,000 to the finder, \$1,000 to whoever invited them, \$500 to whoever invited that person, and so on, halving at each step up. The total never exceeds the budget, and the rest went to charity. In about 36 hours before the start almost 4,400 people joined. Over three days they formed 845 invitation trees, not counting MIT's own root. The branching factor was 0.93 without single-node trees and 0.80 with them, and leaving out isolated single people, 56% of participants invited nobody. The authors state plainly that the scheme is not resistant to false names: a chain of fake "ancestors" above the finder would take the reward. The data show no successful attack, which the authors suggest may be due to the short run and to payment requiring a social security number.

In the 2012 Tag Challenge the task was to find five "suspects" in five cities on two continents within 12 hours. The CrowdScanner team, built on the same recursive scheme, found three (Rutherford et al., 2013). In the most time-critical hours about one message in three was targeted: people passed not to everyone but to whoever they thought was closer to the target. The CrowdScanner team later wrote that rivals impersonated the organisers and tried to sabotage others (Rahwan et al., 2013) [study, secondary: seen only in an excerpt].

**What aHand takes.** Payment along the whole route, a "telescope": everyone who passed gets a part. The difference from the MIT scheme: each shaker signs how much of the reward they pass on, not a share of their child's reward. That is why a fake "parent" above the giver gets nothing in aHand (section 4.4). The branching threshold of 2 belongs to fixed-payment contracts, the kind Core is closest to. Split contracts, where each referrer takes a share of its child's reward, lose the threshold (Cebrian et al., 2012) [study, abstract] but do not resist fake identities (section 2.4). Core chose signed own margins, which resist fakes on one's own path, and pays for that with the threshold. It is one reason aHand bets on short chains rather than search across the whole world (section 4.5).

**The limit.** The red balloons were an urgent contest lasting one day with loud publicity. Everyday requests are quieter and slower. Branching there was below one even with money, so a chain from one root dies out on its own (section 6). And in all these models the payer is bound to pay when the task is done. Paying of one's own will after the service has a record of its own. Under pay-what-you-want, a charity share made a souvenir-photo stand more profitable (Gneezy et al., 2010) [study, abstract]. Restaurant tips follow how customers rated the service, but only weakly (Lynn and McCall, 2000) [study, abstract]. In crypto, retroactive public goods funding proposes paying projects for what already proved useful, judged by a panel (Optimism and Buterin, 2021), and hypercerts record such impact claims (Hypercerts Foundation, 2023) [web]. None of them splits a voluntary payment along a signed route of people. This is the main place where theory promises little and where add-ons are the answer (section 4.2).

### 2.4 Invitation rewards that fake identities cannot exploit

**What was found.** Babaioff, Dobzinski, Oren and Zohar (2012) treated the passing of Bitcoin transactions as a red balloon problem: the chain is signed and predecessors cannot be removed from it, as in Core. A node that could "win" itself does not want to pass: every new node that learns is a rival. Their almost-uniform reward scheme pays nothing to chains longer than a threshold $H$. With the step $1/H$ it costs two base payments in all but needs at least $2H + 13$ starting nodes, and a hybrid of two such schemes costs at most three in expectation with 15 or more, when every node has at least three children. These schemes achieve passing, for nodes within $H$ steps of the start, through iterated elimination of weakly dominated strategies. They also prove an impossibility: for $H \ge 3$, no scheme resistant to fake identities makes "pass it on and do not clone yourself" a dominant strategy for every node within three steps of the start.

Emek, Karidi, Tennenholtz and Zohar (2011) showed for multi-level marketing that geometric rewards are the only ones with a set of natural properties, but they are not resistant to false names. Drucker and Fleischer (2012) cap the rewards for indirect referrals [study, secondary].

Chen, Wang, Yu and Zhang (2013) showed that Kleinberg–Raghavan "fixed-payment contracts", where each node itself offers its children part of its reward, resist fake nodes in their best equilibrium when the answer is picked at random: inserting a fake is the same as offering the children less. Split contracts, where each referrer takes a share of its child's reward, as in MIT's scheme, do not resist them. Their own direct-referral scheme, announced by the root for the whole tree, resists fakes at a cost of order $h^2$ for any branching above one, if the answer is rare enough. Later Zhang and Tang (2023) proved that no reward rule can at once pay every member of the winning chain something, resist fake identities and resist several members of the chain merging into one.

**What aHand takes.** Core is built like fixed-payment contracts: each shaker signs how much they pass on. That is why splitting a margin earns nothing. For any fixed signatures Core pays a stretch of the route $R(c_{in} - c_{out})/10{,}000$, so splitting into fakes or merging with a neighbour moves only rounding dust. When shakers choose their margins, merging two neighbours removes the double marginalisation between them (section 4.4) and can raise what the pair takes together. So Core meets Zhang and Tang's theorem by giving up its first property: it promises no shaker anything, whoever passes the link on may be left with nothing, and the size of the margin is held by the market of routes [judgement]. In aHand the raiser picks the Give, not chance, so Chen and co-authors' equilibrium result does not carry over as it stands.

**The limit.** These theorems are about fakes on one's own path. They say nothing about fake givers, fake routes or a raiser in collusion. And no scheme makes passing always profitable when passing creates rivals.

### 2.5 Weak ties and brokers

**What was found.** Granovetter (1973, the full study in his 1974 book) surveyed people who had recently changed jobs in a Boston suburb. Of those who found a job through a contact, 16.7% saw that contact often (at least twice a week), 55.6% occasionally, and 27.8% rarely (once a year or less). New things come more often through weak ties: they lead into circles our own circle does not reach. The popular "84% through weak ties" is the sum of the last two numbers, 55.6 + 27.8 = 83.4%, rounded up.

The first causal test came half a century later. Rajkumar and co-authors (2022) used LinkedIn's randomised experiments with its "people you may know" suggestions on 20 million people over five years. Moderately weak ties helped most, and the relationship was an inverted U. Weak ties helped more in digital industries, strong ties in less digital ones. Gee, Jones and Burke (2017), on Facebook data, found the other side: one strong tie on its own is more useful than one weak tie. There are simply more weak ones [study, abstract].

Burt (1992, 2004) described structural holes: gaps between unconnected circles. Whoever stands on the bridge between them gains more. Among 673 managers in a US company, brokers between groups earned more, got better evaluations and promotions, and their ideas were more often judged good. Culture can turn this round. Xiao and Tsui (2007) found that in Chinese firms with a clan-like culture brokerage hurts pay [study, abstract].

Coleman (1988) described the other side: a dense, closed network gives the obligations, norms and sanctions that trust rests on.

Beaman and Magruder (2012), in an experiment in Kolkata, paid participants to bring an acquaintance in for a job. The size of a fixed fee made no difference to whom they brought. Pay for performance changed the choice: fewer relatives, more coworkers, and able people brought able people only under pay for performance [study, from the J-PAL summary]. For aHand this is a warning: paying for an introduction before the outcome of the work does not teach people to pick the best.

**What aHand takes.** An aHand chain joins circles that do not know each other: Burt's holes and Granovetter's weak ties. But both of its ends are Coleman's closure: the raiser knows the first person they passed to, and the last shaker knows the giver. So trust along the path rests on two handshakes between people who know each other personally, and the reward pays for the bridges between them.

**The limit.** The benefit of brokerage depends on culture: where group cohesion is valued, it is smaller. And paying for an introduction before the work is done can worsen the choice of whom to call.

### 2.6 The gift and "pay it forward"

**What was found.** Mauss (*The Gift*, 1925) showed that the gift in archaic societies is not disinterested: it obliges one to give, to receive and to give back, and the giver's spirit seems to live in the thing and pull it back. The gift holds people together better than a contract. Parry (1986) objected with the Indian gift *dana*, which must not be returned, and showed that the ideology of the "pure" gift grows together with the ideology of pure self-interest. Sahlins (1972) held the explanation through the spirit of the thing to be wrong.

In a letter to Benjamin Webb of 22 April 1784, Benjamin Franklin lent him ten louis d'or on condition that he repay not Franklin but another honest man in distress, who would pass the money on in turn. Franklin called it his trick for doing a great deal of good with a little money. The earliest known use of the words "pay it forward" is in Lily Hardy Hammond's book *In the Garden of Delight* (1916).

How it spreads in practice. Fowler and Christakis (2010) reanalysed public-goods experiments in which 240 people met new strangers every round. Generosity spread up to three degrees of separation, and every extra contribution in the first round was tripled by the end. But refusing to contribute spread the same way. The theory of indirect reciprocity (reviewed by Nowak and Sigmund, 2005) explains why people help those who helped others: reputation does the work. Pure "pay it forward" without that support does not evolve on its own (Nowak and Roch, 2007).

In five experiments with money and labour, Gray, Ward and Norton (2014) found that greed was paid forward more than generosity. Equal treatment was passed on as it was.

**What aHand takes.** A thank in aHand is a gift in Mauss's sense: it cannot be demanded, but it creates a bond and a norm. Passing on a stranger's request is "pay it forward": someone once helped you for nothing. A donation to a listed donee with the thank is a gift to a third party that nobody returns.

**The limit.** Greed travels further than generosity. A shaker who was cheated teaches greed to the next. So aHand cannot rest on kindness alone: money along the path must arrive reliably, and cheating must be visible to those it matters to.

### 2.7 Commons without an owner: Ostrom, hawala and savings circles

**What was found.** Ostrom (*Governing the Commons*, 1990, Nobel Prize 2009) studied community systems (pastures, fisheries, irrigation canals) that have lasted for centuries without the state or the market. The lasting ones share eight principles. Ostrom herself and later reviews call them well supported but probabilistic.

| Ostrom's principle | In aHand |
|---|---|
| 1. Clear boundaries: who may use the resource and what the resource is | A Hand is clear: who raised it, what is locked, until when. Who is paid and how much is set only by a signed route |
| 2. Rules fit local conditions | Core sets only money and signatures. Defaults, languages, channels and norms belong to the apps and people of each country |
| 3. Those affected by the rules can change them | Core is immutable on purpose. The layers above it change: the list of donees by the owner's key, later by vote |
| 4. Monitoring is accountable to users | All facts are on an open chain, and checking is free (`checkRoute`, `checkGive`) |
| 5. Graduated sanctions | The contract has no sanctions. 👎 weighs what the one who put it paid, and the reader gives the weight |
| 6. Cheap conflict resolution | Outside Core: disputes about work belong to add-ons of the work layer |
| 7. People's right to set their own rules | Anyone can build their own app or add-on over Core without permission |
| 8. Nested levels | Layers L0–L7 (section 3.2) |

**Hawala** (as the IMF describes it, El-Qorchi, 2002): a customer pays a hawaladar in their own city and gets a code. The hawaladar instructs a partner in another country, who pays the recipient against the code, often to the door and within a day. No money crosses the border at that moment: hawaladars settle later, in money or in goods. It all rests on kinship, community and personal trust, not on documents. Its volume cannot be estimated reliably. The IMF speaks of billions of dollars.

**Savings circles.** A circle of people regularly pays in the same amount, and the whole pot goes to one of them in turn (Ardener's definition, 1964). They exist on every continent: susu in West Africa and the Caribbean, esusu among the Yoruba, tanda in Mexico, chit funds in India (regulated there by a 1982 law), hui in China and Vietnam, kye in Korea, tontines in francophone Africa, stokvels in South Africa, arisan in Indonesia, paluwagan in the Philippines, gam'iyya in Egypt, "pardner" in Jamaica [study, secondary]. Geertz (1962) thought they were a rung that would vanish with development, but they live on and adapt. Besley, Coate and Loury (1993) showed that they raise the welfare of people without access to credit. The danger is the early recipient, who already has the pot. Protection comes from social collateral (exclusion from the circle and the community), admitting only people one knows, often with a guarantor, a queue in which newcomers go last, and an organiser who covers losses.

**What aHand takes.** Hawala and savings circles prove that for centuries people all over the world have moved money and lent it on trust, without a bank or a court. Social collateral holds them together: everyone knows everyone, and cheating costs one's place in the circle. aHand takes two things from them: money travels along a chain of people who know their neighbours on the chain, and the rules are simple and the same for everyone. And it declines a third: aHand holds no common pot, so it needs no treasurer.

**The limit.** Hawala and savings circles work inside a dense circle where everyone knows everyone. aHand joins strangers, and there is no social collateral between the two ends of a chain. Its role is played by money locked until the thank and by acquaintance at each handshake. Hawala is also used for money laundering, and many countries regulate it (Passas, 2003).

### 2.8 Fake identities, reputation and Goodhart's law

**What was found.** Douceur (2002) proved that without a logically centralised authority vouching for identities, a Sybil attack is always possible, except under unrealistic assumptions of equal resources and coordination among participants. An entity with $\rho$ times the minimal resources presents $\rho$ identities. A caveat: his model has no trust graph. Later SybilGuard and SybilLimit (Yu et al., 2006, 2008) bounded fake identities using the structure of the social graph.

Cheng and Friedman (2005) proved that no symmetric (independent of who is looking) non-trivial reputation function resists fake identities. Only an asymmetric one, counted from a trusted node, for example by maximum flow, can [study, secondary: the original was not accessible]. Later Stannat and co-authors (2021) showed that maximum flow too is vulnerable under a stricter definition.

Goodhart (1975) observed about monetary policy that any observed statistical regularity will tend to collapse once pressure is placed upon it for control purposes. Strathern (1997) gave the famous wording: "When a measure becomes a target, it ceases to be a good measure." Campbell (1979) said the same of social indicators: the more decisions rest on an indicator, the more it is corrupted and the more it corrupts what it was meant to measure.

Spence (1973): a costly signal separates types only if it is cheaper for the "better" type. Quadratic voting (Lalley and Weyl) and quadratic funding (Buterin, Hitzig, Weyl) have their good properties only with one address per person and without collusion. The authors of quadratic funding discuss collusion and fake identities themselves. Our arithmetic adds one line: with free addresses the mechanism collapses into buying votes linearly [judgement].

**What aHand takes.** There is no global score. The contract keeps the facts, and the reader weighs them: trust is counted from people the user knows. The one shared number, 👍, rests on a price that leaves the circle of collusion, not on help. No screen makes the number of 👍 a target: no ranking, no thresholds, no airdrops.

**The limit.** Asymmetric reputation protects only those who have a circle of their own. A newcomer and a fresh fake are equally "unknown" to it. Friedman and Resnick (2001) proved that where a new identity costs nothing and some players err or cheat, no equilibrium does much better than making newcomers pay their dues.

### 2.9 Information, contests and bypassing the middleman

Three results that aHand's game theory relies on. How deeply each source was read is in section 9.

- **The information paradox** (Arrow, 1962): a buyer does not know the value of information until they have seen it, and once they have seen it, they have it for free. For Gives that are information, the lever "thank first" does not work (section 3.2).
- **All-pay contests** (DiPalantino and Vojnovic, 2009): participation grows as the logarithm of the reward. Doubling the reward brings a fixed number of extra participants, not twice as many.
- **Bypassing the middleman.** In a randomised trial on an online freelance marketplace, more trust helped good freelancers get hired, but at high trust the two sides went around the platform more often, and that offset its gains (Gu and Zhu, 2021) [study, abstract]. In aHand the raiser and the giver always have a direct channel. Hence the dollar ceiling on margins, $K/R$, which is our own model (section 4.4).


## 3. How aHand works

**What runs today.** On 22 December 2026 Core, Signals (3.3) and Tip (3.4) are on Base, and aHand's app (ahand.in) works over them. The same contracts are on Base Sepolia, a test network, where they can be tried without real money. This Core keeps who gave (3.2). Signals on Base lists two donees: Protocol Guild and GiveDirectly, through Endaoment. On the test network it lists none, so no donation can be made there and no 👎 paid for. For an account the app keeps for a person, one made by logging in with an email, a social account or a passkey, the app can take an action's gas in USDC through Circle's paymaster, so the person needs no ether (appendix A).

| Contract | Address on Base | Address on Base Sepolia |
|---|---|---|
| Core | `0x313469E9EC48AaEAE9470496841c50446E28dB49` | `0x313469E9EC48AaEAE9470496841c50446E28dB49` |
| Signals | `0xAD7481D2Cc46db9e85eD1f1a4a2377387bA3D1D0` | `0x9579cE82634019DA4CfF4C7Ea9574c16f36503cB` |
| Tip | `0xaCbCB2B14C6642BAB4c7C06C2Eb9Fc0E81E809Cb` | `0xaCbCB2B14C6642BAB4c7C06C2Eb9Fc0E81E809Cb` |

### 3.1 The base: Core pays for the introduction

Core is one immutable contract with no owner, no pause and no fee. It does one thing that exists nowhere else: it holds a reward and pays a chain for an introduction, by claims the participants signed themselves.

**Why a blockchain and not an app with escrow** [judgement]. An escrow app works while its company does: it can change the fee, freeze an account or close, as Couchsurfing's fee in 2020 showed (section 4.9). Core holds the money where no app, ours included, can take it, change the split or stop it, and any app can be built over it, so a Hand outlives the app it was raised in. The token itself is outside Core's power: Circle, which issues USDC, can freeze any address, Core's included, and then no USDC leaves Core, not even a refund, until Circle lifts the freeze. The price is what a blockchain asks of a person: a little gas, an address and a stablecoin such as USDC. In aHand's app the gas too can be paid in USDC.

Core has four main actions.

| Action | Who | What happens |
|---|---|---|
| `raise` | the raiser | The reward is locked in the contract until expiry, at most 180 days ahead. The giver's minimum claim (`minClaimBps`) and the link's key are set. The words of the request never go on chain, only their hash |
| Shake | the shaker, anyone who has the link | A signature with the link's key: "I pass it on and keep this much". No account, no transaction, nothing on chain |
| Give | the giver | Two signatures: by the last key of the link and by the giver's own account. The giver sees their claim before signing. The Give reaches only the raiser |
| `thank` | only the raiser, only before expiry | One transaction pays every margin on the route and the rest to the giver. From expiry on, anyone can call `refund`, and the whole reward goes back to the raiser |

Before expiry the raiser can also add to the reward (`fund`) and move the expiry later (`extend`), at most 180 days from the day it is moved. Signatures name claims, not amounts, and none names the expiry, so every route collected so far stays valid. Each payout of a thank, and a refund's, is tried on its own, within the gas the Hand set for it at `raise`: one that fails undoes only itself and waits for its payee, who takes it with `withdraw`: anyone may deliver it to the payee, all of it or a part, as when a token caps a single transfer, and only the payee may send it elsewhere. Asking for more than waits takes all that waits, so a part someone delivered first never makes a call for all of it fail [Core's code].

**How the reward is split** [Core's code]. Claims are counted in basis points, from 10,000 at the root. Shake $i$ signs the claim that reached it, $c_i$, and the claim passed on, $c_{i+1} \le c_i$. Its margin is

$$
m_i = \left\lfloor R \cdot \frac{c_i - c_{i+1}}{10\,000} \right\rfloor ,
$$

and the giver gets the rest, $R - \sum_i m_i$, so rounding dust goes to the giver too. The claim that arrives must equal the claim passed on above, so nobody below can change a margin above them. A route that leaves the giver less than the minimum claim $F$ cannot be thanked.

**What Core protects and what it does not** [proved, measured]. The reward leaves the contract only by signed claims or back to the raiser. Nobody can cut another's margin. Splitting one's margin over several addresses earns nothing more. The giver cannot cut the tail of the route alone. But only the raiser decides whether help happened. Core checks one thing: the giver's address is not the raiser's. A second wallet of the same person passes this check. So Core guarantees where the money can go, not that it goes along the route.

### 3.2 The frame: a reward for the chain, work separately

This is the main assumption of the design. **The reward in a Hand pays for the introduction, not for the work.** Real systems that pay for introductions work this way [judgement, on examples]:

| Where | What is paid for | When | What about the quality of the work |
|---|---|---|---|
| Recruiter | a candidate | when they start the job | a replacement guarantee, money rarely returned |
| Estate agent | a buyer brought in | at the sale, even after the contract ends | a separate sale contract |
| Matchmaker | a meeting | at the engagement | an engagement may be broken, the fee stays |
| Letting agent | an introduction to a home | at signing | a separate lease |
| Red Balloon, MIT | a chain to a balloon | when it is found | no work after finding |

In every case the fee for an introduction comes early and does not wait to see whether the work will be good. A separate agreement decides the quality of the work. Hence the separation into layers:

| Layer | What it holds |
|---|---|
| L7 | people's channels and money: messengers, Pix, UPI, M-Pesa, SEPA, Alipay, Kaspi, cash |
| L6 | agents: Shake and Give by signature, assess work |
| L5 | work alongside: escrow, milestones, disputes, insurance, a part of the work's pay for the chain |
| L4 | the recipient's side: payout splitting, streams, a giver's bond |
| L3 | the raiser's side: a commitment before work (a pledge, a working name), pooled rewards, disputes about the introduction |
| L2 | words: the data format of requests, answers and thanks |
| L1 | readers of facts: Signals, indexers, the app's lens |
| L0 | Core: a reward to the chain for the connection |

Each upper layer only reads the lower ones or calls them as an ordinary user. No lower layer knows about the upper ones. A probe showed that a work layer stands beside today's Core without a single change: a work escrow ties a deal to a thanked introduction and can pay the chain a part of the work's pay along the same route [measured, probe].

The separation makes one thing clearer: a Give comes in four kinds, and the frame fits them differently [judgement].

| Kind of Give | Example | What is given away when it is read | The giver's lever |
|---|---|---|---|
| "That's me" | a craftsman, a translator, someone with a room | only a contact, the value is in future work | work starts after the thank |
| A pointer to a third person | "ask brother N at the abbey" | the contact of someone who has never heard of aHand | none |
| A Give that is information | "the vet sees patients on Thursdays at such-and-such" | all the value is in the words | none: information cannot be taken back |
| Returning a thing | found the lost camera | the work is the handover | the thing is handed over after the thank |

For the first and the last kind the giver has a simple, free lever: "thanks first, then the work". Checking whose Give was thanked costs nothing: it is one read of `thanks(handId)`, which names the Give's signer, the claim it got and the number of Shakes on its route, Shakes rather than people [Core's code]. For a pointer or a Give that is information there is no lever. This is Arrow's information paradox (section 2.9). Only a commitment before work closes it, an add-on of layer L3.

### 3.3 Signals: a layer of records over the facts

Signals is the first contract on Core's seams and an example of how to build beside it. It only reads Core and never calls it. Core does not know it exists. Signals keeps what Core lacks and without which any interpretation would be a guess. It holds no verdicts, scores or punishments. It reads who gave from Core's storage (section 3.2).

![Diagram 2. Signals over Core](figures/diagram-2-signals-en.svg)

**Participation Signals ✋ 🤝 🙏 🙌.** They say which part an account had in a Hand. For 🙏 and 🙌 anyone brings a Hand's number and the five fields of the thanked Give. Signals recomputes the Give's hash and compares it with what Core recorded at the thank. Signatures and the route are not needed: Core has already checked them. If everything matches, Signals mints once a 🙏 for the one who asked and a 🙌 for whoever signed the Give, and records who got the 🙏. Anyone can also mint the 🙌 alone (`mintGive`), so a giver does not wait for the raiser. On a Hand raised without data, anyone mints the 🙏, and it goes to the raiser. On a Hand raised with a hash of its data, whoever mints shows the Hand's whole data. If it names no author, the 🙏 goes to the raiser, whoever mints it. If it names an author (for a Hand that a contract raised on a person's behalf), the 🙏 goes to that author alone, never to the raiser (`mintThankByAuthor`), and the author consents: it calls itself, or anyone brings its signature of the Hand itself, named by Core's own Hand type, so a consent does not pass to a twin Hand raised under the same number and data by another raiser. A key signs for an address only where Core would take that key's signature for a giver; otherwise the account's code answers (ERC-1271). The author cannot be the Give's signer, and a Hand whose author is not an account or signed the Give has nobody who asked, for good. So nobody fixes who asked in the author's place. Participation Signals cannot be transferred. Cost: about 120 thousand gas for both, 95 thousand for a 🙌 alone, 125 to 133 thousand for the author's 🙏 with the 🙌, \$0.0011, \$0.0009 and \$0.0012 on Base [measured].

A ✋ is for raising a Hand. Anyone mints it by the Hand's number alone (`mintRaise`), once for a Hand, and it goes to the raiser in Core, whatever became of the Hand: open, thanked or refunded. A 🤝 is for passing on a Hand that was thanked (`mintShake`). It goes to an account that a Shake of the thanked route names as its payee, whether a margin was kept or not: at most one for an account on a Hand, however many of its Shakes name it. Whoever mints it brings the thanked Give and the whole route, and Signals checks the route against the hash the Give carries. Anyone can name any address in a Shake, so the account consents: it calls itself, or anyone brings its signature of the Hand, its own address, the Shake's place on the route and the next key. The raiser gets no 🤝 on its own Hand, and a Shake that names nobody gives none. A 🤝 ties an address to a Hand in public, as Core's `Shaken` event already did at the thank. Cost: 84 thousand gas for a ✋ and 105 thousand for a 🤝 on a route of three Shakes, \$0.0008 and \$0.0010 on Base [measured].

**👍 from a donation.** After the thank, each side of the Hand may donate once to a listed donee, in the Hand's token, from its own wallet: the asking side, that is the one recorded as having asked, the raiser or the author who took the 🙏, and the giver. A donation is exactly 1% of the reward, rounded up to the token's smallest unit: Signals works it out and the call names no sum. A Hand with no reward takes none. Each side's donation is kept apart, so neither closes the other's. The donee is never the raiser, who paid the reward, nor an account the donation is counted to: never the giver, and for the asking side's donation not the one who asked either. If the reward is not in the measure, USDC today, Signals swaps it itself through Uniswap v3 or v4 and counts only what reached the donee. A swap donation names the measure it expects and is refused if the owner has named another since. Once someone is recorded as having asked, only that account donates on the asking side: the raiser cannot pay for the author, nor anyone spend the side's one donation on a swap that counts next to nothing. What the asking side donates is split in half: the one who asked and the giver. On a Hand without data a donation by the asking side also mints the Hand's 🙏 and 🙌 if nobody has, and until then the raiser is the one who asked. On a Hand with data nobody donates on the asking side until the 🙏 is minted with the Hand's data shown, and a Hand whose data nobody can show any more has no donation on that side. What the giver donates counts only its own half, the other half goes to nobody, and it mints only the 🙌. An address's number of 👍 is

$$
U(a) = \left\lfloor \sqrt{D_a} \right\rfloor ,
$$

where $D_a$ is the whole dollars counted for the address, less what it paid out of them for 👎: the whole part of the square root of the whole dollars counted. So the $k$-th 👍 needs $2k-1$ counted dollars, and with the half split, $2(2k-1)$ dollars of donation. The first 👍 takes \$2 of donation, the tenth another \$38.

**Why a square root and why whole numbers.** The square root makes each next 👍 cost more than the last for whoever accumulates on one address. It does not protect against fake addresses: whoever splits money across fresh addresses pays exactly \$1 per 👍 (figure 2). What protects is something else, the floor. For any whole $x_i \ge 0$, $\lfloor\sqrt{x_i}\rfloor \le x_i$, so

$$
\sum_a U(a) \;\le\; \sum_a D_a .
$$

The right side is all dollars that reached donees. However many addresses there are, the network holds no more 👍 than dollars that went to donees [proved, also checked on 20,000 random allocations]. Whole numbers keep this floor intact: with fractional 👍, one dollar over 100 wallets would give 10 👍, and over 1,000 wallets, 31.

![Figure 2. 👍 from donations: a root for one address, a dollar for fakes](figures/fig-2-ups-en.svg)

*Figure 2. One pair (raiser and giver) gets 14 👍 from \$100 of donations, fresh \$2 pairs get 100. Fake addresses hit 1 👍 per dollar and cannot go lower.*

| Donated in all | One pair | Fresh \$2 pairs |
|---|---|---|
| \$100 | 14 | 100 |
| \$1,000 | 44 | 1,000 |
| \$10,000 | 140 | 10,000 |

**What each Signal says, and what it does not.** Signals are facts with a price or without one. None of them, alone or added up, measures a person. An app that ranks people by them builds the global score this paper rejects (section 2.8).

| Signal | Says | Does not say |
|---|---|---|
| ✋ | the account raised a Hand, with a reward or without one | that anyone was thanked, that the request was real: raising Hands without a reward costs gas alone |
| 🤝 | a Shake of a thanked route names the account as its payee, and the account consented | that the account passed the Hand on itself, that its pass helped, that the others on the route are other people |
| 🙏 | the account raised a Hand and thanked a Give, or a thanked Hand's data names it as the one who asked | that help happened, that the thanked giver is another person |
| 🙌 | the account signed a Give that a raiser thanked | that the help was good, that the raiser is another person |
| 👍 | listed donees got at least as many dollars as the square of its 👍, from it or from the other side of its Hands | honesty, skill, usefulness, that anyone trusts the account |
| 👎 | people who were in Hands with the account put a 👎 on it after those Hands ended and paid for it, at least as many dollars as the square of its 👎 | that the account did anything wrong, that those who put them were right |

**Who keeps the list of donees.** The owner of Signals, later a vote. This is the main trusted party of the whole 👍 system: if a donee returns a fraction $\rho$ of a donation, the price of a 👍 falls to $(1-\rho)$ dollars, and a "donee" in a farmer's hands makes 👍 free. So the owner lists only plain accounts of known recipients, or a recipient's own wallet that many people have confirmed: never a Uniswap pool, the PoolManager or a router, each of which can hand a donation back, nor the measure, where a payment reaches nobody. A donee may be a recipient's own contract, or an account somebody else holds for it; that holder then gets the money, may take a fee and passes the rest on, and Signals cannot see that it did. Signals itself refuses only the addresses a payment can never reach, and Core, which would keep it for good [Signals' code]. The owner can only keep the list, change the measure (the token donations are measured in, USDC today) and the picture contract. The measure matters as much as the list: with a worthless token as the measure, 👍 and 👎 would cost nothing. The owner cannot touch balances and can give up these rights for good.

**A paid 👎.** A 👎 is put on one side of a Hand that has ended, by its thank or by its expiry, within 30 days of that end, and the one who puts it pays for it [Signals' code]. Two can put one, each once:

- the one who asked, on the giver it thanked, at 1% of the Hand's whole reward, however the route shared it; on a Hand with data only once the 🙏 has recorded who asked, as for a donation on that side;
- a helper the raiser replied to and did not thank, on the raiser, only with a signed reply: a signature, by the Hand's own reply key that the Hand's data names, that the raiser replied to that very helper while the reward stood at a stated amount. Where an app's configuration names Signals, aHand's app signs one with each reply of the raiser in the chat on a Hand in the measure, and the helper keeps it; on Base Sepolia today it signs none (section 3). The price is 1% of the amount the signed reply names or, as the helper chooses, of the Hand's whole reward, so a raiser who replies at \$1 and then adds to the reward does not leave the helper with a 👎 of a cent. All helpers' 👎 on one Hand together take at most 1% of its reward, and whoever comes first takes that room: a puppet the raiser replied to can fill it and leave a real helper none, but only by paying all of it, and the raiser then carries the whole 👎 all the same. The app offers the signed reply's price alone so far.

The one who puts it pays one unit of the measure for one: to a listed donee, or out of its own counted sum, which lowers its 👍. Nothing reaches the account the 👎 is on, and nothing is counted for anybody. What a 👎 took is its weight: an account's 👎 are the whole part of the square root of the whole dollars paid for 👎 on it, as its 👍 are of the dollars it counted. Only a Hand in the measure takes a 👎, so once the measure changes, no more 👎 can be put for Hands in the old one. The code does not judge who is right: it makes a false word paid and visible. Cost: 177 thousand gas for a 👎 on a giver and 204 thousand on a raiser when paid to a donee, 142 and 169 thousand out of counted, \$0.0017, \$0.0019, \$0.0013 and \$0.0016 on Base [measured].

**Signals has no way to give a 👍 to another account.** The contract on Base cannot be changed, so that would take another one. What we worked out for it is in section 5.3.


### 3.4 Tip: paying a route from one's own money

Tip is a second add-on over Core, and like Signals it only reads Core. Anyone may tip a Hand's route and the Give at its end with money of their own, in the Hand's token: each shaker gets its margin of the tip by the same claims as in a thank, and the Give's payee gets the rest. The tipper brings the signed Shakes and the Give, and Core checks them as it checks a thank (`checkGive`), so the payees are those the signatures name. The Give may be the one the raiser thanked, one it did not thank, or one of a Hand still open, expired or refunded. Nothing of the Hand changes. Each share goes straight from the tipper to its payee: Tip holds no money and keeps no state, and a share for the tipper itself is not moved. Like a thank, a tip writes the route's payees on chain, so a hidden Hand's route becomes visible.

A tip is not a thank and not a donation: it mints no Signal and counts for no 👍. It lets money reach a route beyond the reward locked at `raise`: from a raiser who wants to pay more, from a giver who thanks the shakers who brought the Hand, from anyone else the help reached [judgement]. Like a margin, a tip pays whoever Core accepts on the route, not people proved to have helped: a key on a route can sign a branch of its own after it, as it can for a thank.

Cost: 107,750 gas on a direct route, 153,954 with one Shake and 245,668 with three, \$0.0010, \$0.0014 and \$0.0023 on Base [measured].

## 4. Game theory

### 4.1 Players

| Player | Wants | Fears | Cannot |
|---|---|---|---|
| Raiser | the right person, fast, through people they know, paying only for success | paying for nothing, spam from strangers | cut the reward, shorten the expiry, lower the giver's minimum claim |
| Shaker | a margin for knowing whom to ask | being cut out of the route, looking greedy | change a margin above them |
| Giver | to help and be thanked | doing the work and getting nothing | force the raiser to thank |
| App, agent | a margin on the flow, convenience for its people | bypass, competition | sign a Give for a person whose wallet it does not hold |
| Fakes and colluders | money or cheap reputation | — | earn more by splitting |

### 4.2 Why the raiser thanks at all

**In a one-off meeting, they do not** [proved]. Once help is received, a refund at expiry or a thank to one's own second wallet gives the raiser more money. The giver understands this and does not work if the work costs them anything. This is a trust game with the raiser moving last, not a prisoner's dilemma: the giver has no counter-move that pays. Signals gives one that costs money, the 👎 (section 3.3).

**In a repeated game, they thank if**

$$
\delta \;\ge\; \frac{R}{V},
$$

where $R$ is the reward, $V$ is the value of future help from the same people, and $\delta$ is how likely and how soon the raiser will turn to them again [proved]. Help worth \$500 with a reward of \$100 needs $\delta \ge 0.2$. A reward of \$450 for the same help needs $\delta \ge 0.9$. So a generous reward for a one-off request rests on conscience alone.

The repeated game works only if cheating is visible. This is the main question for Signals, and the simple answer to it is harmful: the model showed that **a thank rate is worse than nothing** [simulation]. Honest raisers legitimately get refunds when no giver was found, and look suspicious. Cheats thank themselves and look spotless.

| What the giver reads | Share of work left unpaid | Share of honest raisers' Hands where someone helped |
|---|---|---|
| nothing | 20% | 60% |
| thank rate, cheats thank themselves | 29% | 36% |
| givers' testimony, no false complaints | 2% | 60% |
| testimony, false complaints on 30% of Hands, no filter | 3% | 40% |
| the same, a filter of trust from one's own removes 90% | 2.5% | 57% |

*Model: 1,000 raisers, 20% cheats, 20 Hands each, a giver works if they put the chance of payment at 2/3 or more. The numbers are an order of magnitude, not a forecast.*

What makes the promise firm: reputation and repetition, a raiser that is a contract with an objective rule, staged delivery, a commitment before work. All four live in add-ons over Core.

### 4.3 Whether to pass the link on

Someone for whom passing costs nothing passes at any margin: their income is never negative [proved]. If passing takes an effort $e$, a person passes when

$$
m R \, p_{\text{paid}} \, (1 - p_{\text{bypass}}) \;\ge\; e ,
$$

where $p_{\text{paid}}$ is the chance that the route is paid and $p_{\text{bypass}}$ the chance that it is bypassed.

Someone who could help themselves is in no hurry to pass: passing creates rivals. Let their claim be 1 and their own Give be accepted with probability $a$. If they pass a claim $x$ on, a descendant finds a Give with probability $\alpha$, and when both Gives exist the raiser takes the descendant's with probability $\pi$. Keeping the link pays $a$. Passing pays $a(1 - \alpha\pi) + \alpha(a\pi + 1 - a)(1 - x)$, so passing minus keeping is $\alpha[(1 - a)(1 - x) - a\pi x]$. A route that leaves the giver less than the minimum $F$ cannot be thanked, so the least they can usefully pass on is $F$, and they pass only if the chance that the raiser accepts their own Give is below

$$
a^{*} = \frac{1-F}{1 - F + \pi F}.
$$

This is for the first shaker. Deeper down, read $F$ as $F/c_i$, the minimum as a share of one's own claim.

When the raiser always prefers the descendant's Give ($\pi = 1$) the threshold is $1 - F$: 0.2 at $F = 0.8$ and 0.05 at $F = 0.95$. At $\pi = 0.5$ it is 0.33 and 0.095 [proved]. This echoes the impossibility of Babaioff and co-authors (section 2.4): when passing creates rivals, passing on is not always the best move.

### 4.4 How margins settle

**One route: the first takes the most** [simulation]. If each shaker sees their claim and depth and chooses how much to pass on, the result is double marginalisation: each next shaker is a monopolist over their subtree. With a generous reward ($R$ of 10 prices of help, branching 3, rarity 1 in 300) the first shaker passes on only 11.5% and keeps 88.5%. The giver gets about as much as it takes for them to agree.

The protection is **the giver's minimum claim $F$** (`minClaimBps`), the raiser's only firm promise. The model suggests a rule: $F$ ≈ the fraction the raiser would pay the giver directly, and the rest is the search budget. Too low an $F$ hands the generosity to the first hands. Too high an $F$ leaves shakers nothing, and people stop passing the link: with a reward of 1.5 prices of help and $F = 0.9$, success falls from 0.75 to 0.01 [simulation]. By default the app gives the giver at least 70%.

**Several routes to one giver: the price is driven down** [proved]. Let the link reach the giver by $N \sim \text{Poisson}(\lambda)$ other routes as well, and let the giver sign the most profitable one. The equilibrium is mixed:

$$
F_m(m) = 1 - \frac{\ln(M/m)}{\lambda} ,
$$

for margins $m$ from $M e^{-\lambda}$ to $M$, and the mean margin a shaker asks is

$$
\mathbb{E}[m] = M\,\frac{1 - e^{-\lambda}}{\lambda}.
$$

![Figure 3. Several routes to one giver drive the margin down](figures/fig-3-competition-en.svg)

*Figure 3. The mean margin a shaker asks and the margin the giver pays in the end (the least of those that arrived), as shares of the largest possible.*

| λ, other routes | 0.5 | 1 | 2 | 3 | 5 | 10 |
|---|---|---|---|---|---|---|
| The giver pays, of the possible margin | 76% | 55% | 27% | 12% | 2.4% | ~0% |

**The bypass ceiling is in dollars** [proved]. The raiser and the giver together can rewrite the route from the root and strike out the shakers. If a bypass costs the two of them $K$ together (awkwardness, time, risk), a route keeps margins of at most

$$
M \;\le\; \frac{K}{R}.
$$

With $K$ = \$5 that is 25% on a \$20 Hand, 5% on \$100 and 0.5% on \$1,000. A percentage norm for margins creates a temptation to bypass that grows with the reward. Hence the advice to apps: a shaker's margin should be a small sum, not a percentage.

**Fake middlemen gain nothing** [proved, also checked on 1,024 random runs]. Splitting one's margin over several Shakes earns no more money: inserting $k$ fakes is the same as passing on less, which one could do anyway. This is aHand's strength compared with the MIT scheme, where a fake "parent" above the finder takes the reward (section 2.3). A close result is published for Kleinberg–Raghavan fixed-payment contracts, in their best equilibrium with a randomly picked answer (section 2.4).

### 4.5 How much reward it takes

![Figure 4. What reward it takes to find a rare person](figures/fig-4-reward-rarity-en.svg)

*Figure 4. The reward at which a search with free margins finds a giver with half the probability the network allows at all within six handshakes, the model's time limit. The unit is the price of help: 1 is the most any suitable giver asks, and passing the link on costs 0.002 of it. The model and its output are `tools/sims/sim2_margin_tree.py`. Branching $b$ is how many people on average get the link from each shaker [simulation].*

| Branching | 1 in 30 | 1 in 100 | 1 in 300 | 1 in 1,000 |
|---|---|---|---|---|
| 1.5 | 0.88 | 1.20 | 2.40 | 5.70 |
| 2 | 0.50 | 0.98 | 1.73 | 3.27 |
| 3 | 0.34 | 0.64 | 1.10 | 2.13 |

What the network allows at all depends on branching most. The share of searches that can reach a suitable person within six handshakes, whatever the reward:

| Branching | 1 in 30 | 1 in 100 | 1 in 300 | 1 in 1,000 |
|---|---|---|---|---|
| 1.5 | 44% | 22% | 9% | 3% |
| 2 | 73% | 54% | 30% | 11% |
| 3 | 94% | 92% | 84% | 57% |

Reach is set by how many people six handshakes cover, about $b + b^2 + \dots + b^6$. It falls with rarity at every branching, and margins play no part in it. Within reach, the reward grows about 6.5 times from one in 30 to one in 1,000 for every branching, from a lower level when branching is higher. The Kleinberg–Raghavan threshold is about incentives in large networks, and a model of this size shows it neither in reach nor in the reward. Free margins cost the raiser about as much as MIT's fixed split, and 3 to 17 times more than passing for free. Two conclusions for aHand [judgement]. Deep search through people is expensive: aHand's value is in short chains of one to three handshakes around the raiser. And agents, which pass more widely than people, could make search cheaper but will multiply spam (section 4.8).

### 4.6 Fake identities and reputation

**The main claim** [proved]. Let an address's reputation be any function that does not decrease with the number or the sum of thanked Hands. Then one person raises it to any value for the price of gas: a Hand of any size, their own second wallet as the giver, and the money comes back to them in the same transaction. The circle costs from 238 thousand gas for a Hand without a reward to about 320 thousand for a rewarded Hand and a fresh wallet: \$0.0022–0.0030 on Base, \$0.074–0.100 on Ethereum today, \$11–15 at 30 gwei [measured]. The size of the reward proves nothing either: it comes back.

This is a special case of general theorems (section 2.8): without an authority vouching for identities, fakes cannot be removed, and a shared (symmetric) reputation function never resists them. Only an asymmetric one can, counted from whom the reader trusts.

**The root and fakes: as in quadratic voting.** A square root on one address is the price function of quadratic voting: $k$ votes cost $k^2$. Its good properties need one address per person. With free addresses it collapses into linear buying: whoever splits pays \$1 per 👍. So the root taxes progressively only those who do not split. The protection against fakes is not the root but the \$1 floor and the honesty of the list of donees.

**What a 👍 means.** It is a costly signal with a \$1 floor. By Spence, a signal separates types only if it is cheaper for the "better" type. A dollar costs an honest person and a cheat the same, so 👍 sort people by their will and ability to donate, not by honesty [judgement]. A rule for readers: for an address with $U$ 👍, listed donees got at least $U^2$ dollars counted to it. The number does not say who paid them: the other side of its Hands may have paid it all. So 👍 are no pledge, and set no price on cheating by that address.

**A farm buys the reader's decision** [judgement]. The protocol pays a farm nothing: no pot, no inflation, no airdrop, no curators. Faking pays only if the rent $\rho$ on a fake unit exceeds its price, \$1.0034 per 👍 on Base. Today there is no rent. Rent is created by anything that reads the visible number again and again: ranking, admission, badges, airdrops. The worst rent is a vote by number of 👍 on the list of donees itself: capturing it costs as much as all honest accounts hold together. This is what Goodhart's law predicts (section 2.8).

**The asymmetry of 👍 and 👎** [judgement]. A fake 👍 goes to the one who ordered it, so any requirement on the recipient costs the farm nothing. A fake 👎 goes to a victim. So without rent only someone who wants to do harm farms, and the real weak point is 👎, not 👍. That is why a 👎 is put only from inside a Hand the victim took part in, and only for money that reaches neither the account it is put on nor the one who puts it [Signals' code]: on a giver only by the one recorded as having asked through that Hand, so the victim must have signed a Give that was thanked on the farm's Hand and that Hand's reward went along its route, and a whole 👎 needs a reward of at least \$100; on a raiser only by a helper holding the raiser's signed reply, so the victim must have replied to the farm, and all such 👎 on a Hand take at most 1% of its reward. It is a narrow lever: it does not say who is right, a fresh address sheds it, and an honest raiser who picked one of several answers is open to the others' 👎, together at most 1% of its reward.

**Checks of who people are** [web]. The checks people name each leave many out. World ID's Proof of Human needs a visit to an Orb that photographs the iris (World's passport and selfie credentials do not, and are weaker): World counted nearly 18 million verified people in April 2026. Passport proofs such as ZKPassport and Self read the chip of a passport or an ID card on the phone and reveal only what is asked, but they need a document with a chip. ZKPassport's identifier is tied to the document, so one person with two documents can hold two (our reading, Self publishes no rule) [judgement]. Zupass proves a ticket or a membership that someone signed, not that a person is one. Human Passport adds up stamps into a score, and its own documentation says not all fakes are caught at its threshold. BrightID rests on a graph of people who vouch for each other. As a badge in an app any of them can add weight, and none can be required without shutting most of the world out.

### 4.7 The dishonest raiser

The main cheat is not a refund at expiry but **a thank to one's own second wallet**. The raiser always holds the link's root key, and a Give from a fake is signed for free. Once the Hand is raised, the thank to a fresh wallet costs 150 thousand gas, \$0.0014 on Base. The thief even gets a 🙏. On record, honestly choosing the best Give and theft look the same, byte for byte [measured]. Neither the giver's testimony "I answered, I was read" nor the giver's right to make the donation themselves gives any weight against such a raiser [measured]. A signed reply does: a helper the raiser replied to can put a 👎 on the raiser, and the 👎 it pays 1% of the reward for stays on the raiser's address (section 3.3). It returns nothing, and an honest raiser who chose another answer can get it too: it is a price on passing a helper over, not a verdict [judgement].

Without checking identity, four things work against a dishonest raiser [judgement, on findings]:
- **Money before the work.** A commitment before work (a pledge): a raiser that is a contract, in which, once a particular Give is accepted, the reward goes to its giver or to a listed donee. It is the only mechanism we found that makes walking away costly before the work starts. Stack Overflow bounties and freelance escrows work this way. Probe: +99 thousand gas on `raise`.
- **The frame "thanks first, then the work"** for "that's me" Gives and returned things (section 3.2).
- **Showing facts honestly** in an app: "thanked a fresh address with an empty route" (aHand's app does not show this yet).
- **A paid 👎** from a passed-over helper who holds the raiser's signed reply (section 3.3).

### 4.8 People, apps, agents

When most participants are programs, search gets cheaper but spam grows. A Give is two signatures off the chain and costs an agent no gas, only its own computing, so with a \$100 reward almost any chance pays, while a minute of the raiser's attention costs more. One property of Core works for people here [judgement]: a Give is signed by the last key of the route, so an agent that the link did not reach through people cannot sign one. This works for unlisted and hidden Hands. A public Hand is an open contest, and there it will go as with open bug bounties: junk grows with money paid for quantity.

An all-pay contest encourages sabotage: in the DARPA Network Challenge the MIT team, by its later accounts, received faked and edited photos of balloons (section 2.3). What helps is that the raiser chooses and loses nothing from others' junk except time.

### 4.9 Time, stories and culture

Language models make nothing cheaper on the chain itself: there are no words there, only their hashes. They make everything around it cheaper: plausible words, the "living" rhythm of hundreds of addresses and, above all, finding people who can be talked into things. So the question "will an address's history be faked" comes down to which of its parts cost money [measured].

| Part of a history | Cost to fake | Does it hold? |
|---|---|---|
| "The money went to another address" | a Hand and a thank to one's own wallet, \$0.0022–0.0030 on Base | no: another address is not another person |
| "The Give was signed at such-and-such a time" | the Give signed a year ago, the Hand raised and thanked in one block | no: the time of signing never reaches the chain |
| "A year of history for the counterparty" | a ring of 8 wallets for 12 months: \$12.06 per wallet, \$12 of it to donees | only the donation |
| "A route through someone the reader knows" | anyone's address can be named on a route as a margin's recipient without their consent, \$0.0015 | no, until the recipient has signed |
| A donation to a listed donee | \$1 per \$1 | yes |
| Money that reached a person the reader knows | bribing a living person | yes, up to the price of a bribe |

**Nobody can backdate.** On Base a block's time follows strictly from its number. This is the only free gift of time. Ageing forward is almost free: a thousand wallets acting once a month for two years cost \$52 on Base. Airdrop farmers do exactly this, starting before any announcement: Arbitrum explicitly rewarded activity in 2, 6 and 9 different months, and LayerZero flagged more than 800 thousand addresses. They were caught by money graphs and activation-date cohorts, not by age [web]. The conclusion for aHand: **expected rent acts as rent**, so aHand never promises or hints at an airdrop by 🙏, 🙌, 👍 or "months of activity". And nothing time-based goes in the contract: decaying 👍 hurts the honest seasonal worker, a fisherman in Dakar, while a farm runs any waiting period like a conveyor belt.

**What works against cheap stories in practice** [web]: a checkable skeleton (Wikipedia's citations), a person at the gate who reads before paying (here, the raiser), no money for quantity (one person is thanked), and a graph of people. Text detectors do not work: people cannot tell model text from human text, and OpenAI withdrew its classifier in 2023. Recognising a specific deed works: Wikipedia barnstars increased the contributions of those who got them, and symbolic awards kept newcomers. Hence a 👎 names the Hand it is about, and the proposal to record the same in every 👍 given to another account.

**Hiding a number is useless if it sits in an open record.** YouTube hid dislikes in 2021, and a browser extension brought them back for several million users. But the app's default decides for almost everyone. So the number is not made a headline, but it is not hidden either.

**A gift culture is killed by its host more often than by farms.** Couchsurfing introduced fees in 2020, and the community moved to non-profit platforms. aHand is protected from this by design: Core has no owner, and the owner of Signals can only keep the list of donees and change the measure and the pictures.


## 5. aHand's decisions and what they rest on

Statuses: **adopted** means decided and recorded. **proposed** means a conclusion of the research with no decision yet. **open** means a fork.

### 5.1 The base

| Decision | Why | Basis | Status |
|---|---|---|---|
| The reward pays for the introduction, the work is agreed separately | Real systems that pay for introductions work this way. Guaranteeing payment for work is a solved market problem (escrow, disputes). Guaranteeing payment to middlemen for a connection exists nowhere | 3.2, Red Balloon, recruiters, estate agents | adopted |
| Core is immutable: no owner, no pause, no fee, no treasury | The protocol cannot become a host that breaks a gift culture. The opposite example is Couchsurfing's move to fees in 2020 and the community leaving | 2.7, 6 | adopted |
| Thanks are voluntary, at expiry the money returns | A contract cannot judge subjective help. Expiry protects against a lost key | 4.2 | adopted |
| Each shaker sets their own margin | Fake middlemen are useless, competition between routes drives the price down | 4.4, Chen et al. 2013 | adopted |
| The giver's minimum claim (`minClaimBps`) is set at `raise` for good | The raiser's only firm promise. Without it the first shaker takes the generosity | 4.4 | adopted, 70% by default |
| A Give is signed by the route's key and by the giver | The giver sees their claim before signing, and the route cannot be swapped under their signature. An agent outside the route cannot sign a Give | 3.1, 4.8 | adopted |
| No donations in Core | A donee takes no part in passing a Hand. A Shake is only a Shake | 3.3 | adopted |
| Words never go on chain, only their hash | Words belong to people. The chain proves they were not rewritten later | 3.1 | adopted |
| Core keeps who gave: the signer of the thanked Give, its claim and the number of Shakes, next to the Give's hash | Free nodes keep old events only for months, a storage read always works, so a contract can ask Core whose Give was thanked. +22,832 gas on `thank`, \$0.0002 on Base | 3.2, 3.3 | adopted |
| Anyone may pay a route and its Give from their own money, split as a thank splits a reward (Tip) | The reward locked at `raise` was the only money a route could get. Tip only reads Core, holds no money and gives no Signal, so Core does not change | 3.4 | adopted |

### 5.2 Signals: adopted

| Decision | Why | Basis | Status |
|---|---|---|---|
| One immutable contract that only reads Core | An example of extensibility. Core does not change for add-ons | 3.3 | adopted |
| Participation Signals 🙏 🙌 are a free fact of taking part, by proof, whoever brings it. The 🙌 can be minted alone | A giver must not be left without a 🙌 because the raiser made no donation or did not come back. A count of these Signals is inflated for gas, so it must not be called merit | 4.6 | adopted |
| ✋ for raising a Hand: one for a Hand, to its raiser in Core, whatever became of the Hand | 🙏 and 🙌 say nothing of a Hand nobody was thanked on. Signals cannot be changed, so a Signal left out could come only with a new contract. A count of ✋ is inflated for the gas of raising Hands without a reward, so it is no merit either | 3.3 | adopted |
| 🤝 for passing on a thanked Hand: at most one for an account on a Hand, only with that account's consent, with a margin or without one | Anyone can name any address in a Shake, so nobody gets a 🤝 unasked. One for a Hand means that naming one account in many Shakes brings no more, yet a route can still pass through several addresses of one person. A pass that names nobody never brings a 🤝 | 3.3 | adopted |
| On a Hand with data, the 🙏 goes to its raiser or to the author the data names, and only they take it. The author consents by calling or by a signature anyone may bring | A pledge, milestones and "thanks after the work" need a raiser that is a contract. The 🙏 then belongs to the person it acted for, and nobody fixes who asked before that person comes. Half of the asking side's donation is counted to the author too, and once the author is recorded only the author pays it | 3.3 | adopted |
| 👍 only from money that reached a listed donee | The only price collusion does not return to itself | 4.6, Douceur, Cheng–Friedman | adopted |
| 👍 by square root, whole numbers only | The root is a progressive price on one address. Whole numbers keep the \$1 floor | 3.3 | adopted |
| What is counted is split in half: raiser and giver | Both took part in the thanked Hand. A thank to one's own wallet gives +41% 👍, but each 👍 is still paid for by a dollar | 3.3 | adopted |
| One donation per side of a Hand, exactly 1% of the reward, none on a Hand with no reward: the asking side's and the giver's own, each kept apart | One measure for everybody, whatever app is used. It does not stop a farm: a raiser can thank its own second wallet, take any reward back and donate 1% of it, in one transaction with borrowed money, so a 👍 still costs the same dollars [measured]. Whoever wants to give more sends it to the donee directly, and it counts for no 👍. The giver's donation helps against a stingy raiser, not a dishonest one: it counts half for the giver and nothing for anyone else, so the raiser has no reason to wait, and only the Give's signer may make it. Neither side's donation closes the other's | 3.3 | adopted |
| A donation in any token is swapped on the spot through Uniswap v3 or v4, and what reached the donee is counted | No oracle and no token list. One's own token with one's own pool gives no more 👍 than the dollars that arrived [measured, on a copy of Base] | 3.3 | adopted |
| The owner keeps the list of donees, later a vote not designed yet, and lists only the accounts section 3.3 names. A donee is never the raiser nor an account the donation is counted to: the giver, and for the asking side's donation the one who asked | The list and the measure are all of 👍's resistance. The raiser who paid, or an account the donation is counted to, would get the money back | 3.3, 4.6 | adopted |
| The donation's measure can change (USDC today), and a change is announced by an event. A swap donation names the measure it expects | Not to tie oneself for good to one stablecoin issue. A donation sent before a change is refused, so its least amount out is never read in a token its donor did not mean | 3.3 | adopted |
| Signals cannot be transferred | No market for "levelled-up" addresses | 4.6 | adopted |
| 👎 only when paid for, on a Hand that ended, within 30 days: the one who asked on the giver it thanked, at 1% of the Hand's whole reward, however the route shared it; a helper the raiser replied to, with a signed reply, on the raiser, at 1% of the reward the signed reply names or of the whole one, as the helper chooses, all helpers together at most 1% of the reward. Paid to a listed donee or out of one's own counted sum | The helper gets a lever against a dishonest raiser, as the raiser has one against a giver. A false word costs money that reaches nobody it is about. The ceiling is shared and goes to who comes first: a puppet can shut a real helper out only by paying the whole 1%, which the raiser then carries | 3.3, 4.6, 4.7 | adopted |
| A signed reply is a signature by the Hand's own reply key, whose address the Hand's data names under `reply.a1`, of the Hand, the helper, the reward and the data hash, under Signals' domain | A key of its own for each Hand signs nothing else. A Hand without that key gives no signed reply, and the helper sees so before telling what it knows | 3.3 | adopted |
| Identity checks are a badge in the app, not in the contract | No check reaches people on every continent today (section 4.6). A mandatory check would cut off most of the world | 4.6, 6 | adopted |

### 5.3 Open and proposed

Signals on Base cannot be changed and has no function for giving a 👍 to another account. The four rows about it (1 to 3 and 7) are for another contract, if there is ever one.

| Question | Options | What the research says | Status |
|---|---|---|---|
| How received 👍 show in `balanceOf` | A: as the number passed. B: earned plus the root of received | B closes buying $K$ visible 👍 for $K$ dollars: they cost at least $\lceil K^2/2 \rceil$. The price: a gift is usually not visible to its recipient | open, B recommended |
| Price of giving a 👍 to another account: 1 own 👍 or 2 | 1 for 1, or 2 for 1 | A farm's price rises $c^2$ times, $\lfloor\lfloor\sqrt{x}\rfloor/c\rfloor = \lfloor\sqrt{x/c^2}\rfloor$, but exactly the same for a newcomer. The farm-to-newcomer ratio does not change | proposed: 1 for 1 |
| The Hand's number in the record of a 👍 given to another account (a 👎 names its Hand already) | yes or no | A 👍 "for this deed, from this person" reads like a Wikipedia barnstar. Cannot be added later. +256 gas | proposed |
| A vote on the list of donees by number of 👍 | — | The worst future rent: capture costs as much as all honest accounts hold together | proposed: do not build on `balanceOf` |
| A pledge, a commitment before work | a separate add-on | The only thing that makes walking away expensive for the raiser before the work | open |
| Airdrops by 🙏 🙌 👍 or "months of activity" | — | Expected rent acts as rent: farmers start before any announcement | proposed: never promise |
| A record of every 👍 given to another account from day one (a 👎's record names who, to whom, which Hand and a hash of the words, with no sequence number) | events indexed by "who", "to whom", "about which Hand", a hash of the words, a sequence number to check completeness | An indexer can hide a record but not change it. The sequence number shows a gap. Neither an index nor a number can be added later to records already made | proposed |


## 6. What aHand does not solve

This is the price of an open world that does not check who people are:

- **The thank is voluntary, and this is the central limit.** Core locks the reward and fixes the route's claims, but it cannot make the raiser pay the route. Without an add-on that commits the raiser before work, a shaker passes a link on trust. Everything in section 4.2 follows from this. How well aHand works without such add-ons is the first question of the experiment (section 7) [Core's code].
- **Human chains are subcritical.** Even with money, in the DARPA Network Challenge each person invited fewer than one other on average (section 2.3). If branching $b < 1$, a link from one root reaches $1/(1-b)$ people on average: 5 to 14 for $b$ from 0.8 to 0.93. So distant and rare people are found not by long chains but by wide hubs: communities, boards, people with large circles, and agents. Money for the chain does not change this. It only keeps the hubs from staying silent. These are two modes with different economics, and the paper does not mix them: passing through people one knows, one to three handshakes around the raiser, where trust travels with the link, and discovery through wide channels, where reach is larger and so are spam and doubt. The experiment measures them apart.
- **Paying for introductions is restricted in some regulated fields.** One checked example: in the US, RESPA §8 bans paying for referrals to settlement services in home deals (loans, title insurance, closing), and neither renaming nor splitting the fee is a defence [web]. The exceptions are narrow, payments between agents and brokers among them. Other fields and countries have their own rules, and this paper has not checked them. Whether a shaker counts as a regulated intermediary depends on the field and the country. By separating the chain's fee from the fee for work, aHand isolates exactly such a payment, so an app must check the rules where it works and not offer Hands where such fees are banned.
- **Once work is paid separately, the giver hardly needs the thank.** If the work is worth ten times the reward, the giver's claim on the reward is a few percent of their income, and they stop guarding the shakers [judgement].
- **A thank to one's own second wallet** looks on record exactly like honestly choosing the best Give. The thank itself is \$0.0014 on Base [measured].
- **A fresh address** is free and washes off any record, 👎 included. A rewarded Hand raised and thanked to one costs \$0.0030 [measured].
- **A 👎 on a newcomer** costs a farm a dollar per whole 👎, to a donee or out of its counted sum, and a Hand the newcomer took part in: the farm thanked the newcomer's Give, or the newcomer as a raiser replied to the farm. Without identity it cannot be made dearer [Signals' code].
- **False breadth.** "100 people gave one 👍 each" costs \$1 per address [proved].
- **Bypassing the shakers** by the raiser and the giver together costs a fraction of a cent in gas. Only the last handshake holds it back: the last shaker usually knows the giver personally [measured, with judgement].
- **Information, once revealed, cannot be taken back** (Arrow's paradox). Gives that are information need a pledge [study, secondary].
- **Trustless deals.** Selling a 👍 given to another account, or renting a vote, in one EIP-7702 transaction costs \$0.0015 in gas. No design of the contract can forbid it [measured].
- **The host and the farms.** A gift culture dies of its host more often than of farms (section 4.9). An immutable Core protects against the first. Against the second, only people and apps that do not make the number a headline protect [judgement].


## 7. The experiment: what we will measure

Every model here has chosen parameters. There is no data on people in aHand yet. The first Hands are there to test the models.

**The main question.** If the raiser's honesty is not assumed, do shakers still have enough reason to take part? Everything else depends on the answer.

**How.** A control group: the same kind of request sent as a plain message ("please pass it on") and as a Hand. Hands with zero margins against paid ones. Routes through people one knows against routes through wide channels, counted apart. Without a control the experiment shows correlations, not what the protocol changed.

Below is what to measure, and which number will confirm or refute which part of this document.

| What to measure | Why it matters | What the models expect | What changes if not |
|---|---|---|---|
| Branching $b$: to how many people a link is passed on average | Kleinberg–Raghavan threshold: with $b<2$ deep search is expensive | below 1 for people | if above 2, deep search is cheaper, section 4.5 |
| The share passing it on at each step, $q$ | A chain of length $L$ arrives with probability $q^L$ | higher than 37% in the 2003 study without a reward | if not higher, the reward does not cure the main problem, section 2.1 |
| Length of thanked routes | Where the value is: in short or long chains | 1–3 Shakes | if longer, revisit the defaults |
| Share of thanked Hands and time to thank | Whether voluntary thanks hold | — | if low, a pledge is needed sooner |
| Margins people set | Double marginalisation or competition between routes | margins fall when there are several routes | if the first take a lot, raise the minimum claim |
| How often shakers are bypassed | The bypass cost $K$ is the main unknown for margins | rarely between people who know each other | if often, margins in dollars as an app norm |
| Share of thanked Hands with a donation | Whether people give the 1% | — | — |
| What people answer to requests with a zero reward | A gift without money, pay it forward | — | section 2.6 |
| The funnel: Hands with at least one valid Give, Hands thanked, valid Gives that were thanked | Where Hands are lost: no giver, or no thank | — | the stage that loses most gets the next add-on |
| Time to the first valid Give and to the thank | Whether help comes in time to matter | — | defaults for expiry |
| Requests solved without aHand while open | Whether the Hand was needed at all | — | the value claimed in section 1 |
| Raisers who raise again after a thanked Hand | Repeat use, the repeated game of section 4.2 | — | if few, the repeated game does not hold |
| People who find money out of place in their request | Where a gift culture rejects a reward | — | zero-reward Hands as a default there |

![Diagram 3. How this document changes with the experiment](figures/diagram-3-experiment-en.svg)


## 8. Formulas at a glance

| What | Formula | Section |
|---|---|---|
| A Shake's margin | $m_i = \lfloor R (c_i - c_{i+1}) / 10\,000 \rfloor$, the rest to the giver | 3.1 |
| Honesty in a repeated game | $\delta \ge R / V$ | 4.2 |
| Passing at effort $e$ | $m R \, p_{\text{paid}} (1 - p_{\text{bypass}}) \ge e$ | 4.3 |
| Someone who could help themselves | passes if their own chance is below $a^{*} = (1-F)/(1-F+\pi F)$ | 4.3 |
| Competition between routes | $\mathbb{E}[m] = M(1-e^{-\lambda})/\lambda$ | 4.4 |
| Bypass ceiling | $M \le K / R$ | 4.4 |
| A chain arrives | $q^L$ | 2.1 |
| An address's 👍 | $U = \lfloor \sqrt{D} \rfloor$, $D$ the whole dollars counted | 3.3 |
| Price of the $k$-th 👍 | $2k-1$ counted, $2(2k-1)$ donated | 3.3 |
| An address's 👎 | $\lfloor \sqrt{O} \rfloor$, $O$ the whole dollars paid for 👎 on it | 3.3 |
| The floor | $\sum_a U(a) \le$ dollars that reached donees | 3.3 |
| Option B, visible on an address | $(\lfloor\sqrt{\text{counted}}\rfloor - \text{given}) + \lfloor\sqrt{\text{received}}\rfloor$, $K$ visible $\ge \lceil K^2/2 \rceil$ | 5.3 |
| A 👍 given to another for $c$ own | $\lfloor \lfloor\sqrt{x}\rfloor / c \rfloor = \lfloor \sqrt{x / c^2} \rfloor$ | 5.3 |
| $L$ 👍 at a donated fraction $s$ | thanks worth $2L^2/s$: at 1%, 5 👍 take \$5,000 | 3.3 |

Every number in this table is recomputed by one command (`docs/whitepaper/tools/numbers.py`).

## 9. Sources

The label after each work: **checked** means the primary source was read. **abstract** means the abstract or the authors' summary was read. **secondary** means the primary was not accessible and a reliable secondary account was used. **not read** means a standard result we restate from its common account. **existence checked** means only that the work exists as cited was confirmed.

- Arcaute, E., Kirsch, A., Kumar, R., Liben-Nowell, D., Vassilvitskii, S. (2007). On threshold behavior in query incentive networks. *8th ACM EC*, 66–74. — abstract
- Ardener, S. (1964). The Comparative Study of Rotating Credit Associations. *Journal of the Royal Anthropological Institute* 94(2), 201–229. — secondary
- Arrow, K. J. (1962). Economic Welfare and the Allocation of Resources for Invention. In: *The Rate and Direction of Inventive Activity*, NBER, Princeton University Press. — secondary
- Babaioff, M., Dobzinski, S., Oren, S., Zohar, A. (2012). On Bitcoin and Red Balloons. *13th ACM EC*. arXiv:1111.2626 — checked
- Backstrom, L., Boldi, P., Rosa, M., Ugander, J., Vigna, S. (2012). Four Degrees of Separation. *WebSci '12*, 33–42. arXiv:1111.4570 — abstract
- Beaman, L., Magruder, J. (2012). Who Gets the Job Referral? Evidence from a Social Networks Experiment. *American Economic Review* 102(7), 3574–3593. doi:10.1257/aer.102.7.3574 — abstract and J-PAL summary
- Besley, T., Coate, S., Loury, G. (1993). The Economics of Rotating Savings and Credit Associations. *American Economic Review* 83(4), 792–810. — abstract
- BrightID. Verifications documentation. brightid.gitbook.io, read 30 November 2026 — checked
- Burt, R. S. (1992). *Structural Holes: The Social Structure of Competition.* Harvard University Press. — not read
- Burt, R. S. (2004). Structural Holes and Good Ideas. *American Journal of Sociology* 110(2), 349–399. doi:10.1086/421787 — checked
- Buterin, V., Hitzig, Z., Weyl, E. G. (2019). A Flexible Design for Funding Public Goods. *Management Science* 65(11), 5171–5187. — not read
- Campbell, D. T. (1979). Assessing the impact of planned social change. *Evaluation and Program Planning* 2(1), 67–90. — checked
- Cebrian, M., Coviello, L., Vattani, A., Voulgaris, P. (2012). Finding Red Balloons with Split Contracts: Robustness to Individuals' Selfishness. *44th ACM STOC*, 775–788. doi:10.1145/2213977.2214047 — abstract
- Chen, W., Wang, Y., Yu, D., Zhang, L. (2013). Sybil-proof Mechanisms in Query Incentive Networks. *14th ACM EC*, 197–214. doi:10.1145/2482540.2482588. arXiv:1304.7432 — checked
- Cheng, A., Friedman, E. (2005). Sybilproof reputation mechanisms. *P2PECON '05*, 128–132. doi:10.1145/1080192.1080202 — secondary
- Coleman, J. S. (1988). Social Capital in the Creation of Human Capital. *American Journal of Sociology* 94, S95–S120. — abstract
- DiPalantino, D., Vojnovic, M. (2009). Crowdsourcing and All-Pay Auctions. *10th ACM EC*, 119–128. — abstract
- Dodds, P. S., Muhamad, R., Watts, D. J. (2003). An Experimental Study of Search in Global Social Networks. *Science* 301(5634), 827–829. doi:10.1126/science.1081058 — checked
- Douceur, J. R. (2002). The Sybil Attack. *IPTPS 2002*, LNCS 2429, 251–260. doi:10.1007/3-540-45748-8_24 — checked
- Drucker, F., Fleischer, L. (2012). Simpler Sybil-Proof Mechanisms for Multi-Level Marketing. *13th ACM EC*. — secondary
- Edunov, S., Diuk, C., Filiz, I. O., Bhagat, S., Burke, M. (2016). Three and a half degrees of separation. Facebook Research blog, 4 February 2016. — checked
- El-Qorchi, M. (2002). Hawala. *Finance & Development* 39(4). IMF. — checked
- Emek, Y., Karidi, R., Tennenholtz, M., Zohar, A. (2011). Mechanisms for Multi-Level Marketing. *12th ACM EC*. — checked
- Fowler, J. H., Christakis, N. A. (2010). Cooperative behavior cascades in human social networks. *PNAS* 107(12), 5334–5338. doi:10.1073/pnas.0913149107 — checked
- Franklin, B. (1784). Letter to Benjamin Webb, Passy, 22 April 1784. Founders Online, Papers of Benjamin Franklin, vol. 42. — checked
- Friedman, E. J., Resnick, P. (2001). The Social Cost of Cheap Pseudonyms. *Journal of Economics & Management Strategy* 10(2), 173–199. doi:10.1111/j.1430-9134.2001.00173.x — checked
- Gee, L. K., Jones, J. J., Burke, M. (2017). Social Networks and Labor Markets: How Strong Ties Relate to Job Finding on Facebook's Social Network. *Journal of Labor Economics* 35(2), 485–518. doi:10.1086/686225 — abstract
- Geertz, C. (1962). The Rotating Credit Association: A "Middle Rung" in Development. *Economic Development and Cultural Change* 10(3), 241–263. — secondary
- Gneezy, A., Gneezy, U., Nelson, L. D., Brown, A. (2010). Shared Social Responsibility: A Field Experiment in Pay-What-You-Want Pricing and Charitable Giving. *Science* 329(5989), 325–327. doi:10.1126/science.1186744 — abstract
- Goel, S., Muhamad, R., Watts, D. J. (2009). Social Search in "Small-World" Experiments. *WWW 2009*, 701–710. doi:10.1145/1526709.1526804 — checked
- Goodhart, C. A. E. (1975). Problems of Monetary Management: The U.K. Experience. *Papers in Monetary Economics*, Vol. I, Reserve Bank of Australia. — secondary
- Granovetter, M. (1973). The Strength of Weak Ties. *American Journal of Sociology* 78(6), 1360–1380. — checked
- Granovetter, M. (1974). *Getting a Job: A Study of Contacts and Careers.* Harvard University Press. — secondary
- Gray, K., Ward, A. F., Norton, M. I. (2014). Paying It Forward: Generalized Reciprocity and the Limits of Generosity. *Journal of Experimental Psychology: General* 143(1), 247–254. doi:10.1037/a0031047 — checked
- Gu, G., Zhu, F. (2021). Trust and Disintermediation: Evidence from an Online Freelance Marketplace. *Management Science* 67(2), 794–807. doi:10.1287/mnsc.2020.3583 — abstract
- Hammond, L. H. (1916). *In the Garden of Delight.* New York: Thomas Y. Crowell, ch. XI. — checked
- Human Passport (formerly Gitcoin Passport). Documentation: scoring thresholds. docs.passport.human.tech, read 30 November 2026 — checked
- Hypercerts Foundation (2023). Hypercerts: A new primitive for impact funding systems. Draft v0, github.com/hypercerts-org — checked
- India, Chit Funds Act, 1982 (Act No. 40 of 1982). — existence checked
- Kleinberg, J. (2000). Navigation in a small world. *Nature* 406, 845. doi:10.1038/35022643 — checked
- Kleinberg, J., Raghavan, P. (2005). Query Incentive Networks. *46th IEEE FOCS*. — checked
- Kleinfeld, J. S. (2002). Could It Be a Big World After All? The "Six Degrees of Separation" Myth. *Society* 39(2), 61–66. — checked
- Lalley, S. P., Weyl, E. G. (2018). Quadratic Voting: How Mechanism Design Can Radicalize Democracy. *AEA Papers and Proceedings* 108, 33–37. — not read
- Lynn, M., McCall, M. (2000). Gratitude and gratuity: a meta-analysis of research on the service-tipping relationship. *Journal of Socio-Economics* 29(2), 203–214. doi:10.1016/S1053-5357(00)00062-7 — abstract
- Mauss, M. (1925). Essai sur le don. Forme et raison de l'échange dans les sociétés archaïques. *L'Année sociologique*, nouvelle série, t. I (1923–1924). — secondary, except the introduction
- Nowak, M. A., Roch, S. (2007). Upstream reciprocity and the evolution of gratitude. *Proceedings of the Royal Society B* 274, 605–610. — abstract
- Nowak, M. A., Sigmund, K. (2005). Evolution of indirect reciprocity. *Nature* 437, 1291–1298. doi:10.1038/nature04131 — abstract
- Optimism, Buterin, V. (2021). Retroactive Public Goods Funding. Optimism blog, 20 July 2021 — checked
- Ostrom, E. (1990). *Governing the Commons: The Evolution of Institutions for Collective Action.* Cambridge University Press, table 3.1. — secondary, from the exact quotation in Cox, Arnold, Villamayor-Tomás (2010), *Ecology and Society* 15(4), 38
- Parry, J. (1986). The Gift, the Indian Gift and the "Indian Gift". *Man* 21(3), 453–473. — checked
- Passas, N. (2003). *Informal Value Transfer Systems, Terrorism and Money Laundering.* Report to the National Institute of Justice, NCJ 208301. — existence checked
- Pickard, G., Pan, W., Rahwan, I., Cebrian, M., Crane, R., Madan, A., Pentland, A. (2011). Time-Critical Social Mobilization. *Science* 334(6055), 509–512. doi:10.1126/science.1205869. Preprint arXiv:1008.3172 — checked
- Rahwan, I., et al. (2013). Global Manhunt Pushes the Limits of Social Mobilization. *IEEE Computer* 46(4). — secondary
- Rajkumar, K., Saint-Jacques, G., Bojinov, I., Brynjolfsson, E., Aral, S. (2022). A causal test of the strength of weak ties. *Science* 377(6612), 1304–1310. doi:10.1126/science.abl4476 — abstract
- Rutherford, A., Cebrian, M., Rahwan, I., et al. (2013). Targeted Social Mobilization in a Global Manhunt. *PLoS ONE* 8(9), e74628. doi:10.1371/journal.pone.0074628 — checked
- Sahlins, M. (1972). *Stone Age Economics.* Aldine. — secondary, via Parry
- Self Labs. Self (formerly OpenPassport): README, github.com/selfxyz/self, and self.xyz, read 30 November 2026 — checked
- Spence, M. (1973). Job Market Signaling. *Quarterly Journal of Economics* 87(3), 355–374. — not read
- Stannat, A., Ileri, C. U., Gijswijt, D., Pouwelse, J. (2021). Achieving Sybil-Proofness in Distributed Work Systems. *AAMAS 2021*. — checked
- Strathern, M. (1997). "Improving ratings": audit in the British University system. *European Review* 5(3), 305–321, p. 308. — checked
- Travers, J., Milgram, S. (1969). An Experimental Study of the Small World Problem. *Sociometry* 32(4), 425–443. — checked
- United States, Real Estate Settlement Procedures Act, § 8 (12 U.S.C. § 2607) and Regulation X (12 CFR 1024.14). — checked
- Watts, D. J., Strogatz, S. H. (1998). Collective dynamics of "small-world" networks. *Nature* 393, 440–442. doi:10.1038/30918 — checked
- World (2026). World ID: Proof of Human for the Internet. world.org blog, 17 April 2026, and World ID credential documentation, docs.world.org — checked
- Xiao, Z., Tsui, A. S. (2007). When Brokers May Not Work: The Cultural Contingency of Social Capital in Chinese High-tech Firms. *Administrative Science Quarterly* 52(1), 1–31. doi:10.2189/asqu.52.1.1 — abstract
- Yu, H., Kaminsky, M., Gibbons, P. B., Flaxman, A. (2006). SybilGuard: Defending Against Sybil Attacks via Social Networks. *ACM SIGCOMM 2006*, 267–278. — not read
- Yu, H., Gibbons, P. B., Kaminsky, M., Xiao, F. (2008). SybilLimit: A Near-Optimal Social Network Defense against Sybil Attacks. *IEEE Symposium on Security and Privacy 2008*, 3–17. — not read
- Zhang, Y., Tang, P. (2023). Collusion-Proof and Sybil-Proof Reward Mechanisms for Query Incentive Networks. *AAAI-23* 37(5), 5892–5899. doi:10.1609/aaai.v37i5.25730. arXiv:2302.06061 — checked
- ZKPassport. Documentation. docs.zkpassport.id, read 30 November 2026 — checked
- Zupass. README. github.com/proofcarryingdata/zupass, read 30 November 2026 — checked

## Appendix A. What each action costs

Gas comes from the gas snapshots of Core, Signals and Tip of 3 December 2026 (`contracts/snapshots`), in which Core keeps who gave in `thanks`, as the Core on Base Sepolia does (section 5.1). The contracts have changed a little since: today's snapshots differ from these rows by at most 2.4%. The rows of ✋ and 🤝 come from the snapshot of 20 December 2026. Other rows come from our measurements of 29 November (the attacks on Signals, the model of giving a 👍 to another account, gas paid in USDC). Rows count the whole transaction. One act differs between rows by what is written for the first time (Core's first thank, a giver who never held the token) and by the reward (a Hand without a reward moves no token). Money is priced at 3 December 2026: ETH \$1,563, Base 0.006 gwei, Ethereum 0.2 gwei (the median of that day's blocks, with a spike to about 5 gwei in the afternoon) and 30 gwei on a busy day. The Base fee for L1 data is not included. A 👍 to another account is only a model: Signals has no function for it (section 5.3).

| Action | Gas | Base | Ethereum today | Ethereum at 30 gwei |
|---|---|---|---|---|
| raise, not the first Hand | 170,418 | \$0.0016 | \$0.0533 | \$7.99 |
| fund, adding to the reward | 58,845 | \$0.0006 | \$0.0184 | \$2.76 |
| extend, moving the expiry | 31,765 | \$0.0003 | \$0.0099 | \$1.49 |
| thank, direct route | 150,036 | \$0.0014 | \$0.0469 | \$7.04 |
| thank, three Shakes | 287,109 | \$0.0027 | \$0.0898 | \$13.46 |
| each extra Shake in a thank | 45,600 | \$0.0004 | \$0.0143 | \$2.14 |
| refund | 60,174 | \$0.0006 | \$0.0188 | \$2.82 |
| withdraw, a payout left pending | 67,854 | \$0.0006 | \$0.0212 | \$3.18 |
| a Hand raised and thanked to one's own second wallet, from a Hand without a reward (measured on Core, 3.12) to a rewarded Hand and a fresh wallet (Core's gas snapshot) | 237,768 to 320,454 | \$0.0022–0.0030 | \$0.0743–0.1002 | \$11.15–15.03 |
| thank to a fresh second wallet, the Hand already raised (Core's gas snapshot) | 150,036 | \$0.0014 | \$0.0469 | \$7.04 |
| mintThank: 🙏 and 🙌 by proof, the first Signals of both accounts | 120,529 | \$0.0011 | \$0.0377 | \$5.65 |
| mintGive: 🙌 alone | 95,347 | \$0.0009 | \$0.0298 | \$4.47 |
| mintThankByAuthor: the author calls, 🙏 for it and 🙌 | 125,039 | \$0.0012 | \$0.0391 | \$5.86 |
| mintThankByAuthor: another brings the author's signed consent | 133,225 | \$0.0012 | \$0.0416 | \$6.25 |
| mintRaise: ✋ alone | 84,470 | \$0.0008 | \$0.0264 | \$3.96 |
| mintShake: one 🤝, the account calls, a route of three Shakes | 104,761 | \$0.0010 | \$0.0327 | \$4.91 |
| donate in USDC, first donation with 🙏🙌 | 291,524 | \$0.0027 | \$0.0911 | \$13.67 |
| donate, the same address's next donation | 172,948 | \$0.0016 | \$0.0541 | \$8.11 |
| donate by the giver for itself, first, with its 🙌 | 218,217 | \$0.0020 | \$0.0682 | \$10.23 |
| donateV3, swap through one pool | 427,618 | \$0.0040 | \$0.1337 | \$20.05 |
| donateV4, swap through one pool | 374,554 | \$0.0035 | \$0.1171 | \$17.56 |
| tip, direct route (Tip's gas snapshot) | 107,750 | \$0.0010 | \$0.0337 | \$5.05 |
| tip, one Shake | 153,954 | \$0.0014 | \$0.0481 | \$7.22 |
| tip, three Shakes | 245,668 | \$0.0023 | \$0.0768 | \$11.52 |
| 👎 on the giver, paid to a donee | 176,888 | \$0.0017 | \$0.0553 | \$8.29 |
| 👎 on the giver, out of counted | 141,640 | \$0.0013 | \$0.0443 | \$6.64 |
| 👎 on the raiser with a signed reply, paid to a donee | 204,713 | \$0.0019 | \$0.0640 | \$9.60 |
| 👎 on the raiser with a signed reply, out of counted | 169,464 | \$0.0016 | \$0.0530 | \$7.95 |
| gas paid in USDC through Circle's paymaster: added to each action (measured on Base Sepolia, 29.11) | 180,400 | \$0.0017 | \$0.0564 | \$8.46 |
| the same, an address's first action: its EIP-7702 delegation, added on top | 62,000 | \$0.0006 | \$0.0194 | \$2.91 |
| a 👍 to another, option B model, first | 76,947 | \$0.0007 | \$0.0241 | \$3.61 |

The circle of a thank to one's own wallet is priced on the Core that keeps who gave. The gas of the other attacks in sections 4.6, 4.9 and 6 (a farm's 👍, a ring of wallets, a sold vote) comes from the rounds of 29 November, on a Core that did not keep it, and is priced here at 3 December. Keeping it adds 22,832 gas to each thank, \$0.0002 on Base, about \$0.0001 to each 👍 of a farm. Signals reads that slot too: about 2,545 gas on each mint and donation, already in the rows. Gas paid in USDC: aHand's app sends an action of an account it keeps for a person as one ERC-4337 operation from the person's own address, delegated by EIP-7702, and Circle's paymaster takes the gas in USDC under a permit. The row's gas is what the operation used beyond the same calls sent as transactions, its L1 data included, measured on Base Sepolia, where that data costs more, so on Base it is an upper bound. Circle prices gas at Chainlink's price of ether with no mark-up (on Base on 29 November and 3 December). aHand's app appends its Builder Code to every transaction and operation it sends (ERC-8021, 29 bytes), so that Base counts it for aHand: 452 gas more, not in the rows.

## Appendix B. Version history

| Version | Date | What |
|---|---|---|
| 0.1 | 29.11.2026 | First draft: research, models, decisions up to 29 November, the experiment plan |
| 0.1 | 3.12.2026 | The draft follows the code on Base Sepolia: the Core that keeps who gave, Signals with its paid 👎 and the raiser's signed replies, Tip (3.4), gas paid in USDC, money at the prices of 3 December |
| 0.1 | 15.12.2026 | A donation is exactly 1% of the reward; on a Hand with data the asking side donates and puts a 👎 only once the 🙏 has recorded who asked; Signals refuses Core as a donee; the Core, Tip and Signals now on Base Sepolia and their addresses |
| 0.1 | 20.12.2026 | A helper with a signed reply chooses whether its 👎 is 1% of the reward the reply names or of the Hand's whole reward; Signals has ✋ for raising a Hand and 🤝 for passing on a thanked one |
| 0.1 | 22.12.2026 | Core, Signals and Tip are on Base: their addresses, and the two donees Signals lists there |
| 0.1.1 | 31.12.2026 | Thirteen corrections: a route is paid only if the raiser thanks, a 👍 does not say who paid it, a 👍 cannot be given to another account, the list of donees is not alone in holding 👍 up, Circle can freeze the USDC in Core |

## Legal notice

This paper describes research and the design of open-source software as of its date. It is for information only. It is not an offer or a solicitation to buy or sell anything, not investment, legal or tax advice, and not a promise of any return. aHand sells no token. The Signals it describes (✋, 🤝, 🙏, 🙌, 👍, 👎) cannot be transferred, cannot be bought from aHand, and carry no claim on any money or on the project. Statements about the future, including the experiment and open decisions, may change without notice. The contracts are experimental, run on public blockchains and may contain errors. Anyone who uses them does so at their own risk and under the laws of their own country.

This paper, its text and its figures, is licensed under the Creative Commons Attribution 4.0 International licence (CC BY 4.0, creativecommons.org/licenses/by/4.0). You may copy, share and adapt it for any purpose, if you credit the aHand project, link the licence and say what you changed. The scripts that draw its figures and check its numbers (`docs/whitepaper/tools`) are under the MIT licence.

## How to cite

The aHand project (2026). *aHand: help that travels hand to hand.* Whitepaper, version 0.1.1, draft of 31 December 2026. ahand.in/paper
