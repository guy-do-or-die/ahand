import "fake-indexeddb/auto";

import { describe, expect, test } from "bun:test";
import { isAnswerOf, answerData } from "@ahand/sdk";

import { all, configureDb } from "../../store/db";
import { keepGiven } from "./given";

/**
 * An answer no outbox entry holds (no inbox, no relay) is still the helper's: its words and salt
 * are written to the device's `given` store, so they open the Give's dataHash after the tab is gone.
 */
describe("the helper's record of an answer passed on by hand", () => {
  test("keeps the words and the salt: together they open the Give's dataHash", async () => {
    configureDb({ name: `ahand-given-${process.pid}-1` });
    const answer = answerData("Ask for Rosa at the bakery on Calle 8");
    const hand = { chainId: 31337, core: "0x0f0555972388151d2c187f636a0855b6ee9b9685", handId: "7" };
    const id = await keepGiven({ hand, giveLink: "https://ahand.test/#g", words: answer.words, salt: answer.salt }, () => 1_800_000_000_000);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const [record] = await all("given");
    expect(record).toEqual({ id: id!, hand, giveLink: "https://ahand.test/#g", words: answer.words, answerSalt: answer.salt, at: 1_800_000_000 });
    expect(isAnswerOf(answer.dataHash, record!.words!, record!.answerSalt)).toBe(true);
  });

  test("empty words keep no words field, and the salt still opens the dataHash of none", async () => {
    configureDb({ name: `ahand-given-${process.pid}-2` });
    const answer = answerData("");
    const id = await keepGiven({ hand: { chainId: 1, core: "0x00", handId: "1" }, giveLink: "https://ahand.test/#h", words: "", salt: answer.salt });
    const [record] = await all("given");
    expect(record!.id).toBe(id!);
    expect("words" in record!).toBe(false);
    expect(isAnswerOf(answer.dataHash, "", record!.answerSalt)).toBe(true);
  });

  test("where storage is refused nothing is claimed: no id, and the screen says the salt is in the tab only", async () => {
    const refused = { open: () => { throw new Error("storage refused"); } } as unknown as IDBFactory;
    configureDb({ factory: refused, name: `ahand-given-${process.pid}-3` });
    const answer = answerData("words");
    expect(await keepGiven({ hand: { chainId: 1, core: "0x00", handId: "1" }, giveLink: "https://ahand.test/#i", words: answer.words, salt: answer.salt })).toBeUndefined();
    configureDb({});
  });
});
