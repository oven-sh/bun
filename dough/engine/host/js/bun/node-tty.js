// From Bun's src/js/node/tty by tools/port-node.ts
"use strict";
const { $natives, $private, $toClass } = require("internal/node-natives");
var {
  setRawMode: ttySetMode,
  isatty,
  getWindowSize: _getWindowSize,
  rawModeStateSize
} = $natives.createBunTTYFunctions, { validateInteger } = require("internal/bun/validators"), kRawModeState = Symbol("rawModeState");
function ReadStream(fd) {
  if (!(this instanceof ReadStream))
    return new ReadStream(fd);
  require("internal/bun/fs/streams").ReadStream.apply(this, ["", { fd }]), this.isRaw = !1, this.isTTY = isatty(fd);
}
function setUpReadStream() {
  return $toClass(ReadStream, "ReadStream", require("internal/bun/fs/streams").ReadStream), Object.defineProperty(ReadStream, "prototype", prototypeOfReadStream), ReadStream;
}
var prototypeOfReadStream = {
  get() {
    let Prototype = Object.create(require("internal/bun/fs/streams").ReadStream.prototype);
    return Prototype.ref = function() {
      let source = this[$private.bunNativePtr];
      if (source?.updateRef)
        source.updateRef(!0);
      return this;
    }, Prototype.unref = function() {
      let source = this[$private.bunNativePtr];
      if (source?.updateRef)
        source.updateRef(!1);
      return this;
    }, Prototype.setRawMode = function(flag) {
      flag = !!flag;
      let state = this[kRawModeState] ??= new Uint8Array(rawModeStateSize), err = ttySetMode(this.fd, flag, state);
      if (err)
        return this.emit("error", Error("setRawMode failed with errno: " + err)), this;
      return this.isRaw = flag, this;
    }, Prototype._destroy = function(err, cb) {
      if (isStdio(this.fd))
        return cb(err);
      require("internal/bun/fs/streams").ReadStream.prototype._destroy.call(this, err, cb);
    }, Object.defineProperty(ReadStream, "prototype", { value: Prototype }), Prototype;
  },
  enumerable: !0,
  configurable: !0
};
function WriteStream(fd) {
  if (!(this instanceof WriteStream))
    return new WriteStream(fd);
  if (require("internal/bun/fs/streams").WriteStream.call(this, null, { fd, [$private.fastPath]: !0, autoClose: !1 }), this.columns = void 0, this.rows = void 0, this.isTTY = isatty(this.fd), this.isTTY) {
    let windowSizeArray = [0, 0];
    if (_getWindowSize(fd, windowSizeArray) === !0)
      this.columns = windowSizeArray[0], this.rows = windowSizeArray[1];
  }
}
Object.defineProperty(WriteStream, "prototype", {
  get() {
    let Prototype = Object.create(require("internal/bun/fs/streams").WriteStream.prototype);
    return Object.defineProperty(WriteStream, "prototype", { value: Prototype }), WriteStream.prototype._destroy = function(err, cb) {
      if (isStdio(this.fd) && !this[require("internal/bun/fs/streams").kWriteStreamFastPath])
        return this.fd = null, cb(err);
      require("internal/bun/fs/streams").WriteStream.prototype._destroy.call(this, err, cb);
    }, WriteStream.prototype._refreshSize = function() {
      let oldCols = this.columns, oldRows = this.rows, windowSizeArray = [0, 0];
      if (_getWindowSize(this.fd, windowSizeArray) === !0) {
        if (oldCols !== windowSizeArray[0] || oldRows !== windowSizeArray[1])
          this.columns = windowSizeArray[0], this.rows = windowSizeArray[1], this.emit("resize");
      }
    }, WriteStream.prototype.clearLine = function(dir, cb) {
      return require("readline").clearLine(this, dir, cb);
    }, WriteStream.prototype.clearScreenDown = function(cb) {
      return require("readline").clearScreenDown(this, cb);
    }, WriteStream.prototype.cursorTo = function(x, y, cb) {
      return require("readline").cursorTo(this, x, y, cb);
    }, WriteStream.prototype.getColorDepth = function(env = process.env) {
      return require("internal/bun/tty").getColorDepth(env);
    }, WriteStream.prototype.getWindowSize = function() {
      return [this.columns, this.rows];
    }, WriteStream.prototype.hasColors = function(count, env) {
      if (env === void 0 && (count === void 0 || typeof count === "object" && count !== null))
        env = count, count = 16;
      else
        validateInteger(count, "count", 2);
      return count <= 2 ** this.getColorDepth(env);
    }, WriteStream.prototype.moveCursor = function(dx, dy, cb) {
      return require("readline").moveCursor(this, dx, dy, cb);
    }, WriteStream.prototype[Symbol.asyncIterator] = function() {
      return async function* () {}();
    }, Prototype;
  },
  enumerable: !0,
  configurable: !0
});
function isStdio(fd) {
  return fd != null && fd <= 2;
}
function materializeReadStream(value) {
  return Reflect.defineProperty(tty, "ReadStream", { value, writable: !0, configurable: !0 }), value;
}
var tty = {
  get ReadStream() {
    return materializeReadStream(setUpReadStream());
  },
  set ReadStream(value) {
    materializeReadStream(value);
  },
  WriteStream,
  isatty
}, in_default = tty;
module.exports = in_default;

// From src/js/node/tty.ts:
// The `getColorDepth` API got inspired by multiple sources such as
// https://github.com/chalk/supports-color,
// https://github.com/isaacs/color-support.
