const { COLLECTS } = process.env;
/** Lets the turn end, after which no wrapper is held. */
export async function collect() {
  for (let n = 0; n < 3; n++) {
    await new Promise(resolve => setImmediate(resolve));
    new HTMLRewriter();
    if (COLLECTS === "jointly") Bun.gc(true);
    // With so much garbage, the engine collects its young objects by itself.
    if (COLLECTS === "young") for (let i = 0; i < 200; i++) Bun.YAML.parse(`[${"{},".repeat(1000)}]`);
  }
}
