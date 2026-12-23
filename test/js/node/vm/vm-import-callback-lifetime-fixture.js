// Scenarios for vm-script-fetcher-leak.test.ts; prints one JSON line. Also runs on
// node --expose-gc --experimental-vm-modules --no-compilation-cache.
const vm = require("node:vm");
const { setImmediate: tick } = require("node:timers/promises");

const gc = globalThis.Bun ? () => Bun.gc(true) : globalThis.gc;

async function collect(done) {
  for (let i = 0; i < 50 && !done(); i++) {
    gc();
    await tick();
  }
}

// Collects until a closure nothing references is gone.
async function collectGarbage() {
  const control = new WeakRef(() => {});
  await collect(() => control.deref() === undefined);
}

// A registry that is collected itself calls nothing back, and a local that nothing reads again is no reference
// across an await. So a registry that is only registered with is kept here.
const registries = [];

// A word on the stack that looks like an address keeps what lies there, and any cell of a context keeps all of it.
// A snapshot has no such word. It has all else that can hold a context: a path from a root, or a weak owner, a WeakMap
// or a listener that kept the first of the cells that lead to it. The ids are in the order of marking, and these have
// their turn when all that the roots and the stack reach is marked.
class Sandbox {}
function holderOfSandbox() {
  const { nodes, nodeClassNames, edges, roots, labels } = require("bun:jsc").generateHeapSnapshotForDebugging();
  const classOf = new Map();
  for (let i = 0; i < nodes.length; i += 7) classOf.set(nodes[i], nodeClassNames[nodes[i + 2]]);
  const reasonOf = new Map();
  for (let i = 0; i < roots.length; i += 3) reasonOf.set(roots[i], labels[roots[i + 1]]);
  const follow = (ids, from, to) => {
    const next = new Map();
    for (let i = 0; i < edges.length; i += 4) if (edges[i]) next.getOrInsert(edges[i + from], []).push(edges[i + to]);
    const found = new Set(ids);
    for (const id of found) for (const it of next.get(id) ?? []) found.add(it);
    return found;
  };
  const sandboxes = classOf.keys().filter(id => classOf.get(id) === "Sandbox");
  const strongRoots = reasonOf.keys().filter(id => /^(Strong|Protected)/.test(reasonOf.get(id)));
  const first = Math.min(...follow(sandboxes, 1, 0));
  if (reasonOf.has(first) && first > Math.max(...follow(strongRoots, 0, 1)))
    return `root(${reasonOf.get(first)}) ${classOf.get(first)}`;
  const { Heap } = require("harness");
  return new Heap({ followers: false }).pathsTo("Sandbox")[0];
}

const N = 20;
async function countAlive(build) {
  let finalized = 0;
  const registry = new FinalizationRegistry(() => finalized++);
  registries.push(registry);
  for (let i = 0; i < N; i++) registry.register(await build(vm.createContext(new Sandbox())), undefined);
  // The most recently used context stays alive until another one is used.
  vm.runInContext("1", vm.createContext({}));
  await collect(() => finalized === N);
  return N - finalized === 1 && globalThis.Bun ? (holderOfSandbox() ?? 0) : N - finalized;
}

function kindOf(referrer) {
  if (referrer instanceof vm.Script) return "Script";
  if (referrer instanceof vm.SourceTextModule) return "SourceTextModule";
  return typeof referrer;
}

// A hook and the import() outcome it leads to.
function makeHook(result = "hooked") {
  const seen = { referrer: undefined };
  const hook = (specifier, referrer) => {
    seen.referrer = kindOf(referrer);
    throw new Error(result);
  };
  return { hook, seen };
}
async function outcome(seen, fn) {
  try {
    await fn();
    return { result: "resolved" };
  } catch (e) {
    return { result: e?.code ?? e?.message, referrer: seen?.referrer };
  }
}

async function evaluated(module) {
  await module.link(() => {
    throw new Error("no dependencies");
  });
  await module.evaluate();
  return module;
}

const inContextHook = c => vm.runInContext("() => { throw new Error('no import'); }", c);

