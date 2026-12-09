"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ExprExpr as Expr } from "../../../ahead.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  type PossibleCall,
  PossibleJestNode,
  Runner,
  VITEST,
  isTest,
  mentionBits_3,
  mentionsAny,
  noteTurns,
  parseGeneralJestFnCall,
  possibleJestNodes,
} from "../jest.ts";
import { START_TABLE_29 } from "./tables.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { calleeName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

const JEST_OR_VI_ETC_BITS: [u32, u32, u32] = mentionBits_3(["jest", "vi", "vitest"]);
const START_TABLE_33: Lasting<u32[]> = [JEST_OR_VI_ETC_BITS[0], JEST_OR_VI_ETC_BITS[1], JEST_OR_VI_ETC_BITS[2]];

/**
 * This rule enforces using a dynamic `import()` in `vi.mock()` or `vi.doMock()`, which improves type information and
 * IntelliSense for the mocked module.
 */
export class PreferImportInMock implements Value {
  constructor(readonly fixable: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "prefer-import-in-mock", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): PreferImportInMock {
    "use inline";
    // Invalid options are treated as no options.
    const config = optionsObject(options, 0);
    return new PreferImportInMock(config.length !== 1 || objectBoolOr(config, "fixable", true));
  }

  start(file: File): true | null {
    return (mentionsAny(file, START_TABLE_33) && mentionsAny(file, START_TABLE_29) && isTest(file, VITEST)) || null;
  }

  finish(cx: Pinned<Cx<PreferImportInMock>>): void {
    const it = possibleJestNodes(cx.base.file, Runner.Vitest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const node = PossibleJestNode.of(cx.base.file, Runner.Vitest, originals, call);
      this.run(node, cx);
    }
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, cx: Pinned<Cx<PreferImportInMock>>): void {
    const callExpr = possibleJestNode.node.asCall();
    if (callExpr !== null && calleeName(callExpr)?.isAny(["mock", "doMock"]) === true) {
      const importValue = callExpr.args().first(Expr);
      const last = callExpr.args().last(Expr);
      if (importValue !== null && last !== null) {
        const value = importValue.asString();
        if (value !== null && !importValue.isParenthesized() && parseGeneralJestFnCall(cx.base.file, possibleJestNode) !== null) {
          noteTurns(cx.base.file, Runner.Vitest);
          const report = pinned(cx.report(importValue.span().to(last.outerSpan()), PREFER_IMPORT_IN_MOCK).data("path", value));
          let reportLives = true;
          try {
            if (this.fixable) {
              reportLives = false;
              report
                .fix((fixer): Pinned<Fix> =>
                  fixerReplace<Expr, Pinned<Buf>>(fixer, importValue, concat(letters("import('"), value.bytes(), letters("')"))),
                )
                .drop();
              return;
            }
            return;
          } finally {
            if (reportLives) report.drop();
          }
        }
      }
    }
  }
}

const PREFER_IMPORT_IN_MOCK: Message = Message.new("", "Mocked modules must be dynamic imported.");
