import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The calm view and the lens (Since 2026-11-21: the evidence is hidden under
 * the lens). With the lens off, the kit draws plain words: no marks of how a claim
 * is known, no Core field names, no block numbers, no short addresses, no disclosures. With it
 * on, the same page shows where its evidence is: figures and marks that open, each shut until it
 * is pressed, one at a time (ui/open-one.ts). What a person needs to act safely
 * stays in both: the whole address money lands at, the raiser's-words warning, an error's
 * sentence, the cost of a send and a payout that waits. The browser half is
 * tests/e2e/smoke/lens.spec.ts.
 */

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { Ambient } = await import("./ambient");
const { Proof, ProofPage } = await import("./Proof");
const { Mark } = await import("./Mark");
const { Disclose } = await import("./Disclose");
const { HandCard } = await import("./HandCard");
const { Identity } = await import("./Identity");
const { addrsIn } = await import("./Addr");
const { Exact } = await import("./ShakeBack");
const { TxRail } = await import("./TxRail");
const { CostLine } = await import("./CostLine");
const { ReceiptTable } = await import("./ReceiptTable");
const { RouteProofs } = await import("./RouteProofs");
const { ErrorBand } = await import("./ErrorBand");
const { shortAddress } = await import("./format");
const fx = await import("../gallery/fixtures");

function draw(lens: boolean, node: ReactNode): string {
  return renderToStaticMarkup(<Ambient lens={lens}>{node}</Ambient>);
}

/** The visible text of some markup, tags and entities left out. */
function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const card = (
  <HandCard
    state="open"
    description={{ status: "attached", title: fx.HAND_WORDS.en.title, content: fx.HAND_WORDS.en.content }}
    reward={fx.dollars(40)}
    decimals={fx.DECIMALS}
    expiry={fx.EXPIRY}
    claimBps={10_000}
    raiser={fx.ASKER}
    handId={12n}
    block={fx.BLOCK}
    timeZone="UTC"
  />
);

describe("Proof: one switch between the calm view and the lens", () => {
  test("off: nothing, or the plain words it was given; on: the evidence", () => {
    expect(draw(false, <Proof>block 1 234</Proof>)).toBe("");
    expect(draw(false, <Proof calm="someone">0x7099…79C8</Proof>)).toBe("someone");
    expect(draw(true, <Proof calm="someone">0x7099…79C8</Proof>)).toBe("0x7099…79C8");
  });
});

describe("a page that is itself the proof (the passport, /check, /core)", () => {
  test("draws its evidence in the calm view too, each disclosure closed and one tap away, and the lens opens none", () => {
    const page = (
      <ProofPage>
        <Mark kind="chain" source="eth_call · block 1" />
        <Disclose label="Evidence">hands(12).dataHash</Disclose>
        <Proof>block 1 234</Proof>
      </ProofPage>
    );
    for (const lens of [false, true]) {
      const drawn = draw(lens, page);
      expect(text(drawn)).toContain("On chain");
      expect(text(drawn)).toContain("Evidence");
      expect(text(drawn)).toContain("block 1 234");
      expect(drawn).not.toContain("hands(12).dataHash");
      expect(drawn).not.toContain("eth_call · block 1");
    }
  });
});

describe("marks and disclosures are proof", () => {
  test("Checked here and On chain stand only under the lens, as words that open their source when pressed", () => {
    for (const kind of ["checked", "chain"] as const) {
      expect(draw(false, <Mark kind={kind} source="eth_call · block 1" />)).toBe("");
      const lensed = draw(true, <Mark kind={kind} source="eth_call · block 1" />);
      expect(lensed).toContain('aria-expanded="false"');
      expect(lensed).not.toContain("eth_call · block 1");
    }
  });

  test("Waiting says where money is: plain words in the calm view, a button to its source under the lens", () => {
    const calm = draw(false, <Mark kind="waiting" source="Pending · block 9" />);
    expect(text(calm)).toContain("Waiting");
    expect(calm).not.toContain("Pending · block 9");
    expect(calm).not.toContain("<button");
    const lensed = draw(true, <Mark kind="waiting" source="Pending · block 9" />);
    expect(lensed).toContain("<button");
    expect(lensed).not.toContain("Pending · block 9");
  });

  test("a Disclose is not drawn in the calm view and stands shut under the lens until it is pressed", () => {
    const disclosure = <Disclose label="What this link proves">hands(12).dataHash</Disclose>;
    expect(draw(false, disclosure)).toBe("");
    const lensed = draw(true, disclosure);
    expect(lensed).toContain('aria-expanded="false"');
    expect(text(lensed)).toContain("What this link proves");
    expect(lensed).not.toContain("hands(12).dataHash");
  });

  test("no mark is a tag and nothing is set in capitals by a glyph", () => {
    const lensed = draw(true, <Mark kind="chain" />);
    expect(text(lensed)).toBe("On chain");
  });
});

