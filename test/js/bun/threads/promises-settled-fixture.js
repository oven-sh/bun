// <program> <case>: what a thread may do at once with a promise that another thread has settled while other results wait for it.
import vm from "node:vm";

const withResolvers = count => Array.from({ length: count }, () => Promise.withResolvers());

// Another thread settles them in this order, and has ended when this returns.
function settle(...all) {
  new Thread(() => all.forEach(({ resolve }) => resolve("settled"))).join();
}

// Has `count` promises settled, and a reaction to another one waiting for this thread's event loop.
function settledBehindAnother(count) {
  const [waiting, ...settled] = withResolvers(1 + count);
  waiting.promise.then(() => {});
  settle(waiting, ...settled);
  return settled.map(({ promise }) => promise);
}

const cases = {
  async "a loop that races its work with a stop"() {
    const [stop] = settledBehindAnother(1);
    const work = async () => "worked";
    for (let round = 0; round < 1000; round++) if ((await Promise.race([stop, work()])) === "settled") return "stopped";
    return "still works";
  },

  async "a rejection is handled after threads were joined"() {
    const failed = Promise.reject(new Error("it has a handler"));
    for (let i = 0; i < 5; i++) {
      const [progress] = withResolvers(1);
      progress.promise.then(() => {});
      await new Thread(async () => progress.resolve()).join();
    }
    return failed.catch(error => error.message);
  },

  async "a joined thread awaits what follows from a settled promise"() {
    const [progress] = withResolvers(1);
    progress.promise.then(() => {});
    const text = new Thread(async () => {
      progress.resolve();
      return "21";
    }).join();
    const number = text.then(Number);
    await null;
    return new Thread(async () => (await number) * 2).join();
  },

  "a handler of HTMLRewriter awaits a settled promise"() {
    const [settled] = settledBehindAnother(1);
    const element = async element => void element.setInnerContent(await settled);
    return new HTMLRewriter().on("a", { element }).transform("<a></a>");
  },

  "a node:vm context runs all reactions when it has evaluated"() {
    const log = [];
    const context = vm.createContext({ log }, { microtaskMode: "afterEvaluate" });
    const result = vm.runInContext("const result = Promise.withResolvers(); result", context);
    vm.runInContext("result.promise.then(() => log.push('early'))", context);
    settle(result);
    vm.runInContext("result.promise.then(() => log.push('late'))", context);
    return log;
  },

  // Each answer leads to the next question, and this thread also looks at what is always the newest promise.
  async "the event loop turns while answers and newer promises arrive"() {
    const channel = { question: null, newest: null };
    const server = new Thread(() => {
      for (;;) {
        Atomics.wait(channel, "question", null);
        const question = Atomics.exchange(channel, "question", null);
        if (question === "end") return;
        if (!question) continue;
        question.resolve();
        Atomics.store(channel, "newest", Promise.resolve());
        Atomics.notify(channel, "newest");
      }
    });
    const ask = question => {
      Atomics.store(channel, "question", question);
      Atomics.notify(channel, "question");
    };
    const { promise: ends, resolve: end } = Promise.withResolvers();
    let hasTurned = false;
    setImmediate(() => (hasTurned = true));
    const next = round => {
      if (hasTurned || round === 1000) return end(hasTurned);
      const [question] = withResolvers(1);
      question.promise.then(() => next(round + 1));
      ask(question);
      let newest;
      while (!(newest = Atomics.exchange(channel, "newest", null))) Atomics.wait(channel, "newest", null);
      newest.then(() => {});
    };
    next(0);
    const result = await ends;
    ask("end");
    server.join();
    return result ? "turned" : "never turned";
  },

  // The handler is added before the thread that has rejected the promise ends its turn.
  async "a rejection is handled while its sender still runs"() {
    // While the program starts, rejections are judged later.
    await new Promise(setImmediate);
    const [rejected, seen, last, waiting] = withResolvers(4);
    const state = { isSettled: false, hasTurned: false };
    const derived = rejected.promise.then(() => {});
    waiting.promise.then(() => {});
    new Thread(() => {
      rejected.reject(new Error("it has a handler"));
      seen.resolve();
      waiting.resolve();
      Atomics.store(state, "isSettled", true);
      while (!Atomics.load(state, "hasTurned"));
      last.resolve();
    });
    while (!Atomics.load(state, "isSettled"));
    await seen.promise;
    setImmediate(() => setImmediate(() => Atomics.store(state, "hasTurned", true)));
    await last.promise;
    return derived.catch(error => error.message);
  },
};

console.log(JSON.stringify(await cases[process.argv[2]]()));
