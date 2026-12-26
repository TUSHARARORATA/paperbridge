// PaperBridge web app. Static page: talks to Nebius Token Factory directly from the browser.
import { TokenFactory, ENDPOINTS, cost } from "./nebius.js";
import { readForm, finishRead, checkWithFix } from "./pipeline.js";
import { drawBoxes, drawFilled } from "./render.js";
import { MODEL } from "./prompts.js";
import { Replay } from "./replay.js";
import { toPx } from "./geometry.js";
import { matchFields } from "../scripts/metrics.mjs";
import { guessAnswer } from "./autofill.js";

const $ = (s) => document.querySelector(s);
const SAMPLES = [
  ["clinic.png", "Clinic registration (scan)"],
  ["clinic-photo.jpg", "Clinic registration (photo)"],
  ["library.png", "Library card (scan)"],
  ["library-photo.jpg", "Library card (photo)"],
  ["transport.png", "Senior ride request (scan)"],
  ["transport-photo.jpg", "Senior ride request (photo)"],
];

const state = {
  image: null, w: 0, h: 0, dataUrl: "", gray: null, sample: null, saved: null,
  read: null, fields: [], values: {}, tweaks: {}, usage: [], price: null, busy: false,
};

// ---------------------------------------------------------------- settings
const settings = {
  get key() { return sessionStorage.getItem("pb_key") || localStorage.getItem("pb_key") || ""; },
  get model() { return localStorage.getItem("pb_model") || MODEL; },
  get endpoint() { return localStorage.getItem("pb_endpoint") || ENDPOINTS["Global (default)"]; },
};

let LOCAL_PROXY = false; // set at boot when the local dev server holds a key (see scripts/serve.mjs)
function client() {
  if (settings.key) return new TokenFactory({ apiKey: settings.key, baseUrl: settings.endpoint });
  if (LOCAL_PROXY) return new TokenFactory({ apiKey: "local-proxy", baseUrl: `${location.origin}/api/tf` });
  return null;
}

function updateBanner() {
  const b = $("#modeBanner");
  if (settings.key || LOCAL_PROXY) {
    b.className = "banner live";
    b.textContent = `Live mode: calls go to Nebius Token Factory (${settings.model})${settings.key ? " from your browser" : " through the local server"}.`;
  } else {
    b.className = "banner";
    b.innerHTML = "No API key set: samples with a saved run replay a <strong>real</strong> earlier Token Factory response through the same code. Add your Nebius key (top right) to read any form live.";
  }
}

function setupSettings() {
  const dlg = $("#settings");
  const sel = $("#endpointInput");
  for (const [name, url] of Object.entries(ENDPOINTS)) sel.add(new Option(`${name}: ${url}`, url));
  $("#settingsBtn").addEventListener("click", () => {
    $("#keyInput").value = settings.key;
    $("#rememberKey").checked = Boolean(localStorage.getItem("pb_key"));
    $("#modelInput").value = settings.model;
    sel.value = settings.endpoint;
    dlg.showModal();
  });
  dlg.addEventListener("close", () => {
    if (dlg.returnValue === "save") {
      const k = $("#keyInput").value.trim();
      sessionStorage.removeItem("pb_key");
      localStorage.removeItem("pb_key");
      if (k) ($("#rememberKey").checked ? localStorage : sessionStorage).setItem("pb_key", k);
      localStorage.setItem("pb_model", $("#modelInput").value.trim() || MODEL);
      localStorage.setItem("pb_endpoint", sel.value);
      state.price = null;
    } else if (dlg.returnValue === "clear") {
      sessionStorage.removeItem("pb_key");
      localStorage.removeItem("pb_key");
    }
    updateBanner();
  });
  $("#bigText").addEventListener("click", (e) => {
    const on = document.documentElement.classList.toggle("big");
    e.currentTarget.setAttribute("aria-pressed", String(on));
  });
}

