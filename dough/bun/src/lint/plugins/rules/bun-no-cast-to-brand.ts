"use on demand";
"use among threads";
import { stripSuffix, stripSuffixBytes } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { ExportSpec, ImportSpec } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type EntityName, OfTyTypeNode, TupleElem, TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectArray, objectOf, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { dirname, extname, resolve } from "../../paths.ts";
import { isEndOfPath } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  newDeclaration,
  nodeScope,
  referenceList,
  topLevelScope,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallow casts to a branded type outside the module that declares it, and imports of its minting functions in files
 * that aren't listed.
 */
export class NoCastToBrand implements Value {
  constructor(readonly brands: Lasting<Brand[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-cast-to-brand", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.As]).withStmts([StmtTag.Import, StmtTag.ExportNamed]);
  }

  /** The brand named `name` in the module `specifier`. */
  brand(name: Name, specifier: Name, file: File): Brand | null {
    return this.brands.find(item => name.is(item.name) && item.isImportedAs(specifier, file)) ?? null;
  }

  named(ty: TypeNode, name: EntityName, file: File): Named {
    const first = name.first();
    const last = name.last();
    if (!(first !== null && last !== null)) return { kind: NamedKind.Other };
    const it = nodeScope({ kind: NodeKind.Type, value: ty }).resolveName(first.name);
    let declaration: Declaration | null;
    if (it !== null) {
      const file = it.file;
      const variable = it.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = it.file;
      const variable2 = it.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(file2, decl);
        break;
      }
      declaration = found;
    } else {
      declaration = null;
    }
    const len = name.len();
    if (declaration === null && len === 1 && first.name.isAny(["Array", "ReadonlyArray"])) return { kind: NamedKind.Array };
    if (declaration !== null && declaration.kind === DeclarationTag.TypeAlias && len === 1) {
      const alias = declaration.value;
      return { kind: NamedKind.Alias, value: alias.ty() };
    }
    let brand: Brand | null;
    if (declaration !== null && declaration.kind === DeclarationTag.ImportSpec && len === 1) {
      const it = declaration.value;
      brand = this.brand(it.imported().name, it.import().spec(), file);
    } else if (declaration !== null && declaration.kind === DeclarationTag.ImportNamespace && len === 2) {
      const import_ = declaration.value;
      brand = this.brand(last.name, import_.spec(), file);
    } else {
      brand = null;
    }
    return brand !== null ? { kind: NamedKind.Brand, value: brand } : { kind: NamedKind.Other };
  }

  /** The brand that `ty` is, or that `ty`'s elements are. */
  brandIn(ty: TypeNode, file: File): Brand | null {
    const pending = pinned(new Vec<TypeNode>(96));
    pending.push(ty);
    // An alias can refer to itself.
    const seen = pinned(HashSet.default2<TypeNode, typeof OfTyTypeNode>(OfTyTypeNode));
    while (pending.length > 0) {
      const ty = pending.pop();
      if (!seen.insert(ty)) continue;
      const kind = ty.kind();
      switch (kind.kind) {
        case TypeKindTag.Array: {
          const element = kind.value;
          pending.push(element);
          break;
        }
        case TypeKindTag.Readonly: {
          const element = kind.value;
          pending.push(element);
          break;
        }
        case TypeKindTag.Tuple: {
          const elements = kind.value;
          for (const element of elements.each(TupleElem)) pending.push(element.ty());
          break;
        }
        case TypeKindTag.Union: {
          const members = kind.value;
          for (const member of members.each(TypeNode)) pending.push(member);
          break;
        }
        case TypeKindTag.Ref: {
          const { name, args } = kind;
          const named = this.named(ty, name, file);
          switch (named.kind) {
            case NamedKind.Brand:
              return named.value;
            case NamedKind.Alias: {
              const aliased = named.value;
              pending.push(aliased);
              break;
            }
            case NamedKind.Array:
              for (const arg of args.each(TypeNode)) pending.push(arg);
              break;
            case NamedKind.Other:
              break;
          }
          break;
        }
      }
    }
    return null;
  }

