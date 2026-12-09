"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, endsWithText, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { lastIndexOfAny, rsplitOnceChar } from "../../../bun-core/string/immutable.ts";
import { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import {
  BUN,
  Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleJestNode,
  Runner,
  equalsJestFnKind,
  isTest,
  mentionBits,
  mentionsAny,
  meta,
  parentExpression,
  parseGeneralJestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { START_TABLE_27 } from "./tables.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const VI_OR_JEST_BITS: [u32, u32] = mentionBits(["vi", "jest"]);
const START_TABLE_26: Lasting<u32[]> = [VI_OR_JEST_BITS[0], VI_OR_JEST_BITS[1]];

/** Enforces the use of type parameters on `vi.fn()`, and optionally on `vi.importActual()` and `vi.importMock()`. */
export class RequireMockTypeParameters<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly checkImportFunctions: boolean,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "require-mock-type-parameters", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): RequireMockTypeParameters<RUNNER> {
    "use inline";
    return new RequireMockTypeParameters<RUNNER>(objectBoolOr(optionsObject(options, 0), "checkImportFunctions", false), runner);
  }

  start(file: File): true | null {
    // `.ts`, `.mts`, `.tsx`, ..
    const lastIndex = lastIndexOfAny(file.path, letters("/\\"));
    let fileName: Bytes | null;
    if (lastIndex !== null) {
      const from = lastIndex + 1;
      fileName = from <= file.path.length ? cut(file.path, from) : null;
    } else {
      fileName = null;
    }
    const parts = rsplitOnceChar(fileName ?? file.path, ch("."));
    const extension = parts !== null && parts[0].length !== 0 ? parts : null;
    const names: Lasting<string[]> = this.checkImportFunctions ? ["fn", "importMock", "importActual"] : ["fn"];
    const holds =
      extension !== null &&
      (endsWithText(extension[1], "ts") || endsWithText(extension[1], "tsx")) &&
      mentionsAny(file, this.runner === BUN ? START_TABLE_26 : START_TABLE_27) &&
      bitsOfNames(names).some(x => mentionsBit(file, x));
    return (holds && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<RequireMockTypeParameters<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, (node, ctx2) => {
      run(node, this.checkImportFunctions, ctx2);
    });
  }
}

const REQUIRE_MOCK_TYPE_PARAMETERS: Message = Message.new("", "Missing type parameters on mock function call");

function run(possibleJestNode: Pinned<PossibleJestNode>, checkImportFunctions: boolean, ctx: Ctx): void {
  const viFn = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (viFn === null) return;
  // Bun has both `vi` and `jest`.
  const kind = viFn.kind;
  const isMocker =
    (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Vitest) ||
    (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Jest && ctx.runner === Runner.Bun);
  if (!isMocker) return;
  // A function that isn't called doesn't need type parameters.
  const member =
    viFn.members.all().find(item => {
      const name = item.getName();
      return (
        name !== null && (isText(name, "fn") || ((isText(name, "importMock") || isText(name, "importActual")) && checkImportFunctions))
      );
    }) ?? null;
  if (member !== null) {
    const memberExpression = member.parent;
    if (memberExpression !== null) {
      const expression = parentExpression(memberExpression);
      const callExpr = expression !== null ? expression.asCall() : null;
      if (callExpr !== null && callExpr.callee().eq2(memberExpression) && callExpr.typeArgs().isEmpty(TypeNode)) {
        const report = pinned(ctx.withReport(member.span, REQUIRE_MOCK_TYPE_PARAMETERS).data("method_name", member.getName() ?? NOTHING));
        let reportLives = true;
        try {
          if (equalsJestFnKind(viFn.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Jest })) {
            reportLives = false;
            report.helpString("Add a type parameter to the mock function, e.g. `jest.fn<() => void>()`.").drop();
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
