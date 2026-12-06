/**
 * Recorded shows (tests/demo/videos/): what a video is called, and whether the code it was
 * recorded on is still the code here.
 *
 * The name says how the show was set: first-thanks.ru.dark.calm.desktop.mp4 (language always;
 * theme, the calm view, the desktop and the real model, `.real`, only when chosen). Next to each video, show.ts writes
 * <name>.json with the stamp of the code it played. A video whose stamp differs from the code
 * now (or that has no stamp) shows an older app or an older scenario, and the launcher hides it.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");
export const VIDEOS = join(REPO, "tests/demo/videos");

export interface ShowSettings {
  lang: "en" | "ru";
  theme?: "light" | "dark";
  lens: "on" | "off";
  width: number;
  /** The stand's mod ran the real model (show.ts --real-model), not the stand-in. */
  real?: boolean;
}

export const videoName = (id: string, s: ShowSettings): string =>
  `${[id, s.lang, s.theme, s.lens === "off" ? "calm" : undefined, s.width > 390 ? "desktop" : undefined, s.real ? "real" : undefined].filter(Boolean).join(".")}.mp4`;

/** What a show plays: the app, the contracts and the chain it runs on, the stand, the engine and the scenarios. */
const PLAYED = ["apps/web", "apps/view", "packages", "contracts/src", "contracts/script", "infra", "tests/demo/engine", "tests/demo/scenarios", "tests/demo/model"];

const git = (...args: string[]) => spawnSync("git", args, { cwd: REPO, encoding: "utf8", maxBuffer: 64 << 20 }).stdout ?? "";

/** One hash of the played code as it is on disk: the committed trees, what is changed on top, and new files. */
export function codeStamp(): string {
  const hash = new Bun.CryptoHasher("sha256");
  for (const path of PLAYED) hash.update(`${path} ${git("rev-parse", `HEAD:${path}`).trim()}\n`);
  hash.update(git("diff", "HEAD", "--", ...PLAYED));
  for (const file of git("ls-files", "--others", "--exclude-standard", "--", ...PLAYED).split("\n").filter(Boolean).sort()) {
    hash.update(`${file}\n`);
    hash.update(readFileSync(join(REPO, file)));
  }
  return hash.digest("hex").slice(0, 16);
}

/** The stamp a video was recorded with, if show.ts wrote one. */
export function stampOf(video: string): string | undefined {
  const sidecar = join(VIDEOS, video.replace(/\.mp4$/, ".json"));
  try {
    return existsSync(sidecar) ? (JSON.parse(readFileSync(sidecar, "utf8")) as { stamp?: string }).stamp : undefined;
  } catch {
    return undefined;
  }
}
