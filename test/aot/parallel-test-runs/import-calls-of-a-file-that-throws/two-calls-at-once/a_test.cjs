const { test, expect } = require("bun:test");

const ofRequire = () => {
  try {
    return "value " + require("./flaky.cjs").value;
  } catch (error) {
    return error.message;
  }
};

// The two calls wait on one fetch of the file, so the file has run once when require() asks for it.
test("two calls at once, and then require()", async () => {
  const settled = await Promise.allSettled([import("./flaky.cjs"), import("./flaky.cjs")]);
  const said = [settled.map(each => each.reason.message).join(), ofRequire(), ofRequire()];
  said.push(
    await import("./flaky.cjs").then(
      () => "loads",
      error => (error === settled[0].reason ? "the first error" : error.message),
    ),
  );
  console.log("SAID " + said.join("; ") + "; runs " + globalThis.runs);
});

test("one call leaves the error to require()", async () => {
  await expect(import("./once.cjs")).rejects.toThrow("once 1");
  expect(() => require("./once.cjs")).toThrow("once 1");
});
