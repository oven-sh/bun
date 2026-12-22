const { test } = require("node:test");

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
