import { test } from "node:test";
import assert from "node:assert/strict";
import { iou, cleanBox, tidyFields, readingOrder, snapToLine, fitText, toPx, toGrid } from "../src/geometry.js";
import { normalise, compareField, compareAll, levenshtein } from "../src/verify.js";
import { parseJSON, TokenFactory, cost } from "../src/nebius.js";
import { finishRead, checkWithFix } from "../src/pipeline.js";
import { matchFields } from "../scripts/metrics.mjs";

test("iou", () => {
  assert.equal(iou([0, 0, 10, 10], [0, 0, 10, 10]), 1);
  assert.equal(iou([0, 0, 10, 10], [20, 20, 30, 30]), 0);
  assert.ok(Math.abs(iou([0, 0, 10, 10], [5, 0, 15, 10]) - 1 / 3) < 1e-9);
});

test("cleanBox orders, clamps and rejects", () => {
  assert.deepEqual(cleanBox([50, 60, 10, 20]), [10, 20, 50, 60]);
  assert.deepEqual(cleanBox([-5, 0, 1200, 30]), [0, 0, 1000, 30]);
  assert.equal(cleanBox([1, 1, 2, 2]), null);
  assert.equal(cleanBox([1, 2, 3]), null);
  assert.equal(cleanBox(["a", 0, 10, 10]), null);
});

test("tidyFields drops bad boxes, removes duplicates, keeps reading order", () => {
  const { fields, dropped } = tidyFields([
    { label: "Last", type: "text", box: [500, 100, 900, 120], confidence: 0.9 },
    { label: "First", type: "text", box: [100, 102, 450, 122], confidence: 0.9 },
    { label: "First again", type: "text", box: [102, 101, 451, 121], confidence: 0.4 },
    { label: "City", type: "weird", box: [100, 200, 400, 220] },
    { label: "Broken", type: "text", box: null },
  ]);
  assert.deepEqual(fields.map((f) => f.label), ["First", "Last", "City"]);
  assert.equal(fields[2].type, "text");
  assert.deepEqual(fields.map((f) => f.id), ["f1", "f2", "f3"]);
  assert.equal(dropped.length, 2);
});

test("checkbox and text in the same place are not duplicates", () => {
  const { fields } = tidyFields([
    { label: "Yes", type: "checkbox", box: [100, 100, 130, 130] },
    { label: "x", type: "text", box: [100, 100, 130, 130] },
  ]);
  assert.equal(fields.length, 2);
});

test("readingOrder groups rows", () => {
  const out = readingOrder([
    { label: "c", box: [0, 300, 10, 320] },
    { label: "b", box: [500, 101, 600, 121] },
    { label: "a", box: [0, 100, 100, 120] },
  ]);
  assert.deepEqual(out.map((f) => f.label), ["a", "b", "c"]);
});

test("snapToLine moves the box bottom onto a dark line", () => {
  const lineY = 140;
  const gray = (x, y) => (y === lineY && x >= 100 && x <= 400 ? 20 : 250);
  const s = snapToLine([100, 100, 400, 125], gray);
  assert.equal(s[3], lineY - 2);
  const none = snapToLine([100, 100, 400, 125], () => 250);
  assert.deepEqual(none, [100, 100, 400, 125]);
});

test("fitText shrinks to fit and wraps multiline", () => {
  const measure = (s, size) => s.length * size * 0.5;
  const one = fitText("Margaret Okafor", [0, 0, 120, 40], measure);
  assert.ok(one.size * 0.5 * 15 <= 120 * 0.96);
  const multi = fitText("I am blind and use a white cane please ring the bell", [0, 0, 200, 120], measure, { multiline: true });
  assert.ok(multi.lines.length > 1);
  const over = fitText("x".repeat(500), [0, 0, 50, 20], measure);
  assert.equal(over.overflow, true);
});

test("grid <-> px round trip", () => {
  const px = toPx([100, 200, 300, 400], 1275, 1650);
  assert.deepEqual(toGrid(px, 1275, 1650), [100, 200, 300, 400]);
});

test("normalise and compare", () => {
  assert.equal(normalise("541-555-0178", "phone"), "5415550178");
  assert.equal(normalise("03/14/1952", "date"), "03141952");
  assert.equal(normalise("  Café  Road. ", "text"), "cafe road");
  assert.equal(normalise(true, "checkbox"), "ticked");
  assert.equal(compareField({ type: "phone" }, "541-555-0178", "(541) 555 0178").verdict, "match");
  assert.equal(compareField({ type: "text" }, "418 Willow Bend Road", "418 Willow Bend Raad").verdict, "close");
  assert.equal(compareField({ type: "text" }, "Okafor", "Okoye").verdict, "mismatch");
  assert.equal(compareField({ type: "checkbox" }, true, true).verdict, "match");
  assert.equal(compareField({ type: "checkbox" }, false, true).verdict, "mismatch");
  assert.equal(compareField({ type: "signature" }, "Margaret Okafor", "signed").verdict, "match");
  assert.equal(compareField({ type: "signature" }, "Margaret Okafor", "").verdict, "mismatch");
  assert.equal(levenshtein("kitten", "sitting"), 3);
});

