// From Bun's src/js/internal/readline/interface by tools/port-node.ts
"use strict";
const { $toClass } = require("internal/node-natives");
var primordials = require("internal/bun/repl/node-primordials"), {
  ArrayFrom,
  ArrayPrototypeFilter,
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypePop,
  ArrayPrototypePush,
  ArrayPrototypeReverse,
  ArrayPrototypeShift,
  ArrayPrototypeUnshift,
  DateNow,
  FunctionPrototypeCall,
  MathCeil,
  MathFloor,
  MathMax,
  MathMaxApply,
  NumberIsFinite,
  ObjectDefineProperty,
  RegExpPrototypeExec,
  SafeStringIterator,
  StringPrototypeCodePointAt,
  StringPrototypeEndsWith,
  StringPrototypeIncludes,
  StringPrototypeRepeat,
  StringPrototypeReplaceAll,
  StringPrototypeSlice,
  StringPrototypeSplit,
  StringPrototypeStartsWith,
  SymbolDispose
} = primordials, SymbolAsyncIterator = Symbol.asyncIterator, {
  AbortError,
  codes: { ERR_INVALID_ARG_VALUE, ERR_USE_AFTER_CLOSE }
} = require("internal/bun/repl/node-errors"), { validateAbortSignal, validateString, validateUint32 } = require("internal/bun/validators"), { kEmptyObject } = require("internal/bun/shared"), nodeInspect = require("internal/bun/repl/node-inspect"), { getStringWidth, stripVTControlCharacters } = nodeInspect, EventEmitter = require("events"), { addAbortListener } = require("internal/bun/abort_listener"), { charLengthAt, charLengthLeft, commonPrefix, kSubstringSearch } = require("internal/bun/readline/utils"), emitKeypressEvents, kFirstEventParam, { clearScreenDown, cursorTo, moveCursor } = require("internal/bun/readline/callbacks"), { StringDecoder } = require("string_decoder"), ReplHistory;
var lineEnding = /\r?\n|\r(?!\n)|\u2028|\u2029/g, kLineObjectStream = Symbol("line object stream"), kQuestionCancel = Symbol("kQuestionCancel"), kQuestion = Symbol("kQuestion");
var kMultilinePrompt = Symbol("| "), kAddHistory = Symbol("_addHistory"), kBeforeEdit = Symbol("_beforeEdit"), kDecoder = Symbol("_decoder"), kDeleteLeft = Symbol("_deleteLeft"), kDeleteLineLeft = Symbol("_deleteLineLeft"), kDeleteLineRight = Symbol("_deleteLineRight"), kDeleteRight = Symbol("_deleteRight"), kDeleteWordLeft = Symbol("_deleteWordLeft"), kDeleteWordRight = Symbol("_deleteWordRight"), kGetDisplayPos = Symbol("_getDisplayPos"), kHistoryNext = Symbol("_historyNext"), kMoveDownOrHistoryNext = Symbol("_moveDownOrHistoryNext"), kHistoryPrev = Symbol("_historyPrev"), kMoveUpOrHistoryPrev = Symbol("_moveUpOrHistoryPrev"), kInsertString = Symbol("_insertString"), kLine = Symbol("_line"), kLine_buffer = Symbol("_line_buffer"), kKillRing = Symbol("_killRing"), kKillRingCursor = Symbol("_killRingCursor"), kMoveCursor = Symbol("_moveCursor"), kNormalWrite = Symbol("_normalWrite"), kOldPrompt = Symbol("_oldPrompt"), kOnLine = Symbol("_onLine"), kSetLine = Symbol("_setLine"), kPreviousKey = Symbol("_previousKey"), kPrompt = Symbol("_prompt"), kPushToKillRing = Symbol("_pushToKillRing"), kPushToUndoStack = Symbol("_pushToUndoStack"), kQuestionCallback = Symbol("_questionCallback"), kLastCommandErrored = Symbol("_lastCommandErrored"), kQuestionReject = Symbol("_questionReject"), kRedo = Symbol("_redo"), kRedoStack = Symbol("_redoStack"), kRefreshLine = Symbol("_refreshLine"), kSawKeyPress = Symbol("_sawKeyPress"), kSawReturnAt = Symbol("_sawReturnAt"), kSetRawMode = Symbol("_setRawMode"), kTabComplete = Symbol("_tabComplete"), kTabCompleter = Symbol("_tabCompleter"), kTtyWrite = Symbol("_ttyWrite"), kUndo = Symbol("_undo"), kUndoStack = Symbol("_undoStack"), kIsMultiline = Symbol("_isMultiline"), kWordLeft = Symbol("_wordLeft"), kWordRight = Symbol("_wordRight"), kWriteToOutput = Symbol("_writeToOutput"), kYank = Symbol("_yank"), kYanking = Symbol("_yanking"), kYankPop = Symbol("_yankPop"), kSavePreviousState = Symbol("_savePreviousState"), kRestorePreviousState = Symbol("_restorePreviousState"), kPreviousLine = Symbol("_previousLine"), kPreviousCursor = Symbol("_previousCursor"), kPreviousCursorCols = Symbol("_previousCursorCols"), kMultilineMove = Symbol("_multilineMove"), kPreviousPrevRows = Symbol("_previousPrevRows"), kAddNewLineOnTTY = Symbol("_addNewLineOnTTY");
function InterfaceConstructor(input, output, completer, terminal) {
  this[kSawReturnAt] = 0, this.isCompletionEnabled = !0, this[kSawKeyPress] = !1, this[kPreviousKey] = null, this.escapeCodeTimeout = 500, this.tabSize = 8, FunctionPrototypeCall(EventEmitter, this);
  let crlfDelay, prompt = "> ", signal;
  if (input?.input) {
    output = input.output, completer = input.completer, terminal = input.terminal, signal = input.signal;
    let historySize = input.historySize, history = input.history, removeHistoryDuplicates = input.removeHistoryDuplicates;
    if (input.tabSize !== void 0)
      validateUint32(input.tabSize, "tabSize", !0), this.tabSize = input.tabSize;
    if (input.prompt !== void 0)
      prompt = input.prompt;
    if (input.escapeCodeTimeout !== void 0)
      if (NumberIsFinite(input.escapeCodeTimeout))
        this.escapeCodeTimeout = input.escapeCodeTimeout;
      else
        throw new ERR_INVALID_ARG_VALUE("input.escapeCodeTimeout", this.escapeCodeTimeout);
    if (signal)
      validateAbortSignal(signal, "options.signal");
    crlfDelay = input.crlfDelay, input = input.input, input.size = historySize, input.history = history, input.removeHistoryDuplicates = removeHistoryDuplicates;
  }
  if (this.setupHistoryManager(input), completer !== void 0 && typeof completer !== "function")
    throw new ERR_INVALID_ARG_VALUE("completer", completer);
  if (terminal === void 0 && !(output === null || output === void 0))
    terminal = !!output.isTTY;
  let self = this;
  this.line = "", this[kIsMultiline] = !1, this[kSubstringSearch] = null, this.output = output, this.input = input, this[kUndoStack] = [], this[kRedoStack] = [], this[kPreviousCursorCols] = -1, this[kKillRing] = [], this[kKillRingCursor] = 0, this.crlfDelay = crlfDelay ? MathMax(100, crlfDelay) : 100, this.completer = completer, this.setPrompt(prompt), this.terminal = !!terminal;
  function onerror(err) {
    self.emit("error", err);
  }
  function ondata(data) {
    self[kNormalWrite](data);
  }
  function onend() {
    if (typeof self[kLine_buffer] === "string" && self[kLine_buffer].length > 0)
      self.emit("line", self[kLine_buffer]);
    self.close();
  }
  function ontermend() {
    if (typeof self.line === "string" && self.line.length > 0)
      self.emit("line", self.line);
    self.close();
  }
  function onkeypress(s, key) {
    if (self[kTtyWrite](s, key), key?.sequence) {
      let ch = StringPrototypeCodePointAt(key.sequence, 0);
      if (ch >= 55296 && ch <= 57343)
        self[kRefreshLine]();
    }
  }
  function onresize() {
    self[kRefreshLine]();
  }
  if (this[kLineObjectStream] = void 0, input.on("error", onerror), !this.terminal) {
    let onSelfCloseWithoutTerminal = function() {
      input.removeListener("data", ondata), input.removeListener("error", onerror), input.removeListener("end", onend);
    };
    input.on("data", ondata), input.on("end", onend), self.once("close", onSelfCloseWithoutTerminal), this[kDecoder] = new StringDecoder("utf8");
  } else {
    let onSelfCloseWithTerminal = function() {
      if (input.removeListener("keypress", onkeypress), input.removeListener("error", onerror), input.removeListener("end", ontermend), output !== null && output !== void 0)
        output.removeListener("resize", onresize);
    };
    if (emitKeypressEvents ??= require("internal/bun/readline/emitKeypressEvents"), emitKeypressEvents(input, this), input.on("keypress", onkeypress), input.on("end", ontermend), this[kSetRawMode](!0), this.terminal = !0, this.cursor = 0, output !== null && output !== void 0)
      output.on("resize", onresize);
    self.once("close", onSelfCloseWithTerminal);
  }
  if (signal) {
    let onAborted = () => self.close();
    if (signal.aborted)
      process.nextTick(onAborted);
    else {
      let disposable = addAbortListener(signal, onAborted);
      self.once("close", disposable[SymbolDispose]);
    }
  }
  this[kSetLine](""), input.resume();
}
$toClass(InterfaceConstructor, "InterfaceConstructor", EventEmitter);

