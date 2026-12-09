"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, roomy } from "../../../../rust/vec.ts";
import { swap } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndU32AndBindScopeIdAndU32CmpOrd2 } from "../../../common/answers.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Global, SourceType } from "../../language.ts";
import { global as globalsGlobal } from "../../linter/globals/index.ts";
import { isExportedInComments } from "../../linter/per-file.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_FUNCTION_NAME,
  type Declaration,
  DeclarationTag,
  Reference,
  Scope,
  SemanticSymbol,
  declarationNameSpan,
  declarationNode as lintSemanticDeclarationNode,
  fileScope,
  globalNamed,
  newDeclaration,
  referenceList,
  scopeTree,
  topLevelScope,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { makesStrict, sourceType } from "../../utils/oxlint.ts";
import type { Decl, ScopeId } from "../../../sema/bind/index.ts";
import { ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow declarations in the global scope. */
export class NoImplicitGlobals implements Value {
  constructor(readonly lexicalBindings: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-implicit-globals", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** Checks the declarations of a global symbol. oxlint reports at the names, and ignores `/* exported * /`. */
  checkSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<NoImplicitGlobals>>): void {
    "use noinline";
    const file = cx.base.file;
    const name = symbol.getName();
    const isOxlint = file.language.isOxlint;
    let isReadonly: boolean;
    if (isOxlint) {
      const global = oxlintGlobal(file, name);
      if (global !== null && global === Global.Writable) return;
      isReadonly = global === Global.Readonly;
    } else {
      const global = globalsGlobal(file, name.bytes());
      if ((global !== null && global.isWritable) || isExportedInComments(file, name.bytes())) return;
      isReadonly = global !== null;
    }
    const symbolFile = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(symbolFile).declarationsOf(variable) : [];
    for (const item of all) {
      const declaration = newDeclaration(symbolFile, item);
      const span = kindOf(declaration, isOxlint);
      if (span === null) continue;
      const [kind, isLexical, whole] = span;
      const reportSpan = isOxlint ? declarationNameSpan(declaration) : whole;
      if (!(reportSpan !== null && (!isLexical || this.lexicalBindings))) continue;
      if (isReadonly) {
        cx.report(reportSpan, REDECLARATION_OF_READONLY_GLOBAL).drop();
        continue;
      }
      const message = isLexical ? GLOBAL_LEXICAL_BINDING : GLOBAL_NON_LEXICAL_BINDING;
      cx.report(reportSpan, message).data("kind", kind).drop();
    }
  }

  /**
   * oxlint goes by its own source type for the file. Declarations count in a script, where the module scope here
   * corresponds to oxc's single file scope. A leak also counts in CommonJS.
   */
  check(cx: Pinned<Cx<NoImplicitGlobals>>): void {
    const file = cx.base.file;
    const forOxlint = file.language.isOxlint ? sourceType(file) : null;
    const strict = pinned(new StrictScopes(file, null));
    const hoisted =
      forOxlint !== null && (forOxlint === SourceType.Script || forOxlint === SourceType.CommonJs) && file.isJs
        ? pinned(HoistedFunction.allIn(file, strict))
        : pinned(new Vec<HoistedFunction>());
    const globalScope =
      forOxlint === null ? fileScope(file) : forOxlint !== null && forOxlint === SourceType.Script ? topLevelScope(file) : null;
    const all: Lasting<Scope[]> = globalScope !== null ? [globalScope] : [];
    for (const part of all) {
      const file = part.file;
      const [from, end]: [usize, usize] = variables(file).rangeOfScope(part.id);
      for (let i = from; i < end; i++) {
        const symbol = SemanticSymbol.at(file, i >>> 0);
        this.checkSymbol(symbol, cx);
      }
    }
    for (const it of hoisted.all()) {
      if (!(globalScope !== null && globalScope.eq2(it.to))) continue;
      this.checkSymbol(it.symbol, cx);
    }
    // A target with a default value has two references, as in ESLint. oxc has one.
    let previous: Span | null = null;
    const unresolved = referenceList(file).unresolved();
    const list = referenceList(file).all.all();
    for (const item of unresolved) {
      const reference = new Reference(file, list[item]);
      if (!reference.isWriteOnly()) continue;
      let isLeak: boolean;
      if (forOxlint === null) {
        const global = reference.global();
        if (global !== null && (global.isWritable || global.isExported)) continue;
        if (global !== null) {
          isLeak = false;
        } else {
          if (global === null && (reference.isInit() || reference.scope().isStrict())) continue;
          if (global === null && globalsGlobal(file, reference.getName().bytes()) !== null) continue;
          isLeak = true;
        }
      } else {
        if (forOxlint !== null) {
          if (reference.isInit()) continue;
          const next = reference.span();
          const old = previous;
          previous = next;
          if (old !== null && old.equals(reference.span())) continue;
        }
        if (forOxlint === null) unreachable();
        const oxlintGlobal2 = oxlintGlobal(file, reference.getName());
        if (oxlintGlobal2 !== null && oxlintGlobal2 === Global.Writable) continue;
        if (HoistedFunction.resolvesReference(hoisted.all(), reference)) continue;
        if (oxlintGlobal2 !== null && oxlintGlobal2 === Global.Readonly) {
          isLeak = false;
        } else {
          if (forOxlint === SourceType.Module || strict.has(reference.scope())) continue;
          isLeak = true;
        }
      }
      const message = isLeak ? GLOBAL_VARIABLE_LEAK : ASSIGNMENT_TO_READONLY_GLOBAL;
      cx.report(assignmentOf(reference), message).drop();
    }
  }

  static new(options: Lasting<Json[]>): NoImplicitGlobals {
    "use inline";
    return new NoImplicitGlobals(objectBoolOr(optionsObject(options, 0), "lexicalBindings", false));
  }

  finish(cx: Pinned<Cx<NoImplicitGlobals>>): void {
    this.check(cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const GLOBAL_NON_LEXICAL_BINDING: Message = Message.new(
  "globalNonLexicalBinding",
  "Unexpected {{kind}} declaration in the global scope, wrap in an IIFE for a local variable, assign as global property for a global variable.",
);

const GLOBAL_LEXICAL_BINDING: Message = Message.new(
  "globalLexicalBinding",
  "Unexpected {{kind}} declaration in the global scope, wrap in a block or in an IIFE.",
);

const GLOBAL_VARIABLE_LEAK: Message = Message.new(
  "globalVariableLeak",
  "Global variable leak, declare the variable if it is intended to be local.",
);

const ASSIGNMENT_TO_READONLY_GLOBAL: Message = Message.new(
  "assignmentToReadonlyGlobal",
  "Unexpected assignment to read-only global variable.",
);

const REDECLARATION_OF_READONLY_GLOBAL: Message = Message.new(
  "redeclarationOfReadonlyGlobal",
  "Unexpected redeclaration of read-only global variable.",
);

/** Returns the assignment, `for`-`in` or `for`-`of` that writes to `reference`. */
function assignmentOf(reference: Reference): Span {
  const ancestors = pinned(nodeAncestors(reference.node()));
  let assignment: Span | null = null;
  for (let it = ancestors.next(); it !== null; it = ancestors.next()) {
    let span: Span | null;
    if (it.kind === NodeKind.Expr && it.value.tag() === ExprTag.Assign && !isAssignmentTarget(it.value)) {
      span = it.value.span();
    } else {
      done2: {
        if (it.kind === NodeKind.Stmt) {
          const s = it.value;
          const tag = s.tag();
          if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) {
            span = s.span();
            break done2;
          }
        }
        span = null;
      }
    }
    if (span !== null) {
      assignment = span;
      break;
    }
  }
  return assignment ?? reference.span();
}

/**
 * Returns oxlint's setting for the global variable `name`. oxlint doesn't read comments or know TypeScript's
 * libraries.
 */
function oxlintGlobal(file: File, name: Name): Global | null {
  "use inline";
  const named = globalNamed(file, name);
  if (!(named !== null && !named.isOnlyInLib)) return null;
  return named.implicitSetting;
}

/** Tracks which scopes are strict for oxc, in a file that isn't a module. Computed on the first lookup. */
class StrictScopes implements Value {
  constructor(
    readonly file: File,
    /** In the order of `File.scopes`, where a scope comes after its parent. */
    public scopes: Pinned<Vec<boolean>> | null,
  ) {}

  has(this: Pinned<StrictScopes>, scope: Scope): boolean {
    "use noinline";
    if (this.scopes === null) {
      const end = scopeTree(this.file).scopes.length;
      const end2 = scopeTree(this.file).scopes.length;
      const strict = pinned(roomy<boolean>(end2));
      const end3 = scopeTree(this.file).scopes.length;
      for (let i = 0; i < end3; i++) {
        const scope = Scope.new(this.file, i);
        const parent = scope.parent();
        const isInStrict = parent !== null ? (parent.id < strict.length ? strict.room[parent.id] : null) : null;
        strict.push(isInStrict === true || makesStrict(scope));
      }
      this.scopes = strict;
    }
    const scopes = this.scopes;
    const at = scope.id;
    return at < scopes.length && scopes.room[at];
  }
}

/**
 * In sloppy JavaScript, a plain function declared in a block is also a variable of the enclosing function or file
 * (Annex B.3.2.1). oxc moves it there, unless something before it already has that name there.
 */
class HoistedFunction implements Value {
  constructor(
    readonly symbol: SemanticSymbol,
    /** The start of its name. */
    readonly start: u32,
    /** The scope that oxc puts it in. */
    readonly to: Scope,
    /** The outermost scope that is `to` or encloses it, and in which oxc has a function with that name. */
    readonly outermostScope: Scope,
  ) {}

  withOutermostScope(value: Scope): HoistedFunction {
    "use inline";
    return new HoistedFunction(this.symbol, this.start, this.to, /* outermostScope */ value);
  }

  /** Only used to group entries with the same name. The order of the names means nothing. */
  key(): [u32, u32] {
    return [this.symbol.getName().atom, this.to.span().start];
  }

  /** Returns all of them, sorted by `HoistedFunction.key`. */
  static allIn(file: File, strict: Pinned<StrictScopes>): Vec<HoistedFunction> {
    "use noinline";
    const hoisted = pinned(new Vec<HoistedFunction>());
    const all = variables(file).list.all();
    for (let symbol = 0; symbol < all.length; symbol++) {
      if ((all[symbol].kinds & DECLARATION_KINDS_FUNCTION_NAME) === 0) continue;
      const symbol2 = SemanticSymbol.at(file, symbol >>> 0);
      const scope = symbol2.scope();
      const file2 = symbol2.file;
      const variable = symbol2.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file2).declarationsOf(variable) : [];
      const file3 = symbol2.file;
      const variable2 = symbol2.variable();
      const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file3).declarationsOf(variable2) : [];
      let found: Declaration | null = null;
      for (const item of decls2) {
        found = newDeclaration(file3, item);
        break;
      }
      if (!(found !== null && found.kind === DeclarationTag.Fn)) continue;
      const func = found.value;
      const to = scope.variableScope();
      const name = func.getName();
      if (name !== null && !to.eq2(scope) && func.kind() === FnKind.Decl && !func.isAsync() && !func.isGenerator())
        hoisted.push(new HoistedFunction(symbol2, name.span().start, to, /* outermostScope */ to));
    }
    sortSliceUnstableByKey(
      hoisted.all(),
      (it: HoistedFunction): [[u32, u32], ScopeId, u32] => [it.key(), it.to.id, it.start],
      u32AndU32AndBindScopeIdAndU32CmpOrd2,
    );
    let last: HoistedFunction | null = null;
    let kept = 0;
    for (let i = 0; i < hoisted.length; i++) {
      const name = hoisted.room[i].symbol.getName();
      const start = hoisted.room[i].start;
      const lastOfName = last !== null && last.symbol.getName().eq2(name) ? last : null;
      if (!((lastOfName !== null && lastOfName.to.eq2(hoisted.room[i].to)) || strict.has(hoisted.room[i].symbol.scope()))) {
        const there = hoisted.room[i].to.getName(name);
        let holds: boolean;
        if (there !== null) {
          const file = there.file;
          const variable = there.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          holds = decls.some(x => {
            const other = newDeclaration(file, x);
            const span = declarationNameSpan(other);
            return span !== null && span.start < start;
          });
        } else {
          holds = false;
        }
        if (!holds) {
          if (lastOfName !== null && lastOfName.outermostScope.contains(hoisted.room[i].to))
            hoisted.room[i] = hoisted.room[i].withOutermostScope(lastOfName.outermostScope);
          last = hoisted.room[i];
          swap(hoisted.room, kept++, i);
        }
      }
    }
    hoisted.length = kept;
    return hoisted.moved();
  }

  /** True if, for oxc, the unresolved `reference` refers to one of `hoisted`. */
  static resolvesReference(hoisted: Lasting<HoistedFunction[]>, reference: Reference): boolean {
    const name = reference.getName();
    const start = reference.span().start;
    const after = partitionPoint(hoisted, 0, hoisted.length, it => {
      const [x, x2]: [u32, u32] = it.key();
      return (orderOf(x, name.atom) || orderOf(x2, start)) <= 0;
    });
    if (after < 1) return false;
    const at = after - 1;
    const before = at < hoisted.length ? hoisted[at] : null;
    if (before === null) return false;
    return before.symbol.getName().eq2(name) && before.outermostScope.contains(reference.scope());
  }
}

/** Returns a declaration's kind for the message, whether it's lexical, and its whole span. `null` if it isn't checked. */
function kindOf(declaration: Declaration, isOxlint: boolean): [string, boolean, Span] | null {
  switch (declaration.kind) {
    case DeclarationTag.Fn: {
      const func = declaration.value;
      return ["function", false, func.estreeSpan()];
    }
    case DeclarationTag.Class: {
      const class_ = declaration.value;
      return ["class", true, class_.estreeSpan()];
    }
    case DeclarationTag.Var: {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode === null) return null;
      if (declarationNode.kind !== NodeKind.VarDecl) return null;
      const declarator = declarationNode.value;
      let kind: string;
      let isLexical: boolean;
      switch (declarator.varKind()) {
        case VarKind.Var:
          kind = "'var'";
          isLexical = false;
          break;
        case VarKind.Let:
          kind = "'let'";
          isLexical = true;
          break;
        case VarKind.Const:
          kind = "'const'";
          isLexical = true;
          break;
        default:
          if (isOxlint) {
            kind = "'const'";
            isLexical = true;
            break;
          }
          return null;
      }
      return [kind, isLexical, declarator.span()];
    }
    default:
      return null;
  }
}
