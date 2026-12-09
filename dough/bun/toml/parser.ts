import { ch, stackGuard } from "dough";
import { EArray, EObject, EString, Expr, Property, asArray, asObject } from "../ast/expr.ts";
import { Log } from "../ast/log.ts";
import { isAllAscii } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import {
  ArrayItemKind,
  HeaderSep,
  InlineKeyKind,
  KeySeg,
  KeyvalSep,
  Kind,
  LineStartKind,
  ListSep,
  Meta,
  ValueDataKind,
  ValueToken,
  locOf,
  truncateFractionalSeconds,
} from "./tokens.ts";
import { Scanner } from "./scanner.ts";
import { ThrownPErr, attemptPErr } from "./tokens.ts";

/**
 * Consumes tokens from the scanner and builds the `Expr` tree. Has no
 * access to source bytes; every decision is made on a typed token.
 */
export class Parser implements Value {
  constructor(
    readonly scanner: Scanner,
    /** Keyed by `E::Object::as_ptr()` / `E::Array::as_ptr()` addresses. */
    readonly meta: Map<usize, Meta>,
    /** Current definition block: bumped per table header and per inline table. */
    public block: u32,
  ) {}

  /**
   * Every table/array reachable during parsing was created by this parser
   * and registered in `meta` at construction.
   */
  metaOf(ptr: usize): Meta {
    return this.meta.get(ptr)!;
  }

  parseRoot(): Expr {
    const start = this.scanner.initDocument();
    const root = new Expr(new EObject(), locOf(start));
    const rootPtr = asObject(root.data)!;
    let current: EObject = rootPtr;
    for (;;) {
      const lineStart = this.scanner.scanLineStart();
      if (lineStart.kind === LineStartKind.Eof) return root;
      if (lineStart.kind === LineStartKind.TableOpen) {
        const { aot, pos } = lineStart;
        current = this.parseTableHeader(rootPtr, aot, pos);
        this.scanner.scanLineEnd("a table header");
      } else {
        const first = lineStart.value;
        this.parseKeyval(current, first);
        this.scanner.scanLineEnd("a key/value pair");
      }
    }
  }

  /**
   * The rest of `[a.b]` / `[[a.b]]` after the opening bracket(s).
   * Returns the table that becomes current.
   */
  parseTableHeader(root: EObject, aot: boolean, headerPos: usize): EObject {
    const path: KeySeg[] = [];
    path.push(this.scanner.scanKeyAfterSep());
    for (;;) {
      const headerSep = this.scanner.scanHeaderSep(aot);
      if (headerSep === HeaderSep.Dot) {
        path.push(this.scanner.scanKeyAfterSep());
      } else {
        break;
      }
    }
    this.block++;
    return this.navigateHeader(root, path, aot, headerPos);
  }

