// Writes a program in which the main thread and three Threads import and require random graphs of modules at once.
//
//   bun module-graphs-generator.mjs <directory> <first seed> <graphs> [feature...]
//   bun --useJSThreads <directory>/main.mjs <seed of the requests> [solo] [trace]
//
// The program prints a line for each fault, and then "end". `solo` starts no Thread, and `trace` adds who did what before a fault.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const features = [
  "commonjs", // CommonJS and JSON files among the ES modules.
  "require", // The threads require() as well as import().
  "awaits", // Top-level await.
  "cycles", // Cycles of ES modules, and cycles of CommonJS files.
  "throws", // Bodies that throw.
  "untaken", // CommonJS files with a require(), of any module, that never runs. The compiler takes it for a cycle.
  "dynamic", // Bodies that call import(), for any module, and do not await it. With "commonjs", this has faults without threads too.
  "packages", // The lower modules are in node_modules/package, for `bun compile --external "package/*"`.
  "startup", // The entry point imports a part of the graph, after a file that starts the Threads. For compiled programs.
  "hoisted", // ES modules call the hoisted functions of what they import, which in a cycle has not run or may have failed.
  "backthrows", // CommonJS files that require() an ES module that imports them, and then throw. What loads then depends on
  // the order, so exports and missing errors are not checked.
  "retries", // After a failure, the thread asks for the module again, and for one above it.
  "late", // Nothing is loaded before the Threads start. For a graph that has faults with `solo`.
];

const size = 24;

function randomFrom(seed) {
  return limit => {
    seed = (seed + 0x9e3779b9) | 0;
    let bits = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
    bits = Math.imul(bits ^ (bits >>> 15), 0x735a2d97);
    return ((bits ^ (bits >>> 15)) >>> 0) % limit;
  };
}

