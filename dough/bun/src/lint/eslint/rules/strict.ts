"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import { type List, body as astBody } from "../../ast/index.ts";
import { PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { SourceType } from "../../language.ts";
import { optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getFunctionNameWithKind, isFunctionWithBody } from "../../utils/ast-utils.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow strict mode directives. */
export class Strict implements Value {
  constructor(readonly mode: Mode) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("strict", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().finish();
  }

  /** Only called in `Function` mode. */
  static checkFunctionWithoutDirective(func: Func, cx: Pinned<Cx<Strict, State>>): void {
    // A static block is in a class.
    if (func.enclosing()?.hasBody() === true) return;
    const surroundings = pinned(Surroundings.of(func, cx.state.containers));
    if (surroundings.isInFunction || surroundings.isInClass) return;
    if (isSimpleParameterList(func)) {
      cx.report(func.estreeSpan(), FUNCTION).drop();
      return;
    }
    cx.report(func.estreeSpan(), WRAP).data<Pinned<Buf>>("name", getFunctionNameWithKind(func)).drop();
  }

  static new(options: Lasting<Json[]>): Strict {
    "use inline";
    const optionsStr = lintOptionsOptionsStr(options, 0);
    return new Strict(
      optionsStr !== null && optionsStr === "never"
        ? Mode.Never
        : optionsStr !== null && optionsStr === "global"
          ? Mode.Global
          : optionsStr !== null && optionsStr === "function"
            ? Mode.Function
            : Mode.Safe,
    );
  }

  start(file: File): State | null {
    const language = file.language;
    const mode2 = this.mode;
    const mode = isModule(file)
      ? Mode.Module
      : language.impliedStrict
        ? Mode.Implied
        : mode2 === Mode.Safe && (language.globalReturn || language.sourceType === SourceType.CommonJs)
          ? Mode.Global
          : mode2 === Mode.Safe
            ? Mode.Function
            : mode2;
    return new State(mode, AncestorMemo.default());
  }

  onFunc(func: Func, cx: Pinned<Cx<Strict, State>>): void {
    if (!isFunctionWithBody(func)) return;
    const mode = cx.state.mode;
    const bodyStatements = func.bodyStatements();
    const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
    const vec = pinned(new Vec<Stmt>());
    outer: for (const part of all) {
      for (const stmt of part.each(Stmt)) {
        if (!isUseStrict(stmt)) break outer;
        vec.push(stmt);
      }
    }
    let directives = vec.all();
    const left = directives;
    if (left.length > 0) directives = subarray(left, 1);
    if (left.length === 0) {
      if (mode === Mode.Function) Strict.checkFunctionWithoutDirective(func, cx);
      return;
    }
    const first = left[0];
    if (!isSimpleParameterList(func)) {
      cx.report(first, NON_SIMPLE_PARAMETER_LIST).drop();
    } else {
      if (mode !== Mode.Function) {
        reportDirective(cx, first, modeMessage(mode), modeShouldFix(mode));
        for (const directive of directives) reportDirective(cx, directive, modeMessage(mode), modeShouldFix(mode));
        return;
      }
      const surroundings = pinned(Surroundings.of(func, cx.state.containers));
      if (surroundings.isInStrictFunction) reportDirective(cx, first, UNNECESSARY, true);
      else if (surroundings.isInClass) reportDirective(cx, first, UNNECESSARY_IN_CLASSES, true);
    }
    for (const directive of directives) reportDirective(cx, directive, MULTIPLE, true);
  }

  finish(cx: Pinned<Cx<Strict, State>>): void {
    const mode = cx.state.mode;
    const body = astBody(cx.base.file);
    const all: Lasting<List<Stmt>[]> = [body];
    const vec = pinned(new Vec<Stmt>());
    outer: for (const part of all) {
      for (const stmt of part.each(Stmt)) {
        if (!isUseStrict(stmt)) break outer;
        vec.push(stmt);
      }
    }
    let directives = vec.all();
    if (mode !== Mode.Global) {
      for (const directive of directives) reportDirective(cx, directive, modeMessage(mode), modeShouldFix(mode));
      return;
    }
    const left = directives;
    if (left.length > 0) directives = subarray(left, 1);
    if (left.length > 0) {
      for (const directive of directives) reportDirective(cx, directive, MULTIPLE, true);
      return;
    }
    const first = body.first(Stmt);
    const last = body.last(Stmt);
    if (first !== null && last !== null) cx.report(Span.new(first.span().start, last.span().end), GLOBAL).drop();
  }
}

const enum Mode {
  Never,
  Global,
  Function,
  /** `Global` or `Function`, depending on the file. */
  Safe,
  /** `ecmaFeatures.impliedStrict` */
  Implied,
  /** The file is a module. */
  Module,
}

const FUNCTION: Message = Message.new("function", "Use the function form of 'use strict'.");
const GLOBAL: Message = Message.new("global", "Use the global form of 'use strict'.");
const MULTIPLE: Message = Message.new("multiple", "Multiple 'use strict' directives.");
const NEVER: Message = Message.new("never", "Strict mode is not permitted.");
const UNNECESSARY: Message = Message.new("unnecessary", "Unnecessary 'use strict' directive.");
const MODULE: Message = Message.new("module", "'use strict' is unnecessary inside of modules.");
const IMPLIED: Message = Message.new("implied", "'use strict' is unnecessary when implied strict mode is enabled.");
const UNNECESSARY_IN_CLASSES: Message = Message.new("unnecessaryInClasses", "'use strict' is unnecessary inside of classes.");

const NON_SIMPLE_PARAMETER_LIST: Message = Message.new(
  "nonSimpleParameterList",
  "'use strict' directive inside a function with non-simple parameter list throws a syntax error since ES2016.",
);

const WRAP: Message = Message.new("wrap", "Wrap {{name}} in a function with 'use strict' directive.");

/** The message for a directive that the mode doesn't allow. */
function modeMessage(self: Mode): Message {
  "use inline";
  switch (self) {
    case Mode.Never:
      return NEVER;
    case Mode.Global:
      return GLOBAL;
    case Mode.Function:
    case Mode.Safe:
      return FUNCTION;
    case Mode.Implied:
      return IMPLIED;
    default:
      return MODULE;
  }
}

/** ESLint's `shouldFix` */
function modeShouldFix(self: Mode): boolean {
  "use inline";
  if (self === Mode.Implied || self === Mode.Module) return true;
  return false;
}

/**
 * `Program.sourceType === "module"`. `@typescript-eslint/parser` overwrites typescript-estree's value with the option
 * it was given, so an `import` or an `export` doesn't turn a script into a module.
 */
function isModule(file: File): boolean {
  return file.language.scopeSourceType() === SourceType.Module;
}

function isUseStrict(statement: Stmt): boolean {
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Expr) {
    const string2 = kind.value.asString();
    if (string2 !== null && string2.is("use strict")) return true;
  }
  return false;
}

