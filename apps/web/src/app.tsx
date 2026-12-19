import { useEffect, useRef } from "react";

import { atScreen } from "./count";
import { useLang } from "./i18n";
import { interceptLinks, usePlace } from "./router";
import { resolve } from "./routes";
import { ErrorBoundary } from "./shell/ErrorBoundary";
import { CoreGate } from "./shell/NoCore";
import { NotFound } from "./shell/NotFound";
import { OldNumber } from "./shell/OldNumber";
import { Shell } from "./shell/Shell";

/**
 * The app: where this tab is, which screen that is, inside the shell. The language is read here
 * so a switch re-renders every screen in place, without remounting them (a half-filled form
 * keeps its contents). Each move gets a fresh error boundary. A screen that reads Core gives way
 * to "This contract is not on <network> yet" when the build's Core has no code on its chain.
 */
export function App() {
  const place = usePlace();
  const lang = useLang();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => (root.current ? interceptLinks(root.current) : undefined), []);

  const { name, route, params } = resolve(place);
  const Screen = route?.screen;
  useEffect(() => atScreen(name), [name]);

  return (
    <div ref={root} data-lang={lang} className="contents">
      <Shell path={place.path}>
        {/* The Hand view says it itself, once it knows whether the address is this Hand's own. */}
        {Screen && name !== "hand" ? <OldNumber place={place} params={params} /> : null}
        <ErrorBoundary key={`${place.path}${place.search}`}>
          {Screen ? (
            <CoreGate route={name} params={params}>
              <Screen params={params} />
            </CoreGate>
          ) : (
            <NotFound />
          )}
        </ErrorBoundary>
      </Shell>
    </div>
  );
}
