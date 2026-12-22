// node-test.test.ts runs this with `--timeout 100`: before() and after() with an explicit
// timeout (Infinity or finite) must override the runner's default, at any level.
const { after, before, describe, test } = require("node:test");

const order = [];
const takes300Milliseconds = name => async () => {
  await new Promise(resolve => setTimeout(resolve, 300));
  order.push(name);
};

before(takes300Milliseconds("before"), { timeout: 60_000 });
before(takes300Milliseconds("before without a limit"), { timeout: Infinity });
after(() => console.log(order.join(", ")));
after(takes300Milliseconds("after"), { timeout: 60_000 });

describe("a suite", () => {
  before(takes300Milliseconds("before in a suite"), { timeout: 60_000 });
  after(takes300Milliseconds("after in a suite"), { timeout: 60_000 });
  test("in a suite", () => void order.push("test"));
});
