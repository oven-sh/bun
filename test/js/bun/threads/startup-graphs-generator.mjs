// Makes programs in which a dependency starts Threads before the entry's body has run. Each prints a line for each fault,
// "acted" once its Threads have done their part, and "end" at the end of the entry.
//
//   bun startup-graphs-generator.mjs <directory> <first seed> <programs> [pattern of names]
//
// runs them with that bun in each of `modes`, and keeps those that fail in <directory>.
//
// A program has one route and few extras, because each extra makes the compiler share more, which hides faults.
// The sleeps only steer the schedule: a program must pass however long they take.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";

// `act` is what the Thread does, and `head` what its module needs for that. A module does `wait` at its top level. The Thread ends
// that wait, so there the entry may rightly go on off the main thread.
const routes = {
  import: { loads: true, weight: 3, act: "await import(TARGET);" },
  require: { loads: true, weight: 2, act: "require(TARGET);" },
  computed: { loads: true, isUnseen: true, act: "await import([TARGET, HELPERS][zero[0]]);" },
  createRequire: {
    loads: true,
    isUnseen: true,
    head: `import { createRequire } from "node:module"; const load = createRequire(import.meta.url);`,
    act: "load(TARGET);",
  },
  defer: { loads: true, head: "import defer * as later from TARGET;", act: "later.value;" },
  callback: { loads: true, head: "const jobs = [() => import(TARGET)];", act: "await jobs[0]();" },
  reaction: {
    loads: true,
    head: "gate.promise.then(() => import(TARGET)).then(acted, threw);",
    act: "gate.resolve();",
    wait: "await gate.promise;",
  },
  resolve: { act: "gate.resolve();", wait: "await gate.promise;" },
  thenable: { act: "gate.resolve();", wait: "await { then(f) { gate.promise.then(f); } };" },
  reject: {
    head: "gate.promise.catch(() => {});",
    act: "gate.reject(1);",
    wait: "try { await gate.promise; } catch {}",
  },
  none: { act: "" },
};

const waits = [
  "await 0;",
  "await Bun.sleep(2);",
  "await Bun.sleep(40);",
  "await new Promise(resolve => setTimeout(resolve, 40));",
  "await new Promise(resolve => setImmediate(resolve));",
  "await new Thread(() => Bun.sleepSync(5)).asyncJoin();",
  "for await (const x of [1, Bun.sleep(30)]);",
];

const mutations = [
  "items.push({ i });",
  "items.push(i + 0.5); state.a = 's' + i;",
  "map.set(i, [i]); items.push(i);",
  "state = { a: () => i }; items.push(state);",
  "state['k' + (i % 20)] = i; items.push(`${i}`);",
];

function randomFrom(seed) {
  const random = limit => {
    seed = (seed + 0x6d2b79f5) | 0;
    let bits = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    bits = (bits + Math.imul(bits ^ (bits >>> 7), 61 | bits)) ^ bits;
    return ((bits ^ (bits >>> 14)) >>> 0) % limit;
  };
  return { random, oneIn: n => !random(n), pick: list => list[random(list.length)] };
}

function reach(module, stop) {
  const seen = new Set([module]);
  for (const each of seen) if (each !== stop) for (const next of each.dependencies) seen.add(next);
  return [...seen];
}
const reaches = (from, to) => reach(from).includes(to);
const isAsync = module => reach(module).some(each => each.wait);

