"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { OfU32 } from "../../../common/manuals.ts";
import { type Class, type Func, ImportSpec, type Module, ModuleNameKind, type TypeParam } from "../../ast/decl.ts";
import type { Iter } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBool, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationNameSpan,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { findName } from "../../source.ts";
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow identifiers from shadowing restricted names. */
export class NoShadowRestrictedNames implements Value {
  constructor(
    /** `null` means the default, which is `true` since ESLint 10. */
    readonly reportGlobalThis: boolean | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-shadow-restricted-names", Kind.Suggestion).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withPats([PatTag.Ident])
      .funcs()
      .classes()
      .typeParams()
      .withStmts([StmtTag.Module, StmtTag.Import, StmtTag.Interface, StmtTag.TypeAlias, StmtTag.Enum, StmtTag.ImportEquals]);
  }

  static isRestricted(name: Name, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): boolean {
    "use inline";
    return ((cx.state.nameBits >> u64(name.atom % 64)) & 1n) !== 0n && cx.state.restricted.all().some(other => other.eq2(name));
  }

  static reportOnce(at: Span, name: Name, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    if (cx.state.reported.insert(at.start)) cx.report(at, SHADOWING_RESTRICTED_NAME).data("name", name).drop();
  }

  /** `at` is where a restricted `name` is declared. The variable's other declarations are reported along with it. */
  static report(at: Span, name: Name, symbol: SemanticSymbol | null, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    const withOthers = symbol !== null && symbol.declarationCount() > 1 ? symbol : null;
    const seen = withOthers !== null ? cx.state.seen.getBoolean(withOthers) : null;
    const isSafe = seen ?? (symbol !== null && safelyShadowsUndefined(symbol));
    if (seen === null) cx.state.seen.extend(withOthers !== null ? [withOthers, isSafe] : null);
    if (isSafe) return;
    NoShadowRestrictedNames.reportOnce(at, name, cx);
    // The other declarations were reported along with the first.
    if (seen !== null) return;
    const all: Lasting<SemanticSymbol[]> = symbol !== null ? [symbol] : [];
    for (const part of all) {
      const file = part.file;
      const variable = part.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      for (const decl of decls) {
        const declaration = newDeclaration(file, decl);
        const other = nameSpan(declaration);
        if (other !== null) NoShadowRestrictedNames.reportOnce(other, name, cx);
      }
    }
  }

