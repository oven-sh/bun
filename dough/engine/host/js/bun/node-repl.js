// From Bun's src/js/node/repl by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, {
  ArrayPrototypeAt,
  ArrayPrototypeFilter,
  ArrayPrototypeForEach,
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypePop,
  ArrayPrototypePush,
  ArrayPrototypeShift,
  ArrayPrototypeSort,
  Boolean,
  Error: MainContextError,
  FunctionPrototypeBind,
  FunctionPrototypeCall,
  JSONStringify,
  MathMaxApply,
  NumberIsNaN,
  NumberParseFloat,
  ObjectAssign,
  ObjectDefineProperty,
  ObjectGetOwnPropertyDescriptor,
  ObjectGetOwnPropertyNames,
  ObjectKeys,
  Promise: Promise2,
  ReflectApply,
  RegExp,
  RegExpPrototypeExec,
  SafePromiseRace,
  SafeSet,
  StringPrototypeCharAt,
  StringPrototypeEndsWith,
  StringPrototypeIncludes,
  StringPrototypeRepeat,
  StringPrototypeSlice,
  StringPrototypeStartsWith,
  StringPrototypeTrim,
  Symbol,
  SyntaxError
} = primordials, { REPL_MODE_SLOPPY, REPL_MODE_STRICT } = require("internal/bun/repl/mode");