// Gives nothing for a graph that would throw or deadlock by its own fault.
function tryGraph({ random, oneIn, pick }) {
  const routeName = pick(Object.keys(routes).flatMap(name => Array(routes[name].weight ?? 1).fill(name)));
  const route = routes[routeName];
  const [hasCycle, hasCommonJs, hasAwaits] = [oneIn(4), oneIn(2), !oneIn(4)];
  const modules = Array.from({ length: 4 + random(4) }, (_, id) => {
    const isCommonJs = hasCommonJs && oneIn(id ? 2 : 8);
    const wait = hasAwaits && !isCommonJs && oneIn(id ? 2 : 3) ? pick(waits) : "";
    return { id, isCommonJs, wait, file: (id ? "m" + id : "main") + (isCommonJs ? ".cjs" : ".mjs"), dependencies: [] };
  });
  const [entry, inner, outside] = [modules[0], modules.slice(1, -1), modules.at(-1)];
  const [starter, target] = [pick(inner), pick(modules)];

  const link = ({ dependencies }, to) =>
    dependencies.includes(to) || dependencies.splice(random(dependencies.length + 1), 0, to);
  for (const module of inner) {
    link(oneIn(2) ? entry : modules[random(module.id)], module);
    if (oneIn(3)) link(modules[random(module.id)], module);
  }
  if (hasCycle) {
    const module = pick(inner);
    link(module, modules[random(module.id)]);
  }
  if (!oneIn(4)) link(outside, pick([entry, ...inner]));
  if (oneIn(3)) link(outside, starter);
  if (!oneIn(3)) entry.dependencies.sort((a, b) => (b === starter) - (a === starter));

  const then = pick(["sleep", "sleep", "sleep", "race", "join", "asyncJoin"]);
  const joins = then === "join" || then === "asyncJoin";
  const when = joins ? "now" : pick(["now", "now", "now", "microtask", "timer", "nested"]);
  if (route.wait) {
    const waiter = pick([entry, ...inner]);
    if (joins || hasCycle || waiter.isCommonJs || (waiter !== starter && reaches(starter, waiter))) return;
    waiter.wait = route.wait;
  }
  if (then === "asyncJoin") starter.wait ||= pick(waits);
  if (starter.isCommonJs && (starter.wait || route.head?.startsWith("import"))) return;
  for (const module of modules.filter(each => each.isCommonJs)) {
    if (isAsync(module) || reach(module).some(each => !each.isCommonJs && reaches(each, module))) return;
  }
  if (joins && route.loads && (reaches(target, starter) || (then === "join" && isAsync(target)))) return;
  if (route === routes.defer && (target.isCommonJs || isAsync(target))) return;
  // That closes a cycle through a CommonJS file, whose importers run before its end without threads too.
  if (route === routes.defer && reach(target).some(each => each.isCommonJs && reaches(each, starter))) return;
  if (route.isUnseen && target === outside) return;

  let kind = "plain";
  if (target === entry) kind = "entry";
  else if (reaches(target, entry)) kind = "toEntry";
  else if (reach(target).some(each => each.wait && each !== outside)) kind = "await";
  else if (reaches(target, starter)) kind = "toStarter";
  const name = route.loads ? `${routeName}:${kind}` : routeName;
  return { name, route, modules, entry, inner, starter, target, then, joins, when, hasCommonJs };
}

