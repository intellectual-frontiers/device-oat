// @satisfies 017-FR-001
// @satisfies 017-FR-003
/** Long steps are shown, never silent. The installer (bash) implements this as `long`; test/transparency.test.ts checks the script against the same limit. */
export const longStepSeconds = 15;

/** One live line for a running step: what, elapsed time, optional progress, what is normal. Pure. */
export const progressLine = (what: string, elapsedS: number, normal: string, progress = ""): string =>
  `  ${what} ... ${elapsedS}s${progress === "" ? "" : ` | ${progress}`}  (normal: ${normal}${elapsedS > 90 ? "; if the numbers stop changing for 5 minutes, take a photo of this screen and switch off" : ""})`;