// ---------------------------------------------------------------- step 1: image
function stepper(n) {
  document.querySelectorAll(".steps li").forEach((li) => {
    const s = Number(li.dataset.step);
    li.className = s < n ? "done" : s === n ? "now" : "";
    if (s === n) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
  for (let i = 2; i <= 5; i++) $(`#s${i}`).hidden = i > n;
}

function setupSamples() {
  const box = $("#samples");
  for (const [file, name] of SAMPLES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sample";
    b.setAttribute("aria-pressed", "false");
    b.innerHTML = `<img alt="" src="samples/forms/${file}" loading="lazy"><span>${name}</span>`;
    b.addEventListener("click", () => {
      box.querySelectorAll(".sample").forEach((x) => x.setAttribute("aria-pressed", "false"));
      b.setAttribute("aria-pressed", "true");
      loadImage(`samples/forms/${file}`, file);
    });
    const li = document.createElement("li");
    li.append(b);
    box.append(li);
  }
  $("#file").addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    box.querySelectorAll(".sample").forEach((x) => x.setAttribute("aria-pressed", "false"));
    const url = URL.createObjectURL(f);
    loadImage(url, null);
  });
}

async function loadImage(src, sample) {
  const img = new Image();
  img.src = src;
  await img.decode();
  // Downscale big phone photos to 1800 px on the long side: enough for the model, small to send.
  const s = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * s);
  const h = Math.round(img.naturalHeight * s);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  Object.assign(state, {
    image: c, w, h, sample, saved: null, read: null, fields: [], values: {}, tweaks: {},
    dataUrl: c.toDataURL("image/jpeg", 0.9),
    gray: (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return 255;
      const i = (y * w + x) * 4;
      return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    },
  });
  if (sample) {
    try {
      const r = await fetch(`samples/runs/${sample.replace(/\.\w+$/, "")}.json`);
      if (r.ok) state.saved = await r.json();
    } catch { /* no saved run */ }
  }
  const bc = $("#boxesCanvas");
  bc.width = w;
  bc.height = h;
  bc.getContext("2d").drawImage(c, 0, 0);
  $("#formSummary").innerHTML = "";
  $("#readStatus").textContent = "";
  $("#readStatus").className = "status";
  $("#readBtn").disabled = false;
  stepper(2);
  $("#h2").scrollIntoView({ behavior: "smooth" });
}

