import { stringWidth } from "../../bun/text/width.ts";

declare function $goesBeyondTypes(why: string): void;

class Cell {
  readonly width: int;
  constructor(readonly text: string) {
    this.width = stringWidth(text, false, false);
  }
}

class Row {
  readonly cells = new Map<int, Cell>();
  value: Cell | null = null;
  constructor(readonly key: Cell) {}
}

class Table {
  private readonly names: string[] = [" "];
  private readonly widths: int[] = [1];
  private readonly rows: Row[] = [];
  private widthOfValues = -1;

  constructor(
    private readonly indent: int,
    private readonly isFixed: boolean,
    private readonly hasColors: boolean,
  ) {}

  private cell<T>(x: T): Cell {
    const p = new $Printer(this.indent, 5);
    p.isOneLine = true;
    p.hasColors = this.hasColors;
    p.quotes = typeof x !== "string";
    p.value(x);
    return new Cell(p.out.finish());
  }

  addColumn(name: string, width: int): void {
    this.names.push(name);
    this.widths.push(width);
  }

  private put(row: Row, column: int, cell: Cell): void {
    this.widths[column] = Math.max(this.widths[column], cell.width);
    row.cells.set(column, cell);
  }

  private putValue(row: Row, cell: Cell, least: int): void {
    row.value = cell;
    this.widthOfValues = Math.max(this.widthOfValues, least, cell.width);
  }

  private begin(key: string | null): Row {
    const row = new Row(new Cell(key ?? $str(this.rows.length)));
    this.widths[0] = Math.max(this.widths[0], row.key.width);
    this.rows.push(row);
    return row;
  }

  pair<K, V>(key: K, value: V): void {
    const row = this.begin(null);
    this.put(row, 1, this.cell(key));
    this.putValue(row, this.cell(value), 0);
  }

  private member<T>(row: Row, name: string, x: T): void {
    if (this.names.indexOf(name, 1) < 0 && this.isFixed) return;
    if (this.names.indexOf(name, 1) < 0) this.addColumn(name, 1);
    const cell = this.cell(x);
    for (let at = this.names.indexOf(name, 1); at > 0; at = this.isFixed ? this.names.indexOf(name, at + 1) : -1) this.put(row, at, cell);
  }

  add<T>(key: string | null, x: T): void {
    const row = this.begin(key);
    $asMade(x, it => {
      if ($kindOf(it) === $Kind.Primitive) return this.isFixed ? undefined : this.putValue(row, this.cell(it), 1);
      if ($kindOf(it) !== $Kind.Object && $kindOf(it) !== $Kind.Record && $kindOf(it) !== $Kind.Instance) check(!this.isFixed || !["length", "name", "message", "stack", "cause"].some(name => this.names.includes(name)));
      $eachProperty(it, (name, value) => this.member(row, name, value));
    });
  }

  private rule(left: string, middle: string, right: string): string {
    return left + this.widths.map(width => "─".repeat(width + 2)).join(middle) + right + "\n";
  }

  text(): string {
    const placeOfValues = this.widthOfValues < 0 ? -1 : this.names.length, out = new TextBuilder();
    if (placeOfValues >= 0) this.addColumn("Values", this.widthOfValues);
    const heads = this.names.map(name => new Cell(name));
    for (let i = 0; i < heads.length; i++) this.widths[i] = Math.max(this.widths[i], heads[i].width);
    out.add(this.rule("┌", "┬", "┐"));
    for (let i = 0; i < heads.length; i++) out.add("│ " + (this.hasColors ? "\x1b[0m\x1b[1m" + heads[i].text + "\x1b[0m" : heads[i].text) + " ".repeat(this.widths[i] - heads[i].width + 1));
    out.add("│\n" + this.rule("├", "┼", "┤"));
    for (const row of this.rows) {
      out.add("│" + " ".repeat(this.widths[0] - row.key.width + 1) + row.key.text + " ");
      for (let i = 1; i < heads.length; i++) {
        const cell = i === placeOfValues ? row.value : row.cells.get(i);
        out.add("│ " + (cell?.text ?? "") + " ".repeat(this.widths[i] - (cell?.width ?? 0) + 1));
      }
      out.add("│\n");
    }
    out.add(this.rule("└", "┴", "┘"));
    return out.finish();
  }
}

/** `data` is as it has been made. */
export function $tableOf<T>(data: T, names, indent: int, hasColors: boolean): string {
  const table = new Table(indent, names !== undefined, hasColors);
  check($classNameOf(data) !== "WeakMap");
  if ($hasMember(data, "$hasMore") && $hasMember(data, "getOrInsert")) $goesBeyondTypes("Its entries are not asked for through its methods");
  if ($kindOf(data) === $Kind.Map) table.addColumn("Key", 1);
  if (names !== undefined) for (const name of names) table.addColumn($textOf(name), 1);
  if ($kindOf(data) === $Kind.Map) data.forEach((value, key) => table.pair(key, value));
  else if ($isIterable(data)) for (const item of data) table.add(null, item);
  else $eachProperty(data, (key, value) => table.add(key, value));
  return table.text();
}
