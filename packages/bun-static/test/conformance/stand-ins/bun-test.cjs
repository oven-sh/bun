// For bun:test, which is the engine's.

const { expect, mock, spyOn } = require("./expect.cjs");
const { addHook, addSuite, addTest } = require("./suites.cjs");

function nothing() {}
const withDone = f => () =>
  f.length
    ? new Promise((resolve, reject) => Promise.resolve(f(error => (error ? reject(error) : resolve()))).catch(reject))
    : f();

function declarer(add) {
  function declare(...args) {
    const f = args.findLast(x => typeof x === "function");
    if (f) add(typeof args[0] === "function" ? args[0].name : String(args[0]), f);
  }
  declare.concurrent = declare.serial = declare.only = declare;
  declare.skip = declare.todo = declare.failing = add === nothing ? declare : declarer(nothing);
  declare.if = condition => (condition ? declare : declare.skip);
  declare.skipIf = declare.todoIf = declare.failingIf = condition => declare.if(!condition);
  declare.concurrentIf = declare.serialIf = () => declare;
  declare.each = rows =>
    declarer((name, f) => {
      for (const row of rows) {
        const args = Array.isArray(row) ? row : [row];
        const shown = args.map(x => (Object(x) === x ? typeof x : String(x).slice(0, 40)));
        const title = name.replace(/%[sdifjop]|\$(\w+)/g, (all, key) =>
          key ? (typeof row?.[key] === "string" ? row[key] : all) : shown.shift(),
        );
        add(title, f.bind(undefined, ...args));
      }
    });
  return declare;
}
const test = declarer((name, f) => addTest(name, withDone(f)));
const hook = kind => f => addHook(kind, withDone(f));
const jest = { fn: mock, spyOn, restoreAllMocks: mock.restore, setTimeout: nothing, useRealTimers: nothing };

module.exports = {
  afterAll: nothing,
  afterEach: hook("afterEach"),
  beforeAll: hook("before"),
  beforeEach: hook("beforeEach"),
  describe: declarer(addSuite),
  expect,
  it: test,
  jest,
  mock,
  onTestFinished: hook("afterEach"),
  setDefaultTimeout: nothing,
  setSystemTime: time => time && process.exit(96),
  spyOn,
  test,
  vi: jest,
};
