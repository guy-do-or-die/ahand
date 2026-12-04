import { describe, expect, test } from "bun:test";

import { pathOfHand } from "./hand-path";

const CORE = "0x65ac707E2AE7392583de5d6192C619F1D8862309";
const OTHER = "0x00000000000000000000000000000000000000Ab";

describe("a Hand's path leaves out what is the site's own, as its address does", () => {
  test("its number alone on the site's chain and the canonical Core", () => {
    expect(pathOfHand({ chainId: 84532, core: CORE, handId: 12n }, { siteChain: 84532, canonical: CORE })).toBe("/12");
    expect(pathOfHand({ chainId: 84532, handId: "12" }, { siteChain: 84532, canonical: CORE })).toBe("/12");
  });

  test("the chain first when it is another than the site's", () => {
    expect(pathOfHand({ chainId: 42220, core: CORE, handId: 12n }, { siteChain: 84532, canonical: CORE })).toBe("/42220/12");
  });

  test("the Core before the number when it is not the canonical one, in lower case", () => {
    expect(pathOfHand({ chainId: 84532, core: OTHER, handId: 3n }, { siteChain: 84532, canonical: CORE })).toBe(`/${OTHER.toLowerCase()}/3`);
    expect(pathOfHand({ chainId: 84532, core: CORE, handId: 3n }, { siteChain: 84532, canonical: null })).toBe(`/${CORE.toLowerCase()}/3`);
    expect(pathOfHand({ chainId: 1, core: OTHER, handId: 3n }, { siteChain: 84532, canonical: CORE })).toBe(`/1/${OTHER.toLowerCase()}/3`);
  });
});
