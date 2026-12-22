let said;
try {
  said = require("wick").width;
} catch (error) {
  said = error.message;
}
globalThis.bodiesOfLamp = (globalThis.bodiesOfLamp || 0) + 1;
exports.got = "got " + said;