  checkPat(pat: Pat, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    const name = pat.asIdent();
    if (!(name !== null && NoShadowRestrictedNames.isRestricted(name, cx))) return;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
    let owner: Node | null = null;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (it.kind === NodeKind.VarDecl || it.kind === NodeKind.Param) {
        owner = it;
        break;
      }
    }
    // `:function` doesn't match a signature or an overload, so ESLint skips their parameters. oxlint checks them.
    if (owner !== null && owner.kind === NodeKind.Param) {
      const param = owner.value;
      if (param.func()?.hasBody() !== true && !cx.base.file.language.isOxlint) return;
    }
    const location = cx.base.file.language.isOxlint ? pat.span() : estreeSpan({ kind: NodeKind.Pat, value: pat });
    NoShadowRestrictedNames.report(location, name, pat.symbol(), cx);
  }

  static new(options: Lasting<Json[]>): NoShadowRestrictedNames {
    "use inline";
    return new NoShadowRestrictedNames(objectBool(optionsObject(options, 0), "reportGlobalThis"));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withPats([PatTag.Ident]).funcs().classes();
    // oxlint checks everything oxc has a symbol for: `namespace globalThis {}`, `interface NaN {}`, `<Infinity>`.
    if (file.language.isOxlint)
      on = on.typeParams().withStmts([StmtTag.Module, StmtTag.Interface, StmtTag.TypeAlias, StmtTag.Enum, StmtTag.ImportEquals]);
    return on.withStmts([StmtTag.Import]);
  }

  start(file: File): State | null {
    const reportGlobalThis = this.reportGlobalThis ?? file.language.eslintMajor >= 10;
    const last = reportGlobalThis ? "globalThis" : "eval";
    const names = "NaN";
    const names2 = "Infinity";
    const names3 = "arguments";
    const names4 = "eval";
    const restricted = pinned(new Vec<Name>(72));
    for (const item of ["undefined", names, names2, names3, names4, last] as const) {
      const name = findName(file, item);
      if (name === null) continue;
      restricted.push(name);
    }
    const restrictedNames = restricted.all();
    let nameBits: u64 = 0n;
    for (const restrictedName of restrictedNames) nameBits |= wrapU64(1n << u64(restrictedName.atom % 64));
    const state = new State(
      restricted,
      nameBits,
      /* reported */ HashSet.default2(OfU32),
      /* seen */ IdMap.default(() => HashMap.default2<u32, boolean, typeof OfU32>(OfU32)),
    );
    if (state.restricted.length === 0) return null;
    return state;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.Module) {
      const iterator: Pinned<Successors<Module>> = new Successors<Module>(stmt.asModule(), it => it.nested());
      for (let module = iterator.iteratorNext(); module !== null; module = iterator.iteratorNext()) {
        const name = module.getName();
        if (name.kind === ModuleNameKind.Ident) {
          const name2 = name.value;
          if (NoShadowRestrictedNames.isRestricted(name2.name, cx)) NoShadowRestrictedNames.reportOnce(name2.span(), name2.name, cx);
        }
      }
      return;
    }
    if (tag === StmtTag.Import) {
      const import_ = stmt.asImport();
      if (import_ === null) return;
      const iterator: Pinned<Iter<ImportSpec>> = import_.named().iter();
      const ident = import_.default();
      const all: Lasting<Ident[]> = ident !== null ? [ident] : [];
      const namespace = import_.namespace();
      const idents: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
      for (const local of all) {
        if (NoShadowRestrictedNames.isRestricted(local.name, cx)) {
          const symbol = nodeScope({ kind: NodeKind.Stmt, value: stmt }).getName(local.name);
          NoShadowRestrictedNames.report(local.span(), local.name, symbol, cx);
        }
      }
      for (const local of idents) {
        if (NoShadowRestrictedNames.isRestricted(local.name, cx)) {
          const symbol = nodeScope({ kind: NodeKind.Stmt, value: stmt }).getName(local.name);
          NoShadowRestrictedNames.report(local.span(), local.name, symbol, cx);
        }
      }
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        const local = next.local();
        if (NoShadowRestrictedNames.isRestricted(local.name, cx)) {
          const symbol = nodeScope({ kind: NodeKind.Stmt, value: stmt }).getName(local.name);
          NoShadowRestrictedNames.report(local.span(), local.name, symbol, cx);
        }
      }
      return;
    }
    const kind = stmt.kind();
    let name: Ident;
    switch (kind.kind) {
      case StmtKindTag.Interface:
        name = kind.value.getName();
        break;
      case StmtKindTag.TypeAlias:
        name = kind.value.getName();
        break;
      case StmtKindTag.Enum:
        name = kind.value.getName();
        break;
      case StmtKindTag.ImportEquals:
        name = kind.value.getName();
        break;
      default:
        return;
    }
    if (NoShadowRestrictedNames.isRestricted(name.name, cx)) NoShadowRestrictedNames.reportOnce(name.span(), name.name, cx);
  }

  onTypeParam(param: TypeParam, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    const name = param.getName();
    if (NoShadowRestrictedNames.isRestricted(name.name, cx)) NoShadowRestrictedNames.reportOnce(name.span(), name.name, cx);
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    this.checkPat(pat, cx);
  }

  onFunc(func: Func, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    const name = func.getName();
    if (name !== null && NoShadowRestrictedNames.isRestricted(name.name, cx) && (func.hasBody() || cx.base.file.language.isOxlint)) {
      NoShadowRestrictedNames.report(name.span(), name.name, func.symbol(), cx);
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<NoShadowRestrictedNames, State>>): void {
    const name = class_.getName();
    if (name !== null && NoShadowRestrictedNames.isRestricted(name.name, cx)) {
      NoShadowRestrictedNames.report(name.span(), name.name, class_.symbol(), cx);
    }
  }
}

const SHADOWING_RESTRICTED_NAME: Message = Message.new("shadowingRestrictedName", "Shadowing of global property '{{name}}'.");

/** A variable named `undefined` that's never assigned behaves like the global. */
function safelyShadowsUndefined(symbol: SemanticSymbol): boolean {
  if (!symbol.getName().is("undefined")) return false;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  let found: boolean = true;
  for (const item of all) {
    const declaration = newDeclaration(file, item);
    let holds = declaration.kind === DeclarationTag.Var;
    if (holds) {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      done: {
        if (declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
          const decl = declarationNode.value;
          if (decl.init() === null) {
            const parent = decl.parent();
            if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Var) {
              holds = true;
              break done;
            }
          }
        }
        holds = false;
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  return ofVariable.every(x => !new Reference(symbol.file, list[x]).isWrite());
}

/** ESLint's `def.name`. typescript-eslint includes the type annotation in the `Identifier`, and oxlint doesn't. */
function nameSpan(declaration: Declaration): Span | null {
  if (declaration.kind === DeclarationTag.Var) {
    const pat = declaration.value;
    if (!pat.file.language.isOxlint) return estreeSpan({ kind: NodeKind.Pat, value: pat });
  }
  if (declaration.kind === DeclarationTag.Param) {
    const pat = declaration.value;
    if (!pat.file.language.isOxlint) return estreeSpan({ kind: NodeKind.Pat, value: pat });
  }
  return declarationNameSpan(declaration);
}

export class State implements Value {
  constructor(
    /** The restricted names that the file mentions. */
    readonly restricted: Pinned<Vec<Name>>,
    /** A filter over `restricted`: bit `atom % 64` is set for each name. */
    readonly nameBits: u64,
    /** Start offsets of the names already reported. */
    readonly reported: Pinned<HashSet<u32, typeof OfU32>>,
    /** Caches `safelyShadowsUndefined` for the variables with several declarations. */
    readonly seen: Pinned<IdMap<SemanticSymbol, boolean>>,
  ) {}
}