const scenarios = {
  // The callback reaches its context, and code compiled with it is left on that context.
  "leak-script": async () => ({
    alive: await countAlive(c => {
      vm.runInContext("globalThis.f = () => 1", c, { importModuleDynamically: inContextHook(c) });
      return c;
    }),
  }),
  "leak-compileFunction": async () => ({
    alive: await countAlive(c => {
      c.f = vm.compileFunction("return 1", [], { parsingContext: c, importModuleDynamically: inContextHook(c) });
      return c;
    }),
  }),
  "leak-module": async () => ({
    alive: await countAlive(async c => {
      await evaluated(
        new vm.SourceTextModule("globalThis.f = () => 1", { context: c, importModuleDynamically: inContextHook(c) }),
      );
      return c;
    }),
  }),

  // Code built by the host's Function constructor outlives the Script and the context it came from.
  async "alive-hostFunction"() {
    const { hook, seen } = makeHook();
    let contextCollected = false;
    const registry = new FinalizationRegistry(() => (contextCollected = true));
    const f = (hook => {
      const c = vm.createContext({ hostFunction: Function });
      registry.register(c, undefined);
      return new vm.Script('hostFunction("return import(\\"x\\")")', { importModuleDynamically: hook }).runInContext(c);
    })(hook);
    vm.runInContext("1", vm.createContext({}));
    await collect(() => contextCollected);
    await collectGarbage();
    return { contextCollected, ...(await outcome(seen, f)) };
  },
  async "alive-compiledBeforeRun"() {
    const c = vm.createContext({});
    const { script, seen } = (() => {
      const { hook, seen } = makeHook();
      return { script: new vm.Script("globalThis.f = () => import('x')", { importModuleDynamically: hook }), seen };
    })();
    await collectGarbage();
    script.runInContext(c);
    return outcome(seen, () => vm.runInContext("f()", c));
  },
  // Only the executables root these fetchers: the Script wrapper is discarded at once.
  async "alive-runInContext"() {
    const c = vm.createContext({});
    const seen = (() => {
      const { hook, seen } = makeHook();
      vm.runInContext("globalThis.f = () => import('x')", c, { importModuleDynamically: hook });
      return seen;
    })();
    await collectGarbage();
    return outcome(seen, () => vm.runInContext("f()", c));
  },
  async "alive-compileFunction"() {
    const c = vm.createContext({});
    const seen = (() => {
      const { hook, seen } = makeHook();
      c.fn = vm.compileFunction("return import('x')", [], { parsingContext: c, importModuleDynamically: hook });
      return seen;
    })();
    await collectGarbage();
    return outcome(seen, () => vm.runInContext("fn()", c));
  },

  async "alive-module"() {
    const { f, seen } = await (async () => {
      const { hook, seen } = makeHook();
      const m = await evaluated(
        new vm.SourceTextModule("export const f = () => import('x')", { importModuleDynamically: hook }),
      );
      return { f: m.namespace.f, seen };
    })();
    await collectGarbage();
    return outcome(seen, f);
  },
  // Two modules with the same identifier and source text: each function's code roots its own module's fetcher.
  async "alive-sameSourceModules"() {
    const load = async name => {
      const { hook, seen } = makeHook("hooked by " + name);
      const m = await evaluated(
        new vm.SourceTextModule("export const f = () => import('x')", {
          identifier: "same.mjs",
          importModuleDynamically: hook,
        }),
      );
      return { f: m.namespace.f, seen };
    };
    const first = await load("first");
    const second = await load("second");
    await collectGarbage();
    return { first: await outcome(first.seen, first.f), second: await outcome(second.seen, second.f) };
  },

  // One closure per Script run in a long-lived context, as a REPL does.
  async "freed-perScriptClosures"() {
    const c = vm.createContext({});
    let finalized = 0;
    const registry = new FinalizationRegistry(() => finalized++);
    function evaluate(i) {
      const hook = () => i;
      registry.register(hook, undefined);
      new vm.Script("1 + " + i, { importModuleDynamically: hook }).runInContext(c);
    }
    for (let i = 0; i < N; i++) evaluate(i);
    await collect(() => finalized === N);
    return { alive: N - finalized };
  },

  async "stringFilename"() {
    const c = vm.createContext({});
    new vm.Script("globalThis.f = () => import('x')", "file.js").runInContext(c);
    return outcome(undefined, () => vm.runInContext("f()", c));
  },
};

scenarios[process.argv[2]]().then(result => console.log(JSON.stringify(result)));
