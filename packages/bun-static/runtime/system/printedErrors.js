// Prints an error as print_errorlike_object in src/jsc/VirtualMachine.rs does, but for the lines of source, which are not there.

const { ACCESSOR, NEEDS_ENGINE, UNLISTED, above, dataOf, namedKeys, ownData } = require("./printedMembers");
const { BOLD, CYAN, DIM, GREEN, Printer, RED, RESET, YELLOW, isWide, quote, tagOf } = require("./printer");

const MAX_PADDING = 10;

const isError = x => $isObject(x) && $prelude.kindToPrint(x) === "Error";
const textOfKey = key => (typeof key === "symbol" ? (key.description ?? "") : key);
const maxDepthOfCauses = printer => printer.outerMaxDepth ?? printer.maxDepth;
/** Undefined if it throws. */
function attempt(run) {
  try {
    return run();
  } catch (error) {
    if (error === NEEDS_ENGINE) throw error;
  }
}
/** Runs it with the error marked as being printed. */
function inside(printer, error, run) {
  const outer = printer.open;
  printer.open = { object: error, outer };
  run();
  printer.open = outer;
}

/** As ErrorInstance::sanitizedNameString, which looks no further than the prototype. */
function nameOf(error) {
  const parent = above(error);
  const flags = $prelude.flagsOf(error, "name");
  const isNearest = (flags >= 0 && !(flags & ACCESSOR)) || $prelude.codeOf(error) !== undefined;
  const name = isNearest ? dataOf(error, "name") : parent ? ownData(parent, "name") : undefined;
  return name === undefined || $isObject(name) ? "Error" : (attempt(() => `${name}`) ?? "");
}
function messageOf(error) {
  if (!(error instanceof SyntaxError)) return attempt(() => ("message" in error ? `${error.message}` : "")) ?? "";
  const message = $prelude.flagsOf(error, "message") < 0 ? "" : $prelude.ownValue(error, "message");
  return $isObject(message) ? "" : (attempt(() => `${message}`) ?? "");
}
function printHeadline(printer, name, message, code) {
  if (name === "Error" && message) {
    const isPrefixed = code !== undefined && message.length > code.length + 3 && message.startsWith(`${code}: `);
    [name, message] = isPrefixed ? [code, message.slice(code.length + 2)] : ["", message];
  }
  const { level } = printer;
  printer.style(RESET + (level === "error" ? RED : level === "warn" ? YELLOW : ""));
  printer.add(name || (level === "warn" ? level : "error"));
  if (name || message) (printer.colored(DIM, ":"), printer.add(" "));
  else printer.style(RESET);
  if (message) printer.styled(BOLD, message);
  printer.add("\n");
}
function printFrames(printer, error) {
  // Reading "stack" would fix its first line, and call Error.prepareStackTrace.
  const unread = $prelude.unreadFrames(error);
  const stack = unread === undefined ? attempt(() => error.stack) : `Error${unread}`;
  const lines = typeof stack === "string" && $sys.consoleFrames(stack, printer.hasColors);
  // Only the text of a stack names a file for a built-in.
  if (lines) return printer.add(unread === undefined ? lines : lines.replaceAll(" (native:", " ("));
  const { sourceURL, line, column } = $prelude.placeOf(error);
  if (sourceURL) printer.add($sys.consoleFrames(`Error\n    at ${sourceURL}:${line}:${column}`, printer.hasColors));
}

