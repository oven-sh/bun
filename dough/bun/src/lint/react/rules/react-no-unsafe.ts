"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { u64 } from "dough";
import { OfAstNodeNodeAndBytes } from "../../../common/manuals.ts";
import type { Key, Member, Prop } from "../../ast/decl.ts";
import { nodeParent, nodeSpan } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { asMethodDefinition, asObjectProperty, staticName } from "../../oxlint/ast-util.ts";
import { getParentComponent, isEs5Component as reactReactIsEs5Component, isJsx, supportsUnsafeLifecyclePrefix } from "../react.ts";
import { getComponentProperties, getPropertyName, propertyName, propertyNode as reactUtilAstPropertyNode } from "../util-ast.ts";
import { Pragmas, isEs5Component as reactUtilComponentUtilIsEs5Component, isEs6Component } from "../util-component-util.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

const ALIASES: Lasting<string[]> = [
  "componentWillMount",
  "componentWillReceiveProps",
  "componentWillUpdate",
  "#componentWillMount",
  "#componentWillReceiveProps",
  "#componentWillUpdate",
];

const ALIASES_BITS: Lasting<u32[]> = bitsOfNames(ALIASES);

/** Private names are listed too, because upstream matches on a `PrivateIdentifier`'s `name`, which has no `#`. */
const UNSAFE_METHODS: Lasting<string[]> = [
  "UNSAFE_componentWillMount",
  "UNSAFE_componentWillReceiveProps",
  "UNSAFE_componentWillUpdate",
  "#UNSAFE_componentWillMount",
  "#UNSAFE_componentWillReceiveProps",
  "#UNSAFE_componentWillUpdate",
];

const UNSAFE_METHODS_BITS: Lasting<u32[]> = bitsOfNames(UNSAFE_METHODS);

/** Disallow usage of unsafe lifecycle methods */
export class NoUnsafe implements Value {
  constructor(readonly checkAliases: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-unsafe", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers().props();
  }

  static new(options: Lasting<Json[]>): NoUnsafe {
    "use inline";
    return new NoUnsafe(objectBoolOr(optionsObject(options, 0), "checkAliases", false));
  }

  start(file: File): Pinned<State> | null {
    const isOxlint = file.language.isOxlint;
    if (
      (isOxlint && !isJsx(file)) ||
      !(UNSAFE_METHODS_BITS.some(x => mentionsBit(file, x)) || (this.checkAliases && ALIASES_BITS.some(x => mentionsBit(file, x))))
    )
      return null;
    // oxlint doesn't accept `"detect"` and has no default version. It checks the aliases regardless of the version.
    let checkUnsafePrefix: boolean;
    if (isOxlint) {
      checkUnsafePrefix = supportsUnsafeLifecyclePrefix(file);
    } else {
      const [x, x2, x3]: [u64, u64, u64] = getReactVersionFromContext(file);
      checkUnsafePrefix = (orderOf(x, 16n) || orderOf(x2, 3n) || orderOf(x3, 0n)) >= 0;
    }
    return isOxlint || checkUnsafePrefix
      ? new State(
          checkUnsafePrefix,
          /* parentComponent */ AncestorMemo.default(),
          /* inEs5Component */ AncestorMemo.default(),
          Pragmas.new(file),
          HashMap.default2(OfAstNodeNodeAndBytes),
        )
      : null;
  }

  onMember(member: Member, cx: Pinned<Cx<NoUnsafe, Pinned<State>>>): void {
    "use inline";
    // oxlint only checks methods.
    if (!cx.base.file.language.isOxlint || asMethodDefinition({ kind: NodeKind.Member, value: member }) !== null) {
      this.check({ kind: NodeKind.Member, value: member }, member.key(), cx);
    }
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoUnsafe, Pinned<State>>>): void {
    if (asObjectProperty({ kind: NodeKind.Prop, value: prop }) !== null) this.check({ kind: NodeKind.Prop, value: prop }, prop.key(), cx);
  }