function makeGraph(seed, has) {
  const random = randomFrom(seed);
  const pick = list => list[random(list.length)];
  const kinds = has("commonjs") ? ["mjs", "mjs", "mjs", "cjs", "cjs", "cjs", "json"] : ["mjs"];
  const modules = Array.from({ length: size }, (_, id) => {
    const kind = pick(kinds);
    return {
      id,
      kind,
      name: `m${id}.${kind}`,
      imports: [],
      isInPackage: has("packages") && id >= 14,
      awaits: has("awaits") && kind === "mjs" && !random(4),
      throws: has("throws") && kind !== "json" && !random(12),
    };
  });
  // Nothing else imports such a file, so that a later load gets past it.
  const owners = has("backthrows") ? modules.filter(({ id }) => id % 2 === 0 && !random(id >= 18 ? 1 : 10)) : [];
  for (const owner of owners) {
    const file = modules[owner.id + 1];
    Object.assign(owner, { kind: "mjs", name: `m${owner.id}.mjs`, imports: [file], awaits: false });
    Object.assign(file, { kind: "cjs", name: `m${file.id}.cjs`, owner, awaits: false });
  }
  const reach = start => {
    const seen = new Set([start]);
    for (const each of seen) for (const next of each.imports) seen.add(next);
    return [...seen];
  };
  const cycleOf = module => reach(module).filter(each => reach(each).includes(module));
  const isAsync = module => reach(module).some(each => each.awaits);
  const fails = module => reach(module).some(each => each.throws);
  // What a cycle of both kinds exports, and what is left of a CommonJS cycle that throws, depends on where it is entered.
  const isValid = module =>
    module.kind !== "cjs" ||
    (!isAsync(module) && cycleOf(module).every(each => each === module || (each.kind === "cjs" && !fails(each))));
  const tryImport = (importer, imported) => {
    if (importer.kind === "json" || importer === imported || importer.imports.includes(imported)) return;
    if (importer.isInPackage && !imported.isInPackage) return;
    if (imported.owner || importer.owner) return;
    const index = random(importer.imports.length + 1);
    importer.imports.splice(index, 0, imported);
    if (!modules.every(isValid)) importer.imports.splice(index, 1);
  };

  for (let id = size - 1; id--;)
    for (let count = random(4); count--;) tryImport(modules[id], modules[id + 1 + random(size - id - 1)]);
  for (const owner of owners) for (let count = 2; count--;) tryImport(modules[random(14)], owner);
  for (let count = has("cycles") ? 12 : 0; count--;) {
    const below = reach(pick(modules));
    tryImport(pick(below), below[0]);
  }

  const specifier = (imported, importer) =>
    imported.isInPackage && !importer?.isInPackage ? `"package/graph${seed}/${imported.name}"` : `"./${imported.name}"`;
  const files = {};
  for (const module of modules) {
    const { id, kind, name, imports, isInPackage } = module;
    const path = `${isInPackage ? "node_modules/package/" : ""}graph${seed}/${name}`;
    const any = () => specifier(pick(modules.filter(each => each.isInPackage || !isInPackage)), module);
    if (kind === "json") {
      files[path] = `{ "id": ${id} }`;
      continue;
    }
    const lines = [];
    const uses = [];
    const reads = [];
    for (const each of imports) {
      const local = `m${each.id}`;
      const ways = [];
      if (kind === "cjs") ways.push([`const ${local} = require(@);`, ".id"]);
      else {
        if (each.kind !== "mjs") ways.push([`import ${local} from @;`, ".id"]);
        if (each.kind !== "json")
          ways.push([`import * as ${local} from @;`, ".id"], [`import { id as ${local} } from @;`, ""]);
        if (each.kind !== "json") ways.push([`export * from @; import { id as ${local} } from @;`, ""]);
      }
      const [statement, property] = pick(ways);
      lines.push(statement.replaceAll("@", specifier(each, module)));
      reads.push(local + property);
      if (has("hoisted") && kind === "mjs" && each.kind === "mjs") {
        lines.push(`import { hoisted as hoisted${each.id} } from ${specifier(each, module)};`);
        reads.push(`depth && hoisted${each.id}(depth - 1)`);
      }
      if (!cycleOf(module).includes(each)) uses.push(`run.use("${name}", ${each.id}, () => ${local}${property});`);
    }
    if (random(2)) {
      const [builtin, member] = pick([
        ["path", "join"],
        ["os", "tmpdir"],
        ["events", "once"],
        ["stream", "Readable"],
      ]);
      lines.unshift(
        kind === "cjs"
          ? `const { ${member} } = require("node:${builtin}");`
          : `import { ${member} } from "node:${builtin}";`,
      );
      uses.push(`${member}.name.length;`);
      reads.push(`${member}.name.length`);
    }
    if (has("hoisted") && kind === "mjs") {
      const statements = reads.map(read => `try { sum += ${read}; } catch {}`);
      lines.push(`export function hoisted(depth) { let sum = 0; ${statements.join(" ")} return sum; }`);
      uses.push("run.sum = hoisted(4);");
    }
    lines.push(`const run = globalThis.runs[${seed}];`, `run.begin(${id});`, ...uses);
    if (module.awaits) lines.push(random(2) ? "await 0;" : "await new Promise(setImmediate);");
    // What a module with a top-level await imports this way does not wait for it, and so can miss its error.
    if (has("dynamic") && !random(6) && !(module.awaits && module.throws))
      lines.push(`import(${any()}).catch(run.caught);`);
    if (has("untaken") && kind === "cjs" && !random(3)) lines.push(`if (!run.key) require(${any()});`);
    if (module.owner)
      lines.push(`exports.id = ${id};`, `require(${specifier(module.owner, module)});`, `run.fail(${id});`);
    if (module.throws) lines.push(`run.fail(${id});`);
    const exports =
      kind === "cjs"
        ? ["exports.id = @;", "exports[run.key] = @;", "module.exports = { id: @ };", "module.exports = run.make(@);"]
        : ["export const id = @;", "export let id; id = @;", "export const { id } = run.make(@);"];
    lines.push(pick(exports).replace("@", id), `run.end(${id});`);
    files[path] = lines.join("\n");
  }

  const rows = modules.map(module => {
    const below = reach(module).flatMap(each => (each.kind === "json" ? [] : [each.id]));
    const required = has("require") && !isAsync(module) ? `() => require(${specifier(module)})` : null;
    return `{ name: "${module.name}", below: [${below}], fails: ${fails(module)}, import: () => import(${specifier(module)}), require: ${required} },`;
  });
  files[`graph${seed}/index.mjs`] =
    `export default { seed: ${seed}, mayJoin: ${!has("awaits")}, mayStartEarly: ${!has("late")}, retries: ${has("retries")}, checksResults: ${!has("backthrows")}, modules: [\n${rows.join("\n")}\n] };`;
  if (has("startup")) {
    const roots = modules.filter(module => !fails(module) && !random(4));
    files[`graph${seed}/start.cjs`] = `require("../driver.cjs").start(require("./index.mjs").default);`;
    files[`graph${seed}/startup.mjs`] = [
      `import driver from "../driver.cjs";`,
      ...roots.map(module => `import ${specifier(module)};`),
      `driver.expectMainThread("startup.mjs of graph ${seed}");`,
    ].join("\n");
  }
  return files;
}