function printLabel(printer, name, width) {
  printer.add(` ${name.padStart(width)}`);
  printer.colored(DIM, ":");
  printer.add(" ");
}
/** Nothing that it throws keeps the rest from being printed. Returns whether all went well. */
function printCarefully(printer, value) {
  const { indent, depth, open } = printer;
  try {
    return (printer.value(value), true);
  } catch (error) {
    if (error === NEEDS_ENGINE && !printer.isReport) throw error;
    [printer.indent, printer.depth, printer.open] = [indent, depth, open];
    return error === NEEDS_ENGINE && (printer.abridged("Object"), true);
  }
}
function printField(printer, value) {
  const { ignoresCustom, quotesStrings, showsBytesAsText, maxDepth, outerMaxDepth } = printer;
  printer.outerMaxDepth = maxDepthOfCauses(printer);
  printer.maxDepth = ++printer.depth;
  printer.ignoresCustom = printer.quotesStrings = printer.showsBytesAsText = true;
  printer.isReport ? printCarefully(printer, value) : printer.value(value);
  printer.depth--;
  [printer.maxDepth, printer.outerMaxDepth, printer.showsBytesAsText] = [maxDepth, outerMaxDepth, showsBytesAsText];
  [printer.ignoresCustom, printer.quotesStrings] = [ignoresCustom, quotesStrings];
  printer.colored(DIM, ",");
  printer.add("\n");
}
/** Returns the errors among them that are to follow the frames. */
function printFields(printer, error, code, isOutermost) {
  const keys = namedKeys(error).filter(key => !($prelude.flagsOf(error, key) & UNLISTED));
  keys.sort((a, b) => (typeof a === "symbol") - (typeof b === "symbol"));
  const width = keys.reduce((most, key) => Math.min(Math.max(most, textOfKey(key).length), MAX_PADDING), 0);
  const causes = [];
  let [hasFields, hasCause] = [false, false];
  const add = (name, value) => (printLabel(printer, name, width), printField(printer, value), (hasFields = true));

  for (let i = 0; i < keys.length; i++) {
    const [name, flags] = [textOfKey(keys[i]), $prelude.flagsOf(error, keys[i])];
    if (flags < 0 || flags & ACCESSOR || !name || name === "message" || name === "name" || name === "stack") continue;
    if (name === "code" && code !== undefined) continue;
    const value = $prelude.ownValue(error, keys[i]);
    const isCircular = isError(value) && printer.isOpen(value);
    const follows = isError(value) && isOutermost && !isCircular;
    if (name === "cause" && (follows || isCircular)) hasCause = true;
    follows ? causes.push(value) : add(name, value);
  }
  if (code !== undefined) {
    printLabel(printer, "code", width);
    printer.styled(GREEN, quote(code));
    printer.add("\n");
  }
  const cause = !hasCause && ownData(error, "cause");
  if ($prelude.isHost(cause) && !printer.isReport) throw NEEDS_ENGINE;
  if (isError(cause)) printer.isOpen(cause) ? add("cause", cause) : causes.push(cause);
  if (hasFields || code !== undefined) printer.add("\n");
  return causes;
}

function printInstance(printer, error) {
  if (printer.isOpen(error)) return printer.colored(CYAN, "[Circular]");
  const { isInError } = printer;
  const message = messageOf(error);
  const given = dataOf(error, "code") ?? $prelude.codeOf(error);
  const code = typeof given === "string" && !isWide(given) ? given : undefined;
  printHeadline(printer, nameOf(error), message, code);
  printer.isInError = true;
  inside(printer, error, () => {
    const causes = printFields(printer, error, code, !isInError);
    printFrames(printer, error);
    printer.depth++;
    for (let i = 0; i < causes.length; i++) {
      printer.add("\n");
      if (printer.depth > maxDepthOfCauses(printer)) printer.colored(CYAN, "[Error ...]");
      else printInstance(printer, causes[i]);
    }
    printer.depth--;
  });
  printer.isInError = isInError;
}
/** Any value can be thrown, or be one of the errors of an AggregateError. */
function printOther(printer, value) {
  const textAt = key => {
    const text = attempt(() => value[key]);
    return typeof text === "string" ? text : "";
  };
  if (!tagOf(value, true) && !printer.isReport) throw NEEDS_ENGINE;
  if ($isObject(value)) printHeadline(printer, textAt("name"), textAt("message"));
  else printHeadline(printer, "", `${textOfKey(value)}`);
  const { ignoresCustom, isInError } = printer;
  printer.ignoresCustom = printer.isInError = true;
  if (!printCarefully(printer, value)) printer.colored(DIM, "[threw while printing]");
  [printer.ignoresCustom, printer.isInError] = [ignoresCustom, isInError];
  printer.add("\n");
}

function printError(printer, error) {
  if (!isError(error)) return printOther(printer, error);
  const logged = $loggedTextOf?.(error);
  if (logged) return (printer.styled(RED, "error"), printer.styled(DIM, ": "), printer.styled(BOLD, logged));
  const errors = error instanceof AggregateError ? attempt(() => error.errors) : undefined;
  if (errors === undefined) return printInstance(printer, error);
  const members = attempt(() => [...errors]) ?? [];
  const isTooDeep = printer.depth >= maxDepthOfCauses(printer);
  if (isTooDeep || !members.length) printInstance(printer, error);
  printer.depth++;
  for (const member of members) {
    const mark = isError(member) && printer.isOpen(member) ? "[Circular]" : isTooDeep && "[Error ...]";
    mark ? (printer.colored(CYAN, mark), printer.add("\n")) : printError(printer, member);
  }
  printer.depth--;
}

/** What Bun prints for an exception or a rejection that nothing handles. This never starts the engine. */
function reportOf(error) {
  const printer = new Printer($sys.consoleHasColors(2), 8);
  printer.isReport = true;
  try {
    printError(printer, error);
    if (isError(error) && $loggedTextOf?.(error)) printer.add("\n");
  } catch {
    printer.add(printer.text ? "\n" : "error: uncaught exception\n");
  }
  return printer.text;
}

module.exports = { nameOf, printError, reportOf };
