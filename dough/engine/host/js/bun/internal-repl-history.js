// From Bun's src/js/internal/repl/history by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, {
  ArrayPrototypeIndexOf,
  ArrayPrototypeJoin,
  ArrayPrototypePop,
  ArrayPrototypeShift,
  ArrayPrototypeSplice,
  ArrayPrototypeUnshift,
  Boolean,
  RegExpPrototypeSymbolSplit,
  StringPrototypeStartsWith,
  StringPrototypeTrim
} = primordials, { validateNumber, validateArray } = require("internal/bun/validators"), debug = (...args) => (debug = require("util").debuglog("repl"), debug(...args)), { clearTimeout, setTimeout } = require("timers"), { reverseString } = require("internal/bun/readline/utils"), kDebounceHistoryMS = 15, kHistorySize = 30, kTimer = Symbol("_kTimer"), kWriting = Symbol("_kWriting"), kPending = Symbol("_kPending"), kRemoveHistoryDuplicates = Symbol("_kRemoveHistoryDuplicates"), kHistoryHandle = Symbol("_kHistoryHandle"), kHistoryPath = Symbol("_kHistoryPath"), kContext = Symbol("_kContext"), kIsFlushing = Symbol("_kIsFlushing"), kHistory = Symbol("_kHistory"), kSize = Symbol("_kSize"), kIndex = Symbol("_kIndex"), kNormalizeLineEndings = Symbol("_kNormalizeLineEndings"), kWriteToOutput = Symbol("_kWriteToOutput"), kOnLine = Symbol("_kOnLine"), kOnExit = Symbol("_kOnExit"), kInitializeHistory = Symbol("_kInitializeHistory"), kHandleHistoryInitError = Symbol("_kHandleHistoryInitError"), kHasWritePermission = Symbol("_kHasWritePermission"), kValidateOptions = Symbol("_kValidateOptions"), kResolveHistoryPath = Symbol("_kResolveHistoryPath"), kReplHistoryMessage = Symbol("_kReplHistoryMessage"), kFlushHistory = Symbol("_kFlushHistory"), kGetHistoryPath = Symbol("_kGetHistoryPath"), kCloseHandle = Symbol("_kCloseHandle");

