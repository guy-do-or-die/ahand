import { useEffect } from "react";

import { t } from "../i18n";
import { Loading } from "../ui";

/**
 * `/gallery` (local builds only): the component gallery is its own page, gallery.html, a second
 * entry of the build. This route only sends the tab there.
 */
export default function GalleryRedirect() {
  useEffect(() => {
    window.location.replace("/gallery.html");
  }, []);
  return <Loading className="px-6 py-12 md:px-10">{t("common.gallery")}</Loading>;
}
