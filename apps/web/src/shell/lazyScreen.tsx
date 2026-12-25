import { lazy, useEffect, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";

import { t } from "../i18n";
import { TID } from "../testids";
import { ErrorBand } from "../ui/ErrorBand";

/** A screen's module, as `import("./screens/<name>/index.tsx")` gives it. */
type Load<P> = () => Promise<{ default: ComponentType<P> }>;

/**
 * A lazy screen whose code may fail to arrive. React.lazy keeps a rejected import
 * for good, so a chunk that could not load while the browser was offline would throw into the
 * crash boundary on every try. Here a failed load resolves to a stand-in that draws the offline
 * band with "Try again", and loads the screen again itself (on the button, and when the browser
 * says it is back online). Nothing reloads the page by itself: the tab's link lives only in memory.
 *
 * One failure is not the network's: the site was updated while this tab stood open, and the
 * screen's code as this tab knows it is no longer served. "Try again" can never bring it, and
 * "can't reach the network" would send the person looking for a fault that is not there. So the
 * stand-in asks the site for its page: if that page no longer names the script this tab runs, it
 * says the site was updated and offers to reload, which is the one thing that helps.
 *
 * `Frame` holds the stand-in where a screen's place on the page is not its own: a layer over the
 * page (Shell.tsx) puts it in a sheet.
 */
export function lazyScreen<P extends object>(load: Load<P>, Frame: ComponentType<{ children: ReactNode }> = OnPage): LazyExoticComponent<ComponentType<P>> {
  return lazy(async () => {
    try {
      return await load();
    } catch {
      return { default: notLoaded(load, await siteMoved(), Frame) };
    }
  });
}

/** Whether the site now serves another build than this tab runs: its page no longer names this tab's script. */
export async function siteMoved(): Promise<boolean> {
  const mine = document.querySelector('script[type="module"][src]')?.getAttribute("src");
  if (!mine) return false;
  try {
    const page = await fetch("/", { cache: "no-store" });
    return page.ok && !(await page.text()).includes(mine);
  } catch {
    return false;
  }
}

/** A screen's own place on the page. */
function OnPage({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-[680px] px-6 py-12 md:px-10">{children}</div>;
}

function notLoaded<P extends object>(load: Load<P>, movedAtFirst: boolean, Frame: ComponentType<{ children: ReactNode }>): ComponentType<P> {
  let loaded: ComponentType<P> | undefined;
  let drawn = false;
  return function NotLoaded(props: P) {
    const [screen, setScreen] = useState<{ Screen: ComponentType<P> } | undefined>(loaded ? { Screen: loaded } : undefined);
    const [trying, setTrying] = useState(false);
    const [moved, setMoved] = useState(movedAtFirst);

    async function retry() {
      if (trying) return;
      setTrying(true);
      try {
        const module = await load();
        loaded = module.default;
        setScreen({ Screen: module.default });
      } catch {
        // still out of reach: the band stays, and says why if the reason is now known
        if (await siteMoved()) setMoved(true);
      } finally {
        setTrying(false);
      }
    }

    // Come back to after it was left (a sheet closed and opened, a screen gone back to): what was
    // true then may not be now, so it asks again by itself.
    useEffect(() => {
      if (drawn && !screen) void retry();
      drawn = true;
    }, []);

    useEffect(() => {
      if (screen) return;
      const back = () => void retry();
      window.addEventListener("online", back);
      return () => window.removeEventListener("online", back);
    }); // re-bound each draw so `retry` sees `trying`

    if (screen) return <screen.Screen {...props} />;
    if (moved) {
      return (
        <Frame>
          <section data-testid={TID.shell.offline} data-value="common.updated">
            <ErrorBand
              what={t("common.updated")}
              kept={t("common.updated.kept")}
              action={
                <button type="button" className="ah-quiet" data-testid={TID.shell.offlineRetry} onClick={() => window.location.reload()}>
                  {t("common.updated.reload")}
                </button>
              }
            />
          </section>
        </Frame>
      );
    }
    return (
      <Frame>
        <section data-testid={TID.shell.offline} data-value="common.time.offline">
          <ErrorBand
            what={t("common.time.offline")}
            kept={t("common.offline.kept")}
            action={
              <button type="button" className="ah-quiet" data-testid={TID.shell.offlineRetry} disabled={trying} onClick={() => void retry()}>
                {t("common.crash.retry")}
              </button>
            }
          />
        </section>
      </Frame>
    );
  };
}