  navigateHeader(root: EObject, path: KeySeg[], isAot: boolean, headerPos: usize): EObject {
    let cur: EObject = root;
    for (let i = 0; i < path.length; i++) {
      const seg = path[i];
      const last = i + 1 === path.length;
      const existing = cur.find(seg.text);
      if (existing !== null) {
        const obj = asObject(existing.data);
        if (obj !== null) {
          const meta = this.metaOf(obj.id);
          if (last) {
            if (isAot) throw new ThrownPErr(this.scanner.errKeyed(headerPos, "Cannot redefine table", seg.text, " as an array of tables"));
            if (meta.kind === Kind.HeaderImplicit) {
              this.meta.set(obj.id, new Meta(Kind.Header, this.block));
              cur = obj;
            } else {
              if (meta.kind === Kind.Inline)
                throw new ThrownPErr(this.scanner.errKeyed(headerPos, "Cannot redefine inline table", seg.text, ""));
              throw new ThrownPErr(this.scanner.errKeyed(headerPos, "Cannot redefine table", seg.text, ""));
            }
          } else {
            if (meta.kind === Kind.Inline)
              throw new ThrownPErr(this.scanner.errKeyed(headerPos, "Cannot extend inline table", seg.text, ""));
            cur = obj;
          }
        } else {
          const arr = asArray(existing.data);
          if (arr !== null) {
            const meta = this.metaOf(arr.id);
            if (meta.kind !== Kind.AotArray) throw new ThrownPErr(this.scanner.errKeyed(headerPos, "Cannot extend array", seg.text, ""));
            if (last) {
              if (!isAot)
                throw new ThrownPErr(this.scanner.errKeyed(headerPos, "Cannot redefine array of tables", seg.text, " as a table"));
              cur = this.appendAotElem(arr, seg.pos);
            } else {
              // Descend into the most recent element.
              const items = arr.items;
              const lastElem = items[items.length - 1];
              cur = asObject(lastElem.data)!;
            }
          } else {
            throw new ThrownPErr(
              this.scanner.errKeyed(headerPos, "Cannot redefine key", seg.text, last && isAot ? " as an array of tables" : " as a table"),
            );
          }
        }
      } else if (last && isAot) {
        const array = this.newArray(seg.pos, Kind.AotArray);
        const elem = this.appendAotElem(array[1], seg.pos);
        this.insertKey(cur, seg, array[0]);
        cur = elem;
      } else {
        const kind: Kind = last ? Kind.Header : Kind.HeaderImplicit;
        const [expr, ptr] = this.newTable(seg.pos, kind);
        this.insertKey(cur, seg, expr);
        cur = ptr;
      }
    }
    return cur;
  }

  /**
   * The rest of `key = value` (including dotted keys) after the first key
   * segment, inserted into `table`.
   */
  parseKeyval(table: EObject, first: KeySeg): void {
    const path: KeySeg[] = [];
    path.push(first);
    for (;;) {
      const keyvalSep = this.scanner.scanKeyvalSep();
      if (keyvalSep === KeyvalSep.Dot) {
        path.push(this.scanner.scanKeyAfterSep());
      } else {
        break;
      }
    }
    const token = this.scanner.scanValueRequired();
    const value = this.parseValue(token);
    this.assignPath(table, path, value);
  }