const driver = /* js */ `
${randomFrom}

const isSolo = process.argv.includes("solo");
const isTracing = process.argv.includes("trace");
const current = () => (isSolo ? 0 : Thread.current.id);
globalThis.runs = {};

async function load({ seed, mayJoin, mayStartEarly, retries, checksResults, isStartup, modules }, random) {
  const begun = new Int32Array(modules.length);
  const ended = new Int32Array(modules.length);
  const namespaces = modules.map(() => null);
  const counts = new Int32Array(2);
  const events = new Array(isTracing ? 2000 : 0).fill("");
  const trace = (what, id) => isTracing && (events[Atomics.add(counts, 0, 1)] = " " + current() + ":" + what + id);
  const report = text => console.log(text + " in graph " + seed + " on thread " + current() + events.join(""));
  const fault = text => checksResults && report(text);

  const run = (runs[seed] = {
    key: ["i", "d"].join(""),
    make: id => JSON.parse('{ "id": ' + id + " }"),
    begin(id) {
      trace("begin", id);
      const { name, fails } = modules[id];
      if (Atomics.add(begun, id, 1) && !((fails || !checksResults) && name.endsWith(".cjs"))) report(name + " ran twice");
      for (const end = performance.now() + Math.random() * 0.2; performance.now() < end; );
    },
    end(id) {
      trace("end", id);
      Atomics.store(ended, id, 1);
    },
    fail(id) {
      trace("throw", id);
      throw new Error("expected");
    },
    use(user, id, read) {
      const { name, below, fails } = modules[id];
      const unfinished = below.find(each => !Atomics.load(ended, each));
      if (fails) fault(user + " got no error from " + name);
      else if (unfinished !== undefined) fault(user + " got " + name + " before the end of " + modules[unfinished].name);
      else if (read() !== id) fault(user + " got partial exports of " + name);
    },
    caught(error) {
      if (error.message !== "expected") fault("caught " + error.message);
    },
  });

  async function request(id, how, random) {
    const { name, fails } = modules[id];
    const thread = current();
    trace(how, id);
    try {
      const loaded = how === "import" ? await modules[id].import() : modules[id].require();
      trace("got", id);
      run.use(how, id, () => (how === "import" && name.endsWith(".json") ? loaded.default : loaded).id);
      if (how === "import" && !isSolo && (Atomics.compareExchange(namespaces, id, null, loaded) ?? loaded) !== loaded)
        fault(name + " has two namespaces");
    } catch (error) {
      trace("caught", id);
      const isExpected = checksResults ? fails && error.message === "expected" : /^expected$|^Export named|^require.. async/.test(error.message);
      if (!isExpected) report(how + " of " + name + " threw " + error.message);
      if (retries && random) {
        const above = modules.flatMap(({ below }, index) => (index === id || below.includes(id) ? [index] : []));
        for (const next of [id, above[random(above.length)]]) await request(next, "import");
      }
    }
    if (current() !== thread) report(how + " of " + name + " moved to another thread");
  }

  async function work(random) {
    const requests = [];
    for (let count = 14; count--; ) {
      const id = random(modules.length);
      requests.push(request(id, modules[id].require && !random(4) ? "require" : "import", random));
      if (random(2)) await requests.at(-1);
    }
    await Promise.all(requests);
  }

  const fork = () => randomFrom(random(2 ** 30));
  const startedEarly = mayStartEarly && !random(3) ? work(fork()) : null;
  for (let turns = startedEarly ? random(4) : 0; turns--; ) await new Promise(setImmediate);
  const forks = [fork(), fork(), fork()].filter(() => !isSolo);
  const meet = () => {
    Atomics.add(counts, 1, 1);
    for (const end = performance.now() + 20; Atomics.load(counts, 1) <= forks.length && performance.now() < end; );
  };
  trace("start", "");
  const threads = forks.map(random => new Thread(() => (meet(), work(random))));
  meet();
  const own = isStartup ? null : work(fork());
  // The loads of the main thread stop wherever they are.
  if (mayJoin && !random(3)) {
    for (let turns = random(24); turns--; ) await 0;
    trace("join", "");
    for (const thread of threads) thread.join();
  }
  await Promise.all([startedEarly, own, ...threads.map(thread => thread.asyncJoin())]);
}

const random = randomFrom(Number(process.argv[2]));
const mainThread = current();
const started = [];
exports.expectMainThread = name => current() === mainThread || console.log(name + " ran on thread " + current());
exports.start = graph => started.push(load({ ...graph, mayJoin: false, mayStartEarly: false, isStartup: true }, random));
exports.finish = async graphs => {
  exports.expectMainThread("the entry point");
  await Promise.all(started);
  while (graphs.length) await load(graphs.splice(random(graphs.length), 1)[0], random);
  exports.expectMainThread("the end of the entry point");
  console.log("end");
};
`;

