// Spelled: \bBun\b|"bun"
// Bun.inspect, as in src/runtime/api/BunObject.rs.

const { CUSTOM, MAX_DEPTH, NEEDS_ENGINE, Printer } = require("./printer");

function setDepth(printer, depth) {
  if (depth === -Infinity) depth = Infinity;
  if (!(depth >= 0) || Math.trunc(depth) !== depth) throw NEEDS_ENGINE;
  printer.maxDepth = Math.min(depth, MAX_DEPTH);
}
function applyOptions(printer, options) {
  const { depth, colors, sorted, compact = printer.isCompact } = $optionsIn(options);
  if (typeof depth === "number") setDepth(printer, depth);
  [printer.hasColors, printer.isSorted, printer.isCompact] = [!!colors, !!sorted, !!compact];
}
function textOf(key, args, fill) {
  const printer = new Printer(false, 8);
  try {
    fill(printer);
    printer.finish();
  } catch (error) {
    if (error !== NEEDS_ENGINE) throw error;
    return $prelude.engine("read", $inEngine(key), undefined, ...args);
  }
  return printer.text.toWellFormed();
}

const { inspect, table } = {
  inspect(value, options, colors = false) {
    if (!arguments.length) return "";
    return textOf("Bun.inspect", [value, options, colors], printer => {
      if ($isObject(options)) applyOptions(printer, options);
      else printer.hasColors = !!colors;
      if (typeof options === "number") setDepth(printer, options);
      printer.quotesStrings = true;
      printer.whole(value);
    });
  },
  table(rows, names, options) {
    const args = [...arguments];
    if (!$isObject(rows)) return "";
    args[0] = require("./printedMembers").rowsOf(rows);
    return textOf("Bun.inspect.table", args, printer => {
      const tables = $optional("./printedTables");
      const hasNames = Array.isArray(names);
      if (!tables || (hasNames && $prelude.kindToPrint(names) !== "Array")) throw NEEDS_ENGINE;
      printer.isCompact = true;
      if ($isObject(hasNames ? options : names)) applyOptions(printer, hasNames ? options : names);
      // Bun takes the depth for that at which the cells begin.
      printer.depth = printer.maxDepth;
      tables.printTable(printer, args[0], hasNames ? names : undefined);
    });
  },
};

$provide("Bun.inspect", Object.assign(inspect, { custom: CUSTOM, table }));
$provideLazily("Bun.enableANSIColors", () => $sys.consoleHasColors(1) || $sys.consoleHasColors(2));
