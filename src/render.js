// Write the answers onto the original form image. Works with a browser <canvas> 2D context or a
// Node canvas (@napi-rs/canvas) context: it only uses the standard 2D API.
import { fitText, toPx } from "./geometry.js";

export const INK = "#14237a"; // dark blue ballpoint
const PRINT = (size, bold) => `${bold ? "700" : "500"} ${size}px Arial, Helvetica, sans-serif`;
const SCRIPT = (size) => `italic 600 ${size}px "Snell Roundhand", "Bradley Hand", "Segoe Script", cursive, Georgia, serif`;

/**
 * Draw the image, then every non-empty answer inside its box.
 * `tweaks[id]` lets the self-check loop redraw one field bigger/bolder: { scale, bold }.
 * Returns a per-field layout report (font size, overflow) for the UI.
 */
export function drawFilled(ctx, image, w, h, fields, values, tweaks = {}) {
  ctx.drawImage(image, 0, 0, w, h);
  const report = {};
  for (const f of fields) {
    const v = values[f.id];
    const box = toPx(f.box, w, h);
    const t = tweaks[f.id] || {};
    if (f.type === "checkbox") {
      if (v === true) drawTick(ctx, box);
      report[f.id] = { ticked: v === true };
      continue;
    }
    const text = String(v ?? "").trim();
    if (!text) continue;
    const scale = t.scale ?? 1;
    const chars = f.type === "date" || f.type === "phone" || f.type === "number" ? text.replace(/\D/g, "") : text.replace(/\s/g, "");
    if (f.cells && chars.length === f.cells.length) {
      // One character per printed box, centred.
      ctx.fillStyle = INK;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const [i, cell] of f.cells.entries()) {
        const [a, b, c, d] = toPx(cell, w, h);
        ctx.font = PRINT(Math.round(Math.min(c - a, d - b) * 0.72 * Math.min(scale, 1.15)), t.bold);
        ctx.fillText(chars[i], (a + c) / 2, (b + d) / 2 + 1);
      }
      ctx.textAlign = "start";
      report[f.id] = { cells: f.cells.length };
      continue;
    }
    const isSig = f.type === "signature";
    const measure = (s, size) => {
      ctx.font = isSig ? SCRIPT(size) : PRINT(size, t.bold);
      return ctx.measureText(s).width;
    };
    // A tilted multiline box's bounding box sticks out past its borders: keep clear of them.
    const pad = f.type === "multiline" ? 6 + (box[2] - box[0]) * 0.015 : 0;
    const inner = [box[0] + 4 + pad, box[1] + pad, box[2] - 4 - pad, box[3] - pad];
    const fit = fitText(text, inner, measure, {
      multiline: f.type === "multiline",
      max: Math.round((f.type === "multiline" ? 26 : 30) * scale),
      min: 9,
    });
    ctx.fillStyle = INK;
    ctx.textBaseline = "alphabetic";
    ctx.font = isSig ? SCRIPT(fit.size) : PRINT(fit.size, t.bold);
    if (f.type === "multiline") {
      let y = inner[1] + fit.size * 1.15;
      for (const line of fit.lines) {
        ctx.fillText(line, inner[0] + 4, y);
        y += fit.size * 1.25;
      }
    } else {
      // Sit on the line: baseline a few px above it, tilted like the line in a phone photo.
      const bx = inner[0] + 2;
      const by = inner[3] - Math.max(3, fit.size * 0.18);
      ctx.save();
      ctx.translate(bx, by);
      if (f.slope) ctx.rotate(Math.atan(f.slope));
      ctx.fillText(fit.lines[0], 0, 0);
      ctx.restore();
    }
    report[f.id] = { size: fit.size, overflow: Boolean(fit.overflow) };
  }
  return report;
}

function drawTick(ctx, [x0, y0, x1, y1]) {
  const s = Math.min(x1 - x0, y1 - y0);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(2.5, s * 0.14);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.36, cy + s * 0.02);
  ctx.lineTo(cx - s * 0.08, cy + s * 0.3);
  ctx.lineTo(cx + s * 0.42, cy - s * 0.38);
  ctx.stroke();
  ctx.restore();
}

/** Outline the detected boxes (step 2 preview). */
export function drawBoxes(ctx, image, w, h, fields, activeId) {
  ctx.drawImage(image, 0, 0, w, h);
  for (const f of fields) {
    const [x0, y0, x1, y1] = toPx(f.box, w, h);
    const on = f.id === activeId;
    ctx.lineWidth = on ? 5 : 3;
    ctx.strokeStyle = on ? "#e8590c" : f.type === "checkbox" ? "#0b7285" : "#5f3dc4";
    ctx.fillStyle = on ? "rgba(232,89,12,0.16)" : "rgba(95,61,196,0.08)";
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }
}
