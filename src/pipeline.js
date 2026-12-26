// The PaperBridge pipeline: read -> (person fills) -> write back -> check -> fix once -> check.
// "The model reads, the code decides": every model answer is validated and compared in code.
import { tidyFields, fitLine, findCells, toPx, toGrid } from "./geometry.js";
import { compareAll } from "./verify.js";
import { READ_PROMPT, READ_SCHEMA, CHECK_SCHEMA, checkPrompt, MODEL } from "./prompts.js";

/**
 * Step 2. One Nemotron 3.5 Super VL call reads the whole form.
 * `gray(x, y)` (optional) lets the code snap each writing box onto the printed line under it.
 */
export async function readForm({ client, model = MODEL, imageDataUrl, w, h, gray, signal, onStage }) {
  const { json, usage, reasoning } = await client.visionJSON({ model, prompt: READ_PROMPT, imageDataUrl, schema: READ_SCHEMA, signal, onStage });
  return finishRead(json, { w, h, gray, usage, reasoning });
}

/** Shared by live calls and recorded runs: tidy the model's fields, then snap boxes to lines. */
export function finishRead(json, { w, h, gray, usage = null, reasoning = "" }) {
  const { fields, dropped } = tidyFields(json?.fields);
  let snapped = 0;
  let combs = 0;
  if (gray) {
    for (const f of fields) {
      if (["checkbox", "multiline"].includes(f.type)) continue;
      const cells = f.type === "signature" ? [] : findCells(toPx(f.box, w, h), gray);
      if (cells.length >= 4) {
        f.cells = cells.map((c) => toGrid(c, w, h));
        combs++;
        continue;
      }
      const px = toPx(f.box, w, h);
      const line = fitLine(px, gray);
      if (line) {
        // Box bottom = the line at the box's left edge; keep the slope so the writing follows the line.
        const bh = Math.max(px[3] - px[1], 18);
        f.box = toGrid([px[0], Math.min(px[1], line.y - bh), px[2], line.y - 2], w, h);
        f.slope = Number(line.slope.toFixed(4));
        snapped++;
      }
    }
  }
  return {
    form: { title: String(json?.title ?? "Form"), purpose: String(json?.purpose ?? ""), language: String(json?.language ?? "") },
    fields,
    dropped,
    snapped,
    combs,
    usage,
    reasoning,
    raw: json,
  };
}

/** Step 5. The model reads the filled page back; the code compares every field. */
export async function checkForm({ client, model = MODEL, filledDataUrl, fields, values, signal, onStage }) {
  const { json, usage } = await client.visionJSON({ model, prompt: checkPrompt(fields), imageDataUrl: filledDataUrl, schema: CHECK_SCHEMA, signal, onStage });
  const readings = Array.isArray(json?.readings) ? json.readings : [];
  return { result: compareAll(fields, values, readings), readings, usage };
}

/**
 * Check, then redraw every failed field bigger and bolder and check just those again (one retry).
 * `render(tweaks)` must return a data URL of the filled page drawn with those tweaks.
 */
export async function checkWithFix({ client, model, render, fields, values, signal, onStage, onFirst }) {
  const usages = [];
  const first = await checkForm({ client, model, filledDataUrl: await render({}), fields, values, signal, onStage });
  usages.push(first.usage);
  onFirst?.(first);
  const failed = first.result.rows.filter((r) => r.verdict === "mismatch" && r.type !== "checkbox").map((r) => r.id);
  if (!failed.length) return { first, final: first.result, fixed: [], tweaks: {}, usages };
  const tweaks = Object.fromEntries(failed.map((id) => [id, { scale: 1.35, bold: true }]));
  const subset = fields.filter((f) => failed.includes(f.id));
  const second = await checkForm({ client, model, filledDataUrl: await render(tweaks), fields: subset, values, signal, onStage });
  usages.push(second.usage);
  const byId = new Map(second.result.rows.map((r) => [r.id, r]));
  const rows = first.result.rows.map((r) => (byId.has(r.id) ? { ...byId.get(r.id), retried: true } : r));
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  const final = { rows, match: count("match"), close: count("close"), mismatch: count("mismatch"), total: rows.length };
  const fixed = rows.filter((r) => r.retried && r.verdict !== "mismatch").map((r) => r.id);
  return { first, final, fixed, tweaks, usages };
}
