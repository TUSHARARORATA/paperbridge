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
export function snapToLine(box, gray, { dark = 110, cover = 0.6 } = {}) {
  const [x0, y0, x1, y1] = box.map(Math.round);
  const h = y1 - y0;
  const w = x1 - x0;
  if (w < 20 || h < 6) return box;
  const step = Math.max(1, Math.floor(w / 120));
  let best = null;
  for (let y = Math.round(y0 + h * 0.4); y <= Math.round(y1 + Math.max(h * 0.8, 16)); y++) {
    let hits = 0;
    let n = 0;
    for (let x = x0; x <= x1; x += step) {
      n++;
      if (gray(x, y) < dark) hits++;
    }
    const c = hits / n;
    if (c >= cover && (!best || c > best.c)) best = { y, c };
  }
  if (!best) return box;
  return [box[0], Math.min(box[1], best.y - Math.max(h, 18)), box[2], best.y - 2];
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
