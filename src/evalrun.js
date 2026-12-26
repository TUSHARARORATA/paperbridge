// Browser-side evaluation runner (eval.html). Follows EVAL_PLAN.md exactly.
import { TokenFactory, cost } from "./nebius.js";
import { readForm, finishRead, checkWithFix } from "./pipeline.js";
import { drawFilled } from "./render.js";
import { MODEL } from "./prompts.js";
import { Taping } from "./replay.js";
import { toPx, toGrid } from "./geometry.js";
import { matchFields, labelOk } from "../scripts/metrics.mjs";

const log = (s) => { document.querySelector("#log").textContent += s + "\n"; };
const TEXTLIKE = new Set(["text", "phone", "email", "number"]);

async function load(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data;
  const gray = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 255 : 0.299 * px[(y * w + x) * 4] + 0.587 * px[(y * w + x) * 4 + 1] + 0.114 * px[(y * w + x) * 4 + 2]);
  return { c, w, h, gray, dataUrl: c.toDataURL("image/jpeg", 0.9) };
}

function renderer(im, fields, values) {
  const cv = document.querySelector("#c");
  cv.width = im.w;
  cv.height = im.h;
  return async (tweaks) => {
    drawFilled(cv.getContext("2d"), im.c, im.w, im.h, fields, values, tweaks);
    return cv.toDataURL("image/jpeg", 0.92);
  };
}

function typeOk(keyType, predType) {
  if (keyType === predType) return true;
  return keyType === "text" && TEXTLIKE.has(predType);
}

async function save(path, data) {
  const r = await fetch("/api/save", { method: "POST", body: JSON.stringify({ path, data }) });
  if (!r.ok) throw new Error(`save ${path}: ${r.status}`);
}

