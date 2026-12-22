const inner = require("./inner-door.cjs");
Object.defineProperty(exports, "level", {
  get: function () {
    return inner.level;
  },
});
