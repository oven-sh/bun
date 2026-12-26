// The prelude only knows of assertions that hold. Bun's node:assert gets the others.
// Spelled: ["'`](node:)?assert(\/strict)?["'`]

const bunsModule = () => require("node/assert");

/** The function of Bun's module that the prelude's stands for. */
function counterpartOf(f) {
  const standIn = require("node:assert");
  if (f === standIn) return bunsModule();
  if (f === standIn.strict || f === standIn.strict.ok) return bunsModule().strict;
  const { name } = f;
  if (name[0] >= "a" && $prelude.flagsOf(standIn, name) >= 0 && f === $prelude.ownValue(standIn, name))
    return bunsModule()[name];
}
/** The stack of a failure leaves out the frame of the assertion, and so it must that of the stand-in. */
function callFromStandIn(assertion, self, args) {
  try {
    return assertion.apply(self, args);
  } catch (error) {
    if (error instanceof bunsModule().AssertionError && typeof error.stack === "string")
      error.stack = error.stack.replace(/\n {4}at .*/, frame => (frame.endsWith(" (unknown)") ? "" : frame));
    throw error;
  }
}

function difference(actual, expected, byLines, ignoresCommas, { green, red, white, blue }) {
  return $sys.consoleDifference(actual, expected, byLines, !!ignoresCommas, green, red, white, blue);
}
$provide("node_assert_binding.bind.ts:printSimpleMyersDiff", (actual, expected, colors) => {
  const found = difference(actual, expected, false, false, colors);
  return found ? found[0] : $engineNative("node_assert_binding.bind.ts:printSimpleMyersDiff")(actual, expected, colors);
});
$provide("node_assert_binding.bind.ts:printMyersDiff", (actual, expected, ignoresCommas, colors) => {
  const found = difference(actual, expected, true, ignoresCommas, colors);
  return found
    ? { message: found[0], skipped: !!found[1] }
    : $engineNative("node_assert_binding.bind.ts:printMyersDiff")(actual, expected, ignoresCommas, colors);
});

const errorClass = () => $standsFor(bunsModule().AssertionError, "node:assert.AssertionError");
$provideLazily("node:assert.AssertionError", errorClass);
$provideLazily("node:assert.strict.AssertionError", errorClass);
$provideLazily("node:assert.Assert", () => bunsModule().Assert);
$provideLazily("node:assert.CallTracker", () => bunsModule().CallTracker);
$provideLazily("node:assert.strict.CallTracker", () => bunsModule().CallTracker);

module.exports = { callFromStandIn, counterpartOf };
