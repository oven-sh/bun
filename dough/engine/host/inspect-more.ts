"use dough";
// From jsc/ConsoleObject.rs: elements of React, events and tables
import { EMPTY, TextBuilder } from "dough";
import { pretty, RESET } from "../../bun/text/colors.ts";
import { stringWidth } from "../../bun/text/width.ts";
import { toWellFormed } from "../builtins/string.ts";
import { registeredSymbol } from "../builtins/symbol.ts";
import { JSWeakMap } from "../builtins/weak.ts";
import * as E from "../index.ts";
import { JSObject, JSSymbol } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { CYAN, GREEN, isStringLike, Printer, Tag } from "./inspect.ts";
import { namePropertyOf, propertyOf } from "./inspect-names.ts";

export function isElement(o: JSObject): boolean {
  if (o.shape.find("$$typeof") < 0) return false;
  const kind = o.getProp("$$typeof");
  if (!(kind instanceof JSSymbol)) return false;
  return ["react.element", "react.transitional.element", "react.fragment"].some(name => kind === registeredSymbol(name));
}

function printAttributes(p: Printer, props: JSObject, keys: Key[], count: int): void {
  let needsSpace = true;
  p.indent++;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] === "children" || keys[i] === "") continue;
    const v = props.getProp(keys[i]);
    if (needsSpace) p.add(" ");
    needsSpace = false;
    p.pretty("<r><blue>");
    p.out.add(E.keyText(keys[i]).slice(0, 128));
    p.pretty("<d>=<r>");
    if (isStringLike(v)) p.tint(GREEN);
    p.part(v);
    if (isStringLike(v)) p.tint(RESET);
    if (i + 1 >= count) continue;
    if (!p.oneLine && i > 3) p.newLine();
    else p.add(" ");
  }
  p.indent--;
}

/** False if there are none after all. */
function printChildren(p: Printer, children: JS, tag: Tag): boolean {
  if (tag === Tag.String) {
    const text = E.toStr(children);
    if (text === "") return false;
    p.pretty("<r>>");
    if (text.length >= 128) p.indented(() => p.newLine());
    p.out.add(text);
    if (text.length >= 128) p.newLine();
    return true;
  }
  const count = tag === Tag.JSX ? 1 : E.lengthOf(children as JSObject);
  if (count === 0) return false;
  p.out.add(">");
  p.quotesStrings = tag === Tag.JSX;
  p.indent++;
  for (let i = 0; i < count; i++) {
    p.newLine();
    if (tag === Tag.JSX) p.value(children);
    else p.part(E.getIndex(children as JSObject, i));
  }
  p.indent--;
  p.newLine();
  return true;
}

export function printElement(p: Printer, o: JSObject): void {
  const type = propertyOf(o, "type");
  const isPrimitive = isStringLike(type);
  let name = "unknown";
  if (type instanceof JSObject && !isPrimitive) name = namePropertyOf(type) || "NoName";
  else if (type !== undefined) name = type instanceof JSSymbol ? "" : E.toStr(type);
  p.tint(RESET);
  p.out.add("<");
  p.tinted(isPrimitive ? "\x1b[32m" : "\x1b[36m", name);
  const quoted = p.quotesStrings;
  p.quotesStrings = true;
  const key = propertyOf(o, "key");
  if (key != null) p.out.add(" key=");
  if (key != null) p.part(key);
  const props = propertyOf(o, "props");
  const keys = props instanceof JSObject ? E.enumerableKeys(props) : [];
  const children = props instanceof JSObject ? propertyOf(props, "children") : undefined;
  if (props instanceof JSObject) printAttributes(p, props, keys, keys.length - (children === undefined ? 0 : 1));
  const tag = p.tagOf(children, false, false);
  if (keys.length === 0 || p.oneLine || (tag !== Tag.String && tag !== Tag.JSX && tag !== Tag.Array)) {
    p.out.add(" />");
  } else if (printChildren(p, children, tag)) {
    p.out.add("</");
    p.tinted(isPrimitive ? GREEN : CYAN, name);
    p.out.add(">");
  }
  p.quotesStrings = quoted;
}

export function printEvent(p: Printer, o: JSObject): void {
  const type = o.getProp("type");
  if (type !== "message" && type !== "error") {
    p.open.delete(o);
    return p.plain(o);
  }
  const isMessage = type === "message";
  const name = isMessage ? "MessageEvent" : "ErrorEvent";
  if (p.depth > p.deepest) return p.tooDeep(name);
  const end = p.oneLine ? "" : "\n";
  const field = (key: string, v: JS): void => {
    if (!p.oneLine) p.writeIndent();
    p.pretty("<r><blue>" + key + "<d>:<r> ");
    p.part(v);
    p.comma();
    p.out.add(end);
  };
  p.pretty("<r><cyan>" + name + "<r> {");
  const quoted = p.quotesStrings;
  p.quotesStrings = true;
  p.indent++;
  p.depth++;
  p.line('<r>type: <green>"' + (isMessage ? "message" : "error") + '"<r><d>,<r>' + (end || " "));
  const message = o.getProp("message");
  if (isStringLike(message)) field("message", message);
  const more = o.getProp(isMessage ? "data" : "error");
  if (isMessage || more !== undefined) field(isMessage ? "data" : "error", more);
  p.quotesStrings = quoted;
  p.indent--;
  p.depth--;
  if (!p.oneLine) p.writeIndent();
  p.out.add("}");
}

