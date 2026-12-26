// Random listeners that show their events to the engine. Either tier may then look at an event or change it, also much later.
import { isDeepStrictEqual } from "node:util";
import { numbersFrom } from "./random.mjs";

const [targetKind, firstSeed = 0, count = 300] = process.argv.slice(2);
const inEngine = (...parts) => new Function(...parts.slice(0, -1), `/* bun:jsc */ ${parts.at(-1)}`);
const here = { get: (o, key) => o[key], set: (o, key, x) => (o[key] = x), call: (o, key, ...args) => o[key](...args) };
let made;
const there = () =>
  (made ??= {
    show: inEngine("x", "return x"),
    keep: inEngine("x", "return () => x"),
    get: inEngine("o", "key", "return o[key]"),
    set: inEngine("o", "key", "x", "return o[key] = x"),
    call: inEngine("o", "key", "...args", "return o[key](...args)"),
  });
class Heir extends EventTarget {
  mark = 1;
}
const newTarget = {
  target: () => new EventTarget(),
  heir: () => new Heir(),
  port: () => new MessageChannel().port1,
}[targetKind];
const FLAGS = ["eventPhase", "defaultPrevented", "cancelBubble", "returnValue", "isTrusted", "type"];
function scene(seed) {
  const below = numbersFrom(seed);
  const pick = list => list[below(list.length)];
  let [budget, listeners] = [10 + below(70), 0];
  // Some scenes never let the engine see a target.
  const rarity = pick([3, 10, 30, 1e6]);
  const [log, events, controllers] = [[], [], [new AbortController(), new AbortController()]];
  const targets = [newTarget(), newTarget(), ...controllers.map(controller => controller.signal)];
  const name = target => target && targets.indexOf(target);
  const [either, seldomThere] = [2, rarity].map(odds => () => (below(odds) ? here : there()));
  function add(target) {
    const id = listeners++;
    function listener(event) {
      log.push("{", id, name(this));
      events.push(below(4) ? () => event : there().keep(event));
      for (let n = below(6); n--;) step(below(5) ? event : undefined);
      log.push("}");
    }
    target.addEventListener("abort", listener, { capture: !below(3), once: !below(5), passive: !below(3) });
  }
  function use(kind, event) {
    if (kind < 3) return there().show(event) === event;
    if (kind < 4) return isDeepStrictEqual(event, new Event("abort"));
    if (kind < 9) return name(seldomThere().get(event, pick(["target", "srcElement", "currentTarget"])));
    if (kind < 11) return `[${seldomThere().call(event, "composedPath").map(name)}]`;
    if (kind < 14) return FLAGS.map(key => either().get(event, key));
    if (kind < 16) return (either().call(event, "preventDefault"), event.defaultPrevented);
    if (kind < 17) return either().call(event, pick(["stopPropagation", "stopImmediatePropagation"]));
    if (kind < 18) return below(2) ? either().set(event, "cancelBubble", true) : either().set(event, "returnValue", 0);
    if (kind < 19) return either().call(event, "initEvent", "abort", false, true);
    return !below(rarity) && either().call(pick(targets), "dispatchEvent", event);
  }
  function act(kind, target) {
    if (kind < 2) return add(target);
    if (kind < 3) return pick(controllers).abort(0);
    if (kind < 4) return !below(rarity) && name(there().show(target));
    const detail = below(rarity) ? 1 : target;
    const event = new (pick([Event, CustomEvent, MessageEvent]))("abort", { cancelable: !!below(4), detail });
    if (!below(rarity)) event.other = pick(targets);
    return (events.push(() => event), target.dispatchEvent(event));
  }
  function step(event = events.length ? pick(events)() : undefined) {
    if (budget-- < 0) return;
    const kind = event ? below(27) : 20 + below(7);
    try {
      log.push(`${kind}:${kind < 20 ? use(kind, event) : act(kind - 20, pick(targets))}`);
    } catch (error) {
      log.push(error.code ?? error.message);
    }
  }
  // After many events that it has not seen, the engine gets an event without its target.
  for (let n = 0, target = new EventTarget(), event = new Event("quiet"); n < 500; n++) target.dispatchEvent(event);
  for (let n = 3 + below(8); n--;) add(pick(targets));
  while (budget > 0) step();
  for (const event of events.map(get => get()))
    log.push([name(event.target), name(event.currentTarget), ...FLAGS.map(key => event[key])]);
  console.log(seed, log.join(" "));
}
for (let n = 0; n < count; n++) scene(+firstSeed + n);
