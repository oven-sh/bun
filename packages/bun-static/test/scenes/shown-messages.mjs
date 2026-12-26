// Random listeners of a port that show their events to the engine, which may ask for the port at any time, also while it closes.
import { AsyncLocalStorage } from "node:async_hooks";
import { numbersFrom } from "./random.mjs";

const [context, firstSeed, count] = process.argv.slice(2);
let made;
const there = () =>
  (made ??= {
    show: new Function("x", "/* bun:jsc */ return x"),
    get: new Function("o", "key", "/* bun:jsc */ return o[key]"),
    call: new Function("o", "key", "/* bun:jsc */ return o[key]()"),
  });
const here = { get: (o, key) => o[key], call: (o, key) => o[key]() };
const storage = new AsyncLocalStorage();
const within = (store, f) => (context === "storage" ? storage.run(store, f) : f());
async function settle() {
  for (let n = 0; n < 4; n++) await new Promise(setImmediate);
}
async function scene(seed) {
  const below = numbersFrom(seed);
  const pick = list => list[below(list.length)];
  let [budget, listeners, messages] = [10 + below(40), 0, 0];
  const [log, events, rarity] = [[], [], pick([2, 5, 20, 1e6])];
  const { port1, port2 } = within("made", () => new MessageChannel());
  const name = port => port && [port1, port2].indexOf(port);
  const seldomThere = () => (below(rarity) ? here : there());
  function add(type) {
    const id = listeners++;
    function listener(event) {
      (log.push("{", type, id, name(this), event.data, storage.getStore()), events.push(event));
      for (let n = below(5); n--;) step(event);
      if (!below(4)) queueMicrotask(() => log.push("job"));
      log.push("}");
    }
    if (type === "message" && !below(4)) port1.onmessage = listener;
    else port1.addEventListener(type, listener, { capture: !below(3), once: !below(6), passive: !below(3) });
  }
  function act(kind, event) {
    if (kind < 3) return there().show(event) === event;
    if (kind < 7) return name(seldomThere().get(event, pick(["target", "currentTarget", "srcElement"])));
    if (kind < 8) return seldomThere().call(event, "composedPath").map(name);
    if (kind < 9) return [event.eventPhase, event.isTrusted, event.cancelBubble, event.data];
    if (kind < 10) return below(3) || there().call(event, "stopImmediatePropagation");
    if (kind < 11) return event.target.hasRef();
    if (kind < 12) return below(rarity) || name(there().show(pick([port1, port2])));
    if (kind < 18) return port2.postMessage(messages++);
    if (kind < 19) return add(pick(["message", "message", "close"]));
    return below(4) || pick([port1, port2]).close();
  }
  function step(event = events.length ? pick(events) : undefined) {
    if (budget-- < 0) return;
    const kind = event ? below(20) : 12 + below(8);
    log.push(`${kind}:${within(`step${budget}`, () => act(kind, event))}`);
  }
  // After many events that it has not seen, the engine gets an event without its target.
  for (let n = 0, target = new EventTarget(), event = new Event("quiet"); n < 500; n++) target.dispatchEvent(event);
  (add("message"), add("close"));
  while (budget > 0) if ((step(), !below(3))) await settle();
  for (let length = -1; length !== log.length; await settle()) length = log.length;
  port1.close();
  await settle();
  console.log(seed, log.join(" "));
}
for (let n = 0; n < count; n++) await scene(+firstSeed + n);
process.exit();
