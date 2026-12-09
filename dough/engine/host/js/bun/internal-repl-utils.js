// From Bun's src/js/internal/repl/utils by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, {
  ArrayPrototypeFilter,
  ArrayPrototypeIncludes,
  ArrayPrototypeMap,
  Boolean,
  FunctionPrototypeBind,
  MathMin,
  RegExpPrototypeExec,
  SafeSet,
  SafeStringIterator,
  StringPrototypeIndexOf,
  StringPrototypeLastIndexOf,
  StringPrototypeReplaceAll,
  StringPrototypeSlice,
  StringPrototypeToLowerCase,
  StringPrototypeTrim,
  Symbol
} = primordials, acorn = require("internal/estree"), { sendInspectorCommand, getBuiltinLibs } = require("internal/bun/repl/node-shims"), { ERR_INSPECTOR_NOT_AVAILABLE } = require("internal/bun/repl/node-errors").codes, { clearLine, clearScreenDown, cursorTo, moveCursor } = require("internal/bun/readline/callbacks"), { kIsMultiline, kSetLine } = require("internal/bun/readline/interface"), { commonPrefix, kSubstringSearch } = require("internal/bun/readline/utils"), { getStringWidth, inspect } = require("internal/bun/repl/node-inspect"), CJSModule = require("internal/bun/repl/node-shims").Module, vm = require("vm"), debug = require("internal/bun/repl/node-shims").debuglog("repl", (fn) => {
  debug = fn;
}), previewOptions = {
  colors: !1,
  depth: 1,
  showHidden: !1
}, { REPL_MODE_STRICT } = require("internal/bun/repl/mode");
function isRecoverableError(e, code) {
  if (RegExpPrototypeExec(/^\s*\{/, code) !== null && isRecoverableError(e, `(${code}`))
    return !0;
  return acorn.isIncomplete(code);
}
function setupPreview(repl, contextSymbol, bufferSymbol, active) {
  if (process.env.TERM === "dumb" || !active)
    return { showPreview() {}, clearPreview() {} };
  let inputPreview = null, previewCompletionCounter = 0, completionPreview = null, hasCompletions = !1, wrapped = !1, escaped = null;
  function getPreviewPos() {
    let displayPos = repl._getDisplayPos(`${repl.getPrompt()}${repl.line}`), cursorPos = repl.line.length !== repl.cursor ? repl.getCursorPos() : displayPos;
    return { displayPos, cursorPos };
  }
  function isCursorAtInputEnd() {
    let { cursorPos, displayPos } = getPreviewPos();
    return cursorPos.rows === displayPos.rows && cursorPos.cols === displayPos.cols;
  }
  let clearPreview = (key) => {
    if (inputPreview !== null) {
      let { displayPos, cursorPos } = getPreviewPos(), rows = displayPos.rows - cursorPos.rows + 1;
      moveCursor(repl.output, 0, rows), clearLine(repl.output), moveCursor(repl.output, 0, -rows), inputPreview = null;
    }
    if (completionPreview !== null) {
      let move = repl.line.length !== repl.cursor, pos, rows;
      if (move)
        pos = getPreviewPos(), cursorTo(repl.output, pos.displayPos.cols), rows = pos.displayPos.rows - pos.cursorPos.rows, moveCursor(repl.output, 0, rows);
      let totalLine = `${repl.getPrompt()}${repl.line}${completionPreview}`, newPos = repl._getDisplayPos(totalLine);
      if (newPos.rows === 0 || pos && pos.displayPos.rows === newPos.rows)
        clearLine(repl.output, 1);
      else
        clearScreenDown(repl.output);
      if (move)
        cursorTo(repl.output, pos.cursorPos.cols), moveCursor(repl.output, 0, -rows);
      if (!key.ctrl && !key.shift) {
        if (key.name === "escape") {
          if (escaped === null && key.meta)
            escaped = repl.line;
        } else if ((key.name === "return" || key.name === "enter") && !key.meta && escaped !== repl.line && isCursorAtInputEnd())
          repl._insertString(completionPreview);
      }
      completionPreview = null;
    }
    if (escaped !== repl.line)
      escaped = null;
  };
  function showCompletionPreview(line, insertPreview) {
    previewCompletionCounter++;
    let count = previewCompletionCounter;
    repl.completer(line, (error, data) => {
      if (count !== previewCompletionCounter)
        return;
      if (error) {
        debug("Error while generating completion preview", error);
        return;
      }
      let { 0: rawCompletions, 1: completeOn } = data;
      if (!rawCompletions || rawCompletions.length === 0)
        return;
      hasCompletions = !0;
      let completions = ArrayPrototypeFilter(rawCompletions, Boolean), prefix = commonPrefix(completions);
      if (prefix.length <= completeOn.length)
        return;
      let suffix = StringPrototypeSlice(prefix, completeOn.length);
      if (insertPreview) {
        repl._insertString(suffix);
        return;
      }
      completionPreview = suffix;
      let result = repl.useColors ? `\x1B[90m${suffix}\x1B[39m` : ` // ${suffix}`, { cursorPos, displayPos } = getPreviewPos();
      if (repl.line.length !== repl.cursor)
        cursorTo(repl.output, displayPos.cols), moveCursor(repl.output, 0, displayPos.rows - cursorPos.rows);
      repl.output.write(result), cursorTo(repl.output, cursorPos.cols);
      let totalLine = `${repl.getPrompt()}${repl.line}${suffix}`, newPos = repl._getDisplayPos(totalLine), rows = newPos.rows - cursorPos.rows - (newPos.cols === 0 ? 1 : 0);
      moveCursor(repl.output, 0, -rows);
    });
  }
  function isInStrictMode(repl) {
    return repl.replMode === REPL_MODE_STRICT || ArrayPrototypeIncludes(ArrayPrototypeMap(process.execArgv, (e) => StringPrototypeReplaceAll(StringPrototypeToLowerCase(e), "_", "-")), "--use-strict");
  }
  function getInputPreview(input, callback) {
    if (!wrapped && input[0] === "{" && input[input.length - 1] !== ";" && isValidSyntax(input))
      input = `(${input})`, wrapped = !0;
    sendInspectorCommand((session) => {
      session.post("Runtime.evaluate", {
        expression: input,
        throwOnSideEffect: !0,
        timeout: 333,
        contextId: repl[contextSymbol]
      }, (error, preview) => {
        if (error) {
          callback(error);
          return;
        }
        let { result } = preview;
        if (result.value !== void 0)
          callback(null, inspect(result.value, previewOptions));
        else if (preview.exceptionDetails && (result.className === "EvalError" || result.className === "SyntaxError" || result.className === "ReferenceError" && (hasCompletions || !isInStrictMode(repl))))
          callback(null, null);
        else if (result.objectId) {
          let inspectOptions = inspect({
            ...repl.writer.options,
            colors: !1,
            depth: 1,
            compact: !0,
            breakLength: 1 / 0
          }, previewOptions);
          session.post("Runtime.callFunctionOn", {
            functionDeclaration: `(v) =>
                    Reflect
                    .getOwnPropertyDescriptor(globalThis, 'util')
                    .get().inspect(v, ${inspectOptions})`,
            objectId: result.objectId,
            arguments: [result]
          }, (error, preview) => {
            if (error)
              callback(error);
            else
              callback(null, preview.result.value);
          });
        } else
          callback(null, result.unserializableValue || result.type);
      });
    }, () => callback(new ERR_INSPECTOR_NOT_AVAILABLE));
  }
  let showPreview = (showCompletion = !0) => {
    if (inputPreview !== null || repl[kIsMultiline] || !repl.isCompletionEnabled || !process.features.inspector)
      return;
    let line = StringPrototypeTrim(repl.line);
    if (line === "")
      return;
    if (hasCompletions = !1, showCompletion)
      showCompletionPreview(repl.line, !1);
    if (repl[bufferSymbol])
      return;
    let inputPreviewCallback = (error, inspected) => {
      if (inspected == null)
        return;
      if (wrapped = !1, line === inspected)
        return;
      if (error) {
        debug("Error while generating preview", error);
        return;
      }
      if (inspected === "undefined" && (!repl.useColors || repl.ignoreUndefined))
        return;
      inputPreview = inspected;
      let maxColumns = MathMin(repl.columns, 250);
      if (inspected.length * 2 >= maxColumns && getStringWidth(inspected) > maxColumns) {
        maxColumns -= 4 + (repl.useColors ? 0 : 3);
        let res = "";
        for (let char of new SafeStringIterator(inspected)) {
          if (maxColumns -= getStringWidth(char), maxColumns < 0)
            break;
          res += char;
        }
        inspected = `${res}...`;
      }
      let lineBreakMatch = RegExpPrototypeExec(/[\r\n\v]/, inspected);
      if (lineBreakMatch !== null)
        inspected = `${StringPrototypeSlice(inspected, 0, lineBreakMatch.index)}`;
      let result = repl.useColors ? `\x1B[90m${inspected}\x1B[39m` : `// ${inspected}`, { cursorPos, displayPos } = getPreviewPos(), rows = displayPos.rows - cursorPos.rows;
      moveCursor(repl.output, 0, rows), repl.output.write(`
${result}`), cursorTo(repl.output, cursorPos.cols), moveCursor(repl.output, 0, -rows - 1);
    }, previewLine = line;
    if (completionPreview !== null && isCursorAtInputEnd() && escaped !== repl.line)
      previewLine += completionPreview;
    if (getInputPreview(previewLine, inputPreviewCallback), wrapped)
      getInputPreview(previewLine, inputPreviewCallback);
    wrapped = !1;
  }, originalRefresh = FunctionPrototypeBind(repl._refreshLine, repl);
  repl._refreshLine = () => {
    inputPreview = null, originalRefresh(), showPreview();
  };
  let insertCompletionPreview = !0, originalMoveCursor = FunctionPrototypeBind(repl._moveCursor, repl);
  repl._moveCursor = (dx) => {
    let currentCursor = repl.cursor;
    if (originalMoveCursor(dx), currentCursor + dx > repl.line.length && typeof repl.completer === "function" && insertCompletionPreview)
      showCompletionPreview(repl.line, !0);
  };
  let originalClearLine = FunctionPrototypeBind(repl.clearLine, repl);
  return repl.clearLine = () => {
    insertCompletionPreview = !1, originalClearLine(), insertCompletionPreview = !0;
  }, { showPreview, clearPreview };
}
function setupReverseSearch(repl) {
  if (process.env.TERM === "dumb")
    return {
      reverseSearch() {
        return !1;
      }
    };
  let alreadyMatched = new SafeSet, labels = {
    r: "bck-i-search: ",
    s: "fwd-i-search: "
  }, isInReverseSearch = !1, historyIndex = -1, input = "", cursor = -1, dir = "r", lastMatch = -1, lastCursor = -1, promptPos;
  function checkAndSetDirectionKey(keyName) {
    if (!labels[keyName])
      return !1;
    if (dir !== keyName)
      alreadyMatched.clear(), dir = keyName;
    return !0;
  }
  function goToNextHistoryIndex() {
    alreadyMatched.add(repl.history[historyIndex]), historyIndex += dir === "r" ? 1 : -1, cursor = -1;
  }
  function search() {
    if (input === "") {
      print(repl.line, `${labels[dir]}_`);
      return;
    }
    if (dir === "r") {
      if (historyIndex < 0)
        historyIndex = 0;
    } else if (historyIndex >= repl.history.length)
      historyIndex = repl.history.length - 1;
    while (historyIndex >= 0 && historyIndex < repl.history.length) {
      let entry = repl.history[historyIndex];
      if (alreadyMatched.has(entry)) {
        historyIndex += dir === "r" ? 1 : -1;
        continue;
      }
      if (dir === "r") {
        if (cursor === -1)
          cursor = entry.length;
        cursor = StringPrototypeLastIndexOf(entry, input, cursor - 1);
      } else
        cursor = StringPrototypeIndexOf(entry, input, cursor + 1);
      if (cursor === -1)
        goToNextHistoryIndex();
      else {
        if (repl.useColors) {
          let start = StringPrototypeSlice(entry, 0, cursor), end = StringPrototypeSlice(entry, cursor + input.length);
          entry = `${start}\x1B[4m${input}\x1B[24m${end}`;
        }
        if (print(entry, `${labels[dir]}${input}_`, cursor), lastMatch = historyIndex, lastCursor = cursor, dir === "r" && cursor === 0 || dir === "s" && entry.length === cursor + input.length)
          goToNextHistoryIndex();
        return;
      }
    }
    print(repl.line, `failed-${labels[dir]}${input}_`);
  }
  function print(outputLine, inputLine, cursor = repl.cursor) {
    let rows = 0;
    if (lastMatch !== -1) {
      let line = StringPrototypeSlice(repl.history[lastMatch], 0, lastCursor);
      rows = repl._getDisplayPos(`${repl.getPrompt()}${line}`).rows, cursorTo(repl.output, promptPos.cols);
    } else if (isInReverseSearch && repl.line !== "")
      rows = repl.getCursorPos().rows, cursorTo(repl.output, promptPos.cols);
    if (rows !== 0)
      moveCursor(repl.output, 0, -rows);
    if (isInReverseSearch)
      clearScreenDown(repl.output), repl.output.write(`${outputLine}
${inputLine}`);
    else
      repl.output.write(`
${inputLine}`);
    lastMatch = -1;
    let prompt = repl.getPrompt(), cursorLine = prompt + StringPrototypeSlice(outputLine, 0, cursor), cursorPos = repl._getDisplayPos(cursorLine), outputPos = repl._getDisplayPos(`${prompt}${outputLine}`), inputPos = repl._getDisplayPos(inputLine);
    rows = -1 - (inputPos.rows - (inputPos.cols === 0 ? 1 : 0)) - (outputPos.rows - cursorPos.rows), moveCursor(repl.output, 0, rows), cursorTo(repl.output, cursorPos.cols);
  }
  function reset(string) {
    if (isInReverseSearch = string !== void 0, !isInReverseSearch) {
      if (lastMatch !== -1)
        repl[kSetLine](repl.history[lastMatch]), repl.cursor = lastCursor, repl.historyIndex = lastMatch;
      if (lastMatch = -1, cursorTo(repl.output, promptPos.cols), moveCursor(repl.output, 0, promptPos.rows), clearScreenDown(repl.output), repl.line !== "") {
        if (repl.output.write(repl.line), repl.line.length !== repl.cursor) {
          let { cols, rows } = repl.getCursorPos();
          cursorTo(repl.output, cols), moveCursor(repl.output, 0, rows);
        }
      }
    }
    input = string || "", cursor = -1, historyIndex = repl.historyIndex, alreadyMatched.clear();
  }
  function reverseSearch(string, key) {
    if (!isInReverseSearch) {
      if (key.ctrl && checkAndSetDirectionKey(key.name))
        historyIndex = repl.historyIndex, promptPos = repl._getDisplayPos(`${repl.getPrompt()}`), print(repl.line, `${labels[dir]}_`), isInReverseSearch = !0;
    } else if (key.ctrl && checkAndSetDirectionKey(key.name))
      search();
    else if (key.name === "backspace" || key.ctrl && (key.name === "h" || key.name === "w"))
      reset(StringPrototypeSlice(input, 0, input.length - 1)), search();
    else if (key.ctrl && key.name === "c" || key.name === "escape")
      return lastMatch = -1, reset(), !0;
    else if (key.ctrl || key.meta || key.name === "return" || key.name === "enter" || typeof string !== "string" || string === "")
      reset(), repl[kSubstringSearch] = "";
    else
      reset(`${input}${string}`), search();
    return isInReverseSearch;
  }
  return { reverseSearch };
}
var startsWithBraceRegExp = /^\s*{/, endsWithSemicolonRegExp = /;\s*$/;
function isValidSyntax(input) {
  try {
    return acorn.Parser.parse(input, {
      ecmaVersion: "latest",
      allowAwaitOutsideFunction: !0
    }), !0;
  } catch {
    try {
      return acorn.Parser.parse(`_=${input}`, {
        ecmaVersion: "latest",
        allowAwaitOutsideFunction: !0
      }), !0;
    } catch {
      return !1;
    }
  }
}
function isObjectLiteral(code) {
  return RegExpPrototypeExec(startsWithBraceRegExp, code) !== null && RegExpPrototypeExec(endsWithSemicolonRegExp, code) === null;
}
var kContextId = Symbol("contextId"), path = require("path");
function fixReplRequire(replModule) {
  try {
    replModule.filename = path.resolve("repl");
  } catch {
    let dirname = path.dirname(process.execPath);
    replModule.filename = path.resolve(dirname, "repl");
  }
  replModule.paths = CJSModule._nodeModulePaths(replModule.filename);
}
var nextREPLResourceNumber = 1;
function getREPLResourceName() {
  return `REPL${nextREPLResourceNumber++}`;
}
var globalBuiltins = new SafeSet(vm.runInNewContext("Object.getOwnPropertyNames(globalThis)")), _builtinLibs = getBuiltinLibs().slice();
function getReplBuiltinLibs() {
  return _builtinLibs;
}
function setReplBuiltinLibs(value) {
  _builtinLibs = value;
}
__node_module__.exports = {
  isRecoverableError,
  kStandaloneREPL: Symbol("kStandaloneREPL"),
  setupPreview,
  setupReverseSearch,
  isObjectLiteral,
  isValidSyntax,
  kContextId,
  getREPLResourceName,
  globalBuiltins,
  getReplBuiltinLibs,
  setReplBuiltinLibs,
  fixReplRequire
};
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/internal/repl/utils.ts:
// Ported from Node.js v26.3.0 lib/internal/repl/utils.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
