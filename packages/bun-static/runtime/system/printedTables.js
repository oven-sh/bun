// Spelled: \btable\b
// console.table and Bun.inspect.table: the TablePrinter of src/jsc/ConsoleObject.rs.

const { BOLD, NEEDS_ENGINE, Printer, isTextTag, tagOf } = require("./printer");

const MAX_DEPTH = 5;

const widthOf = text => $sys.textWidth(text);
/** Bun reads the properties of a proxy in a way of its own. */
function ordinary(o) {
  const kind = $prelude.kindToPrint(o);
  if (!kind || kind === "Proxy" || kind === "Global" || kind === "Builtin") throw NEEDS_ENGINE;
  return o;
}

class Column {
  /** By the number of the row. */
  cells = new Map();
  constructor(name) {
    this.name = name;
    this.width = Math.max(1, widthOf(name));
  }
  set(row, text) {
    this.cells.set(row, text);
    this.width = Math.max(this.width, widthOf(text));
  }
  gapAfter(text) {
    return " ".repeat(this.width - widthOf(text));
  }
}

/** The cells are printed like this printer would, except for its limit on the depth. */
function columnsOf(printer, table, names, items) {
  function textOf(value) {
    const cell = new Printer(printer.hasColors, MAX_DEPTH);
    cell.iterators = printer.iterators;
    const tag = tagOf(value, false);
    [cell.indent, cell.depth] = [printer.indent, Math.min(printer.depth, MAX_DEPTH)];
    [cell.isCompact, cell.isSorted, cell.quotesStrings] = [printer.isCompact, printer.isSorted, !isTextTag(tag)];
    return (cell.whole(value, tag), cell.text);
  }
  const [labels, values] = [new Column(" "), new Column("Values")];
  const keys = $prelude.kindToPrint(table) === "Map" ? [new Column("Key")] : [];
  const chosen = names ? Array.from(names, name => new Column(`${name}`)) : [];
  const found = new Map();
  function addRow(label, row) {
    const number = labels.cells.size;
    labels.set(number, label);
    if (keys.length) (keys[0].set(number, textOf(row[0])), values.set(number, textOf(row[1])));
    else if (!$isObject(row)) names || values.set(number, textOf(row));
    else if (names) {
      for (const column of chosen)
        if (Object.hasOwn(ordinary(row), column.name)) column.set(number, textOf(row[column.name]));
    } else
      for (const name of Object.keys(ordinary(row)))
        found.getOrInsertComputed(name, () => new Column(name)).set(number, textOf(row[name]));
  }
  if (items) items.forEach((row, n) => addRow(`${n}`, row));
  else for (const key of Object.keys(table)) addRow(key, table[key]);
  return [labels, ...keys, ...chosen, ...found.values(), ...(values.cells.size ? [values] : [])];
}

function printTable(printer, table, names) {
  if ($prelude.isHost(table)) throw NEEDS_ENGINE;
  const items = typeof $iteratorForCaller(table) === "function" ? $itemsForCaller(table) : undefined;
  if (!items) ordinary(table);
  const columns = columnsOf(printer, table, names, items);
  const rule = joint => columns.map(column => "─".repeat(column.width + 2)).join(joint);

  printer.add(`┌${rule("┬")}┐\n│`);
  for (const column of columns) {
    printer.add(" ");
    printer.colored(BOLD, column.name);
    printer.add(`${column.gapAfter(column.name)} │`);
  }
  printer.add(`\n├${rule("┼")}┤\n`);
  for (const row of columns[0].cells.keys()) {
    for (const column of columns) {
      const text = column.cells.get(row) ?? "";
      printer.add(column === columns[0] ? `│ ${column.gapAfter(text)}${text} ` : `│ ${text}${column.gapAfter(text)} `);
    }
    printer.add("│\n");
  }
  printer.add(`└${rule("┴")}┘\n`);
}

module.exports = { printTable };
