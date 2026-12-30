// Each case hands a target to "pass", which may throw while that moves to the engine. Its function tells what is heard afterwards.

function listen(target, type, heard) {
  const all = [1, 2, 3].map(n => () => heard.push(n));
  // This one takes more stack to cross than anything before it.
  all[1] = Object.assign(new Date(), { handleEvent: all[1] });
  for (const f of all) target.addEventListener(type, f);
  target.addEventListener(type, { handleEvent: () => heard.push("once") }, { once: true });
  target.addEventListener(type, () => heard.push("capture"), true);
  return all;
}
const fire = target => (target.dispatchEvent(new Event("a")), target.dispatchEvent(new Event("a")));
class Own extends EventTarget {
  constructor(heard) {
    super();
    this.heard = heard;
  }
  handleEvent() {
    this.heard.push("own");
  }
}

export const casesFor = engine => ({
  target(pass, heard) {
    const target = new EventTarget();
    (listen(target, "a", heard), pass(target));
    return () => fire(target);
  },
  dispatchedByEngine(pass, heard) {
    const target = new Own(heard);
    (listen(target, "a", heard), target.addEventListener("a", target), pass(target));
    return () => engine.fire(target);
  },
  changed(pass, heard) {
    const target = new EventTarget();
    const [first, second, third] = listen(target, "a", heard);
    pass(target);
    return () => {
      for (const f of [third, first]) target.removeEventListener("a", f);
      for (const f of [first, second]) target.addEventListener("a", f);
      fire(target);
    };
  },
  removedBySignal(pass, heard) {
    const [target, controller] = [new EventTarget(), new AbortController()];
    for (const n of [4, 5]) target.addEventListener("a", () => heard.push(n), { signal: controller.signal });
    (listen(target, "a", heard), listen(controller.signal, "abort", heard), pass(target));
    return () => (controller.abort(1), fire(target));
  },
  dispatching(pass, heard) {
    const target = new EventTarget();
    target.addEventListener("a", () => pass(target), { once: true });
    (listen(target, "a", heard), target.dispatchEvent(new Event("a")));
    return () => fire(target);
  },
  signal(pass, heard) {
    const [target, controller] = [new EventTarget(), new AbortController()];
    target.addEventListener("a", () => heard.push("removed"), { signal: controller.signal });
    (listen(controller.signal, "abort", heard), pass(controller.signal));
    return () => (controller.abort(1), fire(target));
  },
  controller(pass, heard) {
    const controller = new AbortController();
    (listen(controller.signal, "abort", heard), pass(controller));
    return () => engine.abort(controller);
  },
  aborted(pass, heard) {
    const signal = AbortSignal.abort("why");
    (listen(signal, "abort", heard), pass(signal));
    return () => heard.push(signal.aborted, signal.reason);
  },
  aborting(pass, heard) {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", () => pass(controller.signal));
    (listen(controller.signal, "abort", heard), controller.abort("why"));
    return () => heard.push(controller.signal.reason);
  },
  // The second gets the engine's object of the first before that is complete.
  cycle(pass, heard) {
    const [first, second] = [new AbortController(), new AbortController()];
    first.signal.controller = first;
    first.signal.addEventListener("abort", () => heard.push("first"), { signal: second.signal });
    second.signal.addEventListener("abort", () => heard.push("removed"), { signal: first.signal });
    (listen(first.signal, "abort", heard), listen(second.signal, "abort", heard), pass(first.signal));
    return () => (engine.abort(first), second.abort(1));
  },
});

export const casesOfSystemFor = engine => ({
  handler(pass, heard) {
    const controller = new AbortController();
    controller.signal.onabort = () => heard.push("handler");
    (listen(controller.signal, "abort", heard), pass(controller.signal));
    return () => controller.abort();
  },
  source(pass, heard) {
    const controller = new AbortController();
    AbortSignal.any([controller.signal]).onabort = () => heard.push("dependent");
    (listen(controller.signal, "abort", heard), pass(controller.signal));
    return () => controller.abort();
  },
  // Nothing uses it again before the engine aborts it.
  dependent(pass, heard) {
    const [target, first, second] = [new EventTarget(), new AbortController(), new AbortController()];
    const signal = AbortSignal.any([first.signal, second.signal]);
    target.addEventListener("a", () => heard.push("removed"), { signal });
    const [abortFirst, abortSecond] = [engine.aborterOf(first), engine.aborterOf(second)];
    (listen(signal, "abort", heard), pass(signal));
    return () => (abortSecond(), fire(target), abortFirst());
  },
  timeout(pass, heard) {
    const [signal, { promise, resolve }] = [AbortSignal.timeout(1), Promise.withResolvers()];
    (listen(signal, "abort", heard), signal.addEventListener("abort", resolve), pass(signal));
    return () => promise;
  },
  pipe(pass, heard) {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal]);
    const piped = new ReadableStream().pipeTo(new WritableStream(), { signal }).catch(reason => heard.push(reason));
    pass(signal);
    return () => (controller.abort("why"), piped);
  },
});