export function generate(seed) {
  const dice = randomFrom(seed);
  const { oneIn, pick } = dice;
  let graph;
  while (!graph) graph = tryGraph(dice);
  const { name, route, modules, entry, inner, starter, target, then, joins, when } = graph;
  // CommonJS files run before an ES entry has begun. A Thread that starts under them and loads the entry can run it, without waiting for them.
  const loadsEntry = route.loads && !entry.isCommonJs && reaches(target, entry);
  const overtaken = loadsEntry
    ? inner.filter(each => each.isCommonJs && reaches(each, starter)).flatMap(each => reach(each))
    : [];
  // If it enters a cycle with the entry at another module, the entry is not the last of that cycle to run.
  if (overtaken.length) overtaken.push(...reach(target, entry));
  // Importers run where a top-level await ends, which is on the Thread if that began it.
  const sharesAwait = route.loads && inner.some(each => each.wait && reaches(target, each));
  const checksThread = !route.wait && !oneIn(3) && !overtaken.length && !sharesAwait;
  const sharesState = oneIn(2);
  // A CommonJS file that requires an ES module is loaded in another way than one that does not.
  const helpers = graph.hasCommonJs && oneIn(2) ? "helpers.cjs" : "helpers.mjs";
  const names = `{ begun, ended, ready, started, zero, pokes, gate, fail, threw, acted, poke${checksThread ? ", main" : ""} }`;
  const fill = text => text.replace("TARGET", `"./${target.file}"`).replace("HELPERS", `"./${helpers}"`);
  const lines = (...all) => all.filter(Boolean).join("\n") + "\n";

  const delay = oneIn(route.wait ? 2 : 4) ? `Bun.sleepSync(${pick([3, 8])}); ` : "";
  const threads = !joins && oneIn(4) ? 3 : 1;
  const signal = "Atomics.store(started, 0, 1); Atomics.notify(started, 0);";
  const body = `${signal} ${delay}try { ${fill(route.act)} } catch (e) { threw(e); } acted();${sharesState ? " poke();" : ""}`;
  let start = `new Thread(${route.act.startsWith("await") ? "async " : ""}() => { ${body} })`;
  if (when === "nested") start = `new Thread(() => { ${start}; })`;
  if (threads > 1) start = `for (let i = 0; i < ${threads}; i++) ${start}`;
  start = {
    sleep: `${start}; Atomics.wait(started, 0, 0); Bun.sleepSync(${pick([2, 30, 30])});`,
    race: `${start};`,
    join: `${start}.join();`,
    asyncJoin: `await ${start}.asyncJoin();`,
  }[then];
  if (when === "microtask") start = `Promise.resolve().then(() => { ${start} });`;
  if (when === "timer") start = `setTimeout(() => { ${start} }, 0);`;
  const startsFirst = route.wait || !oneIn(3);

  let refusal;
  if (route === routes.defer && reaches(target, starter)) refusal = "Unable to synchronously evaluate deferred module";
  if ((route === routes.require || route === routes.createRequire) && isAsync(target))
    refusal = "require() async module";
  const files = {
    [helpers]: lines(
      ...["begun", "ended", "ready"].map(name => `const ${name} = new Int32Array(${modules.length});`),
      ...["started", "acts", "zero"].map(name => `const ${name} = new Int32Array(new SharedArrayBuffer(4));`),
      "const pokes = [], gate = Promise.withResolvers();",
      checksThread && "const main = Thread.current;",
      `function fail(why) { console.log("FAILURE: " + why); }`,
      `function threw(e) { ${refusal ? `if (!e.message.startsWith("${refusal}")) ` : ""}fail("threw " + e.message); }`,
      `function acted() { if (Atomics.add(acts, 0, 1) + 1 === ${threads + (route === routes.reaction)}) console.log("acted"); }`,
      "function poke() { for (let i = 0; i < 12; i++) { for (let m = 0; m < ready.length; m++) if (Atomics.load(ready, m)) pokes[m](); Bun.sleepSync(1); } }",
      oneIn(3) &&
        "let turns = 0, junk; (function busy() { for (let i = 0; i < 3000; i++) junk = [{ i }, junk?.length]; if (++turns < 25) setTimeout(busy, 1); })();",
      helpers.endsWith(".cjs") ? `module.exports = ${names};` : `export ${names};`,
    ),
  };
  for (const module of modules) {
    const { id, isCommonJs, wait } = module;
    const isShared = sharesState && oneIn(2);
    const onMain = module === entry && checksThread && `if (Thread.current !== main) fail("entry off main");`;
    // A Thread does not wait for the module that started it.
    const earlier =
      module === entry
        ? inner.filter(to => !overtaken.includes(to))
        : module.dependencies.filter(to => !reaches(to, module) && !reaches(to, starter));
    const load = to =>
      isCommonJs
        ? `require("./${to.file}");`
        : `${!to.isCommonJs && oneIn(4) ? "export * from" : "import"} "./${to.file}";`;
    files[module.file] = lines(
      isCommonJs ? `const ${names} = require("./${helpers}");` : `import ${names} from "./${helpers}";`,
      ...module.dependencies.map(load),
      module === starter && route.head && fill(route.head),
      onMain,
      `if (Atomics.add(begun, ${id}, 1)) fail("ran twice");`,
      ...earlier.map(to => `if (!Atomics.load(ended, ${to.id})) fail("${module.file} before the end of ${to.file}");`),
      "let count = 0, items = [], state = { a: 0 }; const map = new Map();",
      `function work() { for (let i = 0; i < 300; i++) { count++; ${pick(mutations)} } }`,
      isShared && `pokes[${id}] = work; Atomics.store(ready, ${id}, 1);`,
      "work();",
      module === starter && startsFirst && start,
      wait || (oneIn(4) && "Bun.sleepSync(6);"),
      wait && onMain,
      module === starter && !startsFirst && start,
      "work();",
      `if (${isShared ? "items.length < 600" : "count !== 600 || items.length !== 600"}) fail("wrong state");`,
      isCommonJs ? "exports.value = count;" : (module !== entry || oneIn(2)) && "export let value = count;",
      `Atomics.store(ended, ${id}, 1);`,
      module === entry && `console.log("end");`,
    );
  }
  return { name, files, entry: entry.file };
}

