/**
 * Handwritten label font (Patrick Hand, SIL OFL, via @fontsource). Importing the CSS makes Vite
 * inline the font as data URIs, so the single-file build works from file://.
 */
import '@fontsource/patrick-hand/latin-400.css';

/** CSS family name of the handwriting font. */
export const HAND_FONT = 'Patrick Hand';
/** Family list with fallbacks, for CSS / Phaser `fontFamily`. */
export const HAND_FONT_STACK = `'${HAND_FONT}', 'Segoe Print', 'Bradley Hand', cursive`;

const LOAD_TIMEOUT_MS = 4000;

/**
 * Resolve once the handwriting font is ready to draw with (Phaser text is rasterised once, so call
 * this before creating text). Always resolves: with no DOM (tests), when loading fails, or after a timeout.
 */
export async function ensureFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') return;
  try {
    await Promise.race([
      document.fonts.load(`16px "${HAND_FONT}"`),
      new Promise<void>((resolve) => setTimeout(resolve, LOAD_TIMEOUT_MS)),
    ]);
  } catch {
    /* fall back to the system font */
  }
}
