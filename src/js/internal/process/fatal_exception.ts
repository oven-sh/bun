// How `node` prints an uncaught exception: ReportFatalException in
// https://github.com/nodejs/node/blob/v26.12.1/src/node_errors.cc
const getOptionValue: (name: string) => any = $bindgen("node_options_binding.bind.ts", "getOptionValue");

/** What the hooks of node:module have loaded, by path. */
const hookSourcesByPath = new $Map<string, string>();

interface Frame {
  functionName: string;
  url: string;
  line: number;
  column: number;
  /** `url` names a file that was loaded as a module. */
  isInFile: boolean;
  /** The engine was given the text as script wrote it. */
  isOriginalSource?: boolean;
  /** Of the text that the engine was given. */
  lineText?: string;
  columnInLineText?: number;
  /** Where this is in the file whose source map was applied. */
  loaded?: Frame;
}

function readSource(url: string, isInFile: boolean): string | undefined {
  try {
    if (url.endsWith("[eval]") || url.endsWith("[eval1]") || url.endsWith("[stdin]")) return (process as any)._eval;
    const path = url.startsWith("file:") ? Bun.fileURLToPath(url) : url;
    const text = hookSourcesByPath.$get(path);
    if (text !== undefined || !isInFile) return text;
    const fs = require("internal/fs/binding");
    if (fs.statSync(path).isFile()) return fs.readFileSync(path, "utf8");
  } catch {}
}

const lineTerminator = new RegExp("\\r\\n|[\\n\\r\\u2028\\u2029]");

function getSourceLine(source: string | undefined, line: number) {
  return source?.split(lineTerminator, line)[line - 1];
}

const kMaxUnderlineLength = 1020;

function arrowMessage(url: string, line: number, column: number, length: number, text: string | undefined) {
  if (text === undefined || text.includes("node-do-not-add-exception-line")) return;
  const header = `${url}:${line}\n${text}\n`;
  if (column < 1 || column - 1 > text.length) return header;
  let underline = "";
  for (let i = 0; i < column - 1 && i < kMaxUnderlineLength; i++) underline += text[i] === "\t" ? "\t" : " ";
  return `${header}${underline}${"^".repeat(length)}\n`;
}

function arrowMessageForFrame(frame: Frame) {
  const { url, line, column, loaded } = frame;
  if (loaded !== undefined) {
    return (
      require("internal/source_map/source_map_cache").getErrorSource(loaded.url, url, line - 1, column - 1) ??
      arrowMessageForFrame(loaded)
    );
  }
  const source = frame.isOriginalSource ? undefined : readSource(url, frame.isInFile);
  if (source === undefined) return arrowMessage(url, line, frame.columnInLineText!, 1, frame.lineText);
  return arrowMessage(url, line, column, 1, getSourceLine(source, line));
}

/** What a module that Bun's parser refuses throws. */
function asSyntaxError(error: any, checkSyntaxNatively: Function) {
  const first = error instanceof AggregateError ? error.errors[0] : error;
  if (!(first instanceof BuildMessage) || !first.position) return error;
  const { file, line, column, length, lineText } = first.position;
  const source = new RegExp("\\.([cm]?ts|[jt]sx|jsonc?|toml|ya?ml|css|html)$").test(file)
    ? undefined
    : readSource(file, true);
  if (source?.includes(lineText)) {
    const { setChecker, checkSyntax } = require("internal/main/syntax");
    setChecker(checkSyntaxNatively);
    try {
      checkSyntax(source, file);
    } catch (thrown: any) {
      if (thrown instanceof SyntaxError) {
        loaderErrors.add(thrown);
        return thrown;
      }
    }
  }
  const syntaxError = new SyntaxError(first.message);
  const arrow = arrowMessage(file, line, column, length || 1, lineText);
  syntaxError.stack = `${arrow === undefined ? "" : arrow + "\n"}SyntaxError: ${first.message}`;
  decoratedErrors.add(syntaxError);
  loaderErrors.add(syntaxError);
  return syntaxError;
}

const decoratedErrors = new WeakSet();
// The loader is native code, so these can have no frame, and util.inspect() puts such a stack in brackets.
const loaderErrors = new WeakSet();

