// From Bun's src/js/internal/streams/lazy_transform by tools/port-node.ts
"use strict";
const { $toClass } = require("internal/node-natives");
var Transform = require("internal/bun/streams/transform"), { defineProperty: ObjectDefineProperty, defineProperties: ObjectDefineProperties } = Object;
function LazyTransform(options) {
  this._options = options;
}
$toClass(LazyTransform, "LazyTransform", Transform);
function makeGetter(name) {
  return function() {
    return Transform.call(this, this._options), this._writableState.decodeStrings = !1, this[name];
  };
}
function makeSetter(name) {
  return function(val) {
    ObjectDefineProperty(this, name, {
      __proto__: null,
      value: val,
      enumerable: !0,
      configurable: !0,
      writable: !0
    });
  };
}
ObjectDefineProperties(LazyTransform.prototype, {
  _readableState: {
    __proto__: null,
    get: makeGetter("_readableState"),
    set: makeSetter("_readableState"),
    configurable: !0,
    enumerable: !0
  },
  _writableState: {
    __proto__: null,
    get: makeGetter("_writableState"),
    set: makeSetter("_writableState"),
    configurable: !0,
    enumerable: !0
  }
});
var in_default = LazyTransform;
module.exports = in_default;
