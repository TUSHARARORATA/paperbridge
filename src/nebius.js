// Nebius Token Factory client. Plain fetch, so the same file runs in the browser and in Node.
// The browser calls Token Factory directly (its API allows cross-origin requests): the key never
// passes through any server of ours.

export const ENDPOINTS = {
  "Global (default)": "https://api.tokenfactory.nebius.com/v1",
  "US North 1": "https://api.tokenfactory.us-north1.nebius.com/v1",
};

export class TokenFactory {
  constructor({ apiKey, baseUrl = ENDPOINTS["Global (default)"], fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey) throw new Error("A Nebius Token Factory API key is needed for live calls.");
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.fetch = fetchImpl;
  }

  async _post(path, body, { signal, timeoutMs = 180000 } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error(`No answer after ${timeoutMs / 1000}s`)), timeoutMs);
    signal?.addEventListener("abort", () => ctl.abort(signal.reason));
    try {
      const res = await this.fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        const err = new Error(`Token Factory ${res.status}: ${text.slice(0, 300)}`);
        err.status = res.status;
        throw err;
      }
      return JSON.parse(text);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Price per 1M tokens for a model, read live from the catalog. Returns null if not listed. */
  async price(model) {
    try {
      const res = await this.fetch(`${this.baseUrl}/models?verbose=true`, { headers: { Authorization: `Bearer ${this.apiKey}` } });
      const data = await res.json();
      const m = (data.data || []).find((x) => x.id === model);
      const p = m?.pricing;
      if (!p) return null;
      // The catalog gives USD per token as strings; convert to per 1M.
      return { input: Number(p.prompt) * 1e6, output: Number(p.completion) * 1e6 };
    } catch {
      return null;
    }
  }

  /**
   * One vision call that must return JSON. Tries strict json_schema first and falls back to
   * json_object (with the schema in the prompt) if the endpoint rejects it. Returns the parsed JSON
   * plus a usage record for the app's cost panel.
   */
  async visionJSON({ model, prompt, imageDataUrl, schema, maxTokens = 16384, signal, onStage }) {
    const messages = [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: imageDataUrl } },
          { type: "text", text: prompt },
        ],
      },
    ];
    const t0 = Date.now();
    let data;
    let mode = "json_schema";
    try {
      onStage?.("json_schema");
      data = await this._post("/chat/completions", { model, messages, max_tokens: maxTokens, response_format: { type: "json_schema", json_schema: schema } }, { signal });
    } catch (e) {
      if (e.status !== 400 && e.status !== 422) throw e;
      mode = "json_object";
      onStage?.("json_object");
      const withSchema = structuredClone(messages);
      withSchema[0].content[1].text += `\n\nReply with JSON only, matching this JSON schema:\n${JSON.stringify(schema.schema)}`;
      data = await this._post("/chat/completions", { model, messages: withSchema, max_tokens: maxTokens, response_format: { type: "json_object" } }, { signal });
    }
    const choice = data.choices?.[0];
    const json = parseJSON(choice?.message?.content ?? "");
    const u = data.usage || {};
    return {
      json,
      usage: {
        model: data.model || model,
        mode,
        input: u.prompt_tokens ?? 0,
        output: u.completion_tokens ?? 0,
        reasoning: u.completion_tokens_details?.reasoning_tokens ?? 0,
        ms: Date.now() - t0,
        finish: choice?.finish_reason ?? "",
        id: data.id ?? "",
      },
      reasoning: choice?.message?.reasoning_content ?? "",
    };
  }
}

/** Parse model JSON, tolerating ```json fences or text around the object. */
export function parseJSON(text) {
  const s = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf("{");
    const b = s.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
    throw new Error("The model did not return JSON.");
  }
}

export function cost(usage, price) {
  if (!price) return null;
  return (usage.input * price.input + usage.output * price.output) / 1e6;
}
