// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/console/global.js
const isInspectable = $newCppFunction("BunDebugger.cpp", "jsFunction_isInspectable", 0);
const { InspectorConsoleMethod, inspectorConsoleCall } = require("internal/inspector/console_call");
const { readOption } = require("internal/shared");

const { captureStackTrace } = Error;
const replaceAll: (this: string, from: string, to: string) => string = String.prototype.replaceAll;

let isInInspectorCall = false;

function callInspector(id: number, args: unknown[]) {
  if (isInInspectorCall) return;
  isInInspectorCall = true;
  try {
    inspectorConsoleCall(id, ...args);
  } finally {
    isInInspectorCall = false;
  }
}

function wrap(name: string, method: Function) {
  const id = InspectorConsoleMethod[name];
  return {
    [name](...args: unknown[]) {
      if (isInspectable()) callInspector(id, args);
      method.$apply(undefined, args);
    },
  }[name];
}

/** Gives `console` the state of a `Console`, and answers the methods for it. */
function bindGlobalConsole(
  globalConsole: any,
  isUntouchedStreamTTY: (fd: number) => boolean | undefined,
  tryPrintLine: (fd: number, text: string) => boolean,
  setHasOpenGroup: (value: boolean) => void,
) {
  // It may have been frozen before its first use.
  const console = Object.isExtensible(globalConsole) ? globalConsole : Object.create(globalConsole);
  const { prototype } = globalConsole.Console;
  const methods: any = { __proto__: null };
  const symbols: any = { __proto__: null };
  for (const key of Reflect.ownKeys(prototype)) {
    const method = prototype[key].bind(console);
    if (typeof key === "string") {
      methods[key] = wrap(key, method);
      continue;
    }
    symbols[key.description!] = key;
    Object.defineProperty(console, key, { __proto__: null, value: method, writable: true, configurable: true });
  }
  console[symbols.kBindProperties](true, "auto");

  const withColors = { __proto__: null, colors: true };
  const withoutColors = { __proto__: null };
  console[symbols.kGetInspectOptions] = (fd: number) => (hasColors(fd) ? withColors : withoutColors);
  function hasColors(fd: number) {
    const isTTY = isUntouchedStreamTTY(fd);
    if (!isTTY && readOption(Bun.env, "FORCE_COLOR") !== undefined) {
      if (isTTY === false || !readOption(fd === 1 ? console._stdout : console._stderr, "isTTY"))
        return Bun.enableANSIColors;
      return require("internal/tty").getColorDepth(process.env) > 2;
    }
    if (isTTY !== undefined) return isTTY && require("internal/tty").getColorDepth(process.env) > 2;
    const stream = fd === 1 ? console._stdout : console._stderr;
    return readOption(stream, "isTTY") && (typeof stream.getColorDepth !== "function" || stream.getColorDepth() > 2);
  }

  const kGroupIndent = Object.getOwnPropertySymbols(console).find(key => key.description === "kGroupIndent")!;
  const write = console[symbols.kWriteToConsole];
  console[symbols.kWriteToConsole] = (fd: number, text: string) => {
    const indent = console[kGroupIndent];
    if (!tryPrintLine(fd, indent ? indent + replaceAll.$call(text, "\n", `\n${indent}`) : text)) write(fd, text);
  };
  // NodeCommandLine.cpp prints what takes neither formatting nor indentation.
  for (const name of ["group", "groupCollapsed", "groupEnd"]) {
    const method = methods[name];
    methods[name] = {
      [name](...args: unknown[]) {
        method.$apply(undefined, args);
        setHasOpenGroup(console[kGroupIndent] !== "");
      },
    }[name];
  }

  // The stack starts above the wrapper.
  const trace = (methods["trace"] = wrap("trace", (...args: unknown[]) => {
    const error = { name: "Trace", message: console[symbols.kFormatForStderr](args), stack: "" };
    captureStackTrace(error, trace);
    console.error(error.stack);
  }));
  // In the order of `nativeConsoleMethods`.
  ({ log: methods[0], info: methods[1], debug: methods[2], warn: methods[3], error: methods[4] } = methods);
  return methods;
}

export default bindGlobalConsole;