  static new(options: Lasting<Json[]>): NoCastToBrand {
    const all = objectArray(optionsObject(options, 0), "branded");
    const vec = pinned(new Vec<Brand>());
    for (const item of all) {
      const f = (it: Json): Brand | null => {
        const brand = objectOf(it);
        const module = objectStr(brand, "module");
        if (module === null) return null;
        const name = objectStr(brand, "type");
        if (name === null) return null;
        const names = pinned(objectStrings(brand, "mint"));
        const mint = mappedList<string, string>(names.all(), item => item).all();
        const names2 = pinned(objectStrings(brand, "mintedIn"));
        return new Brand(module, name, mint, /* mintedIn */ mappedList<string, string>(names2.all(), item => item).all());
      };
      const brand = f(item);
      if (brand === null) continue;
      vec.push(brand);
    }
    return new NoCastToBrand(vec.all());
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (this.brands.some(x => mentionsBit(file, bitOfName(x.name)) && !x.isAt(file.path))) on = on.withExprs([ExprTag.As]);
    if (
      this.brands.some(x => {
        return x.mint.some(x => mentionsBit(file, bitOfName(x)));
      })
    ) {
      on = on.withStmts([StmtTag.Import, StmtTag.ExportNamed]);
    }
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoCastToBrand>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.As) {
      const ty = kind.ty;
      const brand = this.brandIn(ty, cx.base.file);
      if (brand !== null) cx.report(ty, CAST).data("type", brand.name).data("module", brand.module).drop();
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoCastToBrand>>): void {
    const file = cx.base.file;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Import) {
      const import_ = kind.value;
      if (!import_.isTypeOnly()) {
        const specifier = import_.spec();
        for (const brand of this.brands) {
          if (!brand.isImportedAs(specifier, file)) continue;
          if (brand.mayBeMintedIn(file)) continue;
          for (const it of import_.named().each(ImportSpec)) {
            if (it.isTypeOnly()) continue;
            if (brand.mints(it.imported().name)) brand.reportMint(it.span(), it.imported().name, cx);
          }
          // `module.mint`
          const namespace2 = import_.namespace();
          const namespace = namespace2 !== null ? topLevelScope(file).getName(namespace2.name) : null;
          const symbols: Lasting<SemanticSymbol[]> = namespace !== null ? [namespace] : [];
          for (const part of symbols) {
            const ofVariable = referenceList(part.file).ofVariable(part.index);
            const list = referenceList(part.file).all.all();
            for (const item of ofVariable) {
              const expr: Expr | null = new Reference(part.file, list[item]).expr();
              if (expr === null) continue;
              const member = nodeAsExpr(expr.parent());
              if (member === null) continue;
              const kind = member.kind();
              if (kind.kind === ExprKindTag.Dot) {
                const name = kind.name;
                if (brand.mints(name.name)) brand.reportMint(member.span(), name.name, cx);
              }
            }
          }
        }
        return;
      }
    }
    if (kind.kind === StmtKindTag.ExportNamed) {
      const export_ = kind.value;
      if (!export_.isTypeOnly()) {
        const spec = export_.spec();
        const all: Lasting<Name[]> = spec !== null ? [spec] : [];
        for (const part of all) {
          for (const brand of this.brands) {
            if (!brand.isImportedAs(part, file)) continue;
            if (brand.mayBeMintedIn(file)) continue;
            for (const it of export_.items().each(ExportSpec)) {
              if (it.isTypeOnly()) continue;
              if (brand.mints(it.local().name)) brand.reportMint(it.span(), it.local().name, cx);
            }
          }
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

/** An element of `branded`. */
class Brand implements Value {
  constructor(
    /** `module`: a suffix of the path of the file that declares the type, without the extension. */
    readonly module: string,
    /** `type` */
    readonly name: string,
    /** `mint`: the module's functions that turn any value into a value of the type. */
    readonly mint: Lasting<string[]>,
    /** `mintedIn`: path suffixes of the files that may import them. */
    readonly mintedIn: Lasting<string[]>,
  ) {}

  /** True if `path`, with or without an extension, is the module's path. */
  isAt(path: Bytes): boolean {
    const stem = stripSuffixBytes(path, extname(path)) ?? path;
    const directory = stripSuffix(stem, "/index") ?? stem;
    const all: Lasting<Bytes[]> = [path, stem, directory];
    return all.some(x => isEndOfPath(x, bytesNear(this.module)));
  }

  /** True if `specifier`, written in `file`, refers to the module. */
  isImportedAs(specifier: Name, file: File): boolean {
    const relative = specifier.bytes();
    if (relative.length >= 1 && relative[0] === ch(".")) return this.isAt(resolve(dirname(file.path), relative).bytes());
    return this.isAt(relative);
  }

  mayBeMintedIn(file: File): boolean {
    return this.isAt(file.path) || this.mintedIn.some(x => isEndOfPath(file.path, bytesNear(x)));
  }

  mints(name: Name): boolean {
    return this.mint.some(x => name.is(x));
  }

  reportMint(at: Span, name: Name, cx: Pinned<Cx<NoCastToBrand>>): void {
    cx.report(at, MINT).data("name", name).data("type", this.name).drop();
  }
}

const CAST: Message = Message.new("cast", "This cast creates a `{{type}}` from an unchecked value. Only `{{module}}` should create one.");

const MINT: Message = Message.new("mint", "`{{name}}` turns any value into a `{{type}}`, and this file is not allowed to import it.");

/** How a type name resolves. */
const enum NamedKind {
  Brand,
  Alias,
  /** `Array<T>`, `ReadonlyArray<T>` */
  Array,
  Other,
}
type Named =
  | { readonly kind: NamedKind.Brand; readonly value: Brand }
  | { readonly kind: NamedKind.Alias; readonly value: TypeNode }
  | { readonly kind: NamedKind.Array }
  | { readonly kind: NamedKind.Other };
