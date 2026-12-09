"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Alias, type Interface, ModuleNameKind } from "../../ast/decl.ts";
import { endOfTokenBefore, slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove, fixerReplace } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokenBefore, tokensBefore, tokensBefore2 } from "../../tokens/index.ts";
import { isDeclaredAgain, isOnlyDeclaration } from "../../utils/visible.ts";
import { FLAGS_AMBIENT } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce type definitions to consistently use either `interface` or `type`. */
export class ConsistentTypeDefinitions implements Value {
  constructor(readonly prefersType: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("consistent-type-definitions", Kind.Suggestion).withFixable(Fixable.Code).withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Interface, StmtTag.TypeAlias]);
  }

  static new(options: Lasting<Json[]>): ConsistentTypeDefinitions {
    "use inline";
    return new ConsistentTypeDefinitions(optionsStr(options, 0) === "type");
  }

  narrow(given: File): On {
    return On.new().withStmts([this.prefersType ? StmtTag.Interface : StmtTag.TypeAlias]);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<ConsistentTypeDefinitions>>): void {
    if (this.prefersType) {
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Interface) return;
      const interface_ = kind.value;
      const report = pinned(cx.report(reportSpan(interface_.getName(), "interface", cx), TYPE_OVER_INTERFACE));
      let reportLives = true;
      try {
        const fix = (fixer: File): Pinned<Vec<Pinned<Fix>>> | null =>
          !isDeclaredAgain(interface_) ? fixInterface(fixer, statement, interface_) : null;
        const withinDeclareGlobal = isWithinDeclareGlobal(statement);
        if (!withinDeclareGlobal) {
          // oxlint marks the fix as dangerous there.
          reportLives = false;
          report.fixWhereSafe(() => isOnlyDeclaration(interface_), fix).drop();
        } else if (withinDeclareGlobal && cx.base.file.language.isOxlint) {
          reportLives = false;
          report.fixDangerously(fix).drop();
        } else {
          reportLives = false;
          report.drop();
        }
        // oxlint visits it twice: as the exported declaration and as the interface. The second fix overlaps the
        // first.
        if (cx.base.file.language.isOxlint && statement.isDefaultExport()) {
          cx.report(reportSpan(interface_.getName(), "interface", cx), TYPE_OVER_INTERFACE).drop();
          return;
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.TypeAlias) {
      const alias = kind.value;
      if (alias.ty().tag() === TypeTag.Object) {
        const gone = pinned(
          cx.report(reportSpan(alias.getName(), "type", cx), INTERFACE_OVER_TYPE).fix(fixer => fixTypeAlias(fixer, statement, alias)),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const INTERFACE_OVER_TYPE: Message = Message.new("interfaceOverType", "Use an `interface` instead of a `type`.");
const TYPE_OVER_INTERFACE: Message = Message.new("typeOverInterface", "Use a `type` instead of an `interface`.");

function isWithinDeclareGlobal(statement: Stmt): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: statement }));
  let found: boolean = false;
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Stmt) {
      const outer = ancestor.value;
      const kind = outer.kind();
      if (kind.kind === StmtKindTag.Module) {
        const module = kind.value;
        // oxlint doesn't require the `declare`.
        if (module.getName().kind === ModuleNameKind.Global && ((outer.flags() & FLAGS_AMBIENT) !== 0 || outer.file.language.isOxlint)) {
          found = true;
          break;
        }
      }
    }
  }
  return found;
}

function fixTypeAlias(fixer: File, statement: Stmt, alias: Alias): Pinned<Vec<Pinned<Fix>>> | null {
  const ty = alias.ty().span();
  const iterator = pinned(tokensBefore2(fixer, alias.getName()));
  let typeToken: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.is("type")) {
      typeToken = next;
      break;
    }
  }
  if (typeToken === null) return null;
  const iterator2 = pinned(tokensBefore(fixer, ty));
  let token: TokensToken | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (next.is("=")) {
      token = next;
      break;
    }
  }
  if (token === null) return null;
  const beforeEqualsToken = tokensBefore(fixer, token).withComments().next();
  if (beforeEqualsToken === null) return null;
  return vecOf<Pinned<Fix>>([
    pinned(fixerReplace(fixer, typeToken, "interface")),
    pinned(fixerReplace(fixer, Span.before(beforeEqualsToken.raw.end, ty), " ")),
    pinned(fixerRemove(fixer, Span.new(ty.end, statement.span().end))),
  ]);
}

function fixInterface(fixer: File, statement: Stmt, interface_: Interface): Vec<Pinned<Fix>> {
  const name = interface_.getName();
  const body = interface_.bodySpan();
  const angleBracketsSpan2 = interface_.typeParams().angleBracketsSpan2();
  const headEnd = angleBracketsSpan2 !== null ? angleBracketsSpan2.end : name.span().end;
  const fixes = pinned(new Vec<Pinned<Fix>>());
  const firstToken = tokenBefore(fixer, name);
  if (firstToken !== null) {
    fixes.push(pinned(fixerReplace(fixer, firstToken, "type")));
    fixes.push(pinned(fixerReplace(fixer, Span.before(headEnd, body), " = ")));
  }
  // oxlint replaces the whole declaration, so that no other fix is applied inside it in the same pass.
  if (fixer.language.isOxlint) fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, body, Buf.of(slice(fixer, body))));
  for (const heritage of interface_.extends().each(TypeNode)) {
    fixes.push(fixerInsertAfter<Span, Pinned<Buf>>(fixer, body, concat(letters(" & "), heritage.text())));
  }
  if (statement.isDefaultExport()) {
    const export_ = statement.exportSpan();
    if (export_ !== null) {
      fixes.push(pinned(fixerRemove(fixer, Span.new(export_.start, statement.spanWithoutExport().start))));
      fixes.push(fixerInsertAfter<Span, Pinned<Buf>>(fixer, body, concat(letters("\nexport default "), name.bytes())));
    }
  }
  return fixes.moved();
}

/** oxlint points at the keyword, which comes right before the name. */
function reportSpan(name: Ident, keyword: string, cx: Pinned<Cx<ConsistentTypeDefinitions>>): Span {
  if (!cx.base.file.language.isOxlint) return name.span();
  const end = endOfTokenBefore(cx.base.file, name.span().start);
  return Span.new(Math.max(end - (keyword.length >>> 0), 0), end);
}