// What a package loads is shared, so the entry point goes into an app of its own. From a file of the app, a Thread would load copies.
export function asPackage({ files, entry }) {
  const moved = { "app/package.json": `{ "name": "app" }` };
  if (/=>.*\b(import|require)\(/.test(files[entry])) {
    const launcher = entry.endsWith(".cjs") ? `require("../${entry}");` : `import "../${entry}";`;
    Object.assign(moved, files, { [`app/${entry}`]: launcher });
  } else {
    for (const [file, text] of Object.entries(files)) {
      const linked = text.replaceAll(`"./${entry}"`, `"./app/${entry}"`);
      if (file === entry) moved[`app/${entry}`] = linked.replaceAll(`"./`, `"../`);
      else moved[file] = linked;
    }
  }
  return { files: moved, entry: `app/${entry}` };
}

export const modes = { source: null, compiled: [], checked: ["--aot-testing=CheckSharingAtRunTime"] };
export const passed = { stdout: "acted\nend", stderr: "", exitCode: 0, signalCode: null };

// Gives the first outcome that is not `passed`, if there is one.
export async function run({ bun, env, cwd, entry, mode, times }) {
  async function spawn(timeout, ...cmd) {
    await using proc = Bun.spawn({ cmd, cwd, env, timeout, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split("\n").sort().join("\n"), stderr, exitCode, signalCode: proc.signalCode };
  }
  const executable = join(cwd, "program.exe");
  if (modes[mode]) {
    const build = await spawn(undefined, bun, "compile", ...modes[mode], entry, "--outfile", executable);
    if (build.exitCode !== 0) return build;
  }
  let outcome;
  do outcome = await spawn(60_000, ...(modes[mode] ? [executable] : [bun, "--useJSThreads", entry]));
  while (--times > 0 && Bun.deepEquals(outcome, passed));
  return outcome;
}

if (import.meta.main) {
  const [directory, firstSeed, programs, pattern = ""] = process.argv.slice(2);
  if (!/^\d+ \d+$/.test(`${firstSeed} ${programs}`)) throw new Error("Expected <directory> <first seed> <programs>");
  const env = { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0" };
  if (Bun.version.includes("debug")) env.BUN_DEBUG_QUIET_LOGS = "1";
  const seeds = [];
  for (let seed = Number(firstSeed); seeds.length < Number(programs); seed++) {
    if (generate(seed).name.match(pattern)) seeds.push(seed);
    else if (!seeds.length && seed > Number(firstSeed) + 1e5) throw new Error(`No name matches ${pattern}`);
  }
  mkdirSync(directory, { recursive: true });
  const queue = seeds.values();
  const failed = new Set();
  async function work() {
    for (const seed of queue) {
      const { name, ...program } = generate(seed);
      const { files, entry } = asPackage(program);
      const cwd = mkdtempSync(resolve(directory, `${seed}-`));
      mkdirSync(join(cwd, "app"));
      for (const file in files) writeFileSync(join(cwd, file), files[file]);
      for (const mode in modes) {
        const outcome = await run({ bun: process.execPath, env, cwd, entry, mode, times: 4 });
        if (Bun.deepEquals(outcome, passed)) continue;
        failed.add(seed);
        const why = /(sharing check failed|FAILURE|panic|error).*/i.exec(outcome.stderr + outcome.stdout)?.[0];
        console.log(seed, name, mode, why ?? JSON.stringify(outcome));
      }
      await rm(failed.has(seed) ? join(cwd, "program.exe") : cwd, { recursive: true, force: true }).catch(console.warn);
    }
  }
  // Each build writes a copy of this bun.
  const workers = Math.ceil(Math.min(availableParallelism() / 2, 1.5e9 / Bun.file(process.execPath).size));
  await Promise.all(Array.from({ length: workers }, work));
  console.log(`${failed.size} of ${seeds.length} programs failed`);
  process.exitCode = failed.size ? 1 : 0;
}
