import { describe, expect, test } from "bun:test";

const { raisersSide } = await import("./PersonSheet");
const { resolve } = await import("../routes");

const over = (path: string) => raisersSide(resolve({ path, search: "", state: null }));

describe("the screens over which the own sheet reads the shelf of raises", () => {
  test("are the raiser's and those of neither side", () => {
    for (const path of ["/", "/raise", "/my/raised", "/my/raised/7"]) expect(over(path), path).toBe(true);
  });

  test("leave out the helper's side and where it leads right after an answer", () => {
    for (const path of ["/hands", "/p/0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "/my/given", "/my/shaken", "/waiting"]) expect(over(path), path).toBe(false);
  });
});
