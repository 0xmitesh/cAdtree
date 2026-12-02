import { wrappedLineCount } from "./graph-text-fit";

/**
 * Row positions for the tight History graph (a phone with four or more cases).
 *
 * Its label column is narrow, so a version's case name, title and date wrap onto several
 * lines instead of ending in an ellipsis, and the case chip above a version wraps too.
 * Every row therefore has its own height: the lines each text needs are counted here
 * (measured with the real fonts, see `graph-text-fit`) and a version sits just below the
 * label above it, so a short label costs little space and a long one is never cut.
 *
 * The numbers below mirror `.graph-stage.tight` in `src/index.css`.
 */
const FONT_SANS = '"Segoe UI", Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const EYEBROW_FONT = "12px ui-monospace, SFMono-Regular, Consolas, monospace";
const TITLE_FONT = `600 13px ${FONT_SANS}`;
const DATE_FONT = `12px ${FONT_SANS}`;
const CHIP_FONT = `12px ${FONT_SANS}`;
const FILE_FONT = `11px ${FONT_SANS}`;

const LINE_12 = 18; // 12px text at the page's 1.5 line height (eyebrow, chip)
const LINE_11 = 16.5; // the file-history line
const LINE_TITLE = 16.9; // 13px at line-height 1.3
const LINE_DATE = 15.6; // 12px at line-height 1.3
const LABEL_CHROME = 6 + 6 + 1 + 1; // padding and border, top and bottom
const LABEL_GAP = 2; // between the lines of a label
const LABEL_TOP = 38; // a label starts this far above its dot's centre
const CHIP_BOTTOM = 45; // a chip's bottom edge is this far above its dot's centre
const CHIP_CHROME_Y = 4; // chip border and padding, top and bottom
const CHIP_CHROME_X = 2 + 8 + 11 + 3; // border, padding, branch icon and its gap
const CHIP_MARKER = 4 + 9; // gap and current-case marker
const CHIP_STACK_GAP = 4;
const ROW_GAP = 10; // clear space between a label and whatever sits below it
const CHIP_GAP = 8; // clear space between the label above and a chip
const SAFETY = 2; // text measuring is an estimate, so every label gets a little spare height

export interface TightRowInput {
  branchName: string;
  latest: boolean;
  needsAttention: boolean;
  title: string;
  date: string;
  fileText?: string;
  /** Case chips on this version, in order. */
  chips: { name: string; current: boolean }[];
  /** Width the chips can use: from the dot to the panel's right edge. */
  chipRoom: number;
}

export interface TightRows {
  /** Y of each version's dot centre. */
  ys: number[];
  /** Height of each version's row (its label plus the row's own padding). */
  heights: number[];
  /** Height of the whole stage. */
  total: number;
}

export function tightLabelHeight(input: TightRowInput, textWidth: number): number {
  const eyebrow = [
    input.branchName,
    input.latest ? "Latest" : "",
    input.needsAttention ? "Needs attention" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const parts = [
    wrappedLineCount(eyebrow, textWidth, EYEBROW_FONT, 7.4, 0.2) * LINE_12,
    Math.min(4, wrappedLineCount(input.title, textWidth, TITLE_FONT, 7.4)) * LINE_TITLE,
    wrappedLineCount(input.date, textWidth, DATE_FONT, 7) * LINE_DATE,
  ];
  if (input.fileText) {
    parts.push(Math.min(3, wrappedLineCount(input.fileText, textWidth, FILE_FONT, 6.6)) * LINE_11);
  }
  return Math.ceil(
    LABEL_CHROME + parts.reduce((a, b) => a + b, 0) + (parts.length - 1) * LABEL_GAP + SAFETY,
  );
}

/** Height of the stack of case chips above a version (0 when it has none). */
export function tightChipHeight(input: TightRowInput): number {
  if (!input.chips.length) return 0;
  return (
    input.chips.reduce(
      (sum, chip) =>
        sum +
        CHIP_CHROME_Y +
        LINE_12 *
          wrappedLineCount(
            chip.name,
            input.chipRoom - CHIP_CHROME_X - (chip.current ? CHIP_MARKER : 0),
            CHIP_FONT,
            7,
          ),
      0,
    ) +
    (input.chips.length - 1) * CHIP_STACK_GAP
  );
}

/**
 * Lay the rows out top to bottom. `minStep` is the least distance between two dots, which
 * keeps the lines between versions long enough for their curves and arrowheads.
 */
export function layoutTightRows(
  rows: TightRowInput[],
  textWidth: number,
  minStep: number,
  firstMin: number,
): TightRows {
  const labels = rows.map((row) => tightLabelHeight(row, textWidth));
  const chips = rows.map((row) => tightChipHeight(row));
  // Space a row needs above its dot centre: the label's top, or the chip above it.
  const above = chips.map((chip) => (chip ? CHIP_BOTTOM + chip : LABEL_TOP));
  const ys: number[] = [];
  rows.forEach((_, i) => {
    if (i === 0) {
      ys.push(Math.max(firstMin, above[0] + 8));
      return;
    }
    // The next label (or its chip) starts below this label's bottom edge.
    const labelBottom = ys[i - 1] - LABEL_TOP + labels[i - 1];
    const gap = chips[i] ? CHIP_GAP : ROW_GAP;
    ys.push(Math.max(ys[i - 1] + minStep, labelBottom + gap + above[i]));
  });
  const last = rows.length - 1;
  const total = last < 0 ? 300 : Math.max(300, ys[last] - LABEL_TOP + labels[last] + 28);
  return { ys, heights: labels.map((label) => label + 8), total };
}
