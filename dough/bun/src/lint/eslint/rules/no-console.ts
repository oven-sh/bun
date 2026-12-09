"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr, nodeAsStmt } from "../../ast/node.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { parentNode, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { CONSOLE_BIT } from "../../tables.ts";
import { tokenAfter, tokenBefore } from "../../tokens/index.ts";
import { getStaticPropertyName, isStatementListParent } from "../../utils/ast-utils.ts";
import { referenceContainsTypeQuery } from "../../utils/ts-scope/reference-contains-type-query.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of `console`. */
export class NoConsole implements Value {
  constructor(readonly allowed: Pinned<Vec<Bytes>>) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-console", Kind.Suggestion).getHasSuggestions().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]);
  }

  isAllowed(member: Expr): boolean {
    if (this.allowed.length === 0) return false;
    const name = getStaticPropertyName(member);
    return name !== null && cowDeref_U8s(name).length !== 0 && this.allowed.all().some(x => isSame(x, cowDeref_U8s(name)));
  }

  static new(options: Lasting<Json[]>): NoConsole {
    const allowed = pinned(objectStrings(optionsObject(options, 0), "allow"));
    return new NoConsole(mappedList<string, Bytes>(allowed.all(), item => bytesNear(item)));
  }

  start(file: File): Name | null {
    return mentionsBit(file, CONSOLE_BIT) ? fileNameOf(file, "console") : null;
  }

  onExpr(member: Expr, cx: Pinned<Cx<NoConsole, Name>>): void {
    const obj = member.object();
    if (obj === null) return;
    if (obj.asIdent()?.eq2(cx.state) !== true || this.isAllowed(member) || member.isJsxTagName()) return;
    // oxlint doesn't report `console[a]` or `console[0]`.
    if (cx.base.file.language.isOxlint && member.tag() === ExprTag.Index && staticPropertyName(member) === null) return;
    const reference = obj.reference();
    if (reference === null) return;
    if (reference.symbol() !== null || referenceContainsTypeQuery(reference)) return;
    // For oxlint the span ends with the name, before the `]`.
    const kind = member.kind();
    const reportSpan =
      kind.kind === ExprKindTag.Index && cx.base.file.language.isOxlint ? member.span().to(kind.index.span()) : member.span();
    const x = this.allowed.length === 0;
    let report: Pinned<Report>;
    if (x) {
      report = pinned(cx.report(reportSpan, UNEXPECTED));
    } else {
      const reportSpanReport = pinned(cx.report(reportSpan, LIMITED));
      const all = pinned(new Buf());
      let isFirst = true;
      for (const item of this.allowed.all()) {
        if (!isFirst) all.addShort(0x202cn, 2);
        isFirst = false;
        all.add(item);
      }
      report = reportSpanReport.data("allowed", all);
    }
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        const replacement = oxlintReplacement(member);
        if (replacement !== null) {
          const [at, text] = replacement;
          if (text === "undefined") {
            reportLives = false;
            report.suggestDangerously(REMOVE_METHOD_CALL, fixer => pinned(fixerReplace(fixer, at, text))).drop();
          } else {
            reportLives = false;
            report.suggest(REMOVE_METHOD_CALL, fixer => pinned(fixerReplace(fixer, at, text))).drop();
          }
        }
        return;
      }
      const remove = (fixer: File): Pinned<Fix> | null => {
        const at = removableStatement(member);
        return at !== null ? pinned(fixerRemove(fixer, at)) : null;
      };
      const kind = member.kind();
      if (kind.kind === ExprKindTag.Dot) {
        const name = kind.name.bytes();
        const name2 = stripPrefix(name, "#") ?? name;
        reportLives = false;
        report.suggestWith(REMOVE_CONSOLE, [["propertyName", name2]], remove).drop();
        return;
      }
      reportLives = false;
      report.suggest(REMOVE_METHOD_CALL, remove).drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected console statement.");
const LIMITED: Message = Message.new("limited", "Unexpected console statement. Only these console methods are allowed: {{ allowed }}.");
const REMOVE_CONSOLE: Message = Message.new("removeConsole", "Remove the console.{{ propertyName }}().");
const REMOVE_METHOD_CALL: Message = Message.new("removeMethodCall", "Remove the console method call.");

/** True if removing `statement` could make the code after it continue the code before it. */
function maybeAsiHazard(statement: Stmt): boolean {
  const file = statement.file;
  const before = tokenBefore(file, statement);
  const after = tokenAfter(file, statement);
  if (!(before !== null && after !== null)) return false;
  const all = after.text();
  if (!(
    all.length > 0 &&
    (all[0] === 45 || all[0] === 91 || all[0] === 40 || all[0] === 47 || all[0] === 43 || all[0] === 96) &&
    !after.is("++") &&
    !after.is("--")
  ))
    return false;
  const text = before.text();
  return !(
    (text.length === 1 && text[0] === ch(":")) ||
    (text.length === 1 && text[0] === ch(";")) ||
    (text.length === 1 && text[0] === ch("{"))
  );
}

/** Returns the statement that consists of a call to `member`, if it can be removed. */
function removableStatement(member: Expr): Stmt | null {
  const call = nodeAsExpr(member.parent());
  if (call === null) return null;
  const call2 = call.asCall();
  if (call2 === null) return null;
  if (!call2.callee().eq2(member) || call.isInOptionalChain()) return null;
  const statement = nodeAsStmt(call.parent());
  if (statement === null) return null;
  return statement.tag() === StmtTag.Expr && isStatementListParent(statement.parent()) && !maybeAsiHazard(statement) ? statement : null;
}

/**
 * oxlint's `remove_console`, for a `member` that's directly in a call. Returns the span to replace and the
 * replacement: nothing for a statement, a block where a statement or body is required, and `undefined` where a value
 * is required.
 */
function oxlintReplacement(member: Expr): [Span, string] | null {
  const astNodeNode = parentNode(member);
  if (astNodeNode === null) return null;
  const call = nodeAsExpr(astNodeNode);
  if (!(call !== null && call.tag() === ExprTag.Call)) return null;
  if (call.isChainRoot()) return [call.span(), ""];
  const parent = call.parent();
  let text: string;
  matched: {
    switch (parent.kind) {
      case NodeKind.Stmt: {
        const statement = parent.value;
        if (statement.tag() === StmtTag.Expr) {
          const parent = statement.parent();
          let isBody: boolean;
          done2: {
            if (parent.kind === NodeKind.Stmt) {
              const parent2 = parent.value;
              switch (parent2.tag()) {
                case StmtTag.If:
                case StmtTag.While:
                case StmtTag.For:
                case StmtTag.ForIn:
                case StmtTag.ForOf:
                  isBody = true;
                  break done2;
              }
            }
            isBody = false;
          }
          return [statement.span(), isBody ? "{}" : ""];
        }
        const parent2 = parent.value;
        switch (parent2.tag()) {
          case StmtTag.If:
          case StmtTag.While:
          case StmtTag.For:
          case StmtTag.ForIn:
          case StmtTag.ForOf:
            text = "{}";
            break matched;
        }
        break;
      }
      case NodeKind.Func: {
        const func = parent.value;
        if (func.isArrow()) {
          text = "{}";
          break matched;
        }
        break;
      }
      case NodeKind.Expr: {
        const parent2 = parent.value;
        if (parent2.tag() === ExprTag.Cond || parent2.binaryOp() === BinOp.Comma) {
          text = "undefined";
          break matched;
        }
        break;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        if (prop.kind() === PropKind.Init && !prop.isJsxAttribute()) {
          text = "undefined";
          break matched;
        }
        break;
      }
    }
    text = "";
  }
  return [call.outerSpan(), text];
}
