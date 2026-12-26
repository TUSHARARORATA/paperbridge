// Pure geometry helpers: no DOM, no network. Used by the app, the eval and the tests.
// The model gives boxes on a 0-1000 grid ([x0, y0, x1, y1]); the app works in image pixels.

export const GRID = 1000;
export const CHECK_TYPES = new Set(["checkbox"]);
export const FIELD_TYPES = ["text", "multiline", "date", "phone", "email", "number", "checkbox", "signature"];

export function toPx(box, w, h) {
  const [x0, y0, x1, y1] = box;
  return [(x0 / GRID) * w, (y0 / GRID) * h, (x1 / GRID) * w, (y1 / GRID) * h];
}

export function toGrid(box, w, h) {
  const [x0, y0, x1, y1] = box;
  return [(x0 / w) * GRID, (y0 / h) * GRID, (x1 / w) * GRID, (y1 / h) * GRID].map(Math.round);
}

export function area([x0, y0, x1, y1]) {
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}

export function iou(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : 0;
}

export function centre([x0, y0, x1, y1]) {
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

export function grow([x0, y0, x1, y1], d) {
  return [x0 - d, y0 - d, x1 + d, y1 + d];
}

export function inside([x, y], [x0, y0, x1, y1]) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

/** Order a box's corners and clamp it to the grid. Returns null for a box too small to write in. */
export function cleanBox(box, minSize = 4) {
  if (!Array.isArray(box) || box.length !== 4 || box.some((v) => typeof v !== "number" || !Number.isFinite(v))) return null;
  let [x0, y0, x1, y1] = box;
  if (x0 > x1) [x0, x1] = [x1, x0];
  if (y0 > y1) [y0, y1] = [y1, y0];
  const c = (v) => Math.min(GRID, Math.max(0, v));
  [x0, y0, x1, y1] = [c(x0), c(y0), c(x1), c(y1)];
  if (x1 - x0 < minSize / 2 || y1 - y0 < minSize / 2) return null;
  return [x0, y0, x1, y1];
}

/**
 * Check and tidy the model's fields: valid boxes only, known types, duplicates removed (same kind,
 * IoU > 0.6: keep the more confident one), then sorted into reading order (top-to-bottom rows,
 * left-to-right inside a row). Returns { fields, dropped } where dropped explains every removal.
 */
export function tidyFields(raw) {
  const dropped = [];
  const kept = [];
  for (const [i, f] of (raw || []).entries()) {
    const box = cleanBox(f?.box);
    if (!box) {
      dropped.push({ index: i, label: f?.label ?? "", reason: "box missing, malformed or too small" });
      continue;
    }
    const type = FIELD_TYPES.includes(f.type) ? f.type : "text";
    kept.push({
      label: String(f.label ?? "").trim() || `Field ${i + 1}`,
      type,
      box,
      section: String(f.section ?? "").trim(),
      group: String(f.group ?? "").trim(),
      option: String(f.option ?? "").trim(),
      required: Boolean(f.required),
      help: String(f.help ?? "").trim(),
      confidence: typeof f.confidence === "number" ? Math.min(1, Math.max(0, f.confidence)) : 0.5,
    });
  }
  kept.sort((a, b) => b.confidence - a.confidence);
  const unique = [];
  for (const f of kept) {
    const dup = unique.find((u) => CHECK_TYPES.has(u.type) === CHECK_TYPES.has(f.type) && iou(u.box, f.box) > 0.6);
    if (dup) dropped.push({ label: f.label, reason: `duplicate of "${dup.label}"` });
    else unique.push(f);
  }
  return { fields: readingOrder(unique).map((f, i) => ({ id: `f${i + 1}`, ...f })), dropped };
}

/** Rows: a field joins the current row when its vertical centre is within half the row's height. */
export function readingOrder(fields) {
  const sorted = [...fields].sort((a, b) => centre(a.box)[1] - centre(b.box)[1]);
  const rows = [];
  for (const f of sorted) {
    const cy = centre(f.box)[1];
    const row = rows[rows.length - 1];
    if (row && Math.abs(cy - row.cy) <= Math.max(row.h, f.box[3] - f.box[1], 12) / 2) {
      row.items.push(f);
    } else {
      rows.push({ cy, h: f.box[3] - f.box[1], items: [f] });
    }
  }
  return rows.flatMap((r) => r.items.sort((a, b) => a.box[0] - b.box[0]));
}

/**
 * Snap a writable box to the printed line under it. `gray(x, y)` returns 0-255 for an image pixel;
 * `box` is in pixels. Looks for the darkest near-full-width horizontal run in the lower part of the
 * box (and a little below it). Returns the box with its bottom moved onto the line, or the box
 * unchanged when no clear line is found. Pure: the caller passes the pixel reader.
 */
export function snapToLine(box, gray, opts = {}) {
  const line = fitLine(box, gray, opts);
  if (!line) return box;
  const h = box[3] - box[1];
  return [box[0], Math.min(box[1], line.y - Math.max(h, 18)), box[2], line.y - 2];
}

/** The y of the printed line under a stretch of the box (plateau centre), or null. */
function lineY(gray, xa, xb, ylo, yhi, { dark = 110, cover = 0.6 } = {}) {
  const step = Math.max(1, Math.floor((xb - xa) / 60));
  const darkAt = (x, y) => gray(x, y - 1) < dark || gray(x, y) < dark || gray(x, y + 1) < dark;
  let bestC = 0;
  let ys = [];
  for (let y = ylo; y <= yhi; y++) {
    let hits = 0;
    let n = 0;
    for (let x = xa; x <= xb; x += step) {
      n++;
      if (darkAt(x, y)) hits++;
    }
    const c = hits / n;
    if (c < cover) continue;
    if (c > bestC + 0.02) [bestC, ys] = [c, [y]];
    else if (Math.abs(c - bestC) <= 0.02 && y - ys[ys.length - 1] === 1) ys.push(y);
  }
  return ys.length ? ys[Math.floor(ys.length / 2)] : null;
}

/**
 * Fit the printed line under a writing box, as it is in a tilted phone photo: the line's y at the
 * box's left edge and its slope (dy/dx). Measured in two short windows (left and right) so a tilted
 * line still reads as a line. Returns { y, slope } in pixels, or null when no clear line is found.
 */
export function fitLine(box, gray, opts = {}) {
  const [x0, y0, x1, y1] = box.map(Math.round);
  const h = y1 - y0;
  const w = x1 - x0;
  if (w < 20 || h < 6) return null;
  const ylo = Math.round(y0 + h * 0.4);
  const yhi = Math.round(y1 + Math.max(h * 0.8, 16));
  const aA = x0 + Math.round(w * 0.02);
  const bA = x0 + Math.round(w * 0.2);
  const yA = lineY(gray, aA, bA, ylo, yhi, opts);
  if (yA == null) return null;
  const aB = x0 + Math.round(w * 0.75);
  const bB = x0 + Math.round(w * 0.95);
  const yB = lineY(gray, aB, bB, ylo, yhi, opts);
  const cA = (aA + bA) / 2;
  let slope = yB == null ? 0 : (yB - yA) / ((aB + bB) / 2 - cA);
  if (Math.abs(slope) > 0.08) slope = 0; // more than ~4.5 degrees: probably two different lines
  return { y: yA - slope * (cA - x0), slope };
}

/**
 * Find the character boxes of a "comb" field (a row of small squares, as on many date fields).
 * Scans the middle row of the box for vertical printed lines and returns the cells whose width is
 * the most common width (so the gaps between groups are skipped). [] when there is no clear comb.
 */
export function findCells(box, gray, { dark = 110 } = {}) {
  const [x0, y0, x1, y1] = box.map(Math.round);
  const h = y1 - y0;
  if (h < 8 || x1 - x0 < h * 2) return [];
  const ym = Math.round((y0 + y1) / 2);
  const isLine = (x) => {
    let d = 0;
    for (let y = ym - Math.round(h * 0.2); y <= ym + Math.round(h * 0.2); y++) if (gray(x, y) < dark) d++;
    return d >= Math.round(h * 0.4 * 0.8);
  };
  const edges = [];
  let run = null;
  for (let x = x0 - 6; x <= x1 + 6; x++) {
    if (isLine(x)) run = run ? [run[0], x] : [x, x];
    else if (run) {
      edges.push((run[0] + run[1]) / 2);
      run = null;
    }
  }
  if (run) edges.push((run[0] + run[1]) / 2);
  const spans = [];
  for (let i = 1; i < edges.length; i++) spans.push([edges[i - 1], edges[i]]);
  if (spans.length < 3) return [];
  let bestW = 0;
  let bestN = 0;
  for (const [a, b] of spans) {
    const w = b - a;
    const n = spans.filter(([c, d]) => Math.abs(d - c - w) <= w * 0.2).length;
    if (n > bestN || (n === bestN && w > bestW)) [bestW, bestN] = [w, n];
  }
  if (bestN < 3 || bestW < h * 0.4 || bestW > h * 2) return [];
  return spans.filter(([a, b]) => Math.abs(b - a - bestW) <= bestW * 0.2).map(([a, b]) => [a, y0, b, y1]);
}

/**
 * Pick a font size so `text` fits in a box. `measure(text, size)` returns the text width in px.
 * Single line: largest size <= 0.72 of the box height whose width fits. Multiline: greedy word wrap.
 */
export function fitText(text, box, measure, { min = 9, max = 34, multiline = false } = {}) {
  const w = box[2] - box[0];
  const h = box[3] - box[1];
  const words = String(text).split(/\s+/).filter(Boolean);
  for (let size = Math.min(max, Math.floor(h * 0.72)); size >= min; size--) {
    if (!multiline) {
      if (measure(text, size) <= w * 0.96) return { size, lines: [String(text)] };
      continue;
    }
    const lines = [];
    let line = "";
    for (const word of words) {
      const t = line ? `${line} ${word}` : word;
      if (measure(t, size) <= w * 0.95) line = t;
      else {
        if (line) lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    if (lines.length * size * 1.25 <= h * 0.92 && lines.every((l) => measure(l, size) <= w * 0.96)) return { size, lines };
  }
  return { size: min, lines: [String(text)], overflow: true };
}