// ---------------------------------------------------------------- usage panel
async function logUsage(step, usage) {
  if (!usage) return;
  const c = client();
  if (c && !state.price) state.price = await c.price(settings.model);
  state.usage.push({ step, ...usage });
  const tb = $("#usageTable tbody");
  tb.innerHTML = "";
  for (const u of state.usage) {
    const usd = u.saved ? u.cost : cost(u, state.price);
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${esc(u.step)}${u.saved ? ' <span class="chip">saved run</span>' : ""}</td><td>${esc(u.model)}</td><td>${u.input.toLocaleString()}</td><td>${u.output.toLocaleString()} (${u.reasoning.toLocaleString()})</td><td>${(u.ms / 1000).toFixed(1)} s</td><td>${usd == null ? "n/a" : "$" + usd.toFixed(5)}</td>`;
    tb.append(tr);
  }
}

// ---------------------------------------------------------------- step 2: read
function readClient() {
  const live = client();
  if (live) return { c: live, saved: false };
  if (state.saved) return { c: new Replay(state.saved.read), saved: true };
  return { c: null };
}

async function onRead() {
  if (state.busy) return;
  const { c, saved } = readClient();
  const st = $("#readStatus");
  if (!c) {
    st.className = "status err";
    st.textContent = state.sample ? "This sample has no saved run yet. Add a Nebius Token Factory key (top right) to read it live." : "Add a Nebius Token Factory key (top right) to read your own photo.";
    return;
  }
  state.busy = true;
  $("#readBtn").disabled = true;
  st.className = "status";
  const t0 = Date.now();
  const tick = setInterval(() => { st.textContent = `${saved ? "Replaying a saved Nemotron 3.5 Super VL answer" : "Nemotron 3.5 Super VL is reading the form (with reasoning)"}… ${((Date.now() - t0) / 1000).toFixed(0)} s`; }, 500);
  try {
    const res = await readForm({ client: c, model: settings.model, imageDataUrl: state.dataUrl, w: state.w, h: state.h, gray: state.gray });
    state.read = res;
    state.fields = res.fields;
    await logUsage("Read the form", res.usage);
    clearInterval(tick);
    st.textContent = `Found ${res.fields.length} places to write or tick in ${((Date.now() - t0) / 1000).toFixed(1)} s.`;
    showSummary(res);
    buildForm();
    stepper(3);
  } catch (e) {
    clearInterval(tick);
    st.className = "status err";
    st.textContent = `Could not read the form: ${e.message}`;
    $("#readBtn").disabled = false;
  } finally {
    state.busy = false;
  }
}

function showSummary(res) {
  const kinds = {};
  for (const f of res.fields) kinds[f.type] = (kinds[f.type] || 0) + 1;
  const el = $("#formSummary");
  el.innerHTML = `
    <dl class="facts">
      <dt>Form</dt><dd>${esc(res.form.title)}</dd>
      <dt>Purpose</dt><dd>${esc(res.form.purpose)}</dd>
      <dt>Language</dt><dd>${esc(res.form.language)}</dd>
      <dt>Blanks</dt><dd>${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(", ")}</dd>
      <dt>Code checks</dt><dd>${res.dropped.length} dropped (bad or duplicate box), ${res.snapped} boxes snapped onto the printed line, ${res.combs} rows of character boxes found</dd>
    </dl>
    <p class="hint">Select a field to see its box on the page.</p>
    <ol class="fieldlist">${res.fields.map((f) => `<li><button type="button" data-id="${f.id}">${esc(f.group && f.option ? `${f.group} ${f.option}` : f.label)}</button><span class="chip">${f.type}</span></li>`).join("")}</ol>`;
  const draw = (id) => drawBoxes($("#boxesCanvas").getContext("2d"), state.image, state.w, state.h, state.fields, id);
  draw(null);
  el.querySelectorAll("[data-id]").forEach((b) => {
    b.addEventListener("click", () => draw(b.dataset.id));
    b.addEventListener("focus", () => draw(b.dataset.id));
  });
}

// ---------------------------------------------------------------- step 3: accessible form
function buildForm() {
  const form = $("#accessibleForm");
  form.innerHTML = "";
  const sections = new Map();
  for (const f of state.fields) {
    const s = f.section || "Form";
    if (!sections.has(s)) sections.set(s, []);
    sections.get(s).push(f);
  }
  for (const [name, fields] of sections) {
    const fs = document.createElement("fieldset");
    fs.innerHTML = `<legend>${esc(name)}</legend>`;
    const groups = new Map();
    for (const f of fields) {
      if (f.type === "checkbox") {
        const g = f.group || f.label;
        if (!groups.has(g)) {
          groups.set(g, []);
          const q = document.createElement("div");
          q.className = "q";
          q.dataset.group = g;
          fs.append(q);
        }
        groups.get(g).push(f);
      } else {
        fs.append(question(f));
      }
    }
    for (const [g, opts] of groups) fs.querySelector(`[data-group="${cssEsc(g)}"]`).replaceWith(choiceGroup(g, opts));
    form.append(fs);
  }
  const done = document.createElement("div");
  done.className = "row-actions";
  done.innerHTML = `<button type="submit" class="btn">Write my answers on the page</button>`;
  form.append(done);
}

function question(f) {
  const q = document.createElement("div");
  q.className = "q";
  const id = `in-${f.id}`;
  const helpId = `help-${f.id}`;
  const inputType = { phone: "tel", email: "email" }[f.type] || "text";
  const control = f.type === "multiline"
    ? `<textarea id="${id}" aria-describedby="${helpId}" ${f.required ? "required" : ""}></textarea>`
    : `<input id="${id}" type="${inputType}" aria-describedby="${helpId}" ${f.required ? 'required aria-required="true"' : ""} autocomplete="${autoc(f)}" />`;
  q.innerHTML = `<label for="${id}">${esc(f.label)}${f.required ? ' <span class="req">(required)</span>' : ""}</label>
    <span class="help" id="${helpId}">${esc(f.help || (f.type === "signature" ? "Type your full name; it is drawn as a signature." : ""))}</span>
    ${control}
    <div class="tools"><button type="button" data-say="${f.id}">Read aloud</button>${SR ? `<button type="button" data-dictate="${f.id}">Speak answer</button>` : ""}</div>`;
  const el = q.querySelector(`#${id}`);
  el.addEventListener("input", () => { state.values[f.id] = el.value; });
  q.querySelector("[data-say]").addEventListener("click", () => say(`${f.label}. ${f.help || ""} ${el.value ? `Your answer: ${el.value}` : "No answer yet."}`));
  q.querySelector("[data-dictate]")?.addEventListener("click", () => dictate(el, f));
  return q;
}

function choiceGroup(g, opts) {
  const q = document.createElement("div");
  q.className = "q";
  const gid = `g-${opts[0].id}`;
  q.innerHTML = `<fieldset role="group" aria-labelledby="${gid}" style="border:none;padding:0;margin:0">
    <span class="qlabel" id="${gid}">${esc(g)}</span>
    <span class="help">${esc(opts[0].help || "Tick every box that applies.")}</span>
    <div class="opts">${opts.map((f) => `<label><input type="checkbox" id="in-${f.id}" />${esc(f.option || f.label.replace(g, "").trim() || f.label)}</label>`).join("")}</div></fieldset>`;
  for (const f of opts) {
    const el = q.querySelector(`#in-${f.id}`);
    el.addEventListener("change", () => { state.values[f.id] = el.checked; });
  }
  return q;
}

function autoc(f) {
  const l = f.label.toLowerCase();
  if (f.type === "email") return "email";
  if (f.type === "phone" && !/contact|emergency/.test(l)) return "tel";
  if (/first name/.test(l)) return "given-name";
  if (/last name|surname/.test(l)) return "family-name";
  if (/^(full )?name$/.test(l)) return "name";
  if (/zip|postcode|postal/.test(l)) return "postal-code";
  return "off";
}

function setValue(f, v) {
  state.values[f.id] = v;
  const el = document.getElementById(`in-${f.id}`);
  if (!el) return;
  if (f.type === "checkbox") el.checked = v === true;
  else el.value = v ?? "";
}

function fillTest() {
  if (state.saved?.values && !client()) {
    for (const f of state.fields) setValue(f, state.saved.values[f.id] ?? (f.type === "checkbox" ? false : ""));
    return;
  }
  const key = state.sample && ANSWERS?.find((k) => k.image === state.sample);
  if (key) {
    // Same matching rule as the eval: each detected box takes the answer of the answer-key box it covers.
    const toPxF = (f) => ({ ...f, box: toPx(f.box, state.w, state.h) });
    const scale = state.w / key.width;
    const kf = key.fields.map((f) => ({ ...f, box: f.box.map((v) => v * scale) }));
    const { pairs } = matchFields(kf, state.fields.map(toPxF), state.w);
    for (const f of state.fields) setValue(f, f.type === "checkbox" ? false : "");
    for (const p of pairs) setValue(state.fields[p.p], kf[p.k].answer);
  } else {
    for (const f of state.fields) setValue(f, guessAnswer(f, PERSON));
  }
}

// ---------------------------------------------------------------- speech
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function say(text) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.95;
  speechSynthesis.speak(u);
}
function dictate(el, f) {
  const r = new SR();
  r.lang = "en-US";
  r.interimResults = false;
  say("Listening");
  r.onresult = (e) => {
    const t = e.results[0][0].transcript;
    el.value = t;
    state.values[f.id] = t;
    say(`You said: ${t}`);
  };
  r.start();
}

