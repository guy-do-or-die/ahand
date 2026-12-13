import { expect, test } from "bun:test";

import { keccak256, numberToHex, slice, stringToBytes, type Address } from "viem";

import { NAME_COUNT, nameLabel, nameOnScreen, routeNames } from "./default-name";
import { KINDS } from "./default-name-words";
import { WORDS } from "./ui/words.data";

const A: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const B: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

/** The i-th of a fixed row of addresses that nobody chose: the first 20 bytes of the hash of i. */
const nth = (index: number): Address => slice(keccak256(numberToHex(index, { size: 32 })), 0, 20);

/** Two accounts of that row with one name, by search. */
function namesakes(): [Address, Address] {
  const seen = new Map<string, Address>();
  for (let index = 0; ; ++index) {
    const account = nth(index);
    const label = nameLabel(account);
    const earlier = seen.get(label);
    if (earlier) return [earlier, account];
    seen.set(label, account);
  }
}

test("an account has one name whatever its capitals, and what is not an address has none", () => {
  expect(nameLabel(A.toLowerCase() as Address)).toBe(nameLabel(A));
  expect(nameLabel(A.toUpperCase().replace("0X", "0x") as Address)).toBe(nameLabel(A));
  expect(() => nameLabel("0x1234")).toThrow("not an address");
});

test("known accounts keep their names, and the lists are the ones the format was made with", () => {
  expect([nameLabel(A), nameLabel(B)]).toEqual(["mended-waterwheel", "revived-porch"]);
  expect(NAME_COUNT).toBe(11_539);
  // A change here renames people: from the day names are shown it needs a new NAME_FORMAT.
  expect(keccak256(stringToBytes(JSON.stringify(KINDS)))).toMatchInlineSnapshot(`"0x91c1cf1fb57375858c68dbf24c97155cff88248355a0f6cae608169b7950ab89"`);
});

test("a label is two lowercase words and a hyphen, which a registry of names takes; on screen two words with capitals", () => {
  for (let index = 0; index < 2_000; ++index) {
    const label = nameLabel(nth(index));
    expect(label).toMatch(/^[a-z]+-[a-z]+$/);
    expect(label.length).toBeLessThan(30);
    expect(nameOnScreen(label).toLowerCase().replace(" ", "-")).toBe(label);
  }
  expect(nameOnScreen("mended-oar")).toBe("Mended Oar");
});

test("every name can fall, about as often as any other", () => {
  const counts = new Map<string, number>();
  for (let index = 0; index < 200_000; ++index) {
    const label = nameLabel(nth(index));
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  expect(counts.size).toBe(NAME_COUNT);
  // 17 are expected of each.
  expect(Math.max(...counts.values())).toBeLessThan(45);
}, 60_000);

test("the lists: plain lowercase words, none twice for one kind, no pair of one root, no two words a letter apart", () => {
  for (const { first, things } of KINDS) {
    const words = [...first, ...things];
    expect(new Set(words).size).toBe(words.length);
    for (const word of words) expect(word).toMatch(/^[a-z]{3,12}$/);
    for (const a of first) for (const b of things) expect(a.slice(0, 4) === b.slice(0, 4) ? `${a} ${b}` : "").toBe("");
    for (const list of [first, things]) {
      for (const a of list) for (const b of list) {
        const differ = a.length === b.length ? [...a].filter((letter, at) => letter !== b[at]).length : 2;
        expect(a !== b && differ < 2 ? `${a} ${b}` : "").toBe("");
      }
    }
  }
});

test("no word praises or vouches for a person, names one, is about money, or is the app's word for something else", () => {
  const praise = /^(kind|kindly|gentle|helpful|helping|caring|patient|cheerful|friendly|generous|thoughtful|welcoming|cooperative|dedicated|gifted|good|best|great)$/;
  const trust = /^(honest|trusted|entrusted|reliable|faithful|fair|true|real|official|verified|certified|guaranteed|protected|secured|promised)$/;
  const person = /^(friend|neighbou?r|partner|companion|helper|asker|someone|host|guest)$/;
  const money = /^(gift|prize|treasure|bonded|pledged|pooled|wrapped|bridged|swapped|loaned|funded|paid|seed|ramp|stable|vault|coin|token|mint|stake)$/;
  const app = /^(wallet|gas|transaction|sign|signed|escrow|custody|donation|donated|bounty|fee|pot|pocket|hop|recipient|safe|hand|raised?|pass|passed|kept|keep|link|linked|key|unlocked|open|public|hidden|delivered|returned|relay|relayed|signal|found|waiting|answer|lens)$/;
  for (const { first, things } of KINDS) {
    for (const word of [...first, ...things]) {
      for (const banned of [praise, trust, person, money, app]) expect(banned.test(word) ? word : "").toBe("");
    }
  }
});

test("two accounts of one name on a route: the first keeps it plain, the next is another, and a longer route changes neither", () => {
  const [first, second] = namesakes();
  const route = [A, first, B, second];
  const names = routeNames(route);
  expect(names.get(first.toLowerCase())).toEqual({ name: nameOnScreen(nameLabel(first)), label: nameLabel(first), another: false });
  expect(names.get(second.toLowerCase())).toEqual({ name: nameOnScreen(nameLabel(first)), label: nameLabel(first), another: true });
  expect(names.get(A.toLowerCase())!.another).toBe(false);
  for (let length = 1; length < route.length; ++length) {
    for (const [account, name] of routeNames(route.slice(0, length))) expect(names.get(account)).toEqual(name);
  }
});

test("one account twice on a route, in whatever capitals, is one person and no namesake", () => {
  const names = routeNames([A, B, A.toLowerCase() as Address]);
  expect(names.size).toBe(2);
  expect(names.get(A.toLowerCase())!.another).toBe(false);
});

test("the words around a namesake, in both languages", () => {
  expect(WORDS.en.routeProofs.another("Mended Oar")).toBe("another Mended Oar");
  expect(WORDS.ru.routeProofs.another("Mended Oar")).toBe("другой Mended Oar");
});

test("measured on routes: how often two people of one route share a name", () => {
  // Routes cut one after another from the same row of addresses.
  const shared = (length: number, count: number) => {
    let hit = 0;
    for (let route = 0; route < count; ++route) {
      const accounts = Array.from({ length }, (_, place) => nth(route * length + place));
      if ([...routeNames(accounts).values()].some(({ another }) => another)) ++hit;
    }
    return hit;
  };
  // One route of five in 1,154 and one of forty in 15, by calculation.
  expect(shared(5, 20_000)).toMatchInlineSnapshot(`12`);
  expect(shared(40, 2_000)).toMatchInlineSnapshot(`131`);
}, 60_000);