  /**
   * Walks the dotted path from `table`, creating dotted tables as needed,
   * and inserts `value` at the final segment.
   */
  assignPath(table: EObject, path: KeySeg[], value: Expr): void {
    let cur: EObject = table;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      const it = cur.find(seg.text);
      if (it !== null) {
        const obj = asObject(it.data);
        if (obj === null) throw new ThrownPErr(this.scanner.errKeyed(seg.pos, "Cannot redefine key", seg.text, ""));
        const meta = this.metaOf(obj.id);
        const extendable = meta.kind === Kind.Dotted && meta.block === this.block;
        if (!extendable) throw new ThrownPErr(this.scanner.errKeyed(seg.pos, "Cannot extend table", seg.text, " with a dotted key"));
        cur = obj;
      } else {
        const [expr, ptr] = this.newTable(seg.pos, Kind.Dotted);
        this.insertKey(cur, seg, expr);
        cur = ptr;
      }
    }
    const last = path[path.length - 1];
    this.insertKey(cur, last, value);
  }

  parseValue(token: ValueToken): Expr {
    stackGuard();
    const loc = locOf(token.pos);
    const data = token.data;
    switch (data.kind) {
      case ValueDataKind.String: {
        const { text, isAscii } = data;
        return this.stringExpr(text, isAscii, loc);
      }
      case ValueDataKind.Number: {
        const n = data.value;
        return new Expr(n, loc);
      }
      case ValueDataKind.DateTime: {
        const { text, sort: kind } = data;
        const text2 = truncateFractionalSeconds(text);
        return new Expr(new EString(text2, null, kind), loc);
      }
      case ValueDataKind.Boolean: {
        const b = data.value;
        return new Expr(b, loc);
      }
      case ValueDataKind.ArrayOpen:
        return this.parseArray(token.pos);
      case ValueDataKind.InlineOpen:
        return this.parseInlineTable(token.pos);
    }
  }

  stringExpr(text: Bytes, isAscii: boolean, loc: i32): Expr {
    if (isAscii) return new Expr(new EString(text), loc);
    return new Expr(EString.reEncoded(text), loc);
  }

  /** The rest of `[ ... ]` after the opening bracket. */
  parseArray(pos: usize): Expr {
    const [array, ptr] = this.newArray(pos, Kind.StaticArray);
    for (;;) {
      const arrayItem = this.scanner.scanArrayItem();
      if (arrayItem.kind === ArrayItemKind.Close) return array;
      if (arrayItem.kind === ArrayItemKind.Eof) {
        const pos2 = arrayItem.pos;
        throw new ThrownPErr(this.scanner.err(pos2, "Unterminated array; expected ']'"));
      }
      const token = arrayItem.value;
      const value = this.parseValue(token);
      ptr.items.push(value);
      const listSep = this.scanner.scanListSep(ch("]"), "Expected ',' or ']' in an array but found");
      if (listSep !== ListSep.Comma) return array;
    }
  }

  /** The rest of `{ ... }` after the opening brace. */
  parseInlineTable(pos: usize): Expr {
    // An inline table is its own definition block so dotted keys inside it
    // cannot extend outer tables and vice versa.
    const outerBlock = this.block;
    this.block++;
    const [table, ptr] = this.newTable(pos, Kind.Dotted);
    for (;;) {
      const inlineKey = this.scanner.scanInlineKey();
      if (inlineKey.kind === InlineKeyKind.Close) break;
      if (inlineKey.kind === InlineKeyKind.Eof) {
        const pos2 = inlineKey.pos;
        throw new ThrownPErr(this.scanner.err(pos2, "Unterminated inline table; expected '}'"));
      }
      const first = inlineKey.value;
      this.parseKeyval(ptr, first);
      const listSep = this.scanner.scanListSep(ch("}"), "Expected ',' or '}' in an inline table but found");
      if (listSep !== ListSep.Comma) break;
    }
    // Inline tables are closed: nothing may extend them later.
    this.meta.set(ptr.id, new Meta(Kind.Inline, this.block));
    this.block = outerBlock;
    return table;
  }

  newTable(pos: usize, kind: Kind): [Expr, EObject] {
    const expr = new Expr(new EObject(), locOf(pos));
    const ptr = asObject(expr.data)!;
    this.meta.set(ptr.id, new Meta(kind, this.block));
    return [expr, ptr];
  }

  newArray(pos: usize, kind: Kind): [Expr, EArray] {
    const expr = new Expr(new EArray(), locOf(pos));
    const ptr = asArray(expr.data)!;
    this.meta.set(ptr.id, new Meta(kind, this.block));
    return [expr, ptr];
  }

  appendAotElem(array: EArray, pos: usize): EObject {
    const [elem, ptr] = this.newTable(pos, Kind.ArrayElem);
    array.items.push(elem);
    return ptr;
  }

  insertKey(obj: EObject, seg: KeySeg, value: Expr): void {
    // The duplicate check must use the UTF-8 key bytes: `as_property`
    // compares correctly against both 8-bit and UTF-16 stored keys.
    if (obj.find(seg.text) !== null) throw new ThrownPErr(this.scanner.errKeyed(seg.pos, "Cannot redefine key", seg.text, ""));
    const keyLoc = locOf(seg.pos);
    const keyExpr = isAllAscii(seg.text) ? new Expr(new EString(seg.text), keyLoc) : new Expr(EString.reEncoded(seg.text), keyLoc);
    obj.properties.push(new Property(keyExpr, value));
  }
}

export function parseToml(source: Bytes, log: Log): Expr | null {
  const parser = new Parser(new Scanner(source, 0, log, false, false), new Map<usize, Meta>(), 0);
  const root = attemptPErr(() => parser.parseRoot());
  return root instanceof ThrownPErr ? null : root;
}