// ---------------------------------------------------------------- step 4: write back
function renderFilled(tweaks = state.tweaks) {
  const c = $("#filledCanvas");
  c.width = state.w;
  c.height = state.h;
  drawFilled(c.getContext("2d"), state.image, state.w, state.h, state.fields, state.values, tweaks);
  $("#downloadBtn").href = c.toDataURL("image/png");
  return c.toDataURL("image/jpeg", 0.92);
}

function onWrite(e) {
  e.preventDefault();
  for (const f of state.fields) {
    const el = document.getElementById(`in-${f.id}`);
    if (el) state.values[f.id] = f.type === "checkbox" ? el.checked : el.value;
  }
  state.tweaks = {};
  renderFilled();
  stepper(4);
  $("#h4").scrollIntoView({ behavior: "smooth" });
  $("#h4").setAttribute("tabindex", "-1");
  $("#h4").focus({ preventScroll: true });
}

// ---------------------------------------------------------------- step 5: check
function sameValues(a, b) {
  return state.fields.every((f) => String(a[f.id] ?? (f.type === "checkbox" ? false : "")) === String(b[f.id] ?? (f.type === "checkbox" ? false : "")));
}

async function onCheck() {
  if (state.busy) return;
  const st = $("#checkStatus");
  stepper(5);
  let c = client();
  let saved = false;
  if (!c) {
    if (state.saved?.check && sameValues(state.values, state.saved.values)) {
      c = new Replay(state.saved.check);
      saved = true;
    } else {
      st.className = "status err";
      st.textContent = state.saved ? "The saved run covers the test person's answers only. Use \"Fill with the test person's answers\", or add a Nebius key to check your own." : "Add a Nebius key (top right) to check the filled page.";
      return;
    }
  }
  state.busy = true;
  $("#checkBtn").disabled = true;
  st.className = "status";
  const t0 = Date.now();
  const tick = setInterval(() => { st.textContent = `${saved ? "Replaying the saved check" : "The model is reading the filled page like a clerk"}… ${((Date.now() - t0) / 1000).toFixed(0)} s`; }, 500);
  try {
    const out = await checkWithFix({
      client: c, model: settings.model, fields: state.fields, values: state.values,
      render: async (tw) => renderFilled(tw),
      onFirst: (first) => showCheck(first.result, [], "First read"),
    });
    for (const [i, u] of out.usages.entries()) await logUsage(i ? "Re-check redrawn fields" : "Check the filled page", u);
    state.tweaks = out.tweaks;
    renderFilled(out.tweaks);
    clearInterval(tick);
    showCheck(out.final, out.fixed, out.fixed.length ? "After one automatic fix" : "");
    const { match, close, total } = out.final;
    st.textContent = `${match + close} of ${total} fields read back as you entered them${out.fixed.length ? `, after redrawing ${out.fixed.length} bigger` : ""}.`;
    say(st.textContent);
  } catch (e) {
    clearInterval(tick);
    st.className = "status err";
    st.textContent = `Check failed: ${e.message}`;
  } finally {
    state.busy = false;
    $("#checkBtn").disabled = false;
  }
}

