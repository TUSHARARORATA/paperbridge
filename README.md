# PaperBridge

**Fill any paper form without seeing it.**

Photograph a paper form. **NVIDIA Nemotron 3.5 Super VL on Nebius Token Factory** finds every blank, you answer
them in a form that works with a screen reader, keyboard or voice, and PaperBridge writes your answers back onto
**the original page**. Then the model reads the filled page the way the clerk who receives it would, so you know
every answer landed in the right box.

**Try it:** https://tushararorata.github.io/paperbridge/ (add your own Token Factory key to read any form;
saved real runs of the six samples, viewable without a key, are added with the first evaluation run).

## Why

Paper forms are still everywhere: clinic intake, library cards, benefits, transport, school. For a blind or
low-vision person, a paper form means asking someone else to read it out and write their private answers in:
their medicines, their date of birth, their signature.

Existing tools stop halfway:
- Screen readers and OCR apps read the text out, but you still can't *write* on the paper.
- Accessible PDF form fillers work only for digital fillable PDFs, not a photo of paper.
- The open-source "photo of a form → accessible form" projects we found end with a separate answer sheet, not the
  original form filled in. Their own READMEs list writing back onto the original as not done yet.

PaperBridge closes the loop: **paper → accessible form → the same paper, filled in → checked.**

## How it works

```mermaid
flowchart LR
  P[Photo of a paper form] --> R["1 · Read<br/>Nemotron 3.5 Super VL<br/>(Token Factory, json_schema)"]
  R --> C1{"Code checks<br/>bad boxes, duplicates,<br/>reading order"}
  C1 --> S["Code measures the paper<br/>snaps each box to its printed line,<br/>finds rows of character boxes,<br/>measures the tilt"]
  S --> F["2 · Accessible form<br/>real labels, hints, keyboard,<br/>read aloud, dictation"]
  F --> W["3 · Write back<br/>answers drawn on the original<br/>image, following the line's tilt"]
  W --> K["4 · Check<br/>Nemotron reads the filled page<br/>like a clerk"]
  K --> V{"Code compares<br/>each field"}
  V -->|mismatch| X["redraw bigger and bolder,<br/>check those fields again (once)"]
  V -->|all match| D[Download or print]
  X --> D
```

**The model reads, the code decides.** Nemotron does what only a vision-language model can: understand a form
it has never seen, in a phone photo, and say where a person is meant to write. Everything that can be measured
is measured by code instead:

| Job | Who does it |
| --- | --- |
| Find every blank, its label, type, section and a plain-language hint | Nemotron 3.5 Super VL (one call, strict JSON schema) |
| Reject malformed or duplicate boxes, put fields in reading order | Code ([`src/geometry.js`](src/geometry.js)) |
| Put the writing exactly on the printed line, at the line's tilt | Code: pixel scan of the photo (`fitLine`) |
| One digit per box on "comb" date fields | Code: finds the printed boxes in the pixels (`findCells`) |
| Read the filled page back | Nemotron 3.5 Super VL (second call) |
| Decide match / close / mismatch for every field | Code ([`src/verify.js`](src/verify.js)) |
| Fix what failed | Code redraws, Nemotron re-reads only those fields |

## Nebius products used

- **Nebius Token Factory**, model `nvidia/Nemotron-3.5-Super-VL`, called directly at
  `https://api.tokenfactory.nebius.com/v1/chat/completions` (OpenAI-compatible) with `response_format: json_schema`
  (strict), falling back to `json_object`. Reasoning is left on (the Token Factory default for this model).
- Two calls per form: **read** (the photo) and **check** (the filled page), plus one smaller re-check if a field fails.
- The browser calls Token Factory directly with the user's own key (the API allows cross-origin requests), so
  there is no PaperBridge server and no one else ever holds your form or your key.
- Every call's tokens, reasoning tokens, time and cost (price read live from `GET /v1/models?verbose=true`) is
  shown in the app.

## Results (synthetic forms)

The evaluation plan was committed **before** the first model call: [EVAL_PLAN.md](EVAL_PLAN.md). Numbers are
copied from [`results/eval.json`](results/eval.json).

| | Clean scans | Phone photos | All |
| --- | --- | --- | --- |
| Field recall | TBD | TBD | TBD |
| Field precision | TBD | TBD | TBD |
| Round trip, model's boxes, after one fix | TBD | TBD | TBD |
| Round trip, answer-key boxes, after one fix | TBD | TBD | TBD |
| Cost for all six forms | | | TBD |

These are **made-up forms** drawn by [`scripts/make_samples.py`](scripts/make_samples.py), so the answer keys are
exact. They say nothing yet about real-world accuracy on every kind of form.

## Run it

Static site, no build step, no dependencies.

```bash
git clone https://github.com/TUSHARARORATA/paperbridge.git
cd paperbridge
npm test            # unit tests (Node 22+), no API calls
npm run serve       # http://localhost:5191
```

Open the page, click **Nebius key & model**, paste your Token Factory key (get one at
[tokenfactory.nebius.com](https://tokenfactory.nebius.com)), pick a sample or upload a photo.

**Run the evaluation** (real calls, a few cents): put `NEBIUS_API_KEY=...` in a `.env` file, then

```bash
npm run serve:live  # local server holds the key and proxies /api/tf to Token Factory
```

and open http://localhost:5191/eval.html → **Run the evaluation**. It writes `results/eval.json` and the saved
runs in `samples/runs/` that the hosted demo replays when no key is set.

## Accessibility of the app itself

- Every question is a native control with a real `<label>`, its hint linked by `aria-describedby`, required
  fields marked in text, checkbox groups in a `fieldset` with the question as the group name.
- Keyboard-only flow; visible focus; skip link; status messages in `aria-live` regions; larger-text toggle.
- **Read aloud** for any question or the whole form, and **Speak answer** (dictation) where the browser supports
  the Web Speech API.
- The result table says, for every field, what you entered and what the page shows.

## Limits (honest)

- Tested on synthetic forms only so far. Handwriting already on the form, multi-page forms, and very dense
  government forms are not evaluated yet.
- A typed signature is drawn in a script font. Where the law needs a real signature, sign by hand.
- Live mode needs your own Token Factory key in the browser. The key stays in the tab (or on the device if you
  tick "remember") and is sent only to Nebius.

## Project layout

| Path | What's in it |
| --- | --- |
| [`src/nebius.js`](src/nebius.js) | Token Factory client (fetch; json_schema with json_object fallback; usage; live price) |
| [`src/prompts.js`](src/prompts.js) | The two prompts and JSON schemas |
| [`src/pipeline.js`](src/pipeline.js) | read → tidy → measure → check → fix once |
| [`src/geometry.js`](src/geometry.js) | Boxes, reading order, line fitting, comb detection, text fitting |
| [`src/render.js`](src/render.js) | Writes the answers onto the original image |
| [`src/verify.js`](src/verify.js) | Field-by-field comparison |
| [`src/app.js`](src/app.js) | The web app |
| [`src/evalrun.js`](src/evalrun.js), [`eval.html`](eval.html) | The pre-registered evaluation |
| [`samples/`](samples/) | Synthetic forms, answer keys, the made-up test person, saved real runs |

## License

MIT, see [LICENSE](LICENSE).
