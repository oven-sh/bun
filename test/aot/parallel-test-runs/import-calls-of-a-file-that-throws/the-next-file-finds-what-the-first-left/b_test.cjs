const { test } = require("bun:test");

test("require() and import() in the next file", async () => {
  let required;
  try {
    required = "value " + require("./flaky.cjs").value;
  } catch (error) {
    required = error.message;
  }
  const imported = await import("./flaky.cjs").then(
    it => "value " + it.value,
    error => error.message,
  );
  console.log("SAID " + required + "; " + imported + "; runs " + globalThis.runs);
});