class Interface extends InterfaceConstructor {
  get columns() {
    if (this.output?.columns)
      return this.output.columns;
    return 1 / 0;
  }
  setPrompt(prompt) {
    this[kPrompt] = prompt;
  }
  getPrompt() {
    return this[kPrompt];
  }
  setupHistoryManager(options) {
    if (ReplHistory ??= require("internal/bun/repl/history").ReplHistory, this.historyManager = new ReplHistory(this, options), options.onHistoryFileLoaded)
      this.historyManager.initialize(options.onHistoryFileLoaded);
    ObjectDefineProperty(this, "history", {
      __proto__: null,
      configurable: !0,
      enumerable: !0,
      get() {
        return this.historyManager.history;
      },
      set(newHistory) {
        return this.historyManager.history = newHistory;
      }
    }), ObjectDefineProperty(this, "historyIndex", {
      __proto__: null,
      configurable: !0,
      enumerable: !0,
      get() {
        return this.historyManager.index;
      },
      set(historyIndex) {
        return this.historyManager.index = historyIndex;
      }
    }), ObjectDefineProperty(this, "historySize", {
      __proto__: null,
      configurable: !0,
      enumerable: !0,
      get() {
        return this.historyManager.size;
      }
    }), ObjectDefineProperty(this, "isFlushing", {
      __proto__: null,
      configurable: !0,
      enumerable: !0,
      get() {
        return this.historyManager.isFlushing;
      }
    });
  }
  [kSetRawMode](mode) {
    let wasInRawMode = this.input.isRaw;
    if (typeof this.input.setRawMode === "function")
      this.input.setRawMode(mode);
    return wasInRawMode;
  }
  prompt(preserveCursor) {
    if (this.paused)
      this.resume();
    if (this.terminal && process.env.TERM !== "dumb") {
      if (!preserveCursor)
        this.cursor = 0;
      this[kRefreshLine]();
    } else
      this[kWriteToOutput](this[kPrompt]);
  }
  [kQuestion](query, cb) {
    if (this.closed)
      throw new ERR_USE_AFTER_CLOSE("readline");
    if (this[kQuestionCallback])
      this.prompt();
    else
      this[kOldPrompt] = this[kPrompt], this.setPrompt(query), this[kQuestionCallback] = cb, this.prompt();
  }
  [kSetLine](line = "") {
    this.line = line, this[kIsMultiline] = StringPrototypeIncludes(line, `
`);
  }
  [kOnLine](line) {
    if (this[kQuestionCallback]) {
      let cb = this[kQuestionCallback];
      this[kQuestionCallback] = null, this.setPrompt(this[kOldPrompt]), cb(line);
    } else
      this.emit("line", line);
  }
  [kBeforeEdit](oldText, oldCursor) {
    this[kPushToUndoStack](oldText, oldCursor);
  }
  [kQuestionCancel]() {
    if (this[kQuestionCallback])
      this[kQuestionCallback] = null, this.setPrompt(this[kOldPrompt]), this.clearLine();
  }
  [kWriteToOutput](stringToWrite) {
    if (validateString(stringToWrite, "stringToWrite"), this.output !== null && this.output !== void 0)
      this.output.write(stringToWrite);
  }
  [kAddHistory]() {
    return this.historyManager.addHistory(this[kIsMultiline], this[kLastCommandErrored]);
  }
  [kRefreshLine]() {
    let line = this[kPrompt] + this.line, dispPos = this[kGetDisplayPos](line), { cols: lineCols, rows: lineRows } = dispPos, cursorPos = this.getCursorPos(), prevRows = this.prevRows || 0;
    if (prevRows > 0)
      moveCursor(this.output, 0, -prevRows);
    if (cursorTo(this.output, 0), clearScreenDown(this.output), this[kIsMultiline]) {
      let lines = StringPrototypeSplit(this.line, `
`);
      this[kWriteToOutput](this[kPrompt] + lines[0]);
      for (let i = 1;i < lines.length; i++)
        this[kWriteToOutput](`
${kMultilinePrompt.description}` + lines[i]);
    } else
      this[kWriteToOutput](line);
    if (lineCols === 0)
      this[kWriteToOutput](" ");
    cursorTo(this.output, cursorPos.cols);
    let diff = lineRows - cursorPos.rows;
    if (diff > 0)
      moveCursor(this.output, 0, -diff);
    this.prevRows = cursorPos.rows;
  }
  close() {
    if (this.closed)
      return;
    if (this.pause(), this.terminal)
      this[kSetRawMode](!1);
    this.closed = !0, this.emit("close");
  }
  pause() {
    if (this.closed)
      throw new ERR_USE_AFTER_CLOSE("readline");
    if (this.paused)
      return;
    return this.input.pause(), this.paused = !0, this.emit("pause"), this;
  }
  resume() {
    if (this.closed)
      throw new ERR_USE_AFTER_CLOSE("readline");
    if (!this.paused)
      return;
    return this.input.resume(), this.paused = !1, this.emit("resume"), this;
  }
  write(d, key) {
    if (this.closed)
      throw new ERR_USE_AFTER_CLOSE("readline");
    if (this.paused)
      this.resume();
    if (this.terminal)
      this[kTtyWrite](d, key);
    else
      this[kNormalWrite](d);
  }
  [kNormalWrite](b) {
    if (b === void 0)
      return;
    let string = this[kDecoder].write(b);
    if (this[kSawReturnAt] && DateNow() - this[kSawReturnAt] <= this.crlfDelay) {
      if (StringPrototypeCodePointAt(string) === 10)
        string = StringPrototypeSlice(string, 1);
      this[kSawReturnAt] = 0;
    }
    let lines = binding.linesIn(this[kLine_buffer] || "", string);
    if (lines !== void 0) {
      this[kSawReturnAt] = StringPrototypeEndsWith(string, "\r") ? DateNow() : 0;
      let last = lines.length - 1;
      this[kLine_buffer] = lines[last];
      for (let i = 0;i < last; i++)
        this[kOnLine](lines[i]);
    } else if (string)
      if (this[kLine_buffer])
        this[kLine_buffer] += string;
      else
        this[kLine_buffer] = string;
  }
  [kInsertString](c) {
    if (this[kBeforeEdit](this.line, this.cursor), !this.isCompletionEnabled) {
      if (this.cursor < this.line.length) {
        let beg = StringPrototypeSlice(this.line, 0, this.cursor), end = StringPrototypeSlice(this.line, this.cursor, this.line.length);
        this.line = beg + c + end;
      } else
        this.line += c;
      this.cursor += c.length, this[kWriteToOutput](c);
      return;
    }
    if (this.cursor < this.line.length) {
      let beg = StringPrototypeSlice(this.line, 0, this.cursor), end = StringPrototypeSlice(this.line, this.cursor, this.line.length);
      this[kSetLine](beg + c + end), this.cursor += c.length, this[kRefreshLine]();
    } else {
      let oldPos = this.getCursorPos();
      this.line += c, this.cursor += c.length;
      let newPos = this.getCursorPos();
      if (oldPos.rows < newPos.rows)
        this[kRefreshLine]();
      else
        this[kWriteToOutput](c);
    }
  }
  async[kTabComplete](lastKeypressWasTab) {
    this.pause();
    let string = StringPrototypeSlice(this.line, 0, this.cursor), value;
    try {
      value = await this.completer(string);
    } catch (err) {
      this[kWriteToOutput](`Tab completion error: ${nodeInspect.inspect(err)}`);
      return;
    } finally {
      this.resume();
    }
    this[kTabCompleter](lastKeypressWasTab, value);
  }
  [kTabCompleter](lastKeypressWasTab, { 0: completions, 1: completeOn }) {
    if (!completions || completions.length === 0)
      return;
    let prefix = commonPrefix(ArrayPrototypeFilter(completions, (e) => e !== ""));
    if (StringPrototypeStartsWith(prefix, completeOn) && prefix.length > completeOn.length) {
      this[kInsertString](StringPrototypeSlice(prefix, completeOn.length));
      return;
    } else if (!StringPrototypeStartsWith(completeOn, prefix)) {
      this[kSetLine](StringPrototypeSlice(this.line, 0, this.cursor - completeOn.length) + prefix + StringPrototypeSlice(this.line, this.cursor, this.line.length)), this.cursor = this.cursor - completeOn.length + prefix.length, this[kRefreshLine]();
      return;
    }
    if (!lastKeypressWasTab)
      return;
    this[kBeforeEdit](this.line, this.cursor);
    let completionsWidth = ArrayPrototypeMap(completions, (e) => getStringWidth(e)), width = MathMaxApply(completionsWidth) + 2, maxColumns = MathFloor(this.columns / width) || 1;
    if (maxColumns === 1 / 0)
      maxColumns = 1;
    let output = `\r
`, lineIndex = 0, whitespace = 0;
    for (let i = 0;i < completions.length; i++) {
      let completion = completions[i];
      if (completion === "" || lineIndex === maxColumns)
        output += `\r
`, lineIndex = 0, whitespace = 0;
      else
        output += StringPrototypeRepeat(" ", whitespace);
      if (completion !== "")
        output += completion, whitespace = width - completionsWidth[i], lineIndex++;
      else
        output += `\r
`;
    }
    if (lineIndex !== 0)
      output += `\r
\r
`;
    this[kWriteToOutput](output), this[kRefreshLine]();
  }
  [kWordLeft]() {
    if (this.cursor > 0) {
      let leading = StringPrototypeSlice(this.line, 0, this.cursor), reversed = ArrayPrototypeJoin(ArrayPrototypeReverse(ArrayFrom(leading)), ""), match = RegExpPrototypeExec(/^\s*(?:[^\w\s]+|\w+)?/, reversed);
      this[kMoveCursor](-match[0].length);
    }
  }
  [kWordRight]() {
    if (this.cursor < this.line.length) {
      let trailing = StringPrototypeSlice(this.line, this.cursor), match = RegExpPrototypeExec(/^(?:\s+|[^\w\s]+|\w+)\s*/, trailing);
      this[kMoveCursor](match[0].length);
    }
  }
  [kDeleteLeft]() {
    if (this.cursor > 0 && this.line.length > 0) {
      this[kBeforeEdit](this.line, this.cursor);
      let charSize = charLengthLeft(this.line, this.cursor);
      this.line = StringPrototypeSlice(this.line, 0, this.cursor - charSize) + StringPrototypeSlice(this.line, this.cursor, this.line.length), this.cursor -= charSize, this[kRefreshLine]();
    }
  }
  [kDeleteRight]() {
    if (this.cursor < this.line.length) {
      this[kBeforeEdit](this.line, this.cursor);
      let charSize = charLengthAt(this.line, this.cursor);
      this.line = StringPrototypeSlice(this.line, 0, this.cursor) + StringPrototypeSlice(this.line, this.cursor + charSize, this.line.length), this[kRefreshLine]();
    }
  }
  [kDeleteWordLeft]() {
    if (this.cursor > 0) {
      this[kBeforeEdit](this.line, this.cursor);
      let leading = StringPrototypeSlice(this.line, 0, this.cursor), reversed = ArrayPrototypeJoin(ArrayPrototypeReverse(ArrayFrom(leading)), ""), match = RegExpPrototypeExec(/^\s*(?:[^\w\s]+|\w+)?/, reversed);
      leading = StringPrototypeSlice(leading, 0, leading.length - match[0].length), this.line = leading + StringPrototypeSlice(this.line, this.cursor, this.line.length), this.cursor = leading.length, this[kRefreshLine]();
    }
  }
  [kDeleteWordRight]() {
    if (this.cursor < this.line.length) {
      this[kBeforeEdit](this.line, this.cursor);
      let trailing = StringPrototypeSlice(this.line, this.cursor), match = RegExpPrototypeExec(/^(?:\s+|\W+|\w+)\s*/, trailing);
      this.line = StringPrototypeSlice(this.line, 0, this.cursor) + StringPrototypeSlice(trailing, match[0].length), this[kRefreshLine]();
    }
  }
  [kDeleteLineLeft]() {
    this[kBeforeEdit](this.line, this.cursor);
    let del = StringPrototypeSlice(this.line, 0, this.cursor);
    this[kSetLine](StringPrototypeSlice(this.line, this.cursor)), this.cursor = 0, this[kPushToKillRing](del), this[kRefreshLine]();
  }
  [kDeleteLineRight]() {
    this[kBeforeEdit](this.line, this.cursor);
    let del = StringPrototypeSlice(this.line, this.cursor);
    this[kSetLine](StringPrototypeSlice(this.line, 0, this.cursor)), this[kPushToKillRing](del), this[kRefreshLine]();
  }
  [kPushToKillRing](del) {
    if (!del || del === this[kKillRing][0])
      return;
    ArrayPrototypeUnshift(this[kKillRing], del), this[kKillRingCursor] = 0;
    while (this[kKillRing].length > 32)
      ArrayPrototypePop(this[kKillRing]);
  }
  [kYank]() {
    if (this[kKillRing].length > 0)
      this[kYanking] = !0, this[kInsertString](this[kKillRing][this[kKillRingCursor]]);
  }
  [kYankPop]() {
    if (!this[kYanking])
      return;
    if (this[kKillRing].length > 1) {
      let lastYank = this[kKillRing][this[kKillRingCursor]];
      if (this[kKillRingCursor]++, this[kKillRingCursor] >= this[kKillRing].length)
        this[kKillRingCursor] = 0;
      let currentYank = this[kKillRing][this[kKillRingCursor]], head = StringPrototypeSlice(this.line, 0, this.cursor - lastYank.length), tail = StringPrototypeSlice(this.line, this.cursor);
      this[kSetLine](head + currentYank + tail), this.cursor = head.length + currentYank.length, this[kRefreshLine]();
    }
  }
  [kSavePreviousState]() {
    this[kPreviousLine] = this.line, this[kPreviousCursor] = this.cursor, this[kPreviousPrevRows] = this.prevRows;
  }
  [kRestorePreviousState]() {
    this[kSetLine](this[kPreviousLine]), this.cursor = this[kPreviousCursor], this.prevRows = this[kPreviousPrevRows];
  }
  clearLine() {
    this[kMoveCursor](1 / 0), this[kWriteToOutput](`\r
`), this[kSetLine](""), this.cursor = 0, this.prevRows = 0;
  }
  [kLine]() {
    this[kSavePreviousState]();
    let line = this[kAddHistory]();
    this[kUndoStack] = [], this[kRedoStack] = [], this.clearLine(), this[kOnLine](line);
  }
  [kAddNewLineOnTTY]() {
    this[kRestorePreviousState]();
    let originalLine = this.line, beforeCursor = StringPrototypeSlice(this.line, 0, this.cursor), afterCursor = StringPrototypeSlice(this.line, this.cursor, this.line.length);
    this[kSetLine](`${beforeCursor}
${afterCursor}`), this.cursor += 1;
    let hasContentAfterCursor = afterCursor.length > 0, cursorIsNotOnFirstLine = this.prevRows > 0, needsRewriteFirstLine = !1;
    if (hasContentAfterCursor) {
      let splitBeg = StringPrototypeSplit(beforeCursor, `
`);
      if (needsRewriteFirstLine = splitBeg.length < 2, cursorIsNotOnFirstLine) {
        let dy = StringPrototypeSplit(afterCursor, `
`).length + 1, dxEndOfLineAbove = (splitBeg[splitBeg.length - 2] || "").length + kMultilinePrompt.description.length;
        moveCursor(this.output, dxEndOfLineAbove, -dy), afterCursor = `${splitBeg[splitBeg.length - 1]}
${afterCursor}`;
      } else {
        let dy = StringPrototypeSplit(originalLine, `
`).length;
        moveCursor(this.output, 0, -dy);
      }
      if (clearScreenDown(this.output), cursorIsNotOnFirstLine)
        this[kWriteToOutput](`
`);
    }
    if (needsRewriteFirstLine)
      this[kWriteToOutput](`${this[kPrompt]}${beforeCursor}
${kMultilinePrompt.description}`);
    else
      this[kWriteToOutput](kMultilinePrompt.description);
    if (hasContentAfterCursor) {
      let oldCursor = this.getCursorPos(), formattedEndContent = StringPrototypeReplaceAll(afterCursor, `
`, `
${kMultilinePrompt.description}`);
      this[kWriteToOutput](formattedEndContent);
      let newCursor = this[kGetDisplayPos](this.line);
      moveCursor(this.output, oldCursor.cols - newCursor.cols, oldCursor.rows - newCursor.rows), this.prevRows = oldCursor.rows;
    } else
      this.prevRows = StringPrototypeSplit(this.line, `
`).length - 1;
  }
  [kPushToUndoStack](text, cursor) {
    if (ArrayPrototypePush(this[kUndoStack], { text, cursor }) > 2048)
      ArrayPrototypeShift(this[kUndoStack]);
  }
  [kUndo]() {
    if (this[kUndoStack].length <= 0)
      return;
    ArrayPrototypePush(this[kRedoStack], { text: this.line, cursor: this.cursor });
    let entry = ArrayPrototypePop(this[kUndoStack]);
    this[kSetLine](entry.text), this.cursor = entry.cursor, this[kRefreshLine]();
  }
  [kRedo]() {
    if (this[kRedoStack].length <= 0)
      return;
    ArrayPrototypePush(this[kUndoStack], { text: this.line, cursor: this.cursor });
    let entry = ArrayPrototypePop(this[kRedoStack]);
    this[kSetLine](entry.text), this.cursor = entry.cursor, this[kRefreshLine]();
  }
  [kMultilineMove](direction, splitLines, { rows, cols }) {
    let curr = splitLines[rows], down = direction === 1, adj = splitLines[rows + direction], promptLen = kMultilinePrompt.description.length, amountToMove, clamp = down ? curr.length - cols + promptLen + adj.length + 1 : -cols + 1;
    if (cols > adj.length + 1) {
      if (this[kPreviousCursorCols] === -1)
        this[kPreviousCursorCols] = cols;
      amountToMove = clamp;
    } else {
      if (down)
        amountToMove = curr.length + 1;
      else
        amountToMove = -adj.length - 1;
      if (this[kPreviousCursorCols] !== -1)
        if (this[kPreviousCursorCols] <= adj.length)
          amountToMove += this[kPreviousCursorCols] - cols, this[kPreviousCursorCols] = -1;
        else
          amountToMove = clamp;
    }
    this[kMoveCursor](amountToMove);
  }
  [kMoveDownOrHistoryNext]() {
    let cursorPos = this.getCursorPos(), splitLines = StringPrototypeSplit(this.line, `
`);
    if (this[kIsMultiline] && cursorPos.rows < splitLines.length - 1) {
      this[kMultilineMove](1, splitLines, cursorPos);
      return;
    }
    this[kPreviousCursorCols] = -1, this[kHistoryNext]();
  }
  [kHistoryNext]() {
    if (!this.historyManager.canNavigateToNext())
      return;
    this[kBeforeEdit](this.line, this.cursor), this[kSetLine](this.historyManager.navigateToNext(this[kSubstringSearch])), this.cursor = this.line.length, this[kRefreshLine]();
  }
  [kMoveUpOrHistoryPrev]() {
    let cursorPos = this.getCursorPos();
    if (this[kIsMultiline] && cursorPos.rows > 0) {
      let splitLines = StringPrototypeSplit(this.line, `
`);
      this[kMultilineMove](-1, splitLines, cursorPos);
      return;
    }
    this[kPreviousCursorCols] = -1, this[kHistoryPrev]();
  }
  [kHistoryPrev]() {
    if (!this.historyManager.canNavigateToPrevious())
      return;
    this[kBeforeEdit](this.line, this.cursor), this[kSetLine](this.historyManager.navigateToPrevious(this[kSubstringSearch])), this.cursor = this.line.length, this[kRefreshLine]();
  }
  [kGetDisplayPos](str) {
    let offset = 0, col = this.columns, rows = 0;
    str = stripVTControlCharacters(str);
    for (let char of new SafeStringIterator(str)) {
      if (char === `
`) {
        rows += MathCeil(offset / col) || 1, offset = this[kIsMultiline] ? kMultilinePrompt.description.length : 0;
        continue;
      }
      if (char === "\t") {
        offset += this.tabSize - offset % this.tabSize;
        continue;
      }
      let width = getStringWidth(char, !1);
      if (width === 0 || width === 1)
        offset += width;
      else {
        if ((offset + 1) % col === 0)
          offset++;
        offset += 2;
      }
    }
    let cols = offset % col;
    return rows += (offset - cols) / col, { cols, rows };
  }
  getCursorPos() {
    let strBeforeCursor = this[kPrompt] + StringPrototypeSlice(this.line, 0, this.cursor);
    return this[kGetDisplayPos](strBeforeCursor);
  }
  [kMoveCursor](dx) {
    if (dx === 0)
      return;
    let oldPos = this.getCursorPos();
    if (this.cursor += dx, this.cursor < 0)
      this.cursor = 0;
    else if (this.cursor > this.line.length)
      this.cursor = this.line.length;
    let newPos = this.getCursorPos();
    if (oldPos.rows === newPos.rows) {
      let diffWidth = newPos.cols - oldPos.cols;
      moveCursor(this.output, diffWidth, 0);
    } else
      this[kRefreshLine]();
  }
  [kTtyWrite](s, key) {
    let previousKey = this[kPreviousKey];
    key ||= kEmptyObject, this[kPreviousKey] = key;
    let shouldResetPreviousCursorCols = !0;
    if (!key.meta || key.name !== "y")
      this[kYanking] = !1;
    if ((key.name === "up" || key.name === "down") && !key.ctrl && !key.meta && !key.shift) {
      if (this[kSubstringSearch] === null && !this[kIsMultiline])
        this[kSubstringSearch] = StringPrototypeSlice(this.line, 0, this.cursor);
    } else if (this[kSubstringSearch] !== null) {
      if (this[kSubstringSearch] = null, this.history.length === this.historyIndex)
        this.historyIndex = -1;
    }
    if (typeof key.sequence === "string")
      switch (StringPrototypeCodePointAt(key.sequence, 0)) {
        case 31:
          this[kUndo]();
          return;
        case 30:
          this[kRedo]();
          return;
        default:
          break;
      }
    if (key.name === "escape")
      return;
    if (key.ctrl && key.shift)
      switch (key.name) {
        case "backspace":
          this[kDeleteLineLeft]();
          break;
        case "delete":
          this[kDeleteLineRight]();
          break;
      }
    else if (key.ctrl)
      switch (key.name) {
        case "c":
          if (this.listenerCount("SIGINT") > 0)
            this.emit("SIGINT");
          else
            this.close(), this[kQuestionReject]?.(new AbortError("Aborted with Ctrl+C"));
          break;
        case "h":
          this[kDeleteLeft]();
          break;
        case "d":
          if (this.cursor === 0 && this.line.length === 0)
            this.close(), this[kQuestionReject]?.(new AbortError("Aborted with Ctrl+D"));
          else if (this.cursor < this.line.length)
            this[kDeleteRight]();
          break;
        case "u":
          this[kDeleteLineLeft]();
          break;
        case "k":
          this[kDeleteLineRight]();
          break;
        case "a":
          this[kMoveCursor](-1 / 0);
          break;
        case "e":
          this[kMoveCursor](1 / 0);
          break;
        case "b":
          this[kMoveCursor](-charLengthLeft(this.line, this.cursor));
          break;
        case "f":
          this[kMoveCursor](+charLengthAt(this.line, this.cursor));
          break;
        case "l":
          cursorTo(this.output, 0, 0), clearScreenDown(this.output), this[kRefreshLine]();
          break;
        case "n":
          this[kHistoryNext]();
          break;
        case "p":
          this[kHistoryPrev]();
          break;
        case "y":
          this[kYank]();
          break;
        case "z":
          if (this.listenerCount("SIGTSTP") > 0)
            this.emit("SIGTSTP");
          else
            process.once("SIGCONT", () => {
              if (!this.paused)
                this.pause(), this.emit("SIGCONT");
              this[kSetRawMode](!0), this[kRefreshLine]();
            }), this[kSetRawMode](!1), process.kill(process.pid, "SIGTSTP");
          break;
        case "w":
        case "backspace":
          this[kDeleteWordLeft]();
          break;
        case "delete":
          this[kDeleteWordRight]();
          break;
        case "left":
          this[kWordLeft]();
          break;
        case "right":
          this[kWordRight]();
          break;
      }
    else if (key.meta)
      switch (key.name) {
        case "b":
          this[kWordLeft]();
          break;
        case "f":
          this[kWordRight]();
          break;
        case "d":
        case "delete":
          this[kDeleteWordRight]();
          break;
        case "backspace":
          this[kDeleteWordLeft]();
          break;
        case "y":
          this[kYankPop]();
          break;
      }
    else {
      if (this[kSawReturnAt] && key.name !== "enter")
        this[kSawReturnAt] = 0;
      switch (key.name) {
        case "return":
          this[kSawReturnAt] = DateNow(), this[kLine]();
          break;
        case "enter":
          if (this[kSawReturnAt] === 0 || DateNow() - this[kSawReturnAt] > this.crlfDelay)
            this[kLine]();
          this[kSawReturnAt] = 0;
          break;
        case "backspace":
          this[kDeleteLeft]();
          break;
        case "delete":
          this[kDeleteRight]();
          break;
        case "left":
          this[kMoveCursor](-charLengthLeft(this.line, this.cursor));
          break;
        case "right":
          this[kMoveCursor](+charLengthAt(this.line, this.cursor));
          break;
        case "home":
          this[kMoveCursor](-1 / 0);
          break;
        case "end":
          this[kMoveCursor](1 / 0);
          break;
        case "up":
          shouldResetPreviousCursorCols = !1, this[kMoveUpOrHistoryPrev]();
          break;
        case "down":
          shouldResetPreviousCursorCols = !1, this[kMoveDownOrHistoryNext]();
          break;
        case "tab":
          if (typeof this.completer === "function" && this.isCompletionEnabled) {
            let lastKeypressWasTab = previousKey && previousKey.name === "tab";
            this[kTabComplete](lastKeypressWasTab);
            break;
          }
        default:
          if (typeof s === "string" && s) {
            lineEnding.lastIndex = 0;
            let nextMatch, lastIndex = 0;
            while ((nextMatch = RegExpPrototypeExec(lineEnding, s)) !== null)
              this[kInsertString](StringPrototypeSlice(s, lastIndex, nextMatch.index)), { lastIndex } = lineEnding, this[kLine](), lineEnding.lastIndex = lastIndex;
            this[kInsertString](StringPrototypeSlice(s, lastIndex));
          }
      }
    }
    if (shouldResetPreviousCursorCols)
      this[kPreviousCursorCols] = -1;
  }
  [SymbolAsyncIterator]() {
    if (this[kLineObjectStream] === void 0)
      kFirstEventParam ??= Symbol.for("nodejs.kFirstEventParam"), this[kLineObjectStream] = EventEmitter.on(this, "line", {
        close: ["close"],
        highWaterMark: 1024,
        [kFirstEventParam]: !0
      });
    return this[kLineObjectStream];
  }
}
Interface.prototype[SymbolDispose] = ObjectDefineProperty(function() {
  this.close();
}, "name", { __proto__: null, configurable: !0, value: "[Symbol.dispose]" });
var in_default = {
  Interface,
  InterfaceConstructor,
  kAddHistory,
  kDecoder,
  kDeleteLeft,
  kDeleteLineLeft,
  kDeleteLineRight,
  kDeleteRight,
  kDeleteWordLeft,
  kDeleteWordRight,
  kGetDisplayPos,
  kHistoryNext,
  kHistoryPrev,
  kInsertString,
  kIsMultiline,
  kLine,
  kLine_buffer,
  kMoveCursor,
  kNormalWrite,
  kOldPrompt,
  kOnLine,
  kSetLine,
  kPreviousKey,
  kPrompt,
  kQuestion,
  kQuestionCallback,
  kQuestionCancel,
  kQuestionReject,
  kRefreshLine,
  kSawKeyPress,
  kSawReturnAt,
  kSetRawMode,
  kTabComplete,
  kTabCompleter,
  kTtyWrite,
  kWordLeft,
  kWordRight,
  kWriteToOutput,
  kMultilinePrompt,
  kAddNewLineOnTTY,
  kLastCommandErrored
};
module.exports = in_default;

// From src/js/internal/readline/interface.ts:
// Ported from Node.js v26.3.0 lib/internal/readline/interface.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
