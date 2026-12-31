import { usePlace } from "../../router";
import { handIn, onlyByList } from "../../store/by-list";
import { useOpened } from "../../store/memory";

/** Whether a reload of this page takes its link from the list again: then nothing is said of a message it came in. */
export function useFromList(): boolean {
  const link = useOpened();
  const place = usePlace();
  return link?.listed === true && place.state?.listed === true && onlyByList(handIn(link));
}
