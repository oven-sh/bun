"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { subarray } from "dough";
import { query } from "../../ahead.ts";
import type { File } from "../runner.ts";
import { TsNode } from "./node.ts";
import { Type } from "./ty.ts";
import {
  type CheckFlags,
  SYMBOL_FLAGS_ALIAS,
  type SymbolFlags,
  type SymbolInfo,
  SymbolOp,
  type SymbolRef,
  SymbolTable,
} from "../../sema/check/services/vocabulary.ts";

/**
 * `ts.Symbol`: anything declared anywhere in the program, or synthesized by the checker as if it were declared. That
 * can be a variable, a class, a module, a type's property or a signature's parameter.
 *
 * Two are `==` exactly when TypeScript has one object for both.
 */
export class TsSymbol implements Value {
  constructor(
    readonly file: File,
    readonly id: SymbolRef,
  ) {}

  index(): u32 {
    return this.id;
  }

  eq(other: TsSymbol): boolean {
    return this.id === other.id;
  }

  static new(file: File, id: SymbolRef): TsSymbol {
    return new TsSymbol(file, id);
  }

  op(op: SymbolOp): TsSymbol | null {
    "use inline";
    const id: SymbolRef | null = query(this.file, q => q.symbolOp(op, this.id));
    if (id === null) return null;
    return TsSymbol.new(this.file, id);
  }

  table(table: SymbolTable): SymbolList {
    "use inline";
    return SymbolList.new(
      this.file,
      query(this.file, q => q.symbolTable(table, this.id)),
    );
  }

  /**
   * `symbol.name`, `symbol.getName()`, `symbol.escapedName`, `symbol.getEscapedName()`
   *
   * In TypeScript they differ only for a source name that begins with `__`, to which `escapedName` adds one more
   * `_`. This is `name`. Compiler-generated names are spelled as in TypeScript: `__type`, `__object`, `__function`,
   * `__call`, `__index`, `default`, `export=`. A property keyed by a well-known symbol is named `__@iterator`,
   * without the number TypeScript appends.
   */
  getName(): Bytes {
    "use inline";
    return query<SymbolInfo>(this.file, q => q.symbolInfo(this.id)).name;
  }

  /** `symbol.escapedName` */
  escapedName(): Bytes {
    "use inline";
    return this.getName();
  }

  /** `symbol.flags`, `symbol.getFlags()` */
  flags(): SymbolFlags {
    "use inline";
    return query<SymbolInfo>(this.file, q => q.symbolInfo(this.id)).flags;
  }

  /** `tsutils.isSymbolFlagSet(symbol, flags)` */
  hasFlags(flags: SymbolFlags): boolean {
    "use inline";
    return (this.flags() & flags) !== 0;
  }

  /** `symbol.links.checkFlags`, `getCheckFlags(symbol)` */
  checkFlags(): CheckFlags {
    "use inline";
    return query<SymbolInfo>(this.file, q => q.symbolInfo(this.id)).checkFlags;
  }

  /** `symbol.valueDeclaration` */
  valueDeclaration(): TsNode | null {
    "use inline";
    const node = query(this.file, q => q.valueDeclaration(this.id));
    if (node === null) return null;
    return TsNode.of(this.file, node);
  }

  /** `symbol.members` of a class, an interface or a type literal. */
  members(): SymbolList {
    return this.table(SymbolTable.Members);
  }

  /** `checker.getTypeOfSymbol(symbol)` */
  getType(): Type {
    "use inline";
    return Type.new(
      this.file,
      query(this.file, q => q.typeOfSymbol(this.id)),
    );
  }

  /** `checker.getTypeOfSymbolAtLocation(symbol, node)` */
  getTypeAtLocation<U extends { locate(file: File): TsNode }>(node: U): Type {
    const node2 = node.locate(this.file).raw;
    return Type.new(
      this.file,
      query(this.file, q => q.typeOfSymbolAtLocation(this.id, node2)),
    );
  }