function toNodeError(error: any) {
  if (error instanceof ResolveMessage) {
    const { code, message, requireStack, stack, referrer, specifier } = error as any;
    const isEntryPoint = referrer === "bun:main" && !getOptionValue("--entry-url");
    const result: any = new Error(isEntryPoint ? `Cannot find module '${specifier || Bun.main}'` : message);
    result.stack = isEntryPoint ? `Error: ${result.message}` : stack;
    loaderErrors.add(result);
    result.code = isEntryPoint ? "MODULE_NOT_FOUND" : code;
    if (!isEntryPoint) Object.assign(result, error);
    if (isEntryPoint || requireStack !== undefined) result.requireStack = requireStack ?? [];
    return result;
  }
}

// Without the streams behind process.stderr.
function stderrHasColors() {
  const { readOption } = require("internal/shared");
  if (readOption(process.env, "FORCE_COLOR") === undefined && !require("node:tty").isatty(2)) return false;
  return require("internal/tty").getColorDepth() > 2;
}

/** `inspected`: what native code made of a plain error, without colors, where stderr is no terminal. */
function enhancedStack(error: any, inspected: string | undefined) {
  try {
    if (inspected !== undefined && process.env?.FORCE_COLOR === undefined) return inspected;
  } catch {}
  try {
    const originalStack = error.stack;
    const inspect = require("internal/util/inspect").inspect;
    try {
      const text = inspect(error, {
        colors: stderrHasColors() || inspect.defaultOptions.colors,
        customInspect: false,
        depth: Math.max(inspect.defaultOptions.depth, 5),
      });
      return loaderErrors.has(error) && text.startsWith(`[${originalStack}]`)
        ? originalStack + text.slice(originalStack.length + 2)
        : text;
    } catch {
      return originalStack;
    }
  } catch {}
}

function toText(value: unknown) {
  try {
    return `${value}`;
  } catch {
    return "";
  }
}

function formatFatalException(error: any, frames: Frame[] = [], isDecorated: boolean, inspected?: string) {
  const converted = toNodeError(error);
  if (converted !== undefined) error = converted;

  let arrow =
    converted !== undefined ||
    error?.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" ||
    isDecorated ||
    decoratedErrors.has(error) ||
    frames.length === 0
      ? undefined
      : arrowMessageForFrame(frames[0]);
  let text = "";
  const isObject = $isObject(error);
  const isFromEvalOrStdin = isObject && (frames[0]?.url === "[eval]" || frames[0]?.url === "[stdin]");
  if (arrow !== undefined && !Error.isError(error) && !isFromEvalOrStdin) {
    text = `\n${arrow}`;
    arrow = undefined;
  }
  if (arrow !== undefined) text = `${arrow}\n`;

  const stack = isObject ? enhancedStack(error, inspected) : undefined;
  const traceUncaught = getOptionValue("--trace-uncaught");
  if (stack !== undefined && toText(stack) !== "") {
    text += `${toText(stack)}\n`;
  } else {
    let name, message;
    try {
      if (isObject) ({ message, name } = error);
    } catch {}
    text +=
      name === undefined || message === undefined ? `${toText(error)}\n` : `${toText(name)}: ${toText(message)}\n`;
    if (!traceUncaught) {
      const { name } = require("node:path").parse(process.execPath);
      text += `(Use \`${name} --trace-uncaught ...\` to show where the exception was thrown)\n`;
    }
  }

  if (traceUncaught && frames.length > 0) {
    text += "Thrown at:\n";
    for (const { functionName, url, line, column } of frames) {
      const position = `${url}:${line}:${column}`;
      text += functionName ? `    at ${functionName} (${position})\n` : `    at ${position}\n`;
    }
  }

  return text;
}

function formatUnsettledAwait(url: string, line: number, column: number) {
  const text = getSourceLine(readSource(url, true), line);
  if (url.endsWith("]")) {
    url = require("node:url").pathToFileURL(require("node:path").dirname(url)).href + "/[eval1]";
  }
  const arrow = arrowMessage(url, line, column, 1, text);
  return arrow === undefined ? `${url}:${line}\n` : `${arrow}\n\n\n`;
}

export default {
  hookSourcesByPath,
  getSourceLine,
  readSource,
  formatFatalException,
  asSyntaxError,
  formatUnsettledAwait,
};
