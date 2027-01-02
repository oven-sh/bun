// For node:test, which is the engine's.

const assert = require("./assert.cjs");
const { addHook, addSuite, addTest } = require("./suites.cjs");

function nothing() {}
const mock = {
  fn(original = nothing, implementation = original) {
    const calls = [];
    function mocked(...args) {
      const call = { arguments: args, this: this };
      calls.push(call);
      return (call.result = implementation.apply(this, args));
    }
    return Object.assign(mocked, { mock: { calls, callCount: () => calls.length } });
  },
  method(o, key, implementation) {
    const original = o[key];
    o[key] = mock.fn(original, implementation);
    o[key].mock.restore = () => void (o[key] = original);
    return o[key];
  },
};

function declarer(add) {
  function declare(...args) {
    const [name = "", options, f] = ["string", "object", "function"].map(type => args.find(x => typeof x === type));
    if (f && !options?.skip && !options?.todo) return add(name, () => run(name, f));
  }
  return Object.assign(declare, { only: declare, skip: nothing, todo: nothing });
}
async function run(name, f) {
  const after = [];
  let inner = Promise.resolve();
  const context = {
    name,
    assert,
    mock,
    test: declarer((_, run) => (inner = inner.then(run))),
    after: f => void after.push(f),
    diagnostic: nothing,
    plan: nothing,
    skip: () => process.exit(77),
  };
  if (f.length < 2) await f(context);
  else await new Promise((resolve, reject) => f(context, error => (error ? reject(error) : resolve())));
  await inner;
  for (const f of after) await f(context);
}

const [test, suite] = [declarer(addTest), declarer(addSuite)];
const hook = kind => f => addHook(kind, () => run(kind, f));
module.exports = Object.assign(test, {
  after: nothing,
  afterEach: hook("afterEach"),
  before: hook("before"),
  beforeEach: hook("beforeEach"),
  describe: suite,
  it: test,
  mock,
  suite,
  test,
});
