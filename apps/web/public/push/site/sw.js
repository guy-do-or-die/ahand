// The site's push worker (docs/notify.md, "In a browser"): shows what the site's notify server
// sends to this browser by Web Push, and opens the person's list when they press it. It lives in
// its own scope, /push/site/, apart from /sw.js, so keeping the site in the browser or not leaves
// it alone, and it answers no request of the pages. What comes is the notification's words, the
// address it opens and its tag, encrypted by the server to this browser's keys: the push service
// sees none of it.
"use strict";

self.addEventListener("install", () => self.skipWaiting());

/** The address a notification opens, when it is this site's own; the site's start otherwise. */
function ownUrl(value) {
  try {
    const url = new URL(String(value), self.location.origin);
    return url.origin === self.location.origin ? url.href : self.location.origin + "/";
  } catch {
    return self.location.origin + "/";
  }
}

self.addEventListener("push", (event) => {
  let said = {};
  try {
    said = event.data ? event.data.json() : {};
  } catch {
    said = {};
  }
  const text = (value, max) => (typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined);
  // A push must show something: one that shows nothing is the browser's to word, and it may stop taking them.
  const title = text(said.title, 128) ?? "aHand";
  const options = {
    body: text(said.body, 256) ?? "",
    // One of a tag stands at a time: told again, it takes the place of the one before, silently.
    tag: text(said.tag, 128) ?? "ahand",
    data: { url: ownUrl(said.url) },
    icon: "/icon-1024.png",
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = ownUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      // A tab of the site that stands on that very page is brought up, else a new one opens there.
      const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const there = tabs.find((tab) => new URL(tab.url).pathname === new URL(url).pathname);
      if (there && "focus" in there) return there.focus();
      return self.clients.openWindow(url);
    })(),
  );
});
