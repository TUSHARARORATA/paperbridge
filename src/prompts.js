// Prompts and JSON schemas for the two Nemotron 3.5 Super VL calls. Shared by the app and the eval.
import { FIELD_TYPES } from "./geometry.js";

export const MODEL = "nvidia/Nemotron-3.5-Super-VL";

export const READ_SCHEMA = {
  name: "paper_form",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "purpose", "language", "fields"],
    properties: {
      title: { type: "string" },
      purpose: { type: "string", description: "One plain sentence: what this form is for and who reads it." },
      language: { type: "string" },
      fields: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["label", "type", "box", "section", "group", "option", "required", "help", "confidence"],
          properties: {
            label: { type: "string" },
            type: { type: "string", enum: FIELD_TYPES },
            box: { type: "array", items: { type: "integer" }, minItems: 4, maxItems: 4 },
            section: { type: "string" },
            group: { type: "string" },
            option: { type: "string" },
            required: { type: "boolean" },
            help: { type: "string" },
            confidence: { type: "number" },
          },
        },
      },
    },
  },
};

export const READ_PROMPT = `You are helping a blind person fill in the paper form in this photo.
Find every place where the person is expected to write or tick something.

For each one return:
- label: the printed label or question, as written on the form.
- type: one of ${FIELD_TYPES.join(", ")}. Use "checkbox" for each tick box (one entry per box), "multiline" for a large writing box, "signature" for a signature line, "date" for any date.
- box: the EMPTY WRITING AREA (the blank line, the empty box or the tick square), NOT the printed label, as [x0, y0, x1, y1] on a 0-1000 grid over the whole image (0,0 = top-left, 1000,1000 = bottom-right). For a line, the box sits just above the line and its bottom edge is the line. For a row of character boxes, cover all of them.
- section: the heading the field sits under, or "".
- group: for a checkbox, the question it belongs to (for example "Preferred contact:"); otherwise "".
- option: for a checkbox, the text next to that box (for example "Email"); otherwise "".
- required: true when the form marks it as required (for example with *).
- help: at most 18 plain words telling the person what to write, with the expected format (for example "Your date of birth as month, day, year").
- confidence: 0 to 1, how sure you are about the box position.

Also return the form's title, a one-sentence purpose, and its language.
List the fields from top to bottom, left to right. Do not invent fields that are not on the page.`;

export const CHECK_SCHEMA = {
  name: "read_back",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["readings"],
    properties: {
      readings: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "value", "ticked", "legible"],
          properties: {
            id: { type: "string" },
            value: { type: "string" },
            ticked: { type: "boolean" },
            legible: { type: "boolean" },
          },
        },
      },
    },
  },
};

export function checkPrompt(fields) {
  const list = fields
    .map((f) => `${f.id} | ${f.type} | "${f.label}" | box ${JSON.stringify(f.box.map(Math.round))}`)
    .join("\n");
  return `This is a paper form after it was filled in. Act as the clerk who receives it.
For each field below, read exactly what is written inside its box (boxes are [x0, y0, x1, y1] on a 0-1000 grid over the whole image).
- value: the text you can read there, character for character, or "" if the box is empty. For a signature, write "signed" if there is a signature, else "".
- ticked: for a checkbox, true only if it is clearly ticked or crossed; false for every other type.
- legible: false if the writing is cut off, overlaps printed text, or is hard to read.
Do not guess what should be there; report only what is on the page.

id | type | label | box
${list}`;
}
