"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Class, Key } from "../../ast/decl.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Checker, IgnoreClassesWithImplements, MISSING_THIS, State } from "../../eslint/rules/class-methods-use-this.ts";
import { objectBool, objectStr, optionsObject } from "../../options.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getFunctionNameWithKind } from "../../utils/eslint-utils/get-function-name-with-kind.ts";
import { propertyKeyName, propertyKeySpan } from "../../utils/oxlint.ts";
import { getFunctionHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that class methods utilize `this`. */
export class ClassMethodsUseThis implements Value {
  constructor(readonly checker: Checker) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("class-methods-use-this", Kind.Suggestion).withExtendsBaseRule("class-methods-use-this").reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().classes().finish();
  }

  static new(options: Lasting<Json[]>): ClassMethodsUseThis {
    const options2 = optionsObject(options, 0);
    const key = "ignoreClassesThatImplementAnInterface";
    // oxlint runs this rule as `class-methods-use-this`, so it uses ESLint's name for the option.
    const eslintOption = objectStr(options2, "ignoreClassesWithImplements");
    const bool2 = objectBool(options2, key);
    const str2 = objectStr(options2, key) ?? eslintOption;
    const ignoreClassesWithImplements =
      (bool2 !== null && bool2) || (str2 !== null && str2 === "all")
        ? IgnoreClassesWithImplements.All
        : str2 !== null && str2 === "public-fields"
          ? IgnoreClassesWithImplements.PublicFields
          : IgnoreClassesWithImplements.None;
    // With ESLint's option a private name doesn't count as public, as in ESLint.
    return new ClassMethodsUseThis(Checker.new(options2, ignoreClassesWithImplements, eslintOption === null));
  }

  start(file: File): Pinned<State> | null {
    return file.hasClasses() ? State.default() : null;
  }

  onClass(class_: Class, cx: Pinned<Cx<ClassMethodsUseThis, Pinned<State>>>): void {
    this.checker.checkClass(class_, cx.state);
  }

  finish(cx: Pinned<Cx<ClassMethodsUseThis, Pinned<State>>>): void {
    this.checker.markThisUsed(cx.base.file, cx.state);
    const all = cx.state.methods.all();
    const all2 = cx.state.isUsingThis.all();
    const count = Math.min(all.length, all2.length);
    for (let i = 0; i < count; i++) {
      const func = all[i];
      if (all2[i]) continue;
      if (cx.state.usesThis.contains(func)) continue;
      // oxlint points at the key.
      const owner = func.owner();
      let key: Key | null;
      if (!cx.base.file.language.isOxlint) {
        key = null;
      } else if (owner.kind === NodeKind.Member) {
        key = owner.value.key();
      } else if (owner.kind === NodeKind.Expr) {
        const parent = owner.value.parent();
        if (parent.kind === NodeKind.Member) key = parent.value.key();
        else key = null;
      } else {
        key = null;
      }
      const reportSpan = key !== null ? propertyKeySpan(key, cx.base.file) : getFunctionHeadLoc(func);
      const isOxlint = cx.base.file.language.isOxlint;
      const name2 = key !== null ? propertyKeyName(key) : null;
      const name = !isOxlint
        ? pinned(getFunctionNameWithKind(func, false))
        : isOxlint && name2 !== null
          ? pinned(concat(letters(" `"), name2, letters("`")))
          : pinned(new Buf());
      cx.report(reportSpan, MISSING_THIS).calledWithNode(func.owner()).data("name", name).drop();
    }
  }
}