describe("the Hand card", () => {
  test("calm: the reward and the date in words; no row of what happens if, no field, no block, no mark, no address", () => {
    const calm = text(draw(false, card));
    expect(calm).toContain("$40");
    expect(calm).toContain("open until 20 Dec");
    // The message says the amount and whose it will be; what passing on means is the screen's to
    // say, and "Someone raised a hand" already names the raiser, so neither row is drawn.
    expect(calm).toContain("If you help and they thank you");
    expect(calm).not.toContain("If you pass it on");
    expect(calm).not.toContain("Asked by");
    // What happens if nobody is thanked is how a Hand works: the lens's (docs/phone.md).
    expect(calm).not.toContain("If nobody is thanked by");
    expect(text(draw(true, card))).toContain("If nobody is thanked by");
    // The raiser's words stand under the line that says who asks, with no bubble around them; the
    // line that nobody checked them is for the lens, and for words that give a reason for care (below).
    expect(calm).not.toContain("In the raiser's words — not checked");
    expect(draw(false, card)).toMatch(/ah-raiser__words/);
    expect(draw(false, card)).not.toMatch(/ah-raiser__bubble/);
    // No bar under the reward: nothing on a Hand progresses.
    expect(draw(false, card)).not.toContain('role="meter"');
    for (const evidence of ["hands(12)", "block", "On chain", "Network time", shortAddress(fx.ASKER), "claimBps"]) expect(calm).not.toContain(evidence);
    expect(draw(false, card)).not.toContain("ah-figure");
  });

  test("the line that nobody checked the words stands when the words give a reason for care, in both views alike", () => {
    expect(text(draw(true, card))).not.toContain("not checked");
    const wary = (title: string) => (
      <HandCard state="open" description={{ status: "attached", title }} reward={fx.dollars(40)} decimals={fx.DECIMALS} expiry={fx.EXPIRY} claimBps={10_000} raiser={fx.ASKER} handId={12n} timeZone="UTC" />
    );
    for (const lens of [false, true]) {
      // An amount in the words that is not the reward Core holds.
      const amount = text(draw(lens, wary("A sublet in Yerevan, I pay $500")));
      expect(amount).toContain("The words mention $500");
      expect(amount).toContain("In the raiser's words — not checked");
      // A character that is not seen (a zero-width space).
      expect(text(draw(lens, wary("A sublet in Yere\u200bvan")))).toContain("In the raiser's words — not checked");
      // Plain words: the quotation is enough.
      expect(text(draw(lens, wary("A sublet in Yerevan")))).not.toContain("not checked");
    }
  });

  test("lens: the same card with what the lens adds (the rows of what happens if too), and no source open until its figure is pressed", () => {
    const calm = draw(false, card);
    const drawn = draw(true, card);
    const lensed = text(drawn);
    // The calm card's own words all stand, and in the same order the lens adds what happens if nobody is thanked.
    for (const words of ["Someone raised a hand:", "open until", "20 Dec", "If you help and they thank you"]) {
      expect(text(calm)).toContain(words);
      expect(lensed).toContain(words);
    }
    expect(lensed).toContain("If nobody is thanked by");
    expect(drawn).toContain("ah-hand--route");
    // Added: the raiser's address, the figures as buttons, the network's time.
    expect(lensed).toContain(shortAddress(fx.ASKER));
    expect(drawn.match(/class="ah-figure[^"]*" aria-expanded="false"/g)?.length).toBe(2);
    expect(lensed).toContain("Network time: block 1 234");
    // Nothing is open by itself, and there is no tag.
    expect(lensed).not.toContain("hands(12).reward");
    expect(lensed).not.toContain("hands(12).expiry");
    expect(lensed).not.toContain("On chain");
    expect(drawn).not.toContain("ah-evidence");
  });

  test("the raiser's own card leaves out its 'Asked from your address' row in the calm view", () => {
    const own = text(draw(false, <HandCard state="thanked" description={{ status: "none" }} reward={fx.dollars(40)} decimals={fx.DECIMALS} expiry={fx.EXPIRY} closedAt={fx.THANKED_AT} viewer="raiser" raiser={fx.ASKER} handId={12n} timeZone="UTC" />));
    expect(own).not.toContain("Asked from your address");
    expect(own).not.toContain("someone");
    expect(own).not.toContain("closedAt");
  });
});

describe("who, in words", () => {
  test("a short address is 'someone' in the calm view; the whole address money lands at stays in both", () => {
    expect(text(draw(false, <Identity address={fx.HELPER} />))).toBe("someone");
    expect(text(draw(true, <Identity address={fx.HELPER} />))).toContain(shortAddress(fx.HELPER));
    for (const lens of [false, true]) expect(text(draw(lens, <Identity address={fx.HELPER} full />))).toContain(fx.HELPER);
  });

  test("an address is mono text with its whole self in the title where the configuration names no explorer", () => {
    // With an explorer it is a link to the address's page there (ui/Addr.tsx); the example configuration names none.
    const drawn = draw(true, <Identity address={fx.ASKER} />);
    expect(drawn).toContain(`title="${fx.ASKER}"`);
    expect(drawn).toContain("ah-meta--exact");
    expect(drawn).not.toContain("<a ");
  });

  test("one component draws every address: in a sentence, short or whole, and among a record's exact values", () => {
    const short = shortAddress(fx.ASKER);
    // A sentence keeps its words; the address in it is the address's own component, in either form.
    const sentence = renderToStaticMarkup(<p>{addrsIn(`The thanks was sent by ${short} in block 7. ${fx.ASKER} · ${short}`, [fx.ASKER, undefined])}</p>);
    expect(text(sentence)).toBe(`The thanks was sent by ${short} in block 7. ${fx.ASKER} · ${short}`);
    expect(sentence.match(/class="ah-exact"/g)?.length).toBe(3);
    expect(sentence.match(new RegExp(`title="${fx.ASKER}"`, "g"))?.length).toBe(2); // the two short ones name the whole
    // A sentence that names none of them is left as it is.
    expect(renderToStaticMarkup(<p>{addrsIn("Nothing here.", [fx.ASKER])}</p>)).toBe("<p>Nothing here.</p>");
    // In a signed record the address stands whole, in groups of four, and copies as itself.
    const exact = renderToStaticMarkup(<Exact>{fx.ASKER}</Exact>);
    expect(exact).toContain(`data-value="${fx.ASKER}"`);
    expect(exact.match(/ah-hex__group/g)?.length).toBe(10);
    expect(text(exact).replace(/\s/g, "")).toBe(fx.ASKER);
  });

  test("the viewer's own account shows its short address in both views", () => {
    for (const lens of [false, true]) {
      const own = text(draw(lens, <Identity address={fx.HELPER} own />));
      expect(own).toContain(shortAddress(fx.HELPER));
      expect(own).not.toContain("someone");
    }
  });

  test("the route names hands in words and does not turn in the calm view", () => {
    const route = <RouteProofs hands={fx.SHORT_ROUTE} />;
    const calm = text(draw(false, route));
    expect(calm).toContain("the raiser");
    expect(calm).not.toContain(shortAddress(fx.ASKER));
    expect(text(draw(true, route))).toContain(shortAddress(fx.ASKER));
  });

  test("the receipt says who got what without addresses, and its rows turn only under the lens", () => {
    const table = <ReceiptTable rows={fx.THANK_ROWS} decimals={fx.DECIMALS} />;
    const calm = draw(false, table);
    expect(text(calm)).toContain("$38.00");
    expect(text(calm)).toContain("Waiting");
    expect(calm).not.toContain(shortAddress(fx.HELPER));
    expect(calm).not.toContain("ah-receipt--flips");
    expect(calm).not.toContain('data-testid="twist-flip"');
    const lensed = draw(true, table);
    expect(lensed).toContain(shortAddress(fx.HELPER));
    expect(lensed).toContain('data-testid="twist-flip"');
  });
});

describe("progress, cost and errors", () => {
  test("a send's progress is one sentence in the calm view and three steps under the lens", () => {
    const calm = text(draw(false, <TxRail reached="in-block" local />));
    expect(calm).toContain("It went through.");
    expect(calm).not.toContain("In a block");
    expect(calm).not.toContain("Local stand-in");
    const lensed = text(draw(true, <TxRail reached="in-block" local />));
    for (const step of ["Sent", "In a block", "Final", "Local stand-in"]) expect(lensed).toContain(step);
    expect(lensed).not.toContain("Recorded on Ethereum");
  });

  test("the chain's safe tag is no step of its own: until Final the block is the one reached", () => {
    expect(draw(true, <TxRail reached="safe" />)).toBe(draw(true, <TxRail reached="in-block" />));
    expect(text(draw(false, <TxRail reached="safe" />))).toContain("It went through.");
    expect(draw(true, <TxRail reached="final" />).match(/data-state="done"/g)).toHaveLength(3);
  });

  test("the network's offline line stands in both views", () => {
    for (const lens of [false, true]) expect(text(draw(lens, <TxRail reached="sent" offline />))).toContain("Can't reach the network right now.");
  });

  test("what a send costs stands in both views; Ethereum and the price date only under the lens, the gas one press away", () => {
    const prices = { date: "2026-11-10", source: "test", ethUsd: 3000, base: { gwei: "0.01" }, ethereum: { gwei: "1" } } as never;
    const cost = { base: { usd: "0.003", eth: "0.000001" }, ethereum: { usd: "0.21", eth: "0.00007" } } as never;
    const calm = text(draw(false, <CostLine cost={cost} prices={prices} gas={21_000n} />));
    expect(calm).toContain("sending it costs about $0.003");
    expect(calm).not.toContain("Ethereum");
    expect(calm).not.toContain("gwei");
    // The lens adds Ethereum's price and the date to the line; the gas waits behind its row.
    const lensed = text(draw(true, <CostLine cost={cost} prices={prices} gas={21_000n} />));
    expect(lensed).toContain("$0.21 on Ethereum");
    expect(lensed).not.toContain("gwei");
  });

  test("gas paid in USDC: the calm view says it comes from the balance, the lens names USDC, Circle's price and the delegation", () => {
    const prices = { date: "2026-11-10", source: "test", ethUsd: 3000, base: { gwei: "0.01" }, ethereum: { gwei: "1" } } as never;
    const cost = { base: { usd: "0.003", eth: "0.000001" }, ethereum: { usd: "0.21", eth: "0.00007" } } as never;
    const usdc = { amount: 4_533n, perEther: 3_000_000_000n, first: true };
    const calm = text(draw(false, <CostLine cost={cost} prices={prices} gas={220_537n} usdc={usdc} />));
    expect(calm).toContain("sending it costs about $0.0045 from your balance");
    expect(calm).not.toContain("USDC");
    expect(calm).not.toContain("$0.003");
    const lensed = text(draw(true, <CostLine cost={cost} prices={prices} gas={220_537n} usdc={usdc} />));
    expect(lensed).toContain("costs about 0.0045 USDC on Base, paid in USDC");
    // Circle's price and the delegation wait behind their row, which opens only when pressed.
    expect(lensed).toContain("how this is counted");
    expect(lensed).not.toContain("Circle Paymaster");
    expect(lensed).not.toContain("EIP-7702 delegation");
  });

  test("gas aHand pays: the calm view says it is free, the lens what it takes and who pays", () => {
    const prices = { date: "2026-11-10", source: "test", ethUsd: 3000, base: { gwei: "0.01" }, ethereum: { gwei: "1" } } as never;
    const cost = { base: { usd: "0.003", eth: "0.000001" }, ethereum: { usd: "0.21", eth: "0.00007" } } as never;
    const usdc = { amount: 4_533n, perEther: 3_000_000_000n, first: true };
    expect(text(draw(false, <CostLine cost={cost} prices={prices} usdc={usdc} free />))).toBe("sending it is free for you");
    expect(text(draw(true, <CostLine cost={cost} prices={prices} usdc={usdc} free />))).toBe("costs about $0.003 on Base, paid by aHand");
    // With the gas known, what aHand's own transaction adds is counted too: 100 000 and 42 000 at 0.01 gwei and 3 000 dollars.
    expect(text(draw(true, <CostLine cost={cost} prices={{ ...(prices as object), base: { gwei: 0.01 }, ethereum: { gwei: 1 } } as never} gas={100_000n} free />))).toBe("costs about $0.0043 on Base, paid by aHand");
  });

  test("an error's sentence and what was not lost stand in both views; Core's name for it only under the lens", () => {
    const band = <ErrorBand what="This hand is closed." kept="Nothing was sent." code="CORE · NotOpen" />;
    const calm = text(draw(false, band));
    expect(calm).toContain("This hand is closed.");
    expect(calm).toContain("Nothing was sent.");
    expect(calm).not.toContain("NotOpen");
    expect(text(draw(true, band))).toContain("CORE · NotOpen");
  });
});

test("under the lens a Hand from an open list shows the address the raiser named the list by: nobody signed that pass", () => {
  const list = "0xeFc24c1449C211b06B3861BC147Cc73b094d8131";
  const html = draw(true, <HandCard state="open" description={{ status: "attached", title: "Who mends pianos?" }} reward={fx.dollars(40)} decimals={fx.DECIMALS} expiry={fx.EXPIRY} claimBps={10_000} raiser={fx.ASKER} handId={12n} timeZone="UTC" route={{ hands: [{ role: "raiser", address: fx.ASKER }, { role: "shaker", address: list, name: "aHand", nameFrom: "list" }] }} />);
  expect(html).toContain("aHand");
  expect(html).toContain(list);
});
