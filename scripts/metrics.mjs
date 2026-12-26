// Field matching exactly as EVAL_PLAN.md defines it. Boxes here are in the same units (pixels).
import { iou, centre, inside, grow, CHECK_TYPES } from "../src/geometry.js";

const kind = (t) => (CHECK_TYPES.has(t) ? "check" : "write");

export function tokens(s) {
  return new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean));
}

export function labelOk(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return false;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / Math.min(A.size, B.size) >= 0.5;
}

/** Greedy one-to-one matching, best IoU first. `pageW` sets the 2%-of-width growth. */
export function matchFields(key, pred, pageW) {
  const cands = [];
  key.forEach((k, ki) =>
    pred.forEach((p, pi) => {
      if (kind(k.type) !== kind(p.type)) return;
      const o = iou(k.box, p.box);
      const c = inside(centre(p.box), grow(k.box, pageW * 0.02));
      if (o >= 0.3 || c) cands.push({ k: ki, p: pi, iou: o });
    }),
  );
  cands.sort((a, b) => b.iou - a.iou);
  const usedK = new Set();
  const usedP = new Set();
  const pairs = [];
  for (const c of cands) {
    if (usedK.has(c.k) || usedP.has(c.p)) continue;
    usedK.add(c.k);
    usedP.add(c.p);
    pairs.push(c);
  }
  return { pairs, missedKeys: key.map((_, i) => i).filter((i) => !usedK.has(i)), extraPreds: pred.map((_, i) => i).filter((i) => !usedP.has(i)) };
}
