// Sequences and records are converted step by step, and all of them before what they say is judged
const s = Symbol("s"), log = [];
const text = x => ({ toString: () => (log.push("text " + x), x) });
const many = value => ({
  [Symbol.iterator]() {
    let n = 0;
    return { next: () => ({ value, done: ++n > 9 }), return: () => (log.push("closed after " + n), {}) };
  },
});
async function row(label, f) {
  log.length = 0;
  let result;
  try {
    result = JSON.stringify(await f());
  } catch (e) {
    result = [e.name, e.code, e.message].join(":");
  }
  console.log(label, result, log.join());
}
(async () => {
  for (const C of [Headers, URLSearchParams]) {
    const given = {
      "bad, getter": () => ({ "": text("1"), get b() { return log.push("b"), text("2"); } }),
      "bad, throw": () => ({ "": "1", get b() { throw new RangeError("x"); } }),
      "two bad": () => ({ a: "漢", "": "1" }),
      "symbol": () => ({ "": text("1"), [s]: text("2") }),
      "short": () => [[text("a")], [text("b"), text("c")]],
      "long": () => [[text("a"), text("b"), text("c")], [text("d"), text("e")]],
      "short, no list": () => [[], null],
      "object": () => [{}],
      "not callable": () => ({ [Symbol.iterator]: 1 }),
      "inner not callable": () => [{ [Symbol.iterator]: 1 }],
      "many": () => many(1),
      "many inside": () => [many(s)],
      "grows": () => { const all = [[{ toString: () => (all.push(["c", "d"]), "a") }, "b"]]; return all; },
    };
    for (const label in given) await row(C.name + " " + label, () => [...new C(given[label]())]);
  }
  await row("signals", () => AbortSignal.any(many(1)));
  await row("ports", () => new MessageEvent("a", { ports: many(1) }));
  await row("no port", () => new MessageEvent("a", { ports: [Object.create(MessagePort.prototype)] }));
  await row("usages", () => crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, many("x")));
  await row("operations", () => crypto.subtle.importKey("jwk", { kty: "oct", k: "AAAAAAAAAAAAAAAAAAAAAA", key_ops: many(s) }, "AES-GCM", true, []));
  await row("default", () => require("util").parseArgs({ args: [], options: { a: { type: "string", multiple: true, default: [true] } } }));
})();