  /** `checker.getTypeOfSymbolAtLocation(symbol, node)` */
  getTypeAtLocationTsNode(node: TsNode): Type {
    "use inline";
    const node2 = node.locate(this.file).raw;
    return Type.new(
      this.file,
      query(this.file, q => q.typeOfSymbolAtLocation(this.id, node2)),
    );
  }

  /**
   * `checker.getDeclaredTypeOfSymbol(symbol)`: the type that a class, an interface, an enum, a type alias or a type
   * parameter declares.
   */
  getDeclaredType(): Type {
    "use inline";
    return Type.new(
      this.file,
      query(this.file, q => q.declaredTypeOfSymbol(this.id)),
    );
  }

  /**
   * `checker.getAliasedSymbol(symbol)`: what an import or export ultimately refers to, or the unknown symbol if that
   * can't be resolved (`TsSymbol.isUnknown`). TypeScript fails on a symbol that isn't an alias. This returns the
   * symbol itself.
   */
  getAliasedSymbol(): TsSymbol {
    return this.op(SymbolOp.Aliased) ?? this;
  }

  /** `checker.getImmediateAliasedSymbol(symbol)`: a single step of that. */
  getImmediateAliasedSymbol(): TsSymbol | null {
    return this.op(SymbolOp.ImmediateAliased);
  }

  /** `skipAlias(symbol, checker)` */
  skipAlias(): TsSymbol {
    "use inline";
    if (this.hasFlags(SYMBOL_FLAGS_ALIAS)) return this.getAliasedSymbol();
    return this;
  }

  /** `checker.getExportSymbolOfSymbol(symbol)` */
  getExportSymbol(): TsSymbol {
    return this.op(SymbolOp.ExportSymbol) ?? this;
  }

  /** `checker.getMergedSymbol(symbol)` */
  getMergedSymbol(): TsSymbol {
    return this.op(SymbolOp.Merged) ?? this;
  }

  /** `checker.getExportsOfModule(symbol)`, including what `export *` adds. */
  getExportsOfModule(): SymbolList {
    return this.table(SymbolTable.ExportsOfModule);
  }

  /** `checker.isUnknownSymbol(symbol)` */
  isUnknown(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.isUnknownSymbol(this.id));
  }

  /**
   * `symbol.getJsDocTags(checker).find(tag => tag.name === 'deprecated')`, as `ts.displayPartsToString(tag.text)`:
   * empty if nothing follows the tag. The tags come from all of its declarations, or, for a member that has none,
   * from the member it inherits them from.
   */
  deprecation(): Bytes | null {
    "use inline";
    return query<Bytes | null>(this.file, q => q.deprecationOfSymbol(this.id));
  }
}

/** A list of symbols, such as a type's properties or a module's exports. */
export class SymbolList implements Value {
  constructor(
    readonly file: File,
    readonly ids: Lasting<SymbolRef[]>,
  ) {}

  static new(file: File, ids: Lasting<SymbolRef[]>): SymbolList {
    return new SymbolList(file, ids);
  }

  len(): usize {
    return this.ids.length;
  }

  isEmpty(): boolean {
    return this.ids.length === 0;
  }

  get(i: usize): TsSymbol | null {
    "use inline";
    return i < this.ids.length ? TsSymbol.new(this.file, this.ids[i]) : null;
  }

  first(): TsSymbol | null {
    return this.get(0);
  }

  intoIter(): SymbolIter {
    "use inline";
    const ids = this.ids;
    return new SymbolIter(this.file, ids);
  }
}

export class SymbolIter implements Value {
  constructor(
    readonly file: File,
    public ids: Lasting<SymbolRef[]>,
  ) {}

  next(this: Pinned<SymbolIter>): TsSymbol | null {
    "use inline";
    const left = this.ids;
    if (left.length > 0) this.ids = subarray(left, 1);
    return left.length > 0 ? TsSymbol.new(this.file, left[0]) : null;
  }
}
