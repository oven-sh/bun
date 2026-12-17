// Fuzzes threads with tests that were written for one: JSTests/stress and test262, from a checkout of WebKit. They bring objects into
// states that no list of operations does. Run it with the build under test, best one with assertions. BUN_JSC_ options are passed on.
//
//   bun statement-replay.mjs <JSTests> [--modes a,b] [--ways a,b] [--seed n] [--seconds n] [--only regex] [--rounds n] [--out directory]
//
// Modes:
//   race      Two more threads run each statement, or a recent one, at the same moment.
//   mutate    Other threads change the objects that a statement names while it runs.
//   move      Statements run on other threads, one at a time. A test that passes has to pass like that too.
//   restrict  The thread restricts the objects that a statement names to itself. The same goes for that.
// Ways:
//   interpreted  Each test has a context of its own.
//   mixed        The same, in a compiled executable.
//   compiled     The tests are compiled. They share a realm, so those that may change built-ins are left out.
//
// It exits with 1 after a crash, a deadlock or a different outcome, and keeps the source of that program. A race can make a test
// endless, so one that only keeps running or growing is skipped. Telling a deadlock from that, and the limit on memory, need Linux.
import { parse } from "acorn";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const allModes = ["race", "mutate", "move", "restrict"];
const allWays = ["interpreted", "mixed", "compiled"];
const defaults = {
  modes: allModes.join(),
  ways: allWays.join(),
  seed: "1",
  seconds: "Infinity",
  only: "",
  rounds: "2",
  out: join(tmpdir(), `statement-replay-${process.pid}`),
};
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(Object.keys(defaults).map(name => [name, { type: "string", default: defaults[name] }])),
});
const [root] = positionals;
const modes = options.modes.split(",");
const ways = options.ways.split(",");
if (!root || modes.some(mode => !allModes.includes(mode)) || ways.some(way => !allWays.includes(way)))
  throw new Error("The top of this file says how to run it");

const testsInProgram = 1000;
const testsInProcess = 100;
const secondsWithoutProgress = 8;
const memoryLimit = 3e9;
const deadline = Date.now() + options.seconds * 1000;
const executable = resolve(options.out, process.platform === "win32" ? "program.exe" : "program");
const runtime = readFileSync(join(import.meta.dir, "statement-replay-runtime.cjs"), "utf8");
const read = (...path) => readFileSync(join(root, ...path), "utf8");

const uninterestingName =
  /oom|out-of-mem|overflow|huge|large|sampling|arith-|\/op[_-]|big-int-|ftl-|osr|watchdog|dst-offset|FIXTURE|property-escapes|\/(name|length|prop-desc|not-a-constructor|builtin|branding)\.js/i;
