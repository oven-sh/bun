// From Bun's src/js/node/domain by tools/port-node.ts
"use strict";
const { $ERR_UNHANDLED_ERROR } = require("internal/node-natives");
var EventEmitter, ObjectDefineProperty = Object.defineProperty, domain = {};
domain.createDomain = domain.create = function() {
  if (!EventEmitter)
    EventEmitter = require("events");
  var d = new EventEmitter;
  function emitError(e) {
    if (e ||= $ERR_UNHANDLED_ERROR(), typeof e === "object")
      e.domainEmitter = this, ObjectDefineProperty(e, "domain", {
        __proto__: null,
        configurable: !0,
        enumerable: !1,
        value: d,
        writable: !0
      }), e.domainThrown = !1;
    d.emit("error", e);
  }
  return d.add = function(emitter) {
    emitter.on("error", emitError);
  }, d.remove = function(emitter) {
    emitter.removeListener("error", emitError);
  }, d.bind = function(fn) {
    return function() {
      var args = Array.prototype.slice.call(arguments);
      try {
        fn.apply(null, args);
      } catch (err) {
        emitError(err);
      }
    };
  }, d.intercept = function(fn) {
    return function(err) {
      if (err)
        emitError(err);
      else {
        var args = Array.prototype.slice.call(arguments, 1);
        try {
          fn.apply(null, args);
        } catch (err) {
          emitError(err);
        }
      }
    };
  }, d.run = function(fn, ...args) {
    this.enter();
    try {
      return fn.apply(this, args);
    } catch (err) {
      emitError(err);
    } finally {
      this.exit();
    }
  }, d.dispose = function() {
    return this.removeAllListeners(), this;
  }, d.enter = function() {
    return stack.push(this), domain.active = process.domain = this, this;
  }, d.exit = function() {
    let index = stack.lastIndexOf(this);
    if (index === -1)
      return this;
    return stack.splice(index, stack.length), domain.active = process.domain = stack.length ? stack[stack.length - 1] : null, this;
  }, d;
};
var stack = [];
domain._stack = stack;
domain.active = null;
var in_default = domain;
module.exports = in_default;