/** The files of a program that loads one graph after the other. */
export function generate(graphs) {
  const files = {};
  for (const { seed, features } of graphs)
    Object.assign(
      files,
      makeGraph(seed, feature => features.includes(feature)),
    );
  const { startup = [], later = [] } = Object.groupBy(graphs, ({ features }) =>
    features.includes("startup") ? "startup" : "later",
  );
  // What a package loads is shared. From a file of the app, each Thread would load copies.
  for (const { seed } of graphs) files[`graph${seed}/package.json`] = `{ "name": "graph${seed}" }`;
  files["driver.cjs"] = driver;
  files["main.mjs"] = [
    `import driver from "./driver.cjs";`,
    ...startup.map(({ seed }) => `import "./graph${seed}/start.cjs"; import "./graph${seed}/startup.mjs";`),
    ...later.map(({ seed }) => `import graph${seed} from "./graph${seed}/index.mjs";`),
    `await driver.finish([${later.map(({ seed }) => `graph${seed}`)}]);`,
  ].join("\n");
  return files;
}

if (import.meta.main) {
  const [directory, first, length, ...chosen] = process.argv.slice(2);
  for (const each of chosen)
    if (!features.includes(each)) throw new Error(`"${each}" is none of ${features.join(", ")}`);
  const graphs = Array.from({ length }, (_, index) => ({ seed: Number(first) + index, features: chosen }));
  for (const [name, text] of Object.entries(generate(graphs))) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), text);
  }
}
