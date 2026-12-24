import { t } from "../i18n";
import { TID } from "../testids";

/**
 * Where else aHand is: the footer's row of links out, on every screen. Each is the place's own
 * mark, drawn as the footer's switches are (shell/LensToggle.tsx, ui/ThemeToggle.tsx): a bare ink
 * glyph in a box as tall as theirs, with no word, no rim and no fill. A word is not shown, so each
 * link is named in full for a screen reader and in its hint ("aHand on Farcaster").
 *
 * The marks stand a tone quieter than the switches beside them, closer together than the switches
 * and apart from them by more room than either keeps inside: the switches set this device, and
 * these lead away from the page. They open a new tab and send no referrer.
 *
 * The list is the places where something goes on: one that is closed or still empty is left out.
 * The row stays in one line beside the switches down to a phone of 320px, its boxes giving up
 * some width there (design/components.css).
 *
 * The marks' outlines are Simple Icons' (CC0-1.0); the marks themselves belong to their owners.
 */
/** A mark is drawn 18px wide unless it says otherwise: X's outline runs into the corners of its box, where the others keep clear of them, so at 16px it reads as the same size. */
const SIZE = 18;

const PLACES: readonly { id: string; href: string; name: () => string; mark: string; size?: number }[] = [
  {
    id: "x",
    size: 16,
    href: "https://x.com/ahand_in",
    name: () => t("common.footer.on", { place: "X" }),
    mark: "M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z",
  },
  {
    id: "farcaster",
    href: "https://farcaster.xyz/~/channel/ahand",
    name: () => t("common.footer.on", { place: "Farcaster" }),
    mark: "M18.24.24H5.76C2.5789.24 0 2.8188 0 6v12c0 3.1811 2.5789 5.76 5.76 5.76h12.48c3.1812 0 5.76-2.5789 5.76-5.76V6C24 2.8188 21.4212.24 18.24.24m.8155 17.1662v.504c.2868-.0256.5458.1905.5439.479v.5688h-5.1437v-.5688c-.0019-.2885.2576-.5047.5443-.479v-.504c0-.22.1525-.402.358-.458l-.0095-4.3645c-.1589-1.7366-1.6402-3.0979-3.4435-3.0979-1.8038 0-3.2846 1.3613-3.4435 3.0979l-.0096 4.3578c.2276.0424.5318.2083.5395.4648v.504c.2863-.0256.5457.1905.5438.479v.5688H4.3915v-.5688c-.0019-.2885.2575-.5047.5438-.479v-.504c0-.2529.2011-.4548.4536-.4724v-7.895h-.4905L4.2898 7.008l2.6405-.0005V5.0419h9.9495v1.9656h2.8219l-.6091 2.0314h-.4901v7.8949c.2519.0177.453.2195.453.4724",
  },
  {
    id: "github",
    href: "https://github.com/guy-do-or-die/ahand",
    name: () => t("common.footer.code"),
    mark: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
  },
];

export function Social() {
  return (
    <nav aria-label={t("common.footer.nav")} data-testid={TID.shell.footerSocial} className="ah-social">
      {PLACES.map(({ id, href, name, mark, size = SIZE }) => (
        <a key={id} href={href} target="_blank" rel="noopener noreferrer" aria-label={name()} title={name()} data-value={id}>
          <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
            <path d={mark} fill="currentColor" />
          </svg>
        </a>
      ))}
    </nav>
  );
}
