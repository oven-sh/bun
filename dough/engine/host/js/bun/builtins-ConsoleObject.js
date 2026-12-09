// From Bun's src/js/builtins/ConsoleObject by tools/port-node.ts
"use strict";
const { $ERR_CONSOLE_WRITABLE_STREAM, $ERR_INCOMPATIBLE_OPTION_PAIR, $isJSArray, $isMap, $isSet, $isTypedArrayView, $natives, $newArrayWithSize } = require("internal/node-natives");
function createConsoleConstructor(console) {
  let { inspect, formatWithOptions } = require("util");
  require("buffer");
  let { isMapIterator, isSetIterator } = require("util/types"), { validateObject, validateInteger, validateArray, validateOneOf } = require("internal/bun/validators"), { builtinChannel } = require("internal/bun/shared"), kMaxGroupIndentation = 1000, onLog = builtinChannel("console.log"), onInfo = builtinChannel("console.info"), onDebug = builtinChannel("console.debug"), onWarn = builtinChannel("console.warn"), onError = builtinChannel("console.error"), StringPrototypeIncludes = String.prototype.includes, RegExpPrototypeSymbolReplace = RegExp.prototype[Symbol.replace], ArrayPrototypeUnshift = Array.prototype.unshift, StringPrototypeRepeat = String.prototype.repeat, StringPrototypeSlice = String.prototype.slice, StringPrototypeStartsWith = String.prototype.startsWith, ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty, ArrayPrototypeMap = Array.prototype.map, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypePush = Array.prototype.push, kCounts = Symbol("counts"), internalGetStringWidth = $natives.jsFunctionBunStringWidth;
  var getStringWidth = function getStringWidth(str, removeControlChars = !0) {
    return internalGetStringWidth(str, removeControlChars);
  };
  let tableChars = {
    middleMiddle: "\u2500",
    rowMiddle: "\u253C",
    topRight: "\u2510",
    topLeft: "\u250C",
    leftMiddle: "\u251C",
    topMiddle: "\u252C",
    bottomRight: "\u2518",
    bottomLeft: "\u2514",
    bottomMiddle: "\u2534",
    rightMiddle: "\u2524",
    left: "\u2502 ",
    right: " \u2502",
    middle: " \u2502 "
  }, renderRow = (row, columnWidths) => {
    let out = tableChars.left;
    for (let i = 0;i < row.length; i++) {
      let cell = row[i], len = getStringWidth(cell), needed = (columnWidths[i] - len) / 2;
      if (out += StringPrototypeRepeat.call(" ", needed) + cell + StringPrototypeRepeat.call(" ", Math.ceil(needed)), i !== row.length - 1)
        out += tableChars.middle;
    }
    return out += tableChars.right, out;
  }, table = (head, columns) => {
    let columnWidths = ArrayPrototypeMap.call(head, (h) => getStringWidth(h)), longestColumn = Math.max(...ArrayPrototypeMap.call(columns, (a) => a.length)), rows = $newArrayWithSize(longestColumn);
    for (let i = 0;i < head.length; i++) {
      let column = columns[i];
      for (let j = 0;j < longestColumn; j++) {
        if (rows[j] === void 0)
          rows[j] = [];
        let value = rows[j][i] = ObjectPrototypeHasOwnProperty.call(column, j) ? column[j] : "", width = columnWidths[i] || 0, counted = getStringWidth(value);
        columnWidths[i] = Math.max(width, counted);
      }
    }
    let divider = ArrayPrototypeMap.call(columnWidths, (i) => StringPrototypeRepeat.call(tableChars.middleMiddle, i + 2)), result = tableChars.topLeft + ArrayPrototypeJoin.call(divider, tableChars.topMiddle) + tableChars.topRight + `
` + renderRow(head, columnWidths) + `
` + tableChars.leftMiddle + ArrayPrototypeJoin.call(divider, tableChars.rowMiddle) + tableChars.rightMiddle + `
`;
    for (let row of rows)
      result += `${renderRow(row, columnWidths)}
`;
    return result += tableChars.bottomLeft + ArrayPrototypeJoin.call(divider, tableChars.bottomMiddle) + tableChars.bottomRight, result;
  }, kGroupIndent = Symbol("kGroupIndent"), kGroupIndentationWidth = Symbol("kGroupIndentWidth"), kFormatForStderr = Symbol("kFormatForStderr"), kFormatForStdout = Symbol("kFormatForStdout"), kGetInspectOptions = Symbol("kGetInspectOptions"), kColorMode = Symbol("kColorMode"), kIsConsole = Symbol("kIsConsole"), kWriteToConsole = Symbol("kWriteToConsole"), kBindProperties = Symbol("kBindProperties"), kBindStreamsEager = Symbol("kBindStreamsEager"), kBindStreamsLazy = Symbol("kBindStreamsLazy"), kUseStdout = Symbol("kUseStdout"), kUseStderr = Symbol("kUseStderr"), optionsMap = /* @__PURE__ */ new WeakMap;
  function Console(options) {
    if (new.target === void 0)
      return new Console(...arguments);
    if (!options || typeof options.write === "function")
      options = {
        stdout: options,
        stderr: arguments[1],
        ignoreErrors: arguments[2]
      };
    let {
      stdout,
      stderr = stdout,
      ignoreErrors = !0,
      colorMode = "auto",
      inspectOptions,
      groupIndentation
    } = options;
    if (!stdout || typeof stdout.write !== "function")
      throw $ERR_CONSOLE_WRITABLE_STREAM("stdout is not a writable stream");
    if (!stderr || typeof stderr.write !== "function")
      throw $ERR_CONSOLE_WRITABLE_STREAM("stderr is not a writable stream");
    if (validateOneOf(colorMode, "colorMode", ["auto", !0, !1]), groupIndentation !== void 0)
      validateInteger(groupIndentation, "groupIndentation", 0, kMaxGroupIndentation);
    if (inspectOptions !== void 0) {
      validateObject(inspectOptions, "options.inspectOptions");
      let isPerStream = $isMap(inspectOptions);
      for (let stream of [stdout, stderr])
        if ((isPerStream ? inspectOptions.get(stream) : inspectOptions)?.colors !== void 0 && options.colorMode !== void 0)
          throw $ERR_INCOMPATIBLE_OPTION_PAIR('Option "options.inspectOptions.color" cannot be used in combination with option "colorMode"');
      optionsMap.set(this, inspectOptions);
    }
    Object.keys(Console.prototype).forEach((key) => {
      this[key] = this[key].bind(this), Object.defineProperty(this[key], "name", {
        value: key
      });
    }), this[kBindStreamsEager](stdout, stderr), this[kBindProperties](ignoreErrors, colorMode, groupIndentation);
  }
  let consolePropAttributes = {
    writable: !0,
    enumerable: !1,
    configurable: !0
  };
  Object.defineProperty(Console, Symbol.hasInstance, {
    value(instance) {
      return instance[kIsConsole] || instance === console;
    }
  });
  let kColorInspectOptions = { colors: !0 }, kNoColorInspectOptions = {};
  Object.defineProperties(Console.prototype = {}, {
    [kBindStreamsEager]: {
      ...consolePropAttributes,
      value: function(stdout, stderr) {
        Object.defineProperties(this, {
          _stdout: { ...consolePropAttributes, value: stdout },
          _stderr: { ...consolePropAttributes, value: stderr }
        });
      }
    },
    [kBindStreamsLazy]: {
      ...consolePropAttributes,
      value: function(object) {
        let stdout, stderr;
        Object.defineProperties(this, {
          _stdout: {
            enumerable: !1,
            configurable: !0,
            get() {
              if (!stdout)
                stdout = object.stdout;
              return stdout;
            },
            set(value) {
              stdout = value;
            }
          },
          _stderr: {
            enumerable: !1,
            configurable: !0,
            get() {
              if (!stderr)
                stderr = object.stderr;
              return stderr;
            },
            set(value) {
              stderr = value;
            }
          }
        });
      }
    },
    [kBindProperties]: {
      ...consolePropAttributes,
      value: function(ignoreErrors, colorMode, groupIndentation = 2) {
        Object.defineProperties(this, {
          _stdoutErrorHandler: {
            ...consolePropAttributes,
            value: createWriteErrorHandler(this, kUseStdout)
          },
          _stderrErrorHandler: {
            ...consolePropAttributes,
            value: createWriteErrorHandler(this, kUseStderr)
          },
          _ignoreErrors: {
            ...consolePropAttributes,
            value: Boolean(ignoreErrors)
          },
          _times: { ...consolePropAttributes, value: /* @__PURE__ */ new Map },
          [kCounts]: { ...consolePropAttributes, value: /* @__PURE__ */ new Map },
          [kColorMode]: { ...consolePropAttributes, value: colorMode },
          [kIsConsole]: { ...consolePropAttributes, value: !0 },
          [kGroupIndent]: { ...consolePropAttributes, value: "" },
          [kGroupIndentationWidth]: {
            ...consolePropAttributes,
            value: groupIndentation
          },
          [Symbol.toStringTag]: {
            writable: !1,
            enumerable: !1,
            configurable: !0,
            value: "console"
          }
        });
      }
    },
    [kWriteToConsole]: {
      ...consolePropAttributes,
      value: function(streamSymbol, string) {
        let ignoreErrors = this._ignoreErrors, groupIndent = this[kGroupIndent], useStdout = streamSymbol === kUseStdout, stream = useStdout ? this._stdout : this._stderr, errorHandler = useStdout ? this._stdoutErrorHandler : this._stderrErrorHandler;
        if (groupIndent.length !== 0) {
          if (StringPrototypeIncludes.call(string, `
`))
            string = RegExpPrototypeSymbolReplace.call(/\n/g, string, `
${groupIndent}`);
          string = groupIndent + string;
        }
        if (string += `
`, ignoreErrors === !1)
          return stream.write(string);
        let hasCalledWrite = !1;
        try {
          if (stream.listenerCount("error") === 0)
            stream.once("error", noop);
          hasCalledWrite = !0, stream.write(string, errorHandler);
        } catch (e) {
          if (e != null && typeof e === "object" && e.name === "RangeError") {
            let message = e.message;
            if (message === "Maximum call stack size exceeded.")
              throw e;
            if (!hasCalledWrite && typeof message === "string" && StringPrototypeStartsWith.call(message, "Out of memory"))
              try {
                if (stream.listenerCount("error") === 0)
                  stream.once("error", noop);
                stream.write(string, errorHandler);
              } catch {}
          }
        } finally {
          stream.removeListener("error", noop);
        }
      }
    },
    [kGetInspectOptions]: {
      ...consolePropAttributes,
      value: function(stream) {
        let color = this[kColorMode];
        if (color === "auto")
          if (Bun.env.FORCE_COLOR !== void 0)
            color = Bun.enableANSIColors;
          else
            color = stream.isTTY && (typeof stream.getColorDepth === "function" ? stream.getColorDepth() > 2 : !0);
        let inspectOptions = optionsMap.get(this), options = $isMap(inspectOptions) ? inspectOptions.get(stream) : inspectOptions;
        if (options) {
          if (options.colors === void 0)
            options.colors = color;
          return options;
        }
        return color ? kColorInspectOptions : kNoColorInspectOptions;
      }
    },
    [kFormatForStdout]: {
      ...consolePropAttributes,
      value: function(args) {
        let opts = this[kGetInspectOptions](this._stdout);
        return formatWithOptions(opts, ...args);
      }
    },
    [kFormatForStderr]: {
      ...consolePropAttributes,
      value: function(args) {
        let opts = this[kGetInspectOptions](this._stderr);
        return formatWithOptions(opts, ...args);
      }
    }
  });
  function createWriteErrorHandler(instance, streamSymbol) {
    return (err) => {
      let stream = streamSymbol === kUseStdout ? instance._stdout : instance._stderr;
      if (err !== null && !stream._writableState.errorEmitted) {
        if (stream.listenerCount("error") === 0)
          stream.once("error", noop);
      }
    };
  }
  let consoleMethods = {
    log(...args) {
      if (onLog.hasSubscribers)
        onLog.publish(args);
      this[kWriteToConsole](kUseStdout, this[kFormatForStdout](args));
    },
    info(...args) {
      if (onInfo.hasSubscribers)
        onInfo.publish(args);
      this[kWriteToConsole](kUseStdout, this[kFormatForStdout](args));
    },
    debug(...args) {
      if (onDebug.hasSubscribers)
        onDebug.publish(args);
      this[kWriteToConsole](kUseStdout, this[kFormatForStdout](args));
    },
    warn(...args) {
      if (onWarn.hasSubscribers)
        onWarn.publish(args);
      this[kWriteToConsole](kUseStderr, this[kFormatForStderr](args));
    },
    error(...args) {
      if (onError.hasSubscribers)
        onError.publish(args);
      this[kWriteToConsole](kUseStderr, this[kFormatForStderr](args));
    },
    dir(object, options) {
      this[kWriteToConsole](kUseStdout, inspect(object, {
        customInspect: !1,
        ...this[kGetInspectOptions](this._stdout),
        ...options
      }));
    },
    time(label = "default") {
      if (label = `${label}`, this._times.has(label)) {
        process.emitWarning(`Label '${label}' already exists for console.time()`);
        return;
      }
      this._times.set(label, process.hrtime());
    },
    timeEnd(label = "default") {
      if (label = `${label}`, timeLogImpl(this, "timeEnd", label))
        this._times.delete(label);
    },
    timeLog(label = "default", ...data) {
      label = `${label}`, timeLogImpl(this, "timeLog", label, data);
    },
    trace: function trace(...args) {
      let err = Error(this[kFormatForStderr](args));
      err.name = "Trace", Error.captureStackTrace(err, trace), this.error(err.stack);
    },
    assert(expression, ...args) {
      if (!expression) {
        if (typeof args[0] === "string")
          args[0] = `Assertion failed: ${args[0]}`;
        else
          ArrayPrototypeUnshift.call(args, "Assertion failed");
        this.warn.apply(this, args);
      }
    },
    clear() {
      if (this._stdout.isTTY && Bun.env.TERM !== "dumb")
        this._stdout.write("\x1B[2J\x1B[3J\x1B[H");
    },
    count(label = "default") {
      label = `${label}`;
      let counts = this[kCounts], count = counts.get(label);
      if (count === void 0)
        count = 1;
      else
        count++;
      counts.set(label, count), this.log(`${label}: ${count}`);
    },
    countReset(label = "default") {
      let counts = this[kCounts];
      if (!counts.has(label)) {
        process.emitWarning(`Count for '${label}' does not exist`);
        return;
      }
      counts.delete(`${label}`);
    },
    group(...data) {
      if (data.length > 0)
        this.log.apply(this, data);
      this[kGroupIndent] += StringPrototypeRepeat.call(" ", this[kGroupIndentationWidth]);
    },
    groupEnd() {
      this[kGroupIndent] = StringPrototypeSlice.call(this[kGroupIndent], 0, this[kGroupIndent].length - this[kGroupIndentationWidth]);
    },
    table(tabularData, properties) {
      if (properties !== void 0)
        validateArray(properties, "properties");
      if (tabularData === null || typeof tabularData !== "object")
        return this.log(tabularData);
      let final = (k, v) => this.log(table(k, v)), _inspect = (v) => {
        let opt = {
          depth: v !== null && typeof v === "object" && !isArray(v) && Object.keys(v).length > 2 ? -1 : 0,
          maxArrayLength: 3,
          breakLength: 1 / 0,
          ...this[kGetInspectOptions](this._stdout)
        };
        return inspect(v, opt);
      }, getIndexArray = (length) => Array.from({ length }, (_, i) => _inspect(i)), mapIter = isMapIterator(tabularData), isKeyValue = !1, i = 0;
      if (isKeyValue || $isMap(tabularData)) {
        let keys = [], values = [], length = 0;
        if (mapIter)
          for (;i < tabularData.length / 2; ++i)
            ArrayPrototypePush.call(keys, _inspect(tabularData[i * 2])), ArrayPrototypePush.call(values, _inspect(tabularData[i * 2 + 1])), length++;
        else
          for (let { 0: k, 1: v } of tabularData)
            ArrayPrototypePush.call(keys, _inspect(k)), ArrayPrototypePush.call(values, _inspect(v)), length++;
        return final([iterKey, keyKey, valuesKey], [getIndexArray(length), keys, values]);
      }
      if (isSetIterator(tabularData) || mapIter || $isSet(tabularData)) {
        let values = [], length = 0;
        for (let v of tabularData)
          ArrayPrototypePush.call(values, _inspect(v)), length++;
        return final([iterKey, valuesKey], [getIndexArray(length), values]);
      }
      let map = Object.create(null), hasPrimitives = !1, valuesKeyArray = [], indexKeyArray = Object.keys(tabularData);
      for (;i < indexKeyArray.length; i++) {
        let item = tabularData[indexKeyArray[i]], primitive = item === null || typeof item !== "function" && typeof item !== "object";
        if (properties === void 0 && primitive)
          hasPrimitives = !0, valuesKeyArray[i] = _inspect(item);
        else {
          let keys = properties || Object.keys(item);
          for (let key of keys)
            if (map[key] ??= [], primitive && properties || !ObjectPrototypeHasOwnProperty.call(item, key))
              map[key][i] = "";
            else
              map[key][i] = _inspect(item[key]);
        }
      }
      let keys = Object.keys(map), values = Object.values(map);
      if (hasPrimitives)
        ArrayPrototypePush.call(keys, valuesKey), ArrayPrototypePush.call(values, valuesKeyArray);
      return ArrayPrototypeUnshift.call(keys, indexKey), ArrayPrototypeUnshift.call(values, indexKeyArray), final(keys, values);
    }
  };
  function timeLogImpl(self, name, label, data) {
    let time = self._times.get(label);
    if (time === void 0)
      return process.emitWarning(`No such label '${label}' for console.${name}()`), !1;
    let duration = process.hrtime(time), ms = duration[0] * 1000 + duration[1] / 1e6, formatted = formatTime(ms);
    if (data === void 0)
      self.log("%s: %s", label, formatted);
    else
      self.log("%s: %s", label, formatted, ...data);
    return !0;
  }
  let { formatTime } = require("internal/bun/util/debuglog"), keyKey = "Key", valuesKey = "Values", indexKey = "(index)", iterKey = "(iteration index)", isArray = (v) => $isJSArray(v) || $isTypedArrayView(v);
  function noop() {}
  for (let method of Reflect.ownKeys(consoleMethods))
    Console.prototype[method] = consoleMethods[method];
  return Console.prototype.dirxml = Console.prototype.log, Console.prototype.groupCollapsed = Console.prototype.group, Console;
}
module.exports = {
  createConsoleConstructor
};

// From src/js/builtins/ConsoleObject.ts:
// This is the `console.Console` constructor. It is mostly copied from Node.
// https://github.com/nodejs/node/blob/d2c7c367741bdcb6f7f77f55ce95a745f0b29fef/lib/internal/console/constructor.js
// Some parts are copied from imported files and inlined here. Not too much of a performance issue
// to do extra work at startup, since most people do not need `console.Console`.
// TODO: probably could extract `getStringWidth`; probably make that a native function. note how it is copied from `readline.js`
