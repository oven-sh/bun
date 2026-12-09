"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { at3 } from "../../../../rust/lists.ts";
import { subarray, u64 } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { optionsStr } from "../../options.ts";
import {
  LifecycleWalk,
  calleeOfThisSetState,
  functionCountBeforeLifecycleComponent,
  isJsx,
  supportsUnsafeLifecyclePrefix,
} from "../react.ts";
import { SET_STATE_BIT, SET_STATE_OR_SET_STATE_BITS } from "./tables.ts";
import { Mode, Walks, methodEnclosingSetState, shouldBeNoop } from "../util-make-no-method-set-state-rule.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow usage of setState in one of `METHODS`. */
export class NoMethodSetState<METHOD extends Exact<number>> implements Value {
  constructor(
    readonly mode: Mode,
    readonly method: METHOD,
  ) {}

  static META<METHOD extends Exact<number>>(method: METHOD): Pinned<Meta> {
    "use inline";
    return Meta.withPlugin(Plugin.React, at3(METHODS, method).rule, Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new<METHOD extends Exact<number>>(options: Lasting<Json[]>, method: METHOD): NoMethodSetState<METHOD> {
    "use inline";
    const disallowInFunc = optionsStr(options, 0) === "disallow-in-func";
    return new NoMethodSetState<METHOD>(disallowInFunc ? Mode.DisallowInFunc : Mode.AllowInFunc, method);
  }

  start(file: File): Pinned<State> | null {
    const method = at3(METHODS, this.method);
    const isOxlint = file.language.isOxlint;
    if (isOxlint) {
      if (!(
        (!method.oxlintRequiresJsx || isJsx(file)) &&
        mentionsBit(file, SET_STATE_BIT) &&
        bitsOfNames(method.names).some(x => mentionsBit(file, x))
      ))
        return null;
    } else {
      const it =
        SET_STATE_OR_SET_STATE_BITS.some(x => mentionsBit(file, x)) &&
        (bitsOfNames(method.names).some(x => mentionsBit(file, x)) || bitsOfNames(method.privateNames).some(x => mentionsBit(file, x)));
      if (!(it && !shouldBeNoop(file, method.names[0]))) return null;
    }
    // oxlint doesn't support `"detect"` or `defaultVersion`.
    let checkUnsafePrefix: boolean = method.names.length > 1;
    if (checkUnsafePrefix) {
      if (isOxlint) {
        checkUnsafePrefix = supportsUnsafeLifecyclePrefix(file);
      } else {
        const [x, x2, x3]: [u64, u64, u64] = getReactVersionFromContext(file);
        checkUnsafePrefix = (orderOf(x, 16n) || orderOf(x2, 3n) || orderOf(x3, 0n)) >= 0;
      }
    }
    const names = checkUnsafePrefix ? method.names : subarray(method.names, 0, 1);
    return new State(names, LifecycleWalk.default(), Walks.default());
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMethodSetState<METHOD>, Pinned<State>>>): void {
    const self = this;
    const names = cx.state.names;
    if (!cx.base.file.language.isOxlint) {
      const nameMatches = (name: Bytes): boolean => names.some(x => isText(name, x));
      const name = methodEnclosingSetState(e, nameMatches, self.mode, cx.state.walks);
      if (name !== null) {
        const callee = e.callee();
        if (callee !== null) cx.report(callee, NO_SET_STATE).data("name", name).drop();
      }
      return;
    }
    // oxlint requires a component around the method, and doesn't count a function that's the call's parent.
    const callee = calleeOfThisSetState(e);
    if (callee !== null) {
      const functionCount = functionCountBeforeLifecycleComponent(e, names, cx.state.functionCount);
      if (functionCount !== null && (functionCount <= 1 || self.mode === Mode.DisallowInFunc)) {
        cx.report(callee, at3(METHODS, self.method).oxlint).drop();
      }
    }
  }
}

/** The arguments upstream passes to `makeNoMethodSetStateRule`, plus what differs between oxlint's three rules. */
class Method implements Value {
  constructor(
    readonly rule: string,
    /** The second name only counts from React 16.3 on: `shouldCheckUnsafeCb`. */
    readonly names: Lasting<string[]>,
    /** upstream treats a private name like the plain name. */
    readonly privateNames: Lasting<string[]>,
    readonly oxlint: Message,
    readonly oxlintRequiresJsx: boolean,
  ) {}
}

const METHODS: [Method, Method, Method] = [
  new Method(
    /* rule */ "no-did-mount-set-state",
    /* names */ ["componentDidMount"],
    /* privateNames */ ["#componentDidMount"],
    /* oxlint */ Message.new("", "Do not use `setState` in `componentDidMount`."),
    /* oxlintRequiresJsx */ true,
  ),
  new Method(
    /* rule */ "no-did-update-set-state",
    /* names */ ["componentDidUpdate"],
    /* privateNames */ ["#componentDidUpdate"],
    /* oxlint */ Message.new("", "Do not use `setState` in `componentDidUpdate`."),
    /* oxlintRequiresJsx */ false,
  ),
  new Method(
    /* rule */ "no-will-update-set-state",
    /* names */ ["componentWillUpdate", "UNSAFE_componentWillUpdate"],
    /* privateNames */ ["#componentWillUpdate", "#UNSAFE_componentWillUpdate"],
    /* oxlint */ Message.new("", "Do not use `setState` in `componentWillUpdate`."),
    /* oxlintRequiresJsx */ true,
  ),
];

const NO_SET_STATE: Message = Message.new("noSetState", "Do not use setState in {{name}}");

export class State implements Value {
  constructor(
    /** The method's names that count for this file. */
    readonly names: Lasting<string[]>,
    readonly functionCount: Inline<Pinned<LifecycleWalk>>,
    readonly walks: Inline<Pinned<Walks>>,
  ) {}

  moved(): State {
    return new State(this.names, this.functionCount.moved(), this.walks.moved());
  }
}
