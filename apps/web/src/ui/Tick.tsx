/**
 * The app's one tick, and its opposite, a cross (`fail`): a stroke in the ink of whatever it
 * stands on. A message's mark (ui/Chat.tsx) draws one or two ticks in its fixed box, so a
 * message's corner does not move when a second comes; a step that is done (ui/StepList.tsx), a
 * check that holds or fails (/check, the passport, a record turned over) draws one alone and
 * centred (`alone`), set in a line of text at the size of its letters. A text "✓" drawn in a
 * small mono face read as a dot, so no screen writes one (docs/phone.md).
 */
export function Tick({ second = false, alone = false, fail = false, width = "0.85em", height = "0.7em" }: { second?: boolean; alone?: boolean; fail?: boolean; width?: number | string; height?: number | string }) {
  const stroke = alone ? 2 : 1.6;
  return (
    <svg className="ah-tick" viewBox={alone || fail ? "7 1.5 11.5 9" : "0 0 20 12"} width={width} height={height} aria-hidden="true" focusable="false">
      {fail ? (
        <path d="M9 2.8 16.5 9.7M16.5 2.8 9 9.7" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
      ) : (
        <>
          {second ? <path d="M1.5 6.4 4.6 9.5 11 2.5" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" /> : null}
          <path d="M8 6.4 11.1 9.5 17.5 2.5" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}
