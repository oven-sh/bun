// Spelled: \b(group(Collapsed|End)?|dir(xml)?|table|trace|assert|clear|count(Reset)?|time(End|Log|Stamp)?|profile(End)?)\b
// The methods of the console beside those that only print their arguments.

const { leaveToEngine, print, printLine, write } = require("./messages");
const { BOLD, DIM, MAX_DEPTH, NEEDS_ENGINE, RED, RESET, YELLOW } = require("./printer");

const counts = new Map();
/** When each timer has started. */
const starts = new Map();

const labelOf = (label = "default") => `${label}`.toWellFormed();

function beginGroup(values) {
  if ($prelude.engineHasGroups()) return leaveToEngine("group", values);
  try {
    if (values.length) print("log", 1, values);
  } finally {
    $prelude.engineHasGroups()
      ? leaveToEngine("group", [])
      : $prelude.indentConsole(Math.min($prelude.consoleIndent() + 1, MAX_DEPTH));
  }
}
function applyOptionsOfDir(printer, options) {
  const depth = $optionOf(options, "depth");
  if (typeof depth === "bigint") throw NEEDS_ENGINE;
  if (depth === null) printer.maxDepth = MAX_DEPTH;
  else if (typeof depth === "number") printer.maxDepth = Math.min(Math.max(depth, 0), 2 ** 31 - 1) & MAX_DEPTH;
  const colors = $optionOf(options, "colors");
  if (typeof colors === "boolean") printer.hasColors = colors;
}
/** As Output::print_elapsed. */
function printTime(label, end) {
  const time = performance.now() - starts.get(label);
  const text = Math.round(time) > 1500 ? `${(time / 1000).toFixed(2)}s` : `${time.toFixed(2)}ms`;
  const colored = `${RESET}${DIM}[${BOLD}${text}${RESET}${DIM}]${RESET}`;
  $prelude.writeToConsole(2, `${$sys.consoleHasColors(2) ? colored : `[${text}]`}${label && " "}${label}${end}`);
}

const methods = {
  group(...values) {
    beginGroup(values);
  },
  groupCollapsed(...values) {
    beginGroup(values);
  },
  groupEnd() {
    if ($prelude.engineHasGroups()) leaveToEngine("groupEnd", []);
    else if ($prelude.consoleIndent()) $prelude.indentConsole($prelude.consoleIndent() - 1);
  },
  dir(...values) {
    const fill = printer => {
      if ($isObject(values[1])) applyOptionsOfDir(printer, values[1]);
      printLine(printer, [values[0]]);
    };
    if (values.length && !write(1, "log", fill)) leaveToEngine("dir", values);
  },
  dirxml(...values) {
    if (values.length) print("log", 1, values);
  },
  table(...values) {
    const names = values[1];
    const fill = printer => {
      const tables = $optional("./printedTables");
      if (!tables) throw NEEDS_ENGINE;
      printer.isCompact = true;
      tables.printTable(printer, values[0], names);
    };
    if (names !== undefined && !Array.isArray(names))
      throw new TypeError('The "properties" argument must be an instance of Array.');
    if (values.length) values[0] = require("./printedMembers").rowsOf(values[0]);
    if (names && $prelude.kindToPrint(names) !== "Array") leaveToEngine("table", values);
    else if (!$isObject(values[0])) values.length && print("log", 1, values);
    else if (!write(1, "log", fill)) leaveToEngine("table", values);
  },
  trace(...values) {
    if (values.length) print("log", 1, values);
    const frames = $prelude.framesAbove(methods.trace);
    $prelude.writeToConsole(1, $sys.consoleFrames(`Error${frames}`, $sys.consoleHasColors(2)));
  },
  assert(condition = false, ...values) {
    if (condition) return;
    if (values.length) return print("error", 2, values);
    const text = "Assertion failed";
    $prelude.writeToConsole(2, $sys.consoleHasColors(2) ? `${RESET}${RED}${text}${RESET}\n` : `${text}\n`);
  },
  clear() {
    const fd = [2, 1].find(fd => $sys.consoleHasColors(fd));
    if (fd) $prelude.writeToConsole(fd, "\x1b[2J\x1b[3J\x1b[H");
  },

  count(...values) {
    const label = labelOf(values[0]);
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    const colored = `${RESET}${label}${DIM}: ${RESET}${YELLOW}${count}${RESET}\n`;
    $prelude.writeToConsole(1, $sys.consoleHasColors(1) ? colored : `${label}: ${count}\n`);
  },
  countReset(...values) {
    counts.delete(labelOf(values[0]));
  },
  time(...values) {
    starts.getOrInsert(labelOf(values[0]), performance.now());
  },
  timeLog(given = undefined, ...values) {
    const label = labelOf(given);
    if (!starts.has(label)) return;
    printTime(label, "");
    const fill = printer => {
      printer.indent = 0;
      for (const value of values.slice(0, 255)) (printer.add(" "), printer.whole(value));
      printer.add("\n");
    };
    if (write(2, "error", fill)) return;
    // The engine does not have the timer.
    if (values.length) leaveToEngine("warn", [" %O".repeat(values.length), ...values]);
    else $prelude.writeToConsole(2, "\n");
  },
  timeEnd(...values) {
    const label = labelOf(values[0]);
    if (starts.has(label)) (printTime(label, "\n"), starts.delete(label));
  },
  // These are for a debugger, with which the engine runs from the start.
  timeStamp() {},
  profile() {},
  profileEnd() {},
};

$provide("console.group", methods.group);
$provide("console.groupCollapsed", methods.groupCollapsed);
$provide("console.groupEnd", methods.groupEnd);
$provide("console.dir", methods.dir);
$provide("console.dirxml", methods.dirxml);
$provide("console.table", methods.table);
$provide("console.trace", methods.trace);
$provide("console.assert", methods.assert);
$provide("console.clear", methods.clear);
$provide("console.count", methods.count);
$provide("console.countReset", methods.countReset);
$provide("console.time", methods.time);
$provide("console.timeLog", methods.timeLog);
$provide("console.timeEnd", methods.timeEnd);
$provide("console.timeStamp", methods.timeStamp);
$provide("console.profile", methods.profile);
$provide("console.profileEnd", methods.profileEnd);
