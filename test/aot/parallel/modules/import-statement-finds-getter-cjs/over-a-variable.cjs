var inner = require("./counter.mjs");
Object.defineProperty(exports, "count", {
  get: function () {
    return inner.count;
  },
});
