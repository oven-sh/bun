// From Bun's src/js/internal/util/deprecate by tools/port-node.ts
"use strict";
var { validateString } = require("internal/bun/validators"), codesWarned = /* @__PURE__ */ new Set;
function getDeprecationWarningEmitter(code, msg, deprecated, shouldEmitWarning = () => !0) {
  let warned = !1;
  return function(arg) {
    if (!warned && shouldEmitWarning(arg))
      if (warned = !0, code !== void 0) {
        if (!codesWarned.has(code))
          process.emitWarning(msg, "DeprecationWarning", code, deprecated), codesWarned.add(code);
      } else
        process.emitWarning(msg, "DeprecationWarning", deprecated);
  };
}
function deprecate(fn, msg, code) {
  if (code !== void 0)
    validateString(code, "code");
  let emitDeprecationWarning = getDeprecationWarningEmitter(code, msg, deprecated);
  function deprecated(...args) {
    if (!process.noDeprecation)
      emitDeprecationWarning();
    if (new.target)
      return Reflect.construct(fn, args, new.target);
    return fn.apply(this, args);
  }
  Object.setPrototypeOf(deprecated, fn);
  let fnPrototype = fn.prototype;
  if (fnPrototype)
    Object.defineProperty(deprecated, "prototype", {
      __proto__: null,
      value: fnPrototype,
      writable: !0
    });
  return Object.defineProperty(deprecated, "length", {
    __proto__: null,
    ...Object.getOwnPropertyDescriptor(fn, "length")
  }), deprecated;
}
var in_default = {
  deprecate,
  getDeprecationWarningEmitter
};
module.exports = in_default;
