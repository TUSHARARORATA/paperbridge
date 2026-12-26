// Saved real runs. The eval script wraps the live Token Factory client with `Taping`, which keeps
// every request's JSON answer and usage. `Replay` hands those exact answers back in order, so the
// app's normal pipeline code runs on a real past response when no API key is set.

export class Taping {
  constructor(client) {
    this.client = client;
    this.calls = [];
  }
  async visionJSON(opts) {
    const out = await this.client.visionJSON(opts);
    this.calls.push({ prompt: opts.prompt.slice(0, 80), json: out.json, usage: out.usage });
    return out;
  }
}

export class Replay {
  constructor(calls) {
    this.calls = [...calls];
  }
  get remaining() {
    return this.calls.length;
  }
  async visionJSON({ onStage } = {}) {
    const next = this.calls.shift();
    if (!next) throw new Error("This saved run has no more model answers. Add a Nebius key to make a live call.");
    onStage?.("saved");
    await new Promise((r) => setTimeout(r, 600));
    return { json: next.json, usage: { ...next.usage, saved: true }, reasoning: "" };
  }
}
