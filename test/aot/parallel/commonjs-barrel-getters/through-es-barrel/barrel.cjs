"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var lazy_1 = require("./lazy.cjs");
Object.defineProperty(exports, "light", {
  enumerable: true,
  get: function () {
    return lazy_1.light;
  },
});
Object.defineProperty(exports, "heavy", {
  enumerable: true,
  get: function () {
    return lazy_1.heavy;
  },
});
Object.defineProperty(exports, "plain", {
  enumerable: true,
  get: function () {
    return lazy_1.plain;
  },
});
