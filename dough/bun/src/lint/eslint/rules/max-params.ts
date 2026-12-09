"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  objectBool as lintOptionsObjectBool,
  objectHas,
  objectStr as lintOptionsObjectStr,
  objectUsize as lintOptionsObjectUsize,
  optionsNumber as lintOptionsOptionsNumber,
  optionsObject,
} from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { getFunctionHeadLoc, getFunctionNameWithKind } from "../../utils/ast-utils.ts";
import { upperCaseFirst } from "../../utils/text.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { FnKind, Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum number of parameters in function definitions. */
export class MaxParams implements Value {
  constructor(readonly value: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("max-params", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): MaxParams {
    return new MaxParams(Config.new(options));
  }

  onFunc(func: Func, cx: Pinned<Cx<MaxParams>>): void {
    this.value.check(func, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const EXCEED: Message = Message.new("exceed", "{{name}} has too many parameters ({{count}}). Maximum allowed is {{max}}.");

const enum CountThis {
  Never,
  ExceptVoid,
  Always,
}

/** The options and the check. typescript-eslint's rule of the same name is the same rule. */
export class Config implements Value {
  constructor(
    /** `null` for `{ "maximum": 0 }`, where upstream compares against `undefined` and reports nothing. */
    readonly max: usize | null,
    readonly countThis: CountThis,
    /** typescript-eslint passes the core rule a copy of the function without `this: void`. */
    readonly removesVoidThis: boolean,
  ) {}

  static new(options: Lasting<Json[]>): Config {
    const object = optionsObject(options, 0);
    const x = objectHas(object, "maximum") || objectHas(object, "max");
    let max: usize | null;
    if (x) {
      const objectUsize = lintOptionsObjectUsize(object, "maximum");
      max = objectUsize !== null && objectUsize !== 0 ? objectUsize : lintOptionsObjectUsize(object, "max");
    } else {
      const optionsNumber = lintOptionsOptionsNumber(options, 0);
      max = optionsNumber !== null ? usizeOfFloat(optionsNumber) : 3;
    }
    const objectStr = lintOptionsObjectStr(object, "countThis");
    const objectBool = lintOptionsObjectBool(object, "countVoidThis");
    const countThis =
      objectStr !== null && objectStr === "never"
        ? CountThis.Never
        : (objectStr !== null && objectStr === "always") || (objectStr === null && objectBool !== null && objectBool)
          ? CountThis.Always
          : CountThis.ExceptVoid;
    return new Config(max, countThis, false);
  }

  /** For typescript-eslint's rule. */
  static newForTypescriptEslint(options: Lasting<Json[]>): Config {
    "use inline";
    const config = Config.new(options);
    const countThis = config.countThis;
    return new Config(config.max, config.countThis, countThis !== CountThis.Always);
  }

  check<R>(func: Func, cx: Pinned<Cx<R>>): void {
    "use inline";
    // `this` adds at most one.
    const max = this.max;
    if (max !== null && func.params().getLen(Param) >= max) this.checkMany(func, max, cx);
  }

  checkMany<R>(func: Func, max: usize, cx: Pinned<Cx<R>>): void {
    "use noinline";
    const self = this;
    const isOxlint = cx.base.file.language.isOxlint;
    switch (func.kind()) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
      case FnKind.FunctionType:
        break;
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        // Without a body it's a `TSEmptyBodyFunctionExpression` or a `TSMethodSignature`. oxlint treats the first
        // as a function.
        if (!func.hasBody()) {
          let holds = isOxlint;
          if (holds) {
            const owner = func.owner();
            holds = owner.kind === NodeKind.Member && !owner.value.isSignature();
          }
          if (!holds) return;
        }
        break;
      default:
        return;
    }
    const this_ = func.thisParam();
    let countsThis: boolean;
    if (this_ !== null) {
      switch (self.countThis) {
        case CountThis.Never:
          countsThis = false;
          break;
        case CountThis.ExceptVoid:
          countsThis = this_.ty()?.isKeyword(Keyword.Void) !== true;
          break;
        default:
          countsThis = true;
          break;
      }
    } else {
      countsThis = false;
    }
    // oxlint doesn't count a rest parameter.
    const hasUncountedRest = isOxlint && isSomeAnd(func.params().last(Param), params => params.isRest());
    const count = func.params().getLen(Param) + bitOf(countsThis) - bitOf(hasUncountedRest);
    if (count > max) {
      // oxlint only uses the function's own name.
      const funcName = func.getName();
      let name: Pinned<Buf>;
      if (!isOxlint) {
        const caseFirst = upperCaseFirst(getFunctionNameWithKind(func).bytes());
        const buf: Pinned<Buf> = caseFirst.kind === CowKind.Borrowed ? Buf.of(caseFirst.value) : caseFirst.value;
        name = buf;
      } else if (isOxlint && func.isArrow()) {
        name = Buf.ofText("Arrow function");
      } else if (isOxlint && funcName !== null) {
        name = concat(letters("Function '"), funcName.bytes(), letters("'"));
      } else {
        name = Buf.ofText("Function");
      }
      // oxlint reports at the parameters.
      if (isOxlint) {
        const params = func.paramsSpan();
        if (params !== null) {
          const report = pinned(cx.report(params, EXCEED).calledWith(func));
          report.data("name", name).data<usize>("count", count).data<usize>("max", max).drop();
          return;
        }
      }
      let head = getFunctionHeadLoc(func);
      // In the copy, the remaining parameter looks like the one in `a => {}`.
      if (self.removesVoidThis && func.isArrow() && func.arrowSpan()?.equals(head) !== true && func.params().getLen(Param) === 1) {
        const this_ = func.thisParam();
        if (this_ !== null && this_.ty()?.isKeyword(Keyword.Void) === true) {
          const only = func.params().first(Param);
          if (only !== null) {
            const next = only.span().start;
            head = head.withEnd(next);
          }
        }
      }
      // Before ESLint 10, a function type's head is whatever comes before its parameters.
      if (cx.base.file.language.eslintMajor < 10 && func.kind() === FnKind.FunctionType) {
        const paren = func.openParen();
        if (paren !== null) head = Span.new(func.estreeSpan().start, paren);
      }
      cx.report(head, EXCEED).data("name", name).data<usize>("count", count).data<usize>("max", max).drop();
    }
  }
}
