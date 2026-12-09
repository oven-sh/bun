"use on demand";
"use among threads";
import { utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { ch } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import type { Iter } from "../../ast/index.ts";
import type { Pat } from "../../ast/pat.ts";
import type { Cx } from "../../context.ts";
import { optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require error handling in callbacks. */
export class HandleCallbackErr implements Value {
  constructor(readonly errorArgument: ErrorArgument) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("handle-callback-err", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  matchesConfiguredErrorName(name: Bytes): boolean {
    const errorArgument = this.errorArgument;
    if (errorArgument.kind === ErrorArgumentKind.Name) {
      const expected = errorArgument.value;
      return isText(name, expected);
    }
    const pattern = errorArgument.value;
    return pattern !== null && pattern.test(name);
  }

  static new(options: Lasting<Json[]>): HandleCallbackErr {
    const optionsStr = lintOptionsOptionsStr(options, 0);
    const argument = optionsStr !== null && optionsStr !== "" ? optionsStr : "err";
    const startsWith = argument.startsWith(utf8Of(ch("^")));
    const errorArgument: ErrorArgument = startsWith
      ? { kind: ErrorArgumentKind.Pattern, value: orNull(() => Regex.new(argument, "u"), ThrownValidatorSyntaxError) ?? null }
      : { kind: ErrorArgumentKind.Name, value: argument };
    return new HandleCallbackErr(errorArgument);
  }

  start(file: File): true | null {
    const errorArgument = this.errorArgument;
    return !(errorArgument.kind === ErrorArgumentKind.Name && !mentionsBit(file, bitOfName(errorArgument.value))) ? true : null;
  }

  onFunc(func: Func, cx: Pinned<Cx<HandleCallbackErr>>): void {
    if (!func.hasBody() || func.kind() === FnKind.StaticBlock) return;
    const parameter = firstParameter(func);
    if (parameter !== null) {
      const name = parameter.asIdent();
      if (name !== null && this.matchesConfiguredErrorName(name.bytes())) {
        const it = parameter.symbol();
        let holds: boolean;
        if (it !== null) {
          const all = referenceList(it.file).ofVariable(it.index);
          referenceList(it.file).all.all();
          const ofVariable = referenceList(it.file).ofVariable(it.index);
          referenceList(it.file).all.all();
          holds = 0 >= ofVariable.length;
        } else {
          holds = true;
        }
        if (holds) cx.report(func.estreeSpan(), EXPECTED).drop();
      }
    }
  }
}

const enum ErrorArgumentKind {
  Name,
  /** The option starts with `^`. `null` if it isn't a valid regular expression. */
  Pattern,
}
type ErrorArgument =
  | { readonly kind: ErrorArgumentKind.Name; readonly value: string }
  | { readonly kind: ErrorArgumentKind.Pattern; readonly value: Pinned<Regex> | null };

const EXPECTED: Message = Message.new("expected", "Expected error to be handled.");

/** Returns the first identifier that `func`'s parameters bind. */
function firstParameter(func: Func): Pat | null {
  let first: Pat | null = null as Pat | null;
  const thisParam = func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  outer: {
    for (const param of all) {
      param.pat().forEachBinding(pat => {
        if (first === null) first = pat;
      });
      if (first !== null) break outer;
    }
    for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
      param.pat().forEachBinding(pat => {
        if (first === null) first = pat;
      });
      if (first !== null) break outer;
    }
  }
  return first;
}
