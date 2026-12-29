/** Chooses which part of a drawn screen fills the picture. All boxes are in the drawing's own pixels. */
export interface Box { x: number; y: number; w: number; h: number }
/** The part in view starts at `x`, `y`; at zoom 1 the whole drawing is in view. */
export interface Frame { x: number; y: number; zoom: number }

export const WIDE: Frame = { x: 0, y: 0, zoom: 1 };
/** A smaller zoom than this is not worth moving the picture for. */
const LEAST = 1.12;
const STEP = 4;
const EDGE = 12;
/** Room between a text and the edge of the picture. */
const MARGIN = 6;

const boxOf = (frame: Frame, size: { w: number; h: number }): Box =>
  ({ x: frame.x, y: frame.y, w: size.w / frame.zoom, h: size.h / frame.zoom });
const holds = (outer: Box, inner: Box) =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.w <= outer.x + outer.w + 0.5 && inner.y + inner.h <= outer.y + outer.h + 0.5;
const meets = (a: Box, b: Box) =>
  a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

export interface Shot {
  size: { w: number; h: number };
  target: Box;
  /** The drawn window the action happens in, when it lies on top of the app. It stays whole. */
  window?: Box;
  /** Every text in sight. The edge of the picture never runs through one. */
  words: Box[];
  /** The zoom at which the text is easy to read. */
  most: number;
}

/** True when a frame shows the target and the window whole and cuts no text. */
export function fits(frame: Frame, { size, target, window, words }: Shot) {
  const view = boxOf(frame, size);
  const whole = (word: Box) => {
    const x = Math.max(0, word.x - MARGIN);
    const right = Math.min(size.w, word.x + word.w + MARGIN);
    return holds(view, { ...word, x, w: right - x });
  };
  return holds(view, target) && (!window || holds(view, window)) && words.every((word) => !meets(view, word) || whole(word));
}

/** The closest frame that shows the action whole without cutting a text, or the whole drawing. */
export function frameFor(shot: Shot): Frame {
  const { size, target, window, most } = shot;
  const parts = window ? [target, window] : [target];
  const left = Math.max(0, Math.min(...parts.map((part) => part.x)) - EDGE);
  const top = Math.max(0, Math.min(...parts.map((part) => part.y)) - EDGE);
  const right = Math.min(size.w, Math.max(...parts.map((part) => part.x + part.w)) + EDGE);
  const bottom = Math.min(size.h, Math.max(...parts.map((part) => part.y + part.h)) + EDGE);
  for (let zoom = most; zoom >= LEAST; zoom -= 0.04) {
    const w = size.w / zoom;
    const h = size.h / zoom;
    let best: Frame | null = null;
    let least = Infinity;
    for (let x = Math.max(0, right - w); x <= Math.min(size.w - w, left); x += STEP) {
      for (let y = Math.max(0, bottom - h); y <= Math.min(size.h - h, top); y += STEP) {
        const off = Math.abs(x + w / 2 - (left + right) / 2) + Math.abs(y + h / 2 - (top + bottom) / 2);
        if (off >= least) continue;
        const frame = { x, y, zoom };
        if (!fits(frame, shot)) continue;
        best = frame;
        least = off;
      }
    }
    if (best) return best;
  }
  return WIDE;
}