function hasUseStrictDirective(func: Func): boolean {
  const bodyStatements = func.bodyStatements();
  const statement = bodyStatements !== null ? bodyStatements.first(Stmt) : null;
  return statement !== null && isUseStrict(statement);
}

/** ESLint's `isSimpleParameterList`: every parameter is an `Identifier`. */
function isSimpleParameterList(func: Func): boolean {
  return func
    .params()
    .every(
      Param,
      param => param.pat().tag() === PatTag.Ident && param.default() === null && !param.isRest() && !param.isParameterProperty(),
    );
}

/** The constructs that enclose a function. */
class Surroundings implements Value {
  constructor(
    /** The body of a class. */
    public isInClass: boolean,
    public isInFunction: boolean,
    /** A function with a `'use strict'` directive. */
    public isInStrictFunction: boolean,
  ) {}

  moved(): Surroundings {
    return new Surroundings(this.isInClass, this.isInFunction, this.isInStrictFunction);
  }

  static default(): Surroundings {
    return new Surroundings(false, false, false);
  }

  static of(func: Func, containers: Pinned<AncestorMemo<Node>>): Surroundings {
    const surroundings = pinned(Surroundings.default());
    let inner: Node = { kind: NodeKind.Func, value: func };
    for (;;) {
      const container = containers.find(inner, (child, ancestor) => {
        if (ancestor.kind === NodeKind.Func) {
          const outer = ancestor.value;
          return isFunctionWithBody(outer) ? ancestor : null;
        }
        if (ancestor.kind === NodeKind.Class) return child.kind === NodeKind.Member ? ancestor : null;
        return null;
      });
      if (container === null) break;
      if (container.kind === NodeKind.Func) {
        const outer = container.value;
        surroundings.isInFunction = true;
        const more = hasUseStrictDirective(outer);
        surroundings.isInStrictFunction ||= more;
      } else {
        surroundings.isInClass = true;
      }
      inner = container;
    }
    return surroundings.moved();
  }
}

export class State implements Value {
  constructor(
    /** The mode in this file. Never `Safe`. */
    readonly mode: Mode,
    readonly containers: Pinned<AncestorMemo<Node>>,
  ) {}
}

function reportDirective(cx: Pinned<Cx<Strict, State>>, directive: Stmt, message: Message, fix: boolean): void {
  const report = pinned(cx.report(directive, message));
  let reportLives = true;
  try {
    if (fix) {
      reportLives = false;
      report.fix(fixer => pinned(fixerRemove(fixer, directive))).drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
