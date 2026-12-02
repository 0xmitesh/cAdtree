/**
 * How many lines a piece of text takes when it wraps in a box of a given width.
 * The tight History graph wraps long case names instead of ending them in an ellipsis,
 * and places versions on fixed rows, so it has to know the line count before layout.
 * Text is measured with the real font on a canvas; where no canvas exists (tests)
 * a generous per-character width is used instead, so the estimate is never short.
 */
let context: CanvasRenderingContext2D | null | undefined;
function measurer(): CanvasRenderingContext2D | null {
  if (context !== undefined) return context;
  try {
    context =
      typeof document === "undefined"
        ? null
        : (document.createElement("canvas").getContext("2d") ?? null);
  } catch {
    context = null;
  }
  return context;
}

/** Width in pixels of `text` in `font` (a CSS font shorthand), plus any letter spacing. */
export function textWidth(text: string, font: string, fallbackCharWidth: number, letterSpacing = 0) {
  const ctx = measurer();
  let width = text.length * fallbackCharWidth;
  if (ctx) {
    ctx.font = font;
    const measured = ctx.measureText(text).width;
    // A canvas without the font loaded reports 0; keep the generous fallback then.
    if (measured > 0) width = measured;
    else return text.length * (fallbackCharWidth + letterSpacing);
  }
  return width + text.length * letterSpacing;
}

/**
 * Lines taken by `text` wrapped to `maxWidth` the way the graph's CSS wraps it:
 * lines break at spaces, and a word wider than a whole line breaks anywhere
 * (`overflow-wrap: anywhere`). Always at least one line.
 */
export function wrappedLineCount(
  text: string,
  maxWidth: number,
  font: string,
  fallbackCharWidth: number,
  letterSpacing = 0,
): number {
  const measure = (s: string) => textWidth(s, font, fallbackCharWidth, letterSpacing);
  const space = measure(" ");
  const room = Math.max(1, maxWidth);
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = measure(word);
    const gap = used > 0 ? space : 0;
    if (used + gap + w <= room) {
      used += gap + w;
      continue;
    }
    if (used > 0) {
      lines++;
      used = 0;
    }
    if (w <= room) {
      used = w;
      continue;
    }
    // A word wider than a line breaks character by character.
    for (const char of word) {
      const cw = measure(char);
      if (used + cw > room) {
        lines++;
        used = 0;
      }
      used += cw;
    }
  }
  return lines;
}