class ReplHistory {
  constructor(context, options) {
    this[kValidateOptions](options), this[kHistoryPath] = ReplHistory[kGetHistoryPath](options), this[kContext] = context, this[kTimer] = null, this[kWriting] = !1, this[kPending] = !1, this[kRemoveHistoryDuplicates] = options.removeHistoryDuplicates || !1, this[kHistoryHandle] = null, this[kIsFlushing] = !1, this[kSize] = options.size ?? context.historySize ?? kHistorySize, this[kHistory] = options.history ?? [], this[kIndex] = -1;
  }
  initialize(onReadyCallback) {
    if (this[kHistoryPath] === "")
      return this.historyPrev = this[kContext]._historyPrev, this[kContext]._historyPrev = this[kReplHistoryMessage].bind(this), onReadyCallback(null, this[kContext]);
    if (!this[kResolveHistoryPath]())
      return ReplHistory[kWriteToOutput](this[kContext], `
Error: Could not get the home directory.
REPL session history will not be persisted.
`), this.historyPrev = this[kContext]._historyPrev, this[kContext]._historyPrev = this[kReplHistoryMessage].bind(this), onReadyCallback(null, this[kContext]);
    if (!this[kHasWritePermission]())
      return ReplHistory[kWriteToOutput](this[kContext], `
Access to FileSystemWrite is restricted.
REPL session history will not be persisted.
`), onReadyCallback(null, this[kContext]);
    this[kContext].pause(), this[kInitializeHistory](onReadyCallback).catch((err) => {
      this[kHandleHistoryInitError](err, onReadyCallback);
    });
  }
  addHistory(isMultiline, lastCommandErrored) {
    let line = this[kContext].line;
    if (line.length === 0)
      return "";
    if (this[kSize] === 0)
      return line;
    if (StringPrototypeTrim(line).length === 0)
      return line;
    if (isMultiline && this[kIndex] === -1)
      ArrayPrototypeShift(this[kHistory]);
    else if (lastCommandErrored)
      ArrayPrototypeShift(this[kHistory]);
    let normalizedLine = ReplHistory[kNormalizeLineEndings](line, `
`, "\r");
    if (this[kHistory].length === 0 || this[kHistory][0] !== normalizedLine) {
      if (this[kRemoveHistoryDuplicates]) {
        let dupIndex = ArrayPrototypeIndexOf(this[kHistory], normalizedLine);
        if (dupIndex !== -1)
          ArrayPrototypeSplice(this[kHistory], dupIndex, 1);
      }
      if (ArrayPrototypeUnshift(this[kHistory], normalizedLine), this[kHistory].length > this[kSize])
        ArrayPrototypePop(this[kHistory]);
    }
    this[kIndex] = -1;
    let finalLine = isMultiline ? reverseString(this[kHistory][0]) : this[kHistory][0];
    return this[kContext].emit("history", this[kHistory]), finalLine;
  }
  canNavigateToNext() {
    return this[kIndex] > -1 && this[kHistory].length > 0;
  }
  navigateToNext(substringSearch) {
    if (!this.canNavigateToNext())
      return null;
    let search = substringSearch || "", index = this[kIndex] - 1;
    while (index >= 0 && (!StringPrototypeStartsWith(this[kHistory][index], search) || this[kContext].line === this[kHistory][index]))
      index--;
    if (this[kIndex] = index, index === -1)
      return search;
    return ReplHistory[kNormalizeLineEndings](this[kHistory][index], "\r", `
`);
  }
  canNavigateToPrevious() {
    return this[kHistory].length !== this[kIndex] && this[kHistory].length > 0;
  }
  navigateToPrevious(substringSearch = "") {
    if (!this.canNavigateToPrevious())
      return null;
    let search = substringSearch || "", index = this[kIndex] + 1;
    while (index < this[kHistory].length && (!StringPrototypeStartsWith(this[kHistory][index], search) || this[kContext].line === this[kHistory][index]))
      index++;
    if (this[kIndex] = index, index === this[kHistory].length)
      return search;
    return ReplHistory[kNormalizeLineEndings](this[kHistory][index], "\r", `
`);
  }
  get size() {
    return this[kSize];
  }
  get isFlushing() {
    return this[kIsFlushing];
  }
  get history() {
    return this[kHistory];
  }
  set history(value) {
    this[kHistory] = value;
  }
  get index() {
    return this[kIndex];
  }
  set index(value) {
    this[kIndex] = value;
  }
  static [kGetHistoryPath](options) {
    let historyPath = options.filePath;
    if (typeof historyPath === "string")
      historyPath = StringPrototypeTrim(historyPath);
    return historyPath;
  }
  static [kNormalizeLineEndings](line, from, to) {
    return reverseString(line, from, to);
  }
  static [kWriteToOutput](context, message) {
    if (typeof context._writeToOutput === "function") {
      if (context._writeToOutput(message), typeof context._refreshLine === "function")
        context._refreshLine();
    }
  }
  [kResolveHistoryPath]() {
    if (!this[kHistoryPath])
      try {
        return this[kHistoryPath] = require("path").join(require("os").homedir(), ".node_repl_history"), this[kHistoryPath];
      } catch (err) {
        return debug(err.stack), null;
      }
    return this[kHistoryPath];
  }
  [kHasWritePermission]() {
    return !0;
  }
  [kValidateOptions](options) {
    if (typeof options.history < "u")
      validateArray(options.history, "history");
    if (typeof options.size < "u")
      validateNumber(options.size, "size", 0);
  }
  async[kInitializeHistory](onReadyCallback) {
    try {
      await (await require("fs").promises.open(this[kHistoryPath], "a+", 384)).close();
      let data;
      try {
        data = await require("fs").promises.readFile(this[kHistoryPath], "utf8");
      } catch (err) {
        return this[kHandleHistoryInitError](err, onReadyCallback);
      }
      if (data)
        this[kHistory] = RegExpPrototypeSymbolSplit(/\r?\n+/, data, this[kSize]);
      else
        this[kHistory] = [];
      validateArray(this[kHistory], "history");
      let handle = await require("fs").promises.open(this[kHistoryPath], "r+");
      this[kHistoryHandle] = handle, await handle.truncate(0), this[kContext].on("line", this[kOnLine].bind(this)), this[kContext].once("exit", this[kOnExit].bind(this)), this[kContext].once("flushHistory", () => {
        if (!this[kContext].closed)
          this[kContext].resume(), onReadyCallback(null, this[kContext]);
      }), await this[kFlushHistory]();
    } catch (err) {
      return await this[kCloseHandle](), this[kHandleHistoryInitError](err, onReadyCallback);
    }
  }
  [kHandleHistoryInitError](err, onReadyCallback) {
    return ReplHistory[kWriteToOutput](this[kContext], `
Error: Could not open history file.
REPL session history will not be persisted.
`), debug(err.stack), this.historyPrev = this[kContext]._historyPrev, this[kContext]._historyPrev = this[kReplHistoryMessage].bind(this), this[kContext].resume(), onReadyCallback(null, this[kContext]);
  }
  [kOnLine]() {
    if (this[kIsFlushing] = !0, this[kTimer])
      clearTimeout(this[kTimer]);
    this[kTimer] = setTimeout(() => this[kFlushHistory](), kDebounceHistoryMS);
  }
  async[kFlushHistory]() {
    if (this[kTimer] = null, this[kWriting]) {
      this[kPending] = !0;
      return;
    }
    this[kWriting] = !0;
    let historyData = ArrayPrototypeJoin(this[kHistory], `
`);
    try {
      if (await this[kHistoryHandle].write(historyData, 0, "utf8"), this[kWriting] = !1, this[kPending])
        this[kPending] = !1, this[kOnLine]();
      else if (this[kIsFlushing] = Boolean(this[kTimer]), !this[kIsFlushing])
        this[kContext].emit("flushHistory");
    } catch (err) {
      this[kWriting] = !1, debug("Error writing history file:", err);
    }
  }
  async[kOnExit]() {
    if (this[kIsFlushing]) {
      this[kContext].once("flushHistory", this[kOnExit].bind(this));
      return;
    }
    this[kContext].off("line", this[kOnLine].bind(this)), await this[kCloseHandle]();
  }
  async[kCloseHandle]() {
    if (this[kHistoryHandle] !== null) {
      let handle = this[kHistoryHandle];
      this[kHistoryHandle] = null;
      try {
        await handle.close();
      } catch (err) {
        debug("Error closing history file:", err);
      }
    }
  }
  closeHandle() {
    return this[kCloseHandle]();
  }
  [kReplHistoryMessage]() {
    if (this[kHistory].length === 0)
      ReplHistory[kWriteToOutput](this[kContext], `
Persistent history support disabled. Set the NODE_REPL_HISTORY environment
variable to a valid, user-writable path to enable.
`);
    return this[kContext]._historyPrev = this.historyPrev, this[kContext]._historyPrev();
  }
}
__node_module__.exports = {
  ReplHistory
};
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/internal/repl/history.ts:
// Ported from Node.js v26.3.0 lib/internal/repl/history.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