const cannotRun =
  /memoryLimited|memoryHog|slow!|crashOK|mustCrash|watchdog|\bload\(|\bagent\b|\bWorker\b|Atomics\.wait\(|import\(|negative:|flags:.*module|tail-call/;
const needsOwnRealm =
  /\beval\b|\$vm|\$262|createGlobalObject|Function\(|globalThis|__proto__\.|\b(Object|Array|Function|String|Number|RegExp|Promise|Map|Set|Error|Boolean|Symbol|Date|Iterator|Math|JSON|Reflect|BigInt)(\.prototype)?(\s*[,);]|(\.\w+|\[[^\]]*\])\s*=[^=])|delete [A-Z]/;
const readsLastMatch = /RegExp(\.(\$|last|left|right|input)|\[)/;
const dependsOnThread = /\.(arguments|caller|stack)\b|WebAssembly|WeakRef/;
// Each thread has its own list of the arrays that it is joining, so a cycle that moves to another goes round once more.
const joinsCycle = /cycle guard/;
// The stack may run out in $value(), whose RangeError is of another realm than the test's.
const catchesStackOverflow = /\bdeep\b.*RangeError/;
// Each thread has its own lastIndex. exec() and test() of a global or sticky RegExp use it without naming it.
const usesLastIndex = /\blastIndex\b|\b(\w+) = (RegExp\()?\/.+\/[dimsuv]*[gy]\w*[;)][^]*\b\1\.(exec|test)\(/;
const differsWhenMoved = [dependsOnThread, joinsCycle, catchesStackOverflow, usesLastIndex];
const mayDiffer = (mode, { body }) =>
  readsLastMatch.test(body) || (mode === "move" && differsWhenMoved.some(pattern => pattern.test(body)));

let seed = Number(options.seed);
function shuffled(list) {
  const keyed = list.map(item => [(seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), item]);
  return keyed.sort((a, b) => a[0] - b[0]).map(([, item]) => item);
}

// test262 has thousands of similar tests, so a seed takes a few from each directory.
function chooseTests() {
  const only = new RegExp(options.only);
  const list = directory =>
    readdirSync(join(root, directory), { recursive: true })
      .map(name => `${directory}/${name.replaceAll("\\", "/")}`)
      .filter(name => name.endsWith(".js") && only.test(name) && !uninterestingName.test(name))
      .sort();
  const sample = [...Map.groupBy(shuffled(list("test262/test")), name => dirname(name))].flatMap(([directory, names]) =>
    names.slice(0, directory.includes("Temporal") ? 1 : directory.includes("staging") ? 60 : 9),
  );
  return shuffled([...list("stress").filter(name => dirname(name) === "stress"), ...sample]);
}

const childrenOf = node =>
  Object.values(node)
    .flat()
    .filter(child => typeof child?.type === "string");

function needsItsFunction(node) {
  if (node.type === "AwaitExpression" || node.type === "YieldExpression") return true;
  if (node.type === "CallExpression" && (node.callee.name === "eval" || node.callee.type === "Super")) return true;
  return !node.type.includes("Function") && childrenOf(node).some(needsItsFunction);
}

function namesIn(node) {
  const isNoOperand = /^(assert|should|verify|\$)|Error$|^(undefined|NaN|Infinity|Symbol|arguments|let|yield|await)$/;
  if (node.type === "Identifier") return isNoOperand.test(node.name) ? [] : [node.name];
  if (node.type === "ThisExpression") return ["this"];
  if (node.type === "MemberExpression" && !node.computed) return namesIn(node.object);
  if (node.type === "Property") return namesIn(node.value);
  return /Class|MetaProperty/.test(node.type) ? [] : childrenOf(node).flatMap(namesIn);
}

function instrument(source) {
  const openings = [];
  const closings = [];
  function surround(node, before, after) {
    openings.push([node.start, before]);
    closings.unshift([node.end, after]);
  }
  function wrap(node, hook) {
    if (!node || /Function|Class|Literal|Identifier/.test(node.type) || needsItsFunction(node)) return;
    const operands = [...new Set(namesIn(node))].slice(0, 6).map(name => `() => ${name}`);
    surround(node, ` ${hook}(${openings.length}, () => (`, `), [${operands}])`);
  }
  (function visit(node) {
    if (node.type === "ExpressionStatement") wrap(node.expression, "$statement");
    if (node.type === "VariableDeclarator") wrap(node.init, "$value");
    if (node.type === "ReturnStatement") wrap(node.argument, "$value");
    if (/^(For|While|DoWhile)/.test(node.type)) {
      surround(node.body, "{ $checkTime(); ", " }");
      // Such a loop is there to warm up the JIT.
      if (node.test?.right?.value >= 500) surround(node.test.right, "(true ? 12 : ", ")");
    }
    childrenOf(node).forEach(visit);
  })(parse(source, { ecmaVersion: "latest" }));
  const edits = [...closings, ...openings, [source.length, ""]].sort((a, b) => a[0] - b[0]);
  return edits.map(([offset, text], i) => source.slice(edits[i - 1]?.[0], offset) + text).join("");
}

function parses(source) {
  try {
    return !!parse(source, { ecmaVersion: "latest" });
  } catch {
    return false;
  }
}

function load(name) {
  const source = read(name);
  if (source.length > 30_000 || cannotRun.test(source) || !parses(source)) return [];
  const body = source.replace(/\/\*---[^]*?---\*\//, "");
  const code = (source.includes("onlyStrict") ? `"use strict";` : "") + instrument(body);
  const listed = /includes: *\[(.*)\]/.exec(source)?.[1].match(/[^\s,]+/g) ?? [];
  const includes = name.startsWith("test262") ? ["assert.js", "sta.js", ...listed] : [];
  return parses(code) ? [{ name, body, code, includes }] : [];
}

function programWithContexts(tests) {
  const included = [...new Set(tests.flatMap(test => test.includes))];
  return `${runtime}
const included = new Map(${JSON.stringify(included.map(name => [name, read("test262/harness", name)]))});
replay(${JSON.stringify(tests.map(({ includes, code }) => [includes, code]))}.map(([includes, code]) => () => {
  const { loadString } = createRealm(require("node:vm"));
  for (const name of includes) loadString(included.get(name));
  loadString(code);
}));`;
}

const asFunction = test => `/* ${test.name} */ function () { "use strict";\n${test.code}\n},\n`;
const canBeCompiled = test =>
  test.body.length < 6000 &&
  !needsOwnRealm.test(test.body) &&
  test.includes.every(name => /^(assert|sta|compareArray|propertyHelper)\.js$/.test(name)) &&
  !/[\r\p{Zl}\p{Zp}]/u.test(test.code) &&
  parses(`[${asFunction(test)}]`);

function compile(file) {
  const { success, stdout, stderr } = Bun.spawnSync([process.execPath, "compile", file, "--outfile", executable], {
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: undefined },
    timeout: 600_000,
  });
  return success ? undefined : `${stdout}${stderr}`;
}

// Returns the tests that are in the program. The compiler refuses some, such as those that assign to a constant.
function build(way, tests, file) {
  if (way !== "compiled") {
    writeFileSync(file, programWithContexts(tests));
    return { tests, error: way === "mixed" ? compile(file) : undefined };
  }
  const head = `${runtime}
const { noInline, noDFG, noFTL, print, drainMicrotasks, gc, fullGC, edenGC, $DONE, testLoopCount, transferArrayBuffer } = shell;
const verifyProperty = ignore;
${read("test262/harness/assert.js")}
${read("test262/harness/sta.js")}
[assert, Test262Error].forEach(addBuiltin);
replay([\n`;
  const linesOf = text => text.split("\n").length - 1;
  for (tests = tests.filter(canBeCompiled); ;) {
    writeFileSync(file, `${head}${tests.map(asFunction).join("")}]);`);
    const error = compile(file);
    if (error === undefined) return { tests };
    const refused = Array.from(error.matchAll(/^error.*\n(?:.+\n)*?\s+at .*\.cjs:(\d+)/gm), match => Number(match[1]));
    let end = linesOf(head);
    const accepted = tests.filter(test => {
      const start = end;
      end += linesOf(asFunction(test));
      return !refused.some(line => start < line && line <= end);
    });
    if (accepted.length === tests.length) return { tests, error };
    tests = accepted;
  }
}

function usageOf(pid) {
  try {
    const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").pop().split(" ");
    const kilobytes = /VmRSS:\s*(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1];
    return { ticks: Number(fields[11]) + Number(fields[12]), memory: kilobytes * 1024 };
  } catch {
    return { ticks: NaN, memory: NaN };
  }
}

async function watch(cmd) {
  const env = { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", BUN_DEBUG_QUIET_LOGS: "1" };
  await using child = Bun.spawn({ cmd: cmd.map(String), env, stderr: "pipe" });
  const stderr = child.stderr.text();
  let stdout = "";
  let ticksSinceOutput = [];
  let end;
  const timer = setInterval(() => {
    const { ticks, memory } = usageOf(child.pid);
    const isStuck = ticksSinceOutput.push(ticks) > secondsWithoutProgress * (stdout ? 10 : 100);
    if (!isStuck && !(memory > memoryLimit)) return;
    end ??= isStuck && ticks - ticksSinceOutput.at(-40) < 8 ? "deadlock" : "skipped";
    child.kill("SIGKILL");
  }, 100);
  for await (const chunk of child.stdout) {
    stdout += Buffer.from(chunk);
    ticksSinceOutput = [];
  }
  await child.exited;
  clearInterval(timer);
  end ??= stdout.endsWith("@done\n") ? "done" : "crash";
  return { end, stdout, stderr: `${child.signalCode ?? child.exitCode} ${await stderr}` };
}

let failures = 0;
function report(title, ...details) {
  failures++;
  console.log([`FAIL ${title}`, ...details.join("\n").trim().split("\n").slice(0, 8)].join("\n    "));
}

async function runTests(way, mode, tests, file) {
  const command = way === "interpreted" ? [process.execPath, "--useJSThreads", file] : [executable];
  const argumentsFor = (first, end) => [mode, options.seed, first, end, options.rounds];
  let next = 0;
  while (next < tests.length && Date.now() < deadline) {
    const first = next;
    const limit = Math.min(first + testsInProcess, tests.length);
    const { end, stdout, stderr } = await watch([...command, ...argumentsFor(first, limit)]);
    const title = (what, index) => `${what}, ${way}, ${mode}: ${tests[index].name}`;
    const again = index => `${file} ${argumentsFor(first, index + 1).join(" ")}`;
    for (const [, index, outcome] of stdout.matchAll(/^@differs (\d+) (.*)/gm)) {
      if (!mayDiffer(mode, tests[index])) report(title("different outcome", index), again(Number(index)), outcome);
    }
    const last = Number([...stdout.matchAll(/^@start (\d+)/gm)].pop()?.[1]);
    if (Number.isNaN(last)) return report(`${file} did not start, ${way}`, stderr);
    next = last + 1;
    if (end === "done") continue;
    if (end === "skipped") console.log(title("skipped, endless or too large", last));
    else if ((await watch([...command, ...argumentsFor(last, next), "control"])).end === end)
      report(title(`${end} (on one thread too)`, last), again(last), stderr);
    else report(title(end, last), again(last), stderr);
  }
  if (next) console.log(`${way}, ${mode}: ran ${next} tests`);
}

const names = chooseTests();
if (!names.length) throw new Error("No test matches");
mkdirSync(options.out, { recursive: true });
for (let first = 0; first < names.length && Date.now() < deadline; first += testsInProgram) {
  const loaded = names.slice(first, first + testsInProgram).flatMap(load);
  for (const way of shuffled(ways)) {
    if (Date.now() >= deadline) break;
    const file = resolve(options.out, `${way}-${options.seed}-${first}.cjs`);
    const failuresBefore = failures;
    const { tests, error } = build(way, loaded, file);
    if (error !== undefined) report(`${file} did not compile`, error.slice(-600));
    else for (const mode of shuffled(modes)) await runTests(way, mode, tests, file);
    rmSync(executable, { force: true });
    if (failures === failuresBefore) rmSync(file);
  }
}
console.log(`${failures} failures`);
process.exitCode = failures ? 1 : 0;
