"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Class, Member, Modifier, Param } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { FLAGS_ABSTRACT, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow classes used as namespaces. */
export class NoExtraneousClass implements Value {
  constructor(
    readonly allowConstructorOnly: boolean,
    readonly allowEmpty: boolean,
    readonly allowStaticOnly: boolean,
    readonly allowWithDecorator: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-extraneous-class", Kind.Suggestion).withPresets(PRESETS_STRICT);
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  /**
   * For oxlint a constructor, a static block and an index signature aren't static, and a class counts as
   * constructor-only if the constructor is its only member. It points at the name, even for a class expression. For
   * an empty class it points at the whole class, starting at `class` if there are decorators.
   */
  checkAsOxlint(class_: Class, cx: Pinned<Cx<NoExtraneousClass>>): void {
    const members = class_.members();
    const iterator = class_.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    const whole = found !== null ? Span.new(class_.keywordSpan().start, class_.estreeSpan().end) : class_.estreeSpan();
    const name2 = class_.getName();
    const name = name2 !== null ? name2.span() : whole;
    const only = members.first(Member);
    let reportSpan: Span;
    let message: Message;
    if (only === null) {
      reportSpan = whole;
      message = NO_EXTRANEOUS_CLASS_EMPTY;
      if (this.allowEmpty) return;
    } else if (only !== null && members.getLen(Member) === 1 && only.isConstructor()) {
      const it = only.func();
      if (it !== null && it.params().some(Param, param => param.isParameterProperty())) return;
      reportSpan = name;
      message = ONLY_CONSTRUCTOR;
      if (this.allowConstructorOnly) return;
    } else {
      const found = members.every(Member, it => {
        const kind = it.kind();
        return (
          !(kind === MemberKind.StaticBlock || kind === MemberKind.IndexSignature) &&
          !it.isConstructor() &&
          it.isStatic() &&
          (it.flags() & FLAGS_ABSTRACT) === 0
        );
      });
      if (!found) return;
      reportSpan = name;
      message = ONLY_STATIC;
      if (this.allowStaticOnly) return;
    }
    const report = pinned(cx.report(reportSpan, message));
    let reportLives = true;
    try {
      let x2 = members.isEmpty(Member);
      if (x2) {
        const iterator = class_.modifiers().iter();
        let expr: Expr | null = null;
        for (const modifier of class_.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          expr = decorator;
          break;
        }
        x2 = expr !== null;
      }
      let report2: Pinned<Report>;
      if (x2) {
        reportLives = false;
        report2 = report.helpString('Set "allowWithDecorator": true in your config to allow empty decorated classes');
      } else {
        reportLives = false;
        report2 = report;
      }
      let report2Lives = true;
      try {
        // oxlint suggests removing an empty class declaration without decorators, along with its `export`.
        const owner = class_.owner();
        if (owner.kind === NodeKind.Stmt) {
          const statement = owner.value;
          if (members.isEmpty(Member)) {
            const iterator = class_.modifiers().iter();
            let expr: Expr | null = null;
            for (const modifier of class_.modifiers().each(Modifier)) {
              const decorator = modifier.decorator();
              if (decorator === null) continue;
              expr = decorator;
              break;
            }
            if (expr === null) {
              const exportSpan = statement.exportSpan();
              const export_ = exportSpan !== null && !statement.isDefaultExport() ? exportSpan : null;
              report2Lives = false;
              report2.suggest(REMOVE_CLASS, fixer => pinned(fixerRemove(fixer, export_ ?? whole))).drop();
              return;
            }
          }
        }
        return;
      } finally {
        if (report2Lives) report2.drop();
      }
    } finally {
      if (reportLives) report.drop();
    }
  }

  check(class_: Class, cx: Pinned<Cx<NoExtraneousClass>>): void {
    if (class_.extends() !== null) return;
    if (this.allowWithDecorator) {
      const iterator = class_.modifiers().iter();
      let found: Expr | null = null;
      for (const modifier of class_.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        found = decorator;
        break;
      }
      if (found !== null) return;
    }
    if (cx.base.file.language.isOxlint) {
      this.checkAsOxlint(class_, cx);
      return;
    }
    const members = class_.members();
    let onlyStatic: boolean = true;
    let onlyConstructor: boolean = true;
    for (const member of members.each(Member)) {
      if (member.isConstructor()) {
        const it = member.func();
        if (it !== null && it.params().some(Param, param => param.isParameterProperty())) {
          onlyStatic = false;
          onlyConstructor = false;
        }
      } else {
        onlyConstructor = false;
        const kind = member.kind();
        const more =
          kind === MemberKind.StaticBlock ||
          (kind !== MemberKind.IndexSignature && member.isStatic() && (member.flags() & FLAGS_ABSTRACT) === 0);
        onlyStatic &&= more;
      }
      if (!onlyStatic && !onlyConstructor) return;
    }
    const message = members.isEmpty(Member)
      ? !this.allowEmpty
        ? NO_EXTRANEOUS_CLASS_EMPTY
        : null
      : onlyConstructor
        ? !this.allowConstructorOnly
          ? ONLY_CONSTRUCTOR
          : null
        : !this.allowStaticOnly
          ? ONLY_STATIC
          : null;
    if (message === null) return;
    const owner = class_.owner();
    const name = class_.getName();
    if (owner.kind === NodeKind.Stmt && name !== null) cx.report(name, message).drop();
    else cx.report(class_.estreeSpan(), message).drop();
  }

  static new(options: Lasting<Json[]>): NoExtraneousClass {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoExtraneousClass(
      /* allowConstructorOnly */ objectBoolOr(options2, "allowConstructorOnly", false),
      /* allowEmpty */ objectBoolOr(options2, "allowEmpty", false),
      /* allowStaticOnly */ objectBoolOr(options2, "allowStaticOnly", false),
      /* allowWithDecorator */ objectBoolOr(options2, "allowWithDecorator", false),
    );
  }

  onClass(class_: Class, cx: Pinned<Cx<NoExtraneousClass>>): void {
    this.check(class_, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_EXTRANEOUS_CLASS_EMPTY: Message = Message.new("empty", "Unexpected empty class.");
const ONLY_CONSTRUCTOR: Message = Message.new("onlyConstructor", "Unexpected class with only a constructor.");
const ONLY_STATIC: Message = Message.new("onlyStatic", "Unexpected class with only static properties.");

/** oxlint's suggestion. */
const REMOVE_CLASS: Message = Message.new("removeClass", "Remove the class.");
