# Evaluation plan (written before any model call)

This file was committed before PaperBridge made its first model call. The numbers in the README come
from `results/eval.json`, which `npm run eval` writes. Until that file exists, the README shows TBD.

## Test set (frozen)
The six images in `samples/forms/`: three synthetic forms (clinic, library, senior transport), each as a
clean scan and as a phone-photo version (perspective, shading, blur, noise). 122 answer-key fields in total.
The answer keys in `samples/forms/answers.json` are written by the same code that draws the forms.
No prompt is tuned on a form after its first eval run without saying so in `results/CHANGELOG.md`.

## 1. Reading the form (Nemotron 3.5 Super VL on Nebius Token Factory)
A predicted field **matches** an answer-key field when both hold:
- same kind (`checkbox` vs. everything else), and
- IoU >= 0.30, or the predicted box's centre lies inside the answer-key box grown by 2% of the page width.

Each answer-key field matches at most one prediction (greedy, best IoU first).
- **Field recall** = matched answer-key fields / all answer-key fields
- **Field precision** = matched predictions / all predictions
- **Type accuracy** (matched, non-checkbox fields) = predicted type equals answer-key type, with `phone`/`text`/`email` counted as text-like only where the answer key says text
- **Label accuracy** = normalised label token overlap >= 0.5

Reported per image, plus clean-vs-photo totals.

## 2. Writing back and checking (the round trip)
A fixed test person (`samples/test-person.json`) fills every form. PaperBridge draws the answers onto
the original image and sends the filled image back to the model, which reads each box.
- **Round-trip pass rate** = fields whose read-back value equals the entered value (after
  normalisation: case, spaces, punctuation; digits-only for phone and date; ticked/unticked for checkboxes)
  / fields filled.
- Run twice: (a) on the answer-key boxes, which isolates drawing + reading; (b) on the model's own
  boxes, which is the real end-to-end path.

## Honesty rules
- Synthetic forms only, and the README says so. No claim about real-world accuracy.
- Every number is copied from `results/eval.json` with the date and model id it was produced with.
- Misses are listed, not hidden.