class Recoverable extends SyntaxError {
  constructor(err) {
    super();
    this.err = err;
  }
}
function start() {
  return loadImpl().start.apply(this, arguments);
}
function isValidSyntax() {
  return loadImpl().isValidSyntax.apply(this, arguments);
}
var _loaded;
function loadImpl() {
  if (_loaded)
    return _loaded;
  _loaded = { REPL_MODE_SLOPPY, REPL_MODE_STRICT, Recoverable };
  let { makeRequireFunction, addBuiltinLibsToObject } = require("internal/bun/repl/node-shims"), acorn = require("internal/estree"), acornWalk = require("internal/estree-walk"), {
    decorateErrorStack,
    isError,
    deprecate,
    SideEffectFreeRegExpPrototypeSymbolReplace,
    SideEffectFreeRegExpPrototypeSymbolSplit
  } = require("internal/bun/repl/node-shims"), { inspect } = require("internal/bun/repl/node-inspect"), vm = require("vm"), { runInThisContext, runInContext } = vm.Script.prototype, path = require("path"), fs = require("fs"), { Interface } = require("readline"), { commonPrefix } = require("internal/bun/readline/utils"), { Console } = require("console"), { shouldColorize } = require("internal/bun/repl/node-shims"), CJSModule = require("internal/bun/repl/node-shims").Module, { AsyncLocalStorage } = require("async_hooks");
  var debug = require("internal/bun/repl/node-shims").debuglog("repl", (fn) => {
    debug = fn;
  });
  let {
    codes: {
      ERR_CANNOT_WATCH_SIGINT,
      ERR_INVALID_ARG_VALUE,
      ERR_INVALID_REPL_EVAL_CONFIG,
      ERR_INVALID_REPL_INPUT,
      ERR_INVALID_STATE,
      ERR_MISSING_ARGS,
      ERR_SCRIPT_EXECUTION_INTERRUPTED
    },
    isErrorStackTraceLimitWritable
  } = require("internal/bun/repl/node-errors"), { sendInspectorCommand } = require("internal/bun/repl/node-shims"), { getOptionValue } = require("internal/bun/repl/node-shims"), { validateFunction, validateObject } = require("internal/bun/validators"), experimentalREPLAwait = getOptionValue("--experimental-repl-await"), pendingDeprecation = getOptionValue("--pending-deprecation"), {
    isRecoverableError,
    kStandaloneREPL,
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
  } = require("internal/bun/repl/utils"), _complete, { startSigintWatchdog, stopSigintWatchdog } = require("internal/bun/repl/node-shims"), { makeContextifyScript } = require("internal/bun/repl/node-shims"), { kMultilinePrompt, kAddNewLineOnTTY, kLastCommandErrored } = require("internal/bun/readline/interface"), processTopLevelAwait, parentModule = __node_module__, replContext = new AsyncLocalStorage, exceptionCaptureInstalled = !1;
  function replExceptionCaptureCallback(err) {
    let store = replContext.getStore();
    if (store?.replServer)
      return store.replServer._handleError(err) !== "unhandled";
  }
  function setupExceptionCapture() {
    if (exceptionCaptureInstalled)
      return;
    exceptionCaptureInstalled = !0, require("internal/bun/repl/node-shims").addUncaughtExceptionCaptureCallback(replExceptionCaptureCallback);
  }
  let kBufferedCommandSymbol = Symbol("bufferedCommand"), kLoadingSymbol = Symbol("loading");
  function processNewListener(event, listener) {
    if (event === "uncaughtException") {
      if (replContext.getStore()?.replServer)
        throw new ERR_INVALID_REPL_INPUT("Listeners for `uncaughtException` cannot be used in the REPL");
    }
  }
  let processNewListenerUseCount = 0;
  function addProcessNewListener() {
    if (processNewListenerUseCount++ === 0)
      process.prependListener("newListener", processNewListener);
  }
  function removeProcessNewListener() {
    if (--processNewListenerUseCount === 0)
      process.removeListener("newListener", processNewListener);
  }
  fixReplRequire(__node_module__);
  let writer = (obj) => inspect(obj, writer.options);
  writer.options = { ...inspect.defaultOptions, showProxy: !0 };
  let toDynamicImport = (codeLine) => {
    let dynamicImportStatement = "", ast = acorn.parse(codeLine, { __proto__: null, sourceType: "module", ecmaVersion: "latest" });
    return acornWalk.ancestor(ast, {
      ImportDeclaration(node) {
        let awaitDynamicImport = `await import(${JSONStringify(node.source.value)});`;
        if (node.specifiers.length === 0)
          dynamicImportStatement += awaitDynamicImport;
        else if (node.specifiers.length === 1 && node.specifiers[0].type === "ImportNamespaceSpecifier")
          dynamicImportStatement += `const ${node.specifiers[0].local.name} = ${awaitDynamicImport}`;
        else {
          let importNames = ArrayPrototypeJoin(ArrayPrototypeMap(node.specifiers, ({ local, imported }) => local.name === imported?.name ? local.name : `${imported?.name ?? "default"}: ${local.name}`), ", ");
          dynamicImportStatement += `const { ${importNames} } = ${awaitDynamicImport}`;
        }
      }
    }), dynamicImportStatement;
  };

  class REPLServer extends Interface {
    constructor(prompt, stream, eval_, useGlobal, ignoreUndefined, replMode) {
      let options;
      if (prompt !== null && typeof prompt === "object")
        options = { ...prompt }, stream = options.stream || options.socket, { eval: eval_ } = options, useGlobal = options.useGlobal, ignoreUndefined = options.ignoreUndefined, prompt = options.prompt, replMode = options.replMode;
      else
        options = {};
      if (!options.input && !options.output)
        stream ||= process, options.input = stream.stdin || stream, options.output = stream.stdout || stream;
      if (options.terminal === void 0)
        options.terminal = options.output.isTTY;
      if (options.terminal = !!options.terminal, options.terminal && options.useColors === void 0)
        options.useColors = shouldColorize(options.output);
      let preview = options.terminal && (options.preview !== void 0 ? !!options.preview : !eval_);
      super({
        input: options.input,
        output: options.output,
        completer: options.completer || completer,
        terminal: options.terminal,
        historySize: options.historySize,
        prompt
      });
      if (ObjectDefineProperty(this, "inputStream", {
        __proto__: null,
        get: pendingDeprecation ? deprecate(() => this.input, "repl.inputStream and repl.outputStream are deprecated. Use repl.input and repl.output instead", "DEP0141") : () => this.input,
        set: pendingDeprecation ? deprecate((val) => this.input = val, "repl.inputStream and repl.outputStream are deprecated. Use repl.input and repl.output instead", "DEP0141") : (val) => this.input = val,
        enumerable: !1,
        configurable: !0
      }), ObjectDefineProperty(this, "outputStream", {
        __proto__: null,
        get: pendingDeprecation ? deprecate(() => this.output, "repl.inputStream and repl.outputStream are deprecated. Use repl.input and repl.output instead", "DEP0141") : () => this.output,
        set: pendingDeprecation ? deprecate((val) => this.output = val, "repl.inputStream and repl.outputStream are deprecated. Use repl.input and repl.output instead", "DEP0141") : (val) => this.output = val,
        enumerable: !1,
        configurable: !0
      }), this.allowBlockingCompletions = !!options.allowBlockingCompletions, this.useColors = !!options.useColors, this._isStandalone = !!options[kStandaloneREPL], options.domain !== void 0)
        throw new ERR_INVALID_ARG_VALUE("options.domain", options.domain, "is no longer supported");
      if (this.useGlobal = !!useGlobal, this.ignoreUndefined = !!ignoreUndefined, this.replMode = replMode || _loaded.REPL_MODE_SLOPPY, this.underscoreAssigned = !1, this.last = void 0, this.underscoreErrAssigned = !1, this.lastError = void 0, this.breakEvalOnSigint = !!options.breakEvalOnSigint, this.editorMode = !1, this._userErrorHandler = options.handleError, this[kContextId] = void 0, this[kLastCommandErrored] = !1, this.breakEvalOnSigint && eval_)
        throw new ERR_INVALID_REPL_EVAL_CONFIG;
      if (options[kStandaloneREPL])
        _loaded.repl = this;
      else
        addProcessNewListener(), this.once("exit", removeProcessNewListener);
      setupExceptionCapture();
      let savedRegExMatches = ["", "", "", "", "", "", "", "", "", ""], sep = "\x00\x00\x00", regExMatcher = new RegExp(`^${sep}(.*)${sep}(.*)${sep}(.*)${sep}(.*)${sep}(.*)${sep}(.*)${sep}(.*)${sep}(.*)${sep}(.*)$`);
      eval_ ||= defaultEval;
      let self = this, pausedBuffer = [], paused = !1;
      function pause() {
        paused = !0;
      }
      function unpause() {
        if (!paused)
          return;
        paused = !1;
        let entry, tmpCompletionEnabled = self.isCompletionEnabled;
        while ((entry = ArrayPrototypeShift(pausedBuffer)) !== void 0) {
          let { 0: type, 1: payload, 2: isCompletionEnabled } = entry;
          switch (type) {
            case "key": {
              let { 0: d, 1: key } = payload;
              self.isCompletionEnabled = isCompletionEnabled, self._ttyWrite(d, key);
              break;
            }
            case "close":
              self.emit("exit");
              break;
          }
          if (paused)
            break;
        }
        self.isCompletionEnabled = tmpCompletionEnabled;
      }
      function defaultEval(code, context, file, cb) {
        let result, script, wrappedErr, err = null, wrappedCmd = !1, awaitPromise = !1, input = code;
        if (isObjectLiteral(code) && isValidSyntax(code))
          code = `(${StringPrototypeTrim(code)})
`, wrappedCmd = !0;
        let hostDefinedOptionId = Symbol(`eval:${file}`), parentURL;
        try {
          let { pathToFileURL } = require("url");
          parentURL = pathToFileURL(path.join(process.cwd(), "repl")).href;
        } catch {}
        async function importModuleDynamically(specifier, _, importAttributes, phase) {
          let cascadedLoader = require("internal/bun/repl/node-shims").getOrInitializeCascadedLoader();
          return cascadedLoader.import(specifier, parentURL, importAttributes, phase === "evaluation" ? cascadedLoader.kEvaluationPhase : cascadedLoader.kSourcePhase);
        }
        if (experimentalREPLAwait && StringPrototypeIncludes(code, "await")) {
          if (processTopLevelAwait === void 0)
            ({ processTopLevelAwait } = require("internal/bun/repl/await"));
          try {
            let potentialWrappedCode = processTopLevelAwait(code);
            if (potentialWrappedCode !== null)
              code = potentialWrappedCode, wrappedCmd = !0, awaitPromise = !0;
          } catch (e) {
            let recoverableError = !1;
            if (e.name === "SyntaxError") {
              let fallbackCode = SideEffectFreeRegExpPrototypeSymbolReplace(/\bawait\b/g, code, "");
              try {
                makeContextifyScript(fallbackCode, file, 0, 0, void 0, !1, void 0, hostDefinedOptionId, importModuleDynamically);
              } catch (fallbackError) {
                if (isRecoverableError(fallbackError, fallbackCode))
                  recoverableError = !0, err = new Recoverable(e);
              }
            }
            if (!recoverableError)
              decorateErrorStack(e), err = e;
          }
        }
        if (code === `
`)
          return cb(null);
        if (err === null)
          while (!0) {
            try {
              if (self.replMode === _loaded.REPL_MODE_STRICT && RegExpPrototypeExec(/^\s*$/, code) === null)
                code = `'use strict'; void 0;
${code}`;
              script = makeContextifyScript(code, file, 0, 0, void 0, !1, void 0, hostDefinedOptionId, importModuleDynamically);
            } catch (e) {
              if (debug("parse error %j", code, e), wrappedCmd) {
                wrappedCmd = !1, awaitPromise = !1, code = input, wrappedErr = e;
                continue;
              }
              let error = wrappedErr || e;
              if (isRecoverableError(error, code))
                err = new Recoverable(error);
              else
                err = error;
            }
            break;
          }
        RegExpPrototypeExec(regExMatcher, ArrayPrototypeJoin(savedRegExMatches, sep));
        let finished = !1;
        function finishExecution(err, result) {
          if (finished)
            return;
          finished = !0;
          for (let idx = 1;idx < savedRegExMatches.length; idx += 1)
            savedRegExMatches[idx] = RegExp[`$${idx}`];
          cb(err, result);
        }
        if (!err) {
          let previouslyInRawMode;
          if (self.breakEvalOnSigint) {
            if (!startSigintWatchdog())
              throw new ERR_CANNOT_WATCH_SIGINT;
            previouslyInRawMode = self._setRawMode(!1);
          }
          try {
            try {
              let scriptOptions = {
                displayErrors: !1,
                breakOnSigint: self.breakEvalOnSigint
              };
              if (self.useGlobal)
                result = FunctionPrototypeCall(runInThisContext, script, scriptOptions);
              else
                result = FunctionPrototypeCall(runInContext, script, context, scriptOptions);
            } finally {
              if (self.breakEvalOnSigint) {
                if (self._setRawMode(previouslyInRawMode), stopSigintWatchdog())
                  self.emit("SIGINT");
              }
            }
          } catch (e) {
            if (err = e, process.domain?.listenerCount("error") > 0) {
              debug("domain handling error"), process.domain.emit("error", err);
              return;
            }
            debug("not recoverable, handle error"), self._handleError(err);
            return;
          }
          if (awaitPromise && !err) {
            let sigintListener;
            pause();
            let promise = result;
            if (self.breakEvalOnSigint) {
              let interrupt = new Promise2((resolve, reject) => {
                sigintListener = () => {
                  let tmp = MainContextError.stackTraceLimit;
                  if (isErrorStackTraceLimitWritable())
                    MainContextError.stackTraceLimit = 0;
                  let err = new ERR_SCRIPT_EXECUTION_INTERRUPTED;
                  if (isErrorStackTraceLimitWritable())
                    MainContextError.stackTraceLimit = tmp;
                  reject(err);
                }, prioritizedSigintQueue.add(sigintListener);
              });
              promise = SafePromiseRace([promise, interrupt]);
            }
            (async () => {
              try {
                let result = (await promise)?.value;
                finishExecution(null, result);
              } catch (err) {
                if (process.domain?.listenerCount("error") > 0)
                  debug("domain handling async error"), process.domain.emit("error", err);
                else
                  debug("not recoverable, handle error"), self._handleError(err);
              } finally {
                prioritizedSigintQueue.delete(sigintListener), unpause();
              }
            })();
          }
        }
        if (!awaitPromise || err)
          finishExecution(err, result);
      }
      let originalEval = eval_;
      ObjectDefineProperty(self, "eval", {
        __proto__: null,
        configurable: !0,
        enumerable: !0,
        writable: !0,
        value: function REPLEval(code, context, file, cb) {
          replContext.run({ replServer: self }, function REPLEvalInContext() {
            originalEval(code, context, file, cb);
          });
        }
      }), self.clearBufferedCommand();
      function completer(text, cb) {
        _complete ??= require("internal/bun/repl/completion").complete, FunctionPrototypeCall(_complete, self, text, self.editorMode ? self.completeOnEditorMode(cb) : cb);
      }
      if (self.resetContext(), this.commands = { __proto__: null }, defineDefaultCommands(this), self.writer = options.writer || _loaded.writer, self.writer === writer) {
        if (writer.options.colors = self.useColors, options[kStandaloneREPL])
          ObjectDefineProperty(inspect, "replDefaults", {
            __proto__: null,
            get() {
              return writer.options;
            },
            set(options) {
              return validateObject(options, "options"), ObjectAssign(writer.options, options);
            },
            enumerable: !0,
            configurable: !0
          });
      }
      function _parseREPLKeyword(keyword, rest) {
        let cmd = this.commands[keyword];
        if (cmd)
          return FunctionPrototypeCall(cmd.action, this, rest), !0;
        return !1;
      }
      self.on("close", function emitExit() {
        if (paused) {
          ArrayPrototypePush(pausedBuffer, ["close"]);
          return;
        }
        self.emit("exit");
      });
      let sawSIGINT = !1, sawCtrlD = !1, prioritizedSigintQueue = new SafeSet;
      self.on("SIGINT", function onSigInt() {
        if (prioritizedSigintQueue.size > 0) {
          for (let task of prioritizedSigintQueue)
            task();
          return;
        }
        let empty = self.line.length === 0;
        self.clearLine(), _turnOffEditorMode(self);
        let cmd = self[kBufferedCommandSymbol];
        if (!(cmd && cmd.length > 0) && empty) {
          if (sawSIGINT) {
            self.close(), sawSIGINT = !1;
            return;
          }
          self.output.write(`(To exit, press Ctrl+C again or Ctrl+D or type .exit)
`), sawSIGINT = !0;
        } else
          sawSIGINT = !1;
        self.clearBufferedCommand(), self.lines.level = [], self.displayPrompt();
      }), self.on("line", function onLine(cmd) {
        if (debug("line %j", cmd), cmd ||= "", sawSIGINT = !1, self.editorMode) {
          self[kBufferedCommandSymbol] += cmd + `
`;
          let matches = self._sawKeyPress && !self[kLoadingSymbol] ? RegExpPrototypeExec(/^\s+/, cmd) : null;
          if (matches) {
            let prefix = matches[0];
            self.write(prefix), self.line = prefix, self.cursor = prefix.length;
          }
          FunctionPrototypeCall(_memory, self, cmd);
          return;
        }
        let trimmedCmd = StringPrototypeTrim(cmd);
        if (trimmedCmd) {
          if (StringPrototypeCharAt(trimmedCmd, 0) === "." && StringPrototypeCharAt(trimmedCmd, 1) !== "." && NumberIsNaN(NumberParseFloat(trimmedCmd))) {
            let matches = RegExpPrototypeExec(/^\.([^\s]+)\s*(.*)$/, trimmedCmd), keyword = matches?.[1], rest = matches?.[2];
            if (FunctionPrototypeCall(_parseREPLKeyword, self, keyword, rest) === !0)
              return;
            if (!self[kBufferedCommandSymbol]) {
              self.output.write(`Invalid REPL keyword
`), finish(null);
              return;
            }
          }
        }
        let evalCmd = self[kBufferedCommandSymbol] + cmd + `
`;
        debug("eval %j", evalCmd);
        let { eval: selfEval } = self;
        ReflectApply(selfEval, self, [evalCmd, self.context, getREPLResourceName(), finish]);
        function finish(e, ret) {
          if (debug("finish", e, ret), FunctionPrototypeCall(_memory, self, cmd), e && !self[kBufferedCommandSymbol] && StringPrototypeStartsWith(StringPrototypeTrim(cmd), "npm ") && !(e instanceof Recoverable)) {
            self.output.write(`npm should be run outside of the Node.js REPL, in your normal shell.
(Press Ctrl+D to exit.)
`), self.displayPrompt();
            return;
          }
          if (e instanceof Recoverable && !sawCtrlD) {
            if (self.terminal)
              self[kAddNewLineOnTTY]();
            else
              self[kBufferedCommandSymbol] += cmd + `
`, self.displayPrompt();
            return;
          }
          if (e)
            self._handleError(e.err || e), self[kLastCommandErrored] = !0;
          if (self.clearBufferedCommand(), sawCtrlD = !1, !e && arguments.length === 2 && (!self.ignoreUndefined || ret !== void 0)) {
            if (!self.underscoreAssigned)
              self.last = ret;
            self.output.write(self.writer(ret) + `
`);
          }
          if (!self.closed && !e)
            self[kLastCommandErrored] = !1, self.displayPrompt();
        }
      }), self.on("SIGCONT", function onSigCont() {
        if (self.editorMode)
          self.output.write(`${self._initialPrompt}.editor
`), self.output.write(`// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)
`), self.output.write(`${self[kBufferedCommandSymbol]}
`), self.prompt(!0);
        else
          self.displayPrompt(!0);
      });
      let { reverseSearch } = setupReverseSearch(this), { clearPreview, showPreview } = setupPreview(this, kContextId, kBufferedCommandSymbol, preview), ttyWrite = FunctionPrototypeBind(self._ttyWrite, self);
      self._ttyWrite = (d, key) => {
        if (key ||= {}, paused && !(self.breakEvalOnSigint && key.ctrl && key.name === "c")) {
          ArrayPrototypePush(pausedBuffer, ["key", [d, key], self.isCompletionEnabled]);
          return;
        }
        if (!self.editorMode || !self.terminal) {
          if (key.ctrl && key.name === "d" && self.cursor === 0 && self.line.length === 0)
            self.clearLine();
          if (clearPreview(key), !reverseSearch(d, key)) {
            ttyWrite(d, key);
            let showCompletionPreview = key.name !== "escape";
            showPreview(showCompletionPreview);
          }
          return;
        }
        if (key.ctrl && !key.shift)
          switch (key.name) {
            case "d":
              _turnOffEditorMode(self), sawCtrlD = !0, ttyWrite(d, { name: "return" });
              break;
            case "n":
            case "p":
              break;
            default:
              ttyWrite(d, key);
          }
        else
          switch (key.name) {
            case "up":
            case "down":
              break;
            case "tab":
              self._previousKey = null, ttyWrite(d, key);
              break;
            default:
              ttyWrite(d, key);
          }
      }, self.displayPrompt();
    }
    setupHistory(historyConfig = {}, cb) {
      let options = typeof historyConfig === "string" ? { filePath: historyConfig } : historyConfig;
      if (typeof cb === "function")
        options.onHistoryFileLoaded = cb;
      this.setupHistoryManager(options);
    }
    clearBufferedCommand() {
      this[kBufferedCommandSymbol] = "";
    }
    _handleError(e) {
      if (debug("handle error"), this._userErrorHandler) {
        let state = this._userErrorHandler(e);
        if (state !== "ignore" && state !== "print" && state !== "unhandled")
          throw new ERR_INVALID_STATE(`External REPL error handler must return either "ignore", "print", or "unhandled", but received: ${state}`);
        if (state === "ignore")
          return;
        if (state === "unhandled")
          return "unhandled";
      }
      let errStack = "";
      if (typeof e === "object" && e !== null) {
        if (decorateErrorStack(e), isError(e)) {
          try {
            if (e.stack) {
              if (e.name === "SyntaxError") {
                e.stack = SideEffectFreeRegExpPrototypeSymbolReplace(/^\s+at\s.*\n?/gm, SideEffectFreeRegExpPrototypeSymbolReplace(/^REPL\d+:\d+\r?\n/, e.stack, ""), "");
                let importErrorStr = "Cannot use import statement outside a module";
                if (StringPrototypeIncludes(e.message, importErrorStr))
                  e.message = "Cannot use import statement inside the Node.js REPL, alternatively use dynamic import: " + toDynamicImport(ArrayPrototypeAt(this.lines, -1)), e.stack = SideEffectFreeRegExpPrototypeSymbolReplace(/SyntaxError:.*\n/, e.stack, `SyntaxError: ${e.message}
`);
              } else if (this.replMode === _loaded.REPL_MODE_STRICT)
                e.stack = SideEffectFreeRegExpPrototypeSymbolReplace(/(\s+at\s+REPL\d+:)(\d+)/, e.stack, (_, pre, line) => pre + (line - 1));
            }
          } catch {}
          if (errStack = this.writer(e), errStack[0] === "[" && errStack[errStack.length - 1] === "]")
            errStack = StringPrototypeSlice(errStack, 1, -1);
        }
      }
      if (!this.underscoreErrAssigned)
        this.lastError = e;
      if (this._isStandalone && process.listenerCount("uncaughtException") !== 0)
        process.nextTick(() => {
          if (process.emit("uncaughtException", e), this.clearBufferedCommand(), this.lines.level = [], !this.closed)
            this.displayPrompt();
        });
      else {
        if (errStack === "")
          errStack = this.writer(e);
        let lines = SideEffectFreeRegExpPrototypeSymbolSplit(/(?<=\n)/, errStack), matched = !1;
        if (errStack = "", ArrayPrototypeForEach(lines, (line) => {
          if (!matched && RegExpPrototypeExec(/^\[?([A-Z][a-z0-9_]*)*Error/, line) !== null)
            errStack += writer.options.breakLength >= line.length ? `Uncaught ${line}` : `Uncaught:
${line}`, matched = !0;
          else
            errStack += line;
        }), !matched)
          errStack = `Uncaught${lines.length === 1 ? " " : `:
`}${errStack}`;
        if (errStack += StringPrototypeEndsWith(errStack, `
`) ? "" : `
`, this.output.write(errStack), this.clearBufferedCommand(), this.lines.level = [], !this.closed)
          this.displayPrompt();
      }
    }
    close() {
      if (this.terminal && this.historyManager?.isFlushing && !this._closingOnFlush) {
        this._closingOnFlush = !0, this.once("flushHistory", () => this.close());
        return;
      }
      if (this.terminal && this.historyManager?.closeHandle && !this._historyHandleClosed) {
        this._historyHandleClosed = !0, this.historyManager.closeHandle().then(() => super.close());
        return;
      }
      process.nextTick(() => super.close());
    }
    createContext() {
      let context;
      if (this.useGlobal)
        context = globalThis;
      else {
        sendInspectorCommand((session) => {
          session.post("Runtime.enable"), session.once("Runtime.executionContextCreated", ({ params }) => {
            this[kContextId] = params.context.id;
          }), context = vm.createContext(), session.post("Runtime.disable");
        }, () => {
          context = vm.createContext();
        }), ArrayPrototypeForEach(ObjectGetOwnPropertyNames(globalThis), (name) => {
          if (!globalBuiltins.has(name))
            ObjectDefineProperty(context, name, {
              __proto__: null,
              ...ObjectGetOwnPropertyDescriptor(globalThis, name)
            });
        }), context.global = context;
        let _console = new Console(this.output);
        ObjectDefineProperty(context, "console", {
          __proto__: null,
          configurable: !0,
          writable: !0,
          value: _console
        });
      }
      let replModule = new CJSModule("<repl>");
      return replModule.paths = CJSModule._resolveLookupPaths("<repl>", parentModule), ObjectDefineProperty(context, "module", {
        __proto__: null,
        configurable: !0,
        writable: !0,
        value: replModule
      }), ObjectDefineProperty(context, "require", {
        __proto__: null,
        configurable: !0,
        writable: !0,
        value: makeRequireFunction(replModule)
      }), addBuiltinLibsToObject(context, "<REPL>"), context;
    }
    resetContext() {
      this.context = this.createContext(), this.underscoreAssigned = !1, this.underscoreErrAssigned = !1, this.lines = [], this.lines.level = [], ObjectDefineProperty(this.context, "_", {
        __proto__: null,
        configurable: !0,
        get: () => this.last,
        set: (value) => {
          if (this.last = value, !this.underscoreAssigned)
            this.underscoreAssigned = !0, this.output.write(`Expression assignment to _ now disabled.
`);
        }
      }), ObjectDefineProperty(this.context, "_error", {
        __proto__: null,
        configurable: !0,
        get: () => this.lastError,
        set: (value) => {
          if (this.lastError = value, !this.underscoreErrAssigned)
            this.underscoreErrAssigned = !0, this.output.write(`Expression assignment to _error now disabled.
`);
        }
      }), this.emit("reset", this.context);
    }
    displayPrompt(preserveCursor) {
      let prompt = this._initialPrompt;
      if (this[kBufferedCommandSymbol].length)
        prompt = kMultilinePrompt.description;
      super.setPrompt(prompt), this.prompt(preserveCursor);
    }
    setPrompt(prompt) {
      this._initialPrompt = prompt, super.setPrompt(prompt);
    }
    complete() {
      ReflectApply(this.completer, this, arguments);
    }
    completeOnEditorMode(callback) {
      return (err, results) => {
        if (err)
          return callback(err);
        let { 0: completions, 1: completeOn = "" } = results, result = ArrayPrototypeFilter(completions, Boolean);
        if (completeOn && result.length !== 0)
          result = [commonPrefix(result)];
        callback(null, [result, completeOn]);
      };
    }
    defineCommand(keyword, cmd) {
      if (typeof cmd === "function")
        cmd = { action: cmd };
      else
        validateFunction(cmd.action, "cmd.action");
      this.commands[keyword] = cmd;
    }
  }
  function start(prompt, source, eval_, useGlobal, ignoreUndefined, replMode) {
    return new REPLServer(prompt, source, eval_, useGlobal, ignoreUndefined, replMode);
  }
  function _memory(cmd) {
    let self = this;
    if (self.lines ||= [], self.lines.level ||= [], cmd) {
      let len = self.lines.level.length ? self.lines.level.length - 1 : 0;
      ArrayPrototypePush(self.lines, StringPrototypeRepeat("  ", len) + cmd);
    } else
      ArrayPrototypePush(self.lines, "");
    if (!cmd) {
      self.lines.level = [];
      return;
    }
    let countMatches = (regex, str) => {
      let count = 0;
      while (RegExpPrototypeExec(regex, str) !== null)
        count++;
      return count;
    }, dw = countMatches(/[{(]/g, cmd), up = countMatches(/[})]/g, cmd), depth = dw.length - up.length;
    if (depth)
      (function workIt() {
        if (depth > 0)
          ArrayPrototypePush(self.lines.level, {
            line: self.lines.length - 1,
            depth
          });
        else if (depth < 0) {
          let curr = ArrayPrototypePop(self.lines.level);
          if (curr) {
            let tmp = curr.depth + depth;
            if (tmp < 0)
              depth += curr.depth, workIt();
            else if (tmp > 0)
              curr.depth += depth, ArrayPrototypePush(self.lines.level, curr);
          }
        }
      })();
  }
  function _turnOnEditorMode(repl) {
    repl.editorMode = !0, FunctionPrototypeCall(Interface.prototype.setPrompt, repl, "");
  }
  function _turnOffEditorMode(repl) {
    repl.editorMode = !1, repl.setPrompt(repl._initialPrompt);
  }
  function defineDefaultCommands(repl) {
    repl.defineCommand("break", {
      help: "Sometimes you get stuck, this gets you out",
      action: function() {
        this.clearBufferedCommand(), this.displayPrompt();
      }
    });
    let clearMessage;
    if (repl.useGlobal)
      clearMessage = "Alias for .break";
    else
      clearMessage = "Break, and also clear the local context";
    if (repl.defineCommand("clear", {
      help: clearMessage,
      action: function() {
        if (this.clearBufferedCommand(), !this.useGlobal)
          this.output.write(`Clearing context...
`), this.resetContext();
        this.displayPrompt();
      }
    }), repl.defineCommand("exit", {
      help: "Exit the REPL",
      action: function() {
        this.close();
      }
    }), repl.defineCommand("help", {
      help: "Print this help message",
      action: function() {
        let names = ArrayPrototypeSort(ObjectKeys(this.commands)), longestNameLength = MathMaxApply(ArrayPrototypeMap(names, (name) => name.length));
        ArrayPrototypeForEach(names, (name) => {
          let cmd = this.commands[name], spaces = StringPrototypeRepeat(" ", longestNameLength - name.length + 3), line = `.${name}${cmd.help ? spaces + cmd.help : ""}
`;
          this.output.write(line);
        }), this.output.write(`
Press Ctrl+C to abort current expression, Ctrl+D to exit the REPL
`), this.displayPrompt();
      }
    }), repl.defineCommand("save", {
      help: "Save all evaluated commands in this REPL session to a file",
      action: function(file) {
        try {
          if (file === "")
            throw new ERR_MISSING_ARGS("file");
          fs.writeFileSync(file, ArrayPrototypeJoin(this.lines, `
`)), this.output.write(`Session saved to: ${file}
`);
        } catch (error) {
          if (error instanceof ERR_MISSING_ARGS)
            this.output.write(`${error.message}
`);
          else
            this.output.write(`Failed to save: ${file}
`);
        }
        this.displayPrompt();
      }
    }), repl.defineCommand("load", {
      help: "Load JS from a file into the REPL session",
      action: function(file) {
        try {
          if (file === "")
            throw new ERR_MISSING_ARGS("file");
          let stats = fs.statSync(file);
          if (stats && stats.isFile()) {
            _turnOnEditorMode(this), this[kLoadingSymbol] = !0;
            let data = fs.readFileSync(file, "utf8");
            this.write(data), this[kLoadingSymbol] = !1, _turnOffEditorMode(this), this.write(`
`);
          } else
            this.output.write(`Failed to load: ${file} is not a valid file
`);
        } catch (error) {
          if (error instanceof ERR_MISSING_ARGS)
            this.output.write(`${error.message}
`);
          else
            this.output.write(`Failed to load: ${file}
`);
        }
        this.displayPrompt();
      }
    }), repl.terminal)
      repl.defineCommand("editor", {
        help: "Enter editor mode",
        action() {
          _turnOnEditorMode(this), this.output.write(`// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)
`);
        }
      });
  }
  return ObjectAssign(_loaded, {
    start,
    writer,
    REPLServer,
    isValidSyntax
  }), ObjectDefineProperty(_loaded, "builtinModules", {
    __proto__: null,
    get: pendingDeprecation ? deprecate(() => getReplBuiltinLibs(), "repl.builtinModules is deprecated. Check module.builtinModules instead", "DEP0191") : () => getReplBuiltinLibs(),
    set: pendingDeprecation ? deprecate((val) => setReplBuiltinLibs(val), "repl.builtinModules is deprecated. Check module.builtinModules instead", "DEP0191") : (val) => setReplBuiltinLibs(val),
    enumerable: !1,
    configurable: !0
  }), ObjectDefineProperty(_loaded, "_builtinLibs", {
    __proto__: null,
    get: pendingDeprecation ? deprecate(() => getReplBuiltinLibs(), "repl._builtinLibs is deprecated. Check module.builtinModules instead", "DEP0142") : () => getReplBuiltinLibs(),
    set: pendingDeprecation ? deprecate((val) => setReplBuiltinLibs(val), "repl._builtinLibs is deprecated. Check module.builtinModules instead", "DEP0142") : (val) => setReplBuiltinLibs(val),
    enumerable: !1,
    configurable: !0
  }), _loaded;
}
ObjectAssign(__node_module__.exports, {
  start,
  Recoverable,
  REPL_MODE_SLOPPY,
  REPL_MODE_STRICT,
  isValidSyntax
});
for (let name of ["REPLServer", "writer", "repl"])
  ObjectDefineProperty(__node_module__.exports, name, {
    __proto__: null,
    get: () => loadImpl()[name],
    set: (v) => {
      loadImpl()[name] = v;
    },
    enumerable: !0,
    configurable: !0
  });
for (let name of ["builtinModules", "_builtinLibs"])
  ObjectDefineProperty(__node_module__.exports, name, {
    __proto__: null,
    get: () => loadImpl()[name],
    set: (v) => {
      loadImpl()[name] = v;
    },
    enumerable: !1,
    configurable: !0
  });
ObjectDefineProperty(__node_module__.exports, Symbol.for("bun.repl.createInternalRepl"), {
  __proto__: null,
  get: () => require("internal/bun/repl").createInternalRepl
});
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/node/repl.ts:
// Ported from Node.js v26.3.0 lib/repl.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
//
// Copyright Joyent, Inc. and other Node contributors.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
// USE OR OTHER DEALINGS IN THE SOFTWARE.
