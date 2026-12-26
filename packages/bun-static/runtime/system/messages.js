// Writes a message of the console: print_message and format2 in src/jsc/ConsoleObject.rs.

const { NEEDS_ENGINE, Printer, RED, RESET, isTextTag, tagOf } = require("./printer");

/** A message is built whole here. The engine writes one as it goes, which takes less memory if its long strings exceed this. */
const ROOM = 2 ** 23;

/** The message that waits for code of the program, which may print too. */
let unfinished;
let depthOfOptions;

function consoleDepth() {
  if (depthOfOptions !== undefined) return depthOfOptions;
  const isSet = $sys.startupOptions().some(option => option.startsWith("--console-depth"));
  return (depthOfOptions = isSet ? -1 : 2);
}

/** Writes what "fill" gives to a printer. Returns false instead if that takes the engine. */
function write(fd, level, fill) {
  if ($prelude.engineHasGroups() || consoleDepth() < 0) return false;
  const printer = new Printer($sys.consoleHasColors(fd), consoleDepth());
  [printer.indent, printer.level, printer.room] = [$prelude.consoleIndent(), level, ROOM];
  const flush = () => {
    if (printer.text) $prelude.writeToConsole(fd, printer.text);
    printer.text = "";
  };
  const outer = unfinished;
  outer?.();
  unfinished = flush;
  $prelude.notePrint(1);
  try {
    return (fill(printer), printer.finish(), true);
  } catch (error) {
    if (error !== NEEDS_ENGINE) throw error;
    return ((printer.text = ""), false);
  } finally {
    unfinished = outer;
    $prelude.notePrint(-1);
    flush();
  }
}
const originals = { __proto__: null };
function leaveToEngine(name, values) {
  $prelude.engine("read", (originals[name] ??= $inEngine(`console.${name}`)), console, ...values);
}

function printLine(printer, values) {
  // JavaScriptCore hands on no more.
  if (values.length > 255) values.length = 255;
  let tag = tagOf(values[0], false);
  const isRed = printer.level === "error" && (values.length > 1 || isTextTag(tag));
  printer.margin();
  if (isRed) printer.style(RESET + RED);
  for (let next = 0; next < values.length;) {
    const value = values[next];
    if (next++) (printer.add(" "), (tag = tagOf(value, false)));
    if (!isTextTag(tag) || next === values.length) printer.whole(value, tag);
    else next = require("./printedFormats").printFormat(printer, `${value}`, values, next);
  }
  if (isRed) printer.style(RESET);
  printer.add("\n");
}

/** For console.log and the others that differ only in their level. */
function print(name, fd, values) {
  const isDone = values.length
    ? write(fd, name, printer => printLine(printer, values))
    : write(1, name, printer => printer.add("\n"));
  if (!isDone) leaveToEngine(name, values);
}

module.exports = { print, printLine, write, leaveToEngine };
