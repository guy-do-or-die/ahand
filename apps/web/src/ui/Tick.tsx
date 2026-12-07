/**
 * The app's one tick: a stroke in the ink of whatever it stands on. A message's mark (ui/Chat.tsx)
 * draws one or two of them in its fixed box, so a message's corner does not move when a second
 * comes; a step that is done (ui/StepList.tsx) draws one, alone and centred (`alone`).
 */
export function Tick({ second = false, alone = false, width, height }: { second?: boolean; alone?: boolean; width: number; height: number }) {
  return (
    <svg viewBox={alone ? "7 1.5 11.5 9" : "0 0 20 12"} width={width} height={height} aria-hidden="true" focusable="false">
      {second ? <path d="M1.5 6.4 4.6 9.5 11 2.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /> : null}
      <path d="M8 6.4 11.1 9.5 17.5 2.5" fill="none" stroke="currentColor" strokeWidth={alone ? 2 : 1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
