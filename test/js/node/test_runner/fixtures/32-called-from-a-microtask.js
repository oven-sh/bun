const { test, describe, it } = require("node:test");

async function printOrder(name) {
  const order = [];
  process.nextTick(() => order.push("nextTick"));
  Promise.resolve().then(() => order.push("promise"));
  await new Promise(resolve => setTimeout(resolve, 1));
  console.log(`> ${name}: ${order.join(", ")}`);
}

test("test", () => printOrder("test"));

test("async test", async () => {
  await printOrder("async test");
});

test("test with a callback", (t, done) => {
  printOrder("test with a callback").then(() => done(), done);
});

test("test with a subtest", async t => {
  await t.test("subtest", () => printOrder("subtest"));
});

describe("suite", () => {
  it("test in a suite", () => printOrder("test in a suite"));
});

test("test that imports a module with tests", async () => {
  await import("./32-imported.mjs");
  await import("./32-imported.cjs");
  await import("./32-imported.cjs?again");
  console.log("> after the import");
});

test("test with subtests that import", async t => {
  await t.test("subtest that imports", () => import("./32-imported-by-a-subtest.mjs"));
  await t.test("suite", { skip: false }, async t => {
    await t.test("nested", () => import("./32-imported-by-a-subtest.mjs?nested"));
  });
  await import("./32-imported-by-a-subtest.mjs?behind");
});
