// Random listeners on targets and signals, which add, remove, dispatch, abort, and show things to the engine.
import { getEventListeners } from "node:events";
import { numbersFrom } from "./random.mjs";

const [targetKind, crossing] = process.argv.slice(2);
const show = crossing && new Function("x", "/* bun:jsc */ return x");
const call =
  crossing === "calls"
    ? new Function("o", "key", "...args", "/* bun:jsc */ return o[key](...args)")
    : (o, key, ...args) => o[key](...args);
const newTarget = {
  target: () => new EventTarget(),
  port: () => new MessageChannel().port1,
  channel: () => new BroadcastChannel("").unref(),
}[targetKind];
function scene(first, seed) {
  const below = numbersFrom(seed);
  const pick = list => list[below(list.length)];
  let [budget, depth, count] = [4 + below(24), 0, 0];
  const [log, controllers, added, events] = [[], [new AbortController(), new AbortController()], [], []];
  const signals = controllers.map(controller => controller.signal);
  const targets = [first, ...signals];
  const name = target => target && targets.indexOf(target);
  const invoke = (o, key, ...args) => (below(6) ? o[key](...args) : (log.push("!"), call(o, key, ...args)));
  function listener() {
    function f(event) {
      log.push("{", [f.id, name(this), name(event.target), event.eventPhase, event.isTrusted]);
      log.push(signals.map(signal => +signal.aborted).join(""));
      depth++;
      for (let n = below(4); n--;) step(event);
      (depth--, log.push("}"));
    }
    return Object.assign(f, { id: count++ });
  }
  const typeOf = target => (target === first ? "messageerror" : "abort");
  function act(kind, target, event) {
    const type = typeOf(target);
    if (kind < 8) {
      const signal = below(5) ? undefined : pick(signals);
      const [capture, once, passive] = [!below(3), !below(3), !below(6)];
      const f = added.length && !below(5) ? pick(added).f : listener();
      log.push(`add(${[name(target), f.id, capture, once, name(signal)]})`);
      invoke(target, "addEventListener", type, f, { capture, once, passive, signal });
      added.push({ target, f, capture });
    } else if (kind < 10 && added.length) {
      const { target, f, capture } = pick(added);
      log.push(`remove(${[name(target), f.id]})`);
      invoke(target, "removeEventListener", typeOf(target), f, capture);
    } else if (kind < 13) {
      const sent = events.length && !below(5) ? pick(events) : new Event(type, { cancelable: true });
      (events.push(sent), log.push(`dispatch(${[name(target), events.indexOf(sent)]})`));
      log.push(invoke(target, "dispatchEvent", sent), name(sent.target));
    } else if (kind < 15) {
      const n = below(2);
      (log.push(`abort(${n + 1})`), invoke(controllers[n], "abort", `reason${budget}`));
    } else if (kind < 17 && signals.length < 3) {
      const sources = Array.from({ length: 1 + below(2) }, () => pick(signals));
      const signal = invoke(AbortSignal, "any", sources);
      (signals.push(signal), targets.push(signal), log.push(`any(${sources.map(name)})`));
    } else if (kind < 18 && `on${type}` in target) {
      target[`on${type}`] = below(3) ? listener() : null;
      log.push(`on(${[name(target), target[`on${type}`]?.id]})`);
    } else if (kind < 19) log.push(`[${getEventListeners(target, type).map(f => f.id)}]`);
    else if (kind < 21 && event) {
      const key = pick(["stopPropagation", "stopImmediatePropagation", "preventDefault"]);
      (log.push(key), invoke(event, key), log.push(event.cancelBubble, event.defaultPrevented));
    } else if (crossing === (depth ? "inside" : "outside")) {
      const shown = event && !below(3) ? event : target;
      (log.push(`show(${name(shown)})`), show(shown));
    }
  }
  function step(event) {
    try {
      if (budget-- > 0) act(below(24), event && below(2) ? event.currentTarget : pick(targets), event);
    } catch (error) {
      log.push(error.code ?? error.name);
    }
  }
  while (budget > 0) step();
  budget = 4;
  controllers.forEach((controller, n) => controller.abort(`last${n}`));
  console.log(seed, log.join(" "), signals.map(signal => signal.reason).join());
  first.close?.();
}
// Once the engine has started, a channel is its own from the start.
Array.from({ length: 1500 }, newTarget).forEach(scene);
