"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Cx } from "../../context.ts";
import {
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  VITEST,
  isTest,
  noteTurns,
  parseGeneralJestFnCall,
  possibleJestNodes,
} from "../jest.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const FUNCTIONS: [string, string, string, string] = ["describe", "it", "test", "suite"];
const RUN_TABLE_9: Lasting<string[]> = [FUNCTIONS[0], FUNCTIONS[1], FUNCTIONS[2], FUNCTIONS[3]];

/** Enforce consistency in whether `.each` or `.for` is used to create parameterized tests. */
export class ConsistentEachFor implements Value {
  constructor(
    /** The disallowed method for each of `describe`, `it`, `test` and `suite`. */
    readonly notAllowedMethods: [string | null, string | null, string | null, string | null],
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "consistent-each-for", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): ConsistentEachFor {
    const config = optionsObject(options, 0);
    const it = FUNCTIONS[0];
    const configStr = objectStr(config, it);
    const x = configStr !== null && configStr === "for" ? "each" : configStr !== null && configStr === "each" ? "for" : null;
    const it2 = FUNCTIONS[1];
    const str2 = objectStr(config, it2);
    const x2 = str2 !== null && str2 === "for" ? "each" : str2 !== null && str2 === "each" ? "for" : null;
    const it3 = FUNCTIONS[2];
    const str3 = objectStr(config, it3);
    const x3 = str3 !== null && str3 === "for" ? "each" : str3 !== null && str3 === "each" ? "for" : null;
    const it4 = FUNCTIONS[3];
    const str4 = objectStr(config, it4);
    const x4 = str4 !== null && str4 === "for" ? "each" : str4 !== null && str4 === "each" ? "for" : null;
    return new ConsistentEachFor([x, x2, x3, x4]);
  }

  start(file: File): true | null {
    const all: Lasting<(string | null)[]> = [
      this.notAllowedMethods[0],
      this.notAllowedMethods[1],
      this.notAllowedMethods[2],
      this.notAllowedMethods[3],
    ];
    const found = all.some(item => {
      if (item === null) return false;
      return mentionsBit(file, bitOfName(item));
    });
    return (found && isTest(file, VITEST)) || null;
  }

  finish(cx: Pinned<Cx<ConsistentEachFor>>): void {
    const it = possibleJestNodes(cx.base.file, Runner.Vitest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const node = PossibleJestNode.of(cx.base.file, Runner.Vitest, originals, call);
      this.run(node, cx);
    }
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, cx: Pinned<Cx<ConsistentEachFor>>): void {
    const jestFnCall = parseGeneralJestFnCall(cx.base.file, possibleJestNode);
    if (jestFnCall === null) return;
    const kind = jestFnCall.kind;
    if (kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Describe || kind.value === JestGeneralFnKind.Test)) {
      const fnKind = positionFrom(0, 4, i => isText(jestFnCall.name, RUN_TABLE_9[i]));
      if (fnKind !== null) {
        const all: Lasting<(string | null)[]> = [
          this.notAllowedMethods[0],
          this.notAllowedMethods[1],
          this.notAllowedMethods[2],
          this.notAllowedMethods[3],
        ];
        const notAllowedMethod = fnKind < 4 ? all[fnKind] : undefined;
        if (notAllowedMethod !== undefined && notAllowedMethod !== null && jestFnCall.members.length > 0) {
          const lastMethod = jestFnCall.members.room[jestFnCall.members.length - 1];
          if (lastMethod.isNameEqual(notAllowedMethod)) {
            noteTurns(cx.base.file, Runner.Vitest);
            const gone = pinned(
              cx
                .report(lastMethod.span, CONSISTENT_EACH_FOR)
                .data("fn_kind", jestFnCall.name)
                .data("method_used", notAllowedMethod)
                .data("method", notAllowedMethod === "each" ? "for" : "each"),
            );
            gone.drop();
          }
        }
      }
    }
  }
}

const CONSISTENT_EACH_FOR: Message = Message.new("", "`{{fn_kind}}` can not be used with `.{{method_used}}` to create parameterized test.");