function showCheck(result, fixed, note) {
  $("#checkSummary").innerHTML = `<p class="big-number">${result.match} match · ${result.close} close · ${result.mismatch} to fix</p>${note ? `<p class="hint">${esc(note)}</p>` : ""}`;
  const tb = $("#checkTable tbody");
  tb.innerHTML = "";
  const label = { match: "✓ Matches", close: "≈ Nearly (check it)", mismatch: "✗ Does not match" };
  for (const r of result.rows) {
    const f = state.fields.find((x) => x.id === r.id);
    const you = f.type === "checkbox" ? (state.values[r.id] ? "ticked" : "empty") : state.values[r.id] || "(blank)";
    const tr = document.createElement("tr");
    tr.innerHTML = `<th scope="row">${esc(f.group && f.option ? `${f.group} ${f.option}` : f.label)}</th><td>${esc(String(you))}</td><td>${esc(String(r.got ?? ""))}</td><td class="v-${r.verdict}">${label[r.verdict]}${fixed.includes(r.id) ? " (fixed by redrawing)" : ""}</td>`;
    tb.append(tr);
  }
}

// ---------------------------------------------------------------- utils + boot
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function cssEsc(s) {
  return window.CSS?.escape ? CSS.escape(s) : s.replace(/"/g, '\\"');
}

let ANSWERS = null;
let PERSON = {};
async function boot() {
  setupSettings();
  setupSamples();
  if (["localhost", "127.0.0.1"].includes(location.hostname)) {
    LOCAL_PROXY = await fetch("/api/status").then((r) => r.json()).then((j) => j.proxy).catch(() => false);
  }
  updateBanner();
  stepper(1);
  $("#s2").hidden = true;
  $("#readBtn").addEventListener("click", onRead);
  $("#fillTest").addEventListener("click", fillTest);
  $("#readAll").addEventListener("click", () => say(state.fields.map((f) => `${f.label}. ${f.help}`).join(". ")));
  $("#accessibleForm").addEventListener("submit", onWrite);
  $("#checkBtn").addEventListener("click", onCheck);
  $("#printBtn").addEventListener("click", () => window.print());
  [ANSWERS, PERSON] = await Promise.all([
    fetch("samples/forms/answers.json").then((r) => r.json()).catch(() => null),
    fetch("samples/test-person.json").then((r) => r.json()).catch(() => ({})),
  ]);
  window.__pb = state; // for debugging in the console
}
boot();