test("compareAll counts and marks unread fields", () => {
  const fields = [{ id: "f1", label: "A", type: "text" }, { id: "f2", label: "B", type: "checkbox" }, { id: "f3", label: "C", type: "text" }];
  const r = compareAll(fields, { f1: "Hello", f2: true, f3: "x" }, [{ id: "f1", value: "hello" }, { id: "f2", value: "", ticked: true }]);
  assert.equal(r.match, 2);
  assert.equal(r.mismatch, 1);
  assert.equal(r.rows[2].got, "(not read)");
});

test("parseJSON tolerates fences and chatter", () => {
  assert.deepEqual(parseJSON("```json\n{\"a\":1}\n```"), { a: 1 });
  assert.deepEqual(parseJSON("Here you go: {\"a\":2} done"), { a: 2 });
  assert.throws(() => parseJSON("no json"));
});

test("TokenFactory falls back to json_object and records usage", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body.response_format.type);
    if (body.response_format.type === "json_schema") return { ok: false, status: 400, text: async () => "schema not supported" };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ model: "m", choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 3 } } }),
    };
  };
  const tf = new TokenFactory({ apiKey: "test", fetchImpl });
  const r = await tf.visionJSON({ model: "m", prompt: "p", imageDataUrl: "data:image/png;base64,AA", schema: { name: "s", schema: {} } });
  assert.deepEqual(calls, ["json_schema", "json_object"]);
  assert.deepEqual(r.json, { ok: true });
  assert.equal(r.usage.mode, "json_object");
  assert.equal(r.usage.reasoning, 3);
  assert.equal(cost({ input: 1e6, output: 1e6 }, { input: 0.3, output: 0.9 }), 1.2);
});

test("TokenFactory surfaces auth errors without retrying", async () => {
  let n = 0;
  const tf = new TokenFactory({ apiKey: "bad", fetchImpl: async () => (n++, { ok: false, status: 401, text: async () => "unauthorised" }) });
  await assert.rejects(tf.visionJSON({ model: "m", prompt: "p", imageDataUrl: "x", schema: { name: "s", schema: {} } }), /401/);
  assert.equal(n, 1);
});

test("finishRead keeps metadata and counts snapped boxes", () => {
  const json = { title: "T", purpose: "P", language: "English", fields: [{ label: "Name", type: "text", box: [100, 100, 400, 115] }] };
  const w = 1000, h = 1000;
  const gray = (x, y) => (y === 130 && x >= 100 && x <= 400 ? 0 : 255);
  const r = finishRead(json, { w, h, gray });
  assert.equal(r.form.title, "T");
  assert.equal(r.snapped, 1);
  assert.equal(r.fields[0].box[3], 128);
});

test("checkWithFix redraws failed fields once and re-checks only those", async () => {
  const fields = [{ id: "f1", label: "A", type: "text", box: [0, 0, 10, 10] }, { id: "f2", label: "B", type: "text", box: [0, 20, 10, 30] }];
  const values = { f1: "Alpha", f2: "Beta" };
  const asked = [];
  const client = {
    visionJSON: async ({ prompt, imageDataUrl }) => {
      asked.push(imageDataUrl);
      const second = imageDataUrl === "big";
      const readings = second ? [{ id: "f2", value: "Beta", ticked: false, legible: true }] : [{ id: "f1", value: "Alpha" }, { id: "f2", value: "" }];
      assert.equal(prompt.includes("f1 |"), !second);
      return { json: { readings }, usage: { input: 1, output: 1 } };
    },
  };
  const out = await checkWithFix({ client, render: async (t) => (Object.keys(t).length ? "big" : "plain"), fields, values });
  assert.deepEqual(asked, ["plain", "big"]);
  assert.deepEqual(out.fixed, ["f2"]);
  assert.equal(out.final.match, 2);
  assert.deepEqual(out.tweaks, { f2: { scale: 1.35, bold: true } });
});

test("matchFields follows the pre-registered rule", () => {
  const key = [{ type: "text", box: [100, 100, 500, 130], label: "First name" }, { type: "checkbox", box: [600, 100, 620, 120], label: "Yes" }];
  const pred = [{ type: "text", box: [110, 98, 490, 131], label: "First name" }, { type: "text", box: [600, 100, 620, 120], label: "Yes" }];
  const m = matchFields(key, pred, 1000);
  assert.equal(m.pairs.length, 1);
  assert.equal(m.pairs[0].k, 0);
});

test("findCells finds comb boxes and skips group gaps", async () => {
  const { findCells } = await import("../src/geometry.js");
  // 2 cells, gap, 2 cells, gap, 4 cells; cells 30 px, gaps 18 px, box y 100-136.
  const xs = [];
  let x = 100;
  for (const n of [2, 2, 4]) {
    for (let i = 0; i <= n; i++) xs.push(x + i * 30);
    x += n * 30 + 18;
  }
  const gray = (px, py) => (py >= 100 && py <= 136 && xs.some((e) => Math.abs(px - e) <= 1) ? 0 : 255);
  const cells = findCells([100, 100, x - 18, 136], gray);
  assert.equal(cells.length, 8);
  assert.ok(Math.abs(cells[0][2] - cells[0][0] - 30) < 2);
  assert.deepEqual(findCells([100, 100, 400, 136], () => 255), []);
});