// ── tables ──

class Cell {
  readonly width: int;
  constructor(readonly text: string) {
    this.width = stringWidth(text, false, false);
  }
}

class Row {
  readonly cells: (Cell | null)[] = [];
  value: Cell | null = null;
  constructor(readonly key: Cell) {}
}

export class Table {
  indent = 0;
  depth = 0;
  isOrdered = false;
  oneLine = true;
  private readonly names: string[] = [" "];
  private readonly widths: int[] = [1];
  private readonly rows: Row[] = [];
  private widthOfValues = -1;

  constructor(
    private readonly data: JSObject,
    private readonly properties: JSObject | null,
    private readonly hasColors: boolean,
  ) {}

  private cell(v: JS): Cell {
    const p = new Printer(this.indent, 5, this.oneLine);
    p.depth = this.depth;
    p.hasColors = this.hasColors;
    p.isOrdered = this.isOrdered;
    const tag = p.tagOf(v, false, false);
    p.quotesStrings = tag !== Tag.String;
    p.as(tag, v);
    return new Cell(toWellFormed(p.out.finish()));
  }

  private put(row: Row, column: int, v: JS): void {
    const cell = this.cell(v);
    this.widths[column] = Math.max(this.widths[column], cell.width);
    while (row.cells.length < column) row.cells.push(null);
    row.cells[column - 1] = cell;
  }

  private addColumn(name: string, width: int): void {
    this.names.push(name);
    this.widths.push(width);
  }

  private putValue(row: Row, v: JS, least: int): void {
    const cell = this.cell(v);
    row.value = cell;
    this.widthOfValues = Math.max(this.widthOfValues, least, cell.width);
  }

  private collect(key: string, v: JS): void {
    const row = new Row(new Cell(key));
    this.widths[0] = Math.max(this.widths[0], row.key.width);
    if (this.data instanceof E.JSMap || this.data instanceof JSWeakMap) {
      this.put(row, 1, E.getV(v, 0));
      this.putValue(row, E.getV(v, 1), 0);
    } else if (!(v instanceof JSObject)) {
      if (this.properties === null) this.putValue(row, v, 1);
    } else if (this.properties !== null) {
      for (let i = 1; i < this.names.length; i++) {
        const name = E.keyOfString(this.names[i]);
        if (v.getOwn(name).value !== EMPTY) this.put(row, i, v.getProp(name));
      }
    } else {
      for (const name of E.enumerableKeys(v)) {
        const text = E.keyText(name);
        if (this.names.indexOf(text, 1) < 0) this.addColumn(text, 1);
        this.put(row, this.names.indexOf(text, 1), v.getProp(name));
      }
    }
    this.rows.push(row);
  }

  private rule(left: string, middle: string, right: string): string {
    return left + this.widths.map(width => "─".repeat(width + 2)).join(middle) + right + "\n";
  }

  text(): string {
    const data = this.data;
    if (data instanceof E.JSMap || data instanceof JSWeakMap) this.addColumn("Key", 1);
    if (this.properties !== null) for (const name of E.listFrom(this.properties)) this.addColumn(E.toStr(name), 1);
    if (data.getProp(E.symIterator) !== undefined) E.forEachOf(E.getIterator(data), v => this.collect(String(this.rows.length), v));
    else for (const key of E.enumerableKeys(data)) this.collect(E.keyText(key), data.getProp(key));
    const placeOfValues = this.widthOfValues < 0 ? -1 : this.names.length;
    if (placeOfValues >= 0) this.addColumn("Values", this.widthOfValues);
    const heads = this.names.map(name => new Cell(name));
    for (let i = 0; i < heads.length; i++) this.widths[i] = Math.max(this.widths[i], heads[i].width);
    const out = new TextBuilder();
    out.add(this.rule("┌", "┬", "┐"));
    const bold = pretty("<r><b>", this.hasColors);
    const normal = pretty("<r>", this.hasColors);
    for (let i = 0; i < heads.length; i++) out.add("│ " + bold + heads[i].text + normal + " ".repeat(this.widths[i] - heads[i].width + 1));
    out.add("│\n" + this.rule("├", "┼", "┤"));
    for (const row of this.rows) {
      out.add("│" + " ".repeat(this.widths[0] - row.key.width + 1) + row.key.text + " ");
      for (let i = 1; i < heads.length; i++) {
        const cell = i === placeOfValues ? row.value : (row.cells.at(i - 1) ?? null);
        out.add("│ " + (cell?.text ?? "") + " ".repeat(this.widths[i] - (cell?.width ?? 0) + 1));
      }
      out.add("│\n");
    }
    out.add(this.rule("└", "┴", "┘"));
    return out.finish();
  }
}
