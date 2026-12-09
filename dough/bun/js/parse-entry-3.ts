import { ch } from "dough";
import { bytesOf, startsWith, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Stmt } from "./ast-stmt.ts";
import type { Loc } from "./ast.ts";
import { DynamicImportItem } from "./ast-result.ts";
import { Expr } from "./ast-expr.ts";
import { AlreadyBundled } from "./parser.ts";

export class PerRecord implements Value {
  constructor(
    public escaped: boolean,
    public aliases: Bytes[],
    public items: DynamicImportItem[],
    /**
     * A name is read some other way (a `{...rest}` copy, a local
     * that stays one), so the call's value must hold it.
     */
    public needsValue: boolean,
  ) {}

  static initial(): PerRecord {
    return new PerRecord(false, [], [], false);
  }

  become(other: Own<PerRecord>): void {
    this.escaped = other.escaped;
    this.aliases = other.aliases;
    this.items = other.items;
    this.needsValue = other.needsValue;
  }
}

export class StmtAndPart implements Value {
  constructor(
    readonly stmt: Stmt,
    readonly partIdx: usize,
  ) {}
}

export class ModuleExportsOfNamespace implements Value {
  constructor(
    readonly partIdx: usize,
    readonly stmtIdx: usize,
    /**
     * `checkDCE(), module.exports = ns` (the `if` block folded by
     * minification): the operand before the assignment.
     */
    readonly leading: Expr | null,
    readonly assignLoc: Loc,
    readonly namespaceRef: SymbolRef,
    readonly importRecordIndex: u32,
  ) {}
}

export function hasBunPragma(contents: Uint8Array, hasHashbang: boolean): AlreadyBundled | null {
  const end = contents.length;
  // pragmas may appear after a hashbang comment
  //
  //   ```js
  //   #!/usr/bin/env bun
  //   // @bun
  //   const myCode = 1;
  //   ```
  let cursor: usize = 0;
  if (hasHashbang) {
    while (contents[cursor] !== ch("\n")) {
      cursor++;
      if (cursor >= end) return null;
    }
    // eat the last newline
    // NOTE: in windows, \n comes after \r so no extra work needs to be done
    cursor++;
  }
  if (!startsWith(contents, BUN_PRAGMA, cursor)) return null;
  cursor += BUN_PRAGMA.length;
  const state = PragmaState.initial();
  while (cursor < end) {
    if (contents[cursor] === ch("\n")) break;
    if (contents[cursor] === ch("@")) {
      cursor++;
      if (cursor >= contents.length) break;
      if (contents[cursor] !== ch("b")) {
        cursor++;
        continue;
      }
      const slice = contents.subarray(cursor);
      if (startsWithText(slice, "bun-cjs")) {
        state.seenCjs = true;
        cursor += 7;
      } else if (startsWithText(slice, "bytecode")) {
        state.seenBytecode = true;
        cursor += 8;
      }
    }
    cursor++;
  }
  if (state.seenCjs) return state.seenBytecode ? AlreadyBundled.BytecodeCjs : AlreadyBundled.BunCjs;
  return state.seenBytecode ? AlreadyBundled.Bytecode : AlreadyBundled.Bun;
}

const BUN_PRAGMA: Bytes = bytesOf("// @bun");

class PragmaState implements Value {
  constructor(
    public seenCjs: boolean,
    public seenBytecode: boolean,
  ) {}

  static initial(): PragmaState {
    return new PragmaState(false, false);
  }
}