async function run() {
  const base = new TokenFactory({ apiKey: "local-proxy", baseUrl: `${location.origin}/api/tf` });
  const price = await base.price(MODEL);
  const answers = await fetch("samples/forms/answers.json").then((r) => r.json());
  const out = { model: MODEL, date: new Date().toISOString(), price_per_1M: price, images: [], totals: {} };
  for (const key of answers) {
    log(`\n== ${key.image}`);
    const im = await load(`samples/forms/${key.image}`);
    const scale = im.w / key.width;
    const keyFields = key.fields.map((f) => ({ ...f, box: f.box.map((v) => v * scale) }));

    // 1. Read
    const tape = new Taping(base);
    const read = await readForm({ client: tape, imageDataUrl: im.dataUrl, w: im.w, h: im.h, gray: im.gray });
    const readCalls = [...tape.calls];
    const predPx = read.fields.map((f) => ({ ...f, box: toPx(f.box, im.w, im.h) }));
    // Match on the model's raw boxes (before the code snaps them), as the plan defines reading.
    const rawPx = (read.raw.fields || []).map((f) => ({ ...f, box: toPx(f.box || [0, 0, 0, 0], im.w, im.h) }));
    const m = matchFields(keyFields, rawPx, im.w);
    const nonCheck = m.pairs.filter((p) => keyFields[p.k].type !== "checkbox");
    const typeHits = nonCheck.filter((p) => typeOk(keyFields[p.k].type, rawPx[p.p].type)).length;
    const labelHits = m.pairs.filter((p) => {
      const pf = rawPx[p.p];
      return labelOk(keyFields[p.k].label, `${pf.group || ""} ${pf.option || ""} ${pf.label}`);
    }).length;
    log(`read: ${rawPx.length} predicted, ${m.pairs.length}/${keyFields.length} matched, ${read.usage.ms} ms`);

    // 2b. Round trip on the model's own (tidied + snapped) boxes
    const mm = matchFields(keyFields, predPx, im.w);
    const values = {};
    for (const f of read.fields) values[f.id] = f.type === "checkbox" ? false : "";
    for (const p of mm.pairs) values[read.fields[p.p].id] = keyFields[p.k].answer;
    const tape2 = new Taping(base);
    const model = await checkWithFix({ client: tape2, render: renderer(im, read.fields, values), fields: read.fields, values });
    const filledModel = Object.values(values).filter((v) => v !== "" && v !== false).length;
    log(`round trip (model boxes): first ${model.first.result.match + model.first.result.close}/${model.first.result.total}, after fix ${model.final.match + model.final.close}/${model.final.total}`);

    // 2a. Round trip on the answer-key boxes (same drawing code, same snapping)
    const gtJson = { title: key.title, purpose: "", language: "English", fields: keyFields.map((f) => ({ ...f, box: toGrid(f.box, im.w, im.h), confidence: 1 })) };
    const gt = finishRead(gtJson, { w: im.w, h: im.h, gray: im.gray });
    const gtValues = {};
    for (const f of gt.fields) {
      // Answer-key labels are unique within a form, so label + type finds the source field.
      const src = keyFields.find((k) => k.label === f.label && k.type === f.type);
      gtValues[f.id] = src ? src.answer : f.type === "checkbox" ? false : "";
    }
    const tape3 = new Taping(base);
    const gtRun = await checkWithFix({ client: tape3, render: renderer(im, gt.fields, gtValues), fields: gt.fields, values: gtValues });
    log(`round trip (answer-key boxes): first ${gtRun.first.result.match + gtRun.first.result.close}/${gtRun.first.result.total}, after fix ${gtRun.final.match + gtRun.final.close}/${gtRun.final.total}`);

    const usages = [...readCalls, ...tape2.calls, ...tape3.calls].map((c) => c.usage);
    const usd = usages.reduce((s, u) => s + (cost(u, price) || 0), 0);
    const withCost = (calls) => calls.map((c) => ({ ...c, usage: { ...c.usage, cost: cost(c.usage, price) } }));
    await save(`samples/runs/${key.image.replace(/\.\w+$/, "")}.json`, {
      image: key.image, model: MODEL, date: out.date, read: withCost(readCalls), check: withCost(tape2.calls), values,
    });
    out.images.push({
      image: key.image,
      photo: key.image.includes("photo"),
      key_fields: keyFields.length,
      predicted: rawPx.length,
      matched: m.pairs.length,
      recall: m.pairs.length / keyFields.length,
      precision: rawPx.length ? m.pairs.length / rawPx.length : 0,
      type_accuracy: nonCheck.length ? typeHits / nonCheck.length : null,
      label_accuracy: m.pairs.length ? labelHits / m.pairs.length : null,
      missed: m.missedKeys.map((i) => keyFields[i].label),
      extra: m.extraPreds.map((i) => rawPx[i].label),
      dropped_by_code: read.dropped,
      snapped: read.snapped,
      combs: read.combs,
      roundtrip_model_boxes: { filled: filledModel, total: model.final.total, first_pass: model.first.result.match + model.first.result.close, after_fix: model.final.match + model.final.close, fixed: model.fixed.length, misses: model.final.rows.filter((r) => r.verdict === "mismatch") },
      roundtrip_key_boxes: { total: gtRun.final.total, first_pass: gtRun.first.result.match + gtRun.first.result.close, after_fix: gtRun.final.match + gtRun.final.close, fixed: gtRun.fixed.length, misses: gtRun.final.rows.filter((r) => r.verdict === "mismatch") },
      calls: usages.length,
      seconds: usages.reduce((s, u) => s + u.ms, 0) / 1000,
      cost_usd: usd,
    });
  }
  const sum = (sel, f) => out.images.filter(sel).reduce((s, x) => s + f(x), 0);
  for (const [name, sel] of [["all", () => true], ["clean", (x) => !x.photo], ["photo", (x) => x.photo]]) {
    const keyN = sum(sel, (x) => x.key_fields);
    const predN = sum(sel, (x) => x.predicted);
    const matched = sum(sel, (x) => x.matched);
    out.totals[name] = {
      recall: matched / keyN,
      precision: predN ? matched / predN : 0,
      roundtrip_model_boxes_first: sum(sel, (x) => x.roundtrip_model_boxes.first_pass) / sum(sel, (x) => x.roundtrip_model_boxes.total),
      roundtrip_model_boxes_after_fix: sum(sel, (x) => x.roundtrip_model_boxes.after_fix) / sum(sel, (x) => x.roundtrip_model_boxes.total),
      roundtrip_key_boxes_first: sum(sel, (x) => x.roundtrip_key_boxes.first_pass) / sum(sel, (x) => x.roundtrip_key_boxes.total),
      roundtrip_key_boxes_after_fix: sum(sel, (x) => x.roundtrip_key_boxes.after_fix) / sum(sel, (x) => x.roundtrip_key_boxes.total),
      cost_usd: sum(sel, (x) => x.cost_usd),
    };
  }
  await save("results/eval.json", out);
  log(`\nTOTALS ${JSON.stringify(out.totals, null, 1)}\nSaved results/eval.json and samples/runs/.`);
}

document.querySelector("#go").addEventListener("click", () => run().catch((e) => log(`ERROR ${e.message}`)));
