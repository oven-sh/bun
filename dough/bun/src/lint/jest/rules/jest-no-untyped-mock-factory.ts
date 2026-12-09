"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter } from "../../fix.ts";
import { JEST, type PossibleCall, PossibleJestNode, Runner, isTest, mentionsAny, noteTurns, possibleJestNodes } from "../jest.ts";
import { START_TABLE_29 } from "./tables.ts";
import { asMemberExpression, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { debug } from "../../oxlint/module-record.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule triggers a warning if `mock()` or `doMock()` is used without a generic type parameter or return type. */
export class NoUntypedMockFactory implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Jest, "no-untyped-mock-factory", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoUntypedMockFactory {
    return new NoUntypedMockFactory();
  }

  start(file: File): true | null {
    return (!file.isJs && mentionsAny(file, START_TABLE_29) && isTest(file, JEST)) || null;
  }

  finish(cx: Pinned<Cx<NoUntypedMockFactory>>): void {
    const it = possibleJestNodes(cx.base.file, Runner.Jest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const node = PossibleJestNode.of(cx.base.file, Runner.Jest, originals, call);
      run(node, cx);
    }
  }
}

const ADD_TYPE_PARAMETER_TO_MODULE_MOCK: Message = Message.new(
  "",
  "`jest.mock()` factories should not be used without an explicit type parameter.",
);

function run(possibleJestNode: Pinned<PossibleJestNode>, cx: Pinned<Cx<NoUntypedMockFactory>>): void {
  const callExpr = possibleJestNode.node.asCall();
  if (callExpr !== null) {
    const member = asMemberExpression(callExpr.callee());
    const span = member !== null ? staticPropertyInfo(member) : null;
    if (span !== null) {
      const [propertySpan, propertyName] = span;
      if (propertyName.isAny(["mock", "doMock"]) && callExpr.args().getLen(Expr) === 2 && callExpr.typeArgs().isEmpty(TypeNode)) {
        const nameNode = callExpr.args().first(Expr);
        const factoryNode = callExpr.args().get(1, Expr);
        if (nameNode !== null && factoryNode !== null) {
          const fn = factoryNode.asFn();
          if (!(fn !== null && !factoryNode.isParenthesized() && fn.returnType() !== null) && !nameNode.isParenthesized()) {
            const kind = nameNode.kind();
            if (kind.kind === ExprKindTag.String) {
              const value = kind.value;
              noteTurns(cx.base.file, Runner.Jest);
              const report = pinned(cx.report(propertySpan, ADD_TYPE_PARAMETER_TO_MODULE_MOCK));
              const gone = pinned(
                report.data("module_name", debug(value.bytes())).fix((fixer): Pinned<Fix> => {
                  const code = pinned(concat(letters("<typeof import('"), value.bytes(), letters("')>")));
                  return fixerInsertAfter<Expr, Pinned<Buf>>(fixer, callExpr.callee(), code);
                }),
              );
              gone.drop();
              return;
            }
            if (kind.kind === ExprKindTag.Ident) {
              const name = kind.value;
              noteTurns(cx.base.file, Runner.Jest);
              cx.report(propertySpan, ADD_TYPE_PARAMETER_TO_MODULE_MOCK).data("module_name", debug(name.bytes())).drop();
            }
          }
        }
      }
    }
  }
}