  /** `property` is a class member or an object literal property. */
  check(property: Node, key: Key | null, cx: Pinned<Cx<NoUnsafe, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // Upstream reads `key.name`, so `[a]` and `#a` are both `a`, and `"a"` has no name.
    let name: Bytes | null;
    if (isOxlint) {
      const name2 = key !== null ? staticName(key) : null;
      name = name2 !== null ? name2.bytes() : null;
    } else {
      name = getPropertyName(property);
    }
    if (name === null) return;
    const f = (it: Bytes): [Bytes, string] | null => {
      const method = this.newMethod(it, cx);
      if (method === null) return null;
      return [it, method];
    };
    const nameF = f(name);
    if (nameF === null) return;
    const [method, newMethod] = nameF;
    if (isOxlint) {
      // oxlint accepts a component anywhere up the tree, and reports at the key.
      let isInComponent: boolean;
      if (property.kind === NodeKind.Member) isInComponent = getParentComponent(property, cx.state.parentComponent) !== null;
      else isInComponent = cx.state.inEs5Component.find(property, (given, ancestor) => reactReactIsEs5Component(ancestor) || null) !== null;
      if (isInComponent && key !== null) {
        cx.report(key.innerSpan(cx.base.file), NO_UNSAFE).data("method_name", method).data("replacement", newMethod).drop();
      }
      return;
    }
    const node = nodeParent(property);
    const pragmas = cx.state.pragmas;
    if (!reactUtilComponentUtilIsEs5Component(node, pragmas) && !(node.kind === NodeKind.Class && isEs6Component(node.value, pragmas)))
      return;
    // Upstream reports every property with the same name at the first one.
    const entry = cx.state.first.entry([node, method]);
    let one: One<Span>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      one = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const first =
        getComponentProperties(node)
          .all()
          .find(item => {
            const name2 = propertyName(item);
            return name2 !== null && isSame(name2, method);
          }) ?? null;
      const at = it.rows.add(it.hash, it.key, nodeSpan(first !== null ? reactUtilAstPropertyNode(first) : property));
      one = oneOf(it.rows.values.room, at);
    }
    const propertyNode = one[0];
    cx.report(propertyNode, UNSAFE_METHOD).data("method", method).data("newMethod", newMethod).data("details", DETAILS).drop();
  }

  /** Returns the replacement for lifecycle method `name`, or `null` if the rule doesn't check `name`. */
  newMethod(name: Bytes, cx: Pinned<Cx<NoUnsafe, Pinned<State>>>): string | null {
    const alias2 = stripPrefix(name, "UNSAFE_");
    let alias: Bytes;
    if (alias2 !== null) {
      alias = alias2;
      if (!cx.state.checkUnsafePrefix) return null;
    } else {
      alias = name;
      if (!this.checkAliases) return null;
    }
    if (isText(alias, "componentWillMount")) return "componentDidMount";
    if (isText(alias, "componentWillReceiveProps")) return "getDerivedStateFromProps";
    if (isText(alias, "componentWillUpdate")) return "componentDidUpdate";
    return null;
  }
}

const UNSAFE_METHOD: Message = Message.new(
  "unsafeMethod",
  "{{method}} is unsafe for use in async rendering. Update the component to use {{newMethod}} instead. {{details}}",
);

const NO_UNSAFE: Message = Message.new("", "Unsafe lifecycle method `{{method_name}}` is not allowed");
const DETAILS: string = "See https://reactjs.org/blog/2018/03/27/update-on-async-rendering.html.";

export class State implements Value {
  constructor(
    readonly checkUnsafePrefix: boolean,
    readonly parentComponent: Inline<Pinned<AncestorMemo<Node>>>,
    readonly inEs5Component: Inline<Pinned<AncestorMemo<true>>>,
    readonly pragmas: Pragmas,
    /** Span of the first property with a given name in a class or object literal. */
    readonly first: Inline<Pinned<HashMap<[Node, Bytes], Span, typeof OfAstNodeNodeAndBytes>>>,
  ) {}

  moved(): State {
    return new State(this.checkUnsafePrefix, this.parentComponent.moved(), this.inEs5Component.moved(), this.pragmas, this.first.moved());
  }
}
