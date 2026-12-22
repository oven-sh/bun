var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __markAsModule = target => __defProp(target, "__esModule", { value: true });
var __export = (target, all) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if ((from && typeof from === "object") || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, {
          get: () => from[key],
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable,
        });
  }
  return to;
};
var __toCommonJS = mod => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var src_exports = {};
__export(src_exports, {
  go: () => go,
  utils: () => utils_exports,
  deep: () => deep_exports,
  unread: () => unread_exports,
});
var utils_exports = {};
__export(utils_exports, { Point: () => Point });
var Point = class {
  static of(n) {
    return new Point(n);
  }
  constructor(n) {
    this.n = n;
  }
};
var deep_exports = {};
__export(deep_exports, { inner: () => inner_exports, Point: () => Point });
var inner_exports = {};
__export(inner_exports, { leaf: () => leaf });
function leaf() {
  return "leaf";
}
var unread_exports = {};
__export(unread_exports, { never: () => never });
function never() {
  return "never";
}
function go() {
  return 1;
}
module.exports = __toCommonJS(src_exports);
0 && (module.exports = { go, utils, deep, unread });
