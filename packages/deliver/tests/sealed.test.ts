import { describe, expect, test } from "bun:test";

import { newChatKey, openSealed, sealTo } from "../src/index.ts";

describe("a payload sealed from one key to another", () => {
  const n = newChatKey();
  const r = newChatKey();

  test("the other side opens it, either way round", () => {
    expect(openSealed(sealTo("cards", n.secret, r.pub), r.secret, n.pub)).toBe("cards");
    expect(openSealed(sealTo("words", r.secret, n.pub), n.secret, r.pub)).toBe("words");
  });

  test("a third key gets nothing", () => {
    const stranger = newChatKey();
    expect(() => openSealed(sealTo("cards", n.secret, r.pub), stranger.secret, n.pub)).toThrow();
  });

  test("a changed payload does not open", () => {
    const sealed = sealTo("cards", n.secret, r.pub);
    const changed = sealed.slice(0, 40) + (sealed[40] === "A" ? "B" : "A") + sealed.slice(41);
    expect(() => openSealed(changed, r.secret, n.pub)).toThrow();
  });
});
