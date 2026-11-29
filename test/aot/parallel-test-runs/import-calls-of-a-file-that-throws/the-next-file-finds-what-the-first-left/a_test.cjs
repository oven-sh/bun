const { test } = require("bun:test");

// The three calls wait on one fetch of the file, so the file has run once when require() asks for it.
test("three calls at once", async () => {
  const settled = await Promise.allSettled([1, 2, 3].map(() => import("./flaky.cjs")));
  let required;
  try {
    required = "value " + require("./flaky.cjs").value;
  } catch (error) {
    required = error.message;
  }
  console.log("SAID " + settled.map(each => each.reason.message).join() + "; " + required + "; runs " + globalThis.runs);
});
