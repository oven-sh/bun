// The tests that a file declares. A process lists them or runs one, and then only enters the suites around that.
// What it finds goes to stderr, to be in order with the line that says that the engine starts.

const { writeSync } = require("node:fs");
const { settle, snapshots } = require("./expect.cjs");
const order = require("./start.cjs");
const { show } = require("./values.cjs");

// Tests replace these.
const [exit, stringify] = [process.exit.bind(process), JSON.stringify];
const tell = facts => void writeSync(2, `\nconformance: ${stringify(facts)}\n`);

const suiteOf = (name, declare) => ({ name, declare, members: [], before: [], beforeEach: [], afterEach: [] });
const root = suiteOf("", () => {});
let current = root;

const addTest = (name, run) => void current.members.push({ name: current.name + name, run });
const addSuite = (name, declare) => void current.members.push(suiteOf(`${current.name}${name} > `, declare));
const addHook = (kind, run) => void current[kind].push(run);

async function list(suite, path, tests) {
  try {
    await (current = suite).declare();
  } catch {
    return tests;
  }
  for (const [n, member] of suite.members.entries())
    if (member.members) await list(member, [...path, n], tests);
    else tests.push([[...path, n].join("."), member.name.slice(0, 200)]);
  return tests;
}
async function runTest(id) {
  const suites = [];
  let member = root;
  for (const n of id.split(".")) {
    suites.push((current = member));
    await member.declare();
    member = member.members[n];
    if (!member) throw new Error("the file has declared fewer tests");
  }
  order.hasBegun = true;
  tell({ name: member.name.slice(0, 200) });
  const hooks = kind => suites.flatMap(suite => suite[kind]);
  for (const run of [...hooks("before"), ...hooks("beforeEach"), member.run, settle]) await run();
  suites.reverse();
  for (const run of hooks("afterEach")) await run();
}
async function main() {
  // As in bun test, a test may wait for what would not keep the process alive.
  const timer = setInterval(() => {}, 1e6);
  try {
    if (order.test === undefined) tell({ tests: await list(root, [], []) });
    else await runTest(order.test);
    tell({ snapshots });
  } catch (error) {
    tell({ error: show(error).slice(0, 700) });
    writeSync(2, `${error?.stack}\n`);
    exit(1);
  }
  // Node's tests count their calls at the end.
  if (order.drains) clearInterval(timer);
  else exit(0);
}

module.exports = { addHook, addSuite, addTest, main };
