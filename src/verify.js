// Compare what the person entered with what the model reads back off the filled page. Pure.

export function normalise(value, type) {
  if (type === "checkbox") return truthy(value) ? "ticked" : "empty";
  const s = String(value ?? "").trim();
  if (type === "phone" || type === "date") return s.replace(/\D/g, "");
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function truthy(v) {
  if (typeof v === "boolean") return v;
  return /^(true|yes|y|ticked|checked|x|✓|✔|1|on)$/i.test(String(v ?? "").trim());
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/**
 * One field's verdict: "match" (equal after normalising), "close" (text only: >= 90% similar, so a
 * human should glance at it) or "mismatch". A signature only has to be present: its letters are drawn
 * in a script font and the model is not asked to spell them.
 */
export function compareField(field, entered, readBack) {
  const type = field.type;
  if (type === "signature") {
    const present = Boolean(String(readBack ?? "").trim()) && !/^(empty|blank|none|null)$/i.test(String(readBack).trim());
    return { verdict: present ? "match" : "mismatch", expected: "a signature", got: present ? "a signature" : "nothing" };
  }
  const e = normalise(entered, type);
  const g = normalise(readBack, type);
  if (e === g) return { verdict: "match", expected: e, got: g };
  if (type !== "checkbox" && e && g) {
    const sim = 1 - levenshtein(e, g) / Math.max(e.length, g.length);
    if (sim >= 0.9) return { verdict: "close", expected: e, got: g, similarity: Number(sim.toFixed(3)) };
  }
  return { verdict: "mismatch", expected: e, got: g };
}

/** Verdicts for every filled field. Empty, unticked fields are checked too: nothing must appear there. */
export function compareAll(fields, values, readings) {
  const byId = new Map((readings || []).map((r) => [r.id, r]));
  const rows = fields.map((f) => {
    const r = byId.get(f.id);
    const got = r ? (f.type === "checkbox" ? r.ticked ?? r.value : r.value) : undefined;
    const res = r ? compareField(f, values[f.id] ?? (f.type === "checkbox" ? false : ""), got) : { verdict: "mismatch", expected: normalise(values[f.id], f.type), got: "(not read)" };
    return { id: f.id, label: f.label, type: f.type, ...res };
  });
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  return { rows, match: count("match"), close: count("close"), mismatch: count("mismatch"), total: rows.length };
}
