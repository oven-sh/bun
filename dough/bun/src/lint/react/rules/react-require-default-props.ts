"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { sortSliceUnstable } from "../../../collections/index-sort.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { type Func, Param } from "../../ast/decl.ts";
import type { Iter } from "../../ast/index.ts";
import { type PatKind, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import { nameOfKey } from "../util-ast.ts";
import { Components } from "../util-components.ts";
import { DeclaredPropTypes, DefaultPropsKind } from "../util-components-list.ts";
import { defaults } from "../util-default-props.ts";
import { declared, isInObjectPrototype } from "../util-prop-types.ts";
import { UNDEFINED } from "../util-prop-types-declaration.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a defaultProps definition for every prop that is not a required prop. */
export class RequireDefaultProps implements Value {
  constructor(
    readonly forbidDefaultForRequired: boolean,
    readonly ignoresClasses: boolean,
    readonly functions: Functions,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "require-default-props", Kind.None).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): RequireDefaultProps {
    const options2 = optionsObject(options, 0);
    const str2 = objectStr(options2, "functions");
    const functions = objectBoolOr(options2, "ignoreFunctionalComponents", false)
      ? Functions.Ignore
      : str2 !== null && str2 === "defaultArguments"
        ? Functions.DefaultArguments
        : str2 !== null && str2 === "ignore"
          ? Functions.Ignore
          : Functions.DefaultProps;
    return new RequireDefaultProps(
      objectBoolOr(options2, "forbidDefaultForRequired", false),
      objectStr(options2, "classes") === "ignore",
      functions,
    );
  }

  start(file: File): true | null {
    return Components.mayHaveAny(file) || null;
  }

  finish(cx: Pinned<Cx<RequireDefaultProps>>): void {
    const file = cx.base.file;
    const propTypes = declared([]);
    // An import doesn't count as a declaration.
    let hasDeclaration: boolean = false;
    propTypes.nodes(file, (node, given) => {
      hasDeclaration ||= node.kind !== NodeKind.Stmt;
    });
    if (!hasDeclaration) return;
    const components = pinned(Components.new(file).with(propTypes).with(defaults()));
    components.finish();
    for (const id of components.getList().all()) {
      const component = components.component(id);
      const node = component.node;
      const isIgnored =
        node.kind === NodeKind.Func ? this.functions === Functions.Ignore : node.kind === NodeKind.Class && this.ignoresClasses;
      if (isIgnored) continue;
      // The defaults may be defined elsewhere or come from a spread.
      const componentDefaultProps = component.defaultProps;
      if (componentDefaultProps !== null && componentDefaultProps.kind === DefaultPropsKind.Unresolved) continue;
      const defaultProps =
        componentDefaultProps !== null && componentDefaultProps.kind === DefaultPropsKind.Known ? componentDefaultProps.value.all() : null;
      const propTypes = component.declaredPropTypes;
      if (propTypes === null) continue;
      const componentNode = component.node as Node;
      if (componentNode.kind === NodeKind.Func && (this.functions as Functions) === Functions.DefaultArguments) {
        const func = componentNode.value;
        RequireDefaultProps.reportFunctionComponent(func, propTypes, defaultProps !== null, cx);
      } else {
        this.reportPropTypesWithoutDefault(propTypes, defaultProps !== null ? defaultProps : [], cx);
      }
    }
  }

  reportPropTypesWithoutDefault(
    propTypes: Pinned<DeclaredPropTypes>,
    defaultProps: Lasting<[Cow<Bytes, Pinned<Buf>>, Node][]>,
    cx: Pinned<Cx<RequireDefaultProps>>,
  ): void {
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const [name] of defaultProps) set.insert(cowDeref_U8s(name));
    const entries = propTypes.entries;
    const all = entries.all();
    const count = all.length;
    const integers = pinned(new Vec<[u32, u32]>());
    for (let i = 0; i < count; i++) {
      const cow = all[i][0];
      const f = ([it, at]: [u32 | null, u32]): [u32, u32] | null => {
        if (it === null) return null;
        return [it, at];
      };
      const f2 = f([DeclaredPropTypes.integer(cowDeref_U8s(cow)), i]);
      if (f2 === null) continue;
      integers.push(f2);
    }
    sortSliceUnstable<u32, u32>(integers.all());
    const integersAll = integers.all();
    const cows = entries.all();
    for (const [, at] of integersAll) {
      if (at >= entries.length) continue;
      const [name, value] = entries.room[at];
      const propName = cowDeref_U8s(name);
      const node = value.node;
      if (node === null) continue;
      const hasDefault = set.has(propName) || isInObjectPrototype(propName);
      const x = value.isRequired === true;
      let message: Message;
      if (x && hasDefault && this.forbidDefaultForRequired) message = NO_DEFAULT_WITH_REQUIRED;
      else if (!x && !hasDefault) message = SHOULD_HAVE_DEFAULT;
      else continue;
      cx.report<Node>(node, message).data<Pinned<Buf>>("name", Buf.of(propName)).drop();
    }
    for (const cow of cows) {
      if (DeclaredPropTypes.integer(cowDeref_U8s(cow[0])) !== null) continue;
      const [name, value] = cow;
      const propName = cowDeref_U8s(name);
      const node = value.node;
      if (node === null) continue;
      // `defaultProps[propName]` also finds `Object.prototype`'s properties.
      const hasDefault = set.has(propName) || isInObjectPrototype(propName);
      const x = value.isRequired === true;
      let message: Message;
      if (x && hasDefault && this.forbidDefaultForRequired) message = NO_DEFAULT_WITH_REQUIRED;
      else if (!x && !hasDefault) message = SHOULD_HAVE_DEFAULT;
      else continue;
      cx.report<Node>(node, message).data<Pinned<Buf>>("name", Buf.of(propName)).drop();
    }
  }

  static reportFunctionComponent(
    componentNode: Func,
    propTypes: Pinned<DeclaredPropTypes>,
    hasDefaultProps: boolean,
    cx: Pinned<Cx<RequireDefaultProps>>,
  ): void {
    // Skip an `AssignmentPattern` (it has a default), a `RestElement` (`...`) and a `TSParameterProperty`.
    componentNode.thisParam();
    const iterator = componentNode.params().intoIter();
    const thisParam = componentNode.thisParam();
    const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const componentNodeIterator: Pinned<Iter<Param>> = componentNode.params().intoIter();
    let found: Param | null = null;
    outer: {
      for (const param of params) {
        found = param;
        break outer;
      }
      for (let next: Param | null = componentNodeIterator.next(Param); next !== null; next = componentNodeIterator.next(Param)) {
        found = next;
        break outer;
      }
    }
    const it = found;
    const props = it !== null && it.default() === null && !it.isRest() && !it.isParameterProperty() ? it : null;
    let identifier: Param | null;
    if (props !== null) {
      let tag = props.pat().tag() === PatTag.Ident;
      if (tag) {
        const entries = propTypes.entries;
        const cows = entries.all();
        const count = cows.length;
        const integers = pinned(new Vec<[u32, u32]>());
        for (let i = 0; i < count; i++) {
          const cow = cows[i][0];
          const f = ([it, at]: [u32 | null, u32]): [u32, u32] | null => {
            if (it === null) return null;
            return [it, at];
          };
          const f2 = f([DeclaredPropTypes.integer(cowDeref_U8s(cow)), i]);
          if (f2 === null) continue;
          integers.push(f2);
        }
        sortSliceUnstable<u32, u32>(integers.all());
        const all = integers.all();
        const entriesCows = entries.all();
        let holds: boolean = false;
        outer: {
          for (const [, at] of all) {
            if (at >= entries.length) continue;
            const entry = entries.room[at];
            if (entry[1].isRequired !== true) {
              holds = true;
              break outer;
            }
          }
          for (const entriesCow of entriesCows) {
            if (DeclaredPropTypes.integer(cowDeref_U8s(entriesCow[0])) !== null) continue;
            if (entriesCow[1].isRequired !== true) {
              holds = true;
              break outer;
            }
          }
        }
        tag = holds;
      }
      identifier = tag ? props : null;
    } else {
      identifier = null;
    }
    if (hasDefaultProps) {
      const at = componentNode.estreeSpan();
      const report = pinned(cx.report(at, NO_DEFAULT_PROPS_WITH_FUNCTION));
      let reportLives = true;
      try {
        // For `props => ..` both reports start at the same position, and this one comes first.
        if (identifier !== null && identifier.bindingSpan().start === at.start) {
          reportLives = false;
          report.onExit(true).drop();
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
    if (identifier !== null) cx.report(identifier.bindingSpan(), DESTRUCTURE_IN_SIGNATURE).drop();
    const patKind: PatKind | null = props !== null ? props.pat().kind() : null;
    if (!(patKind !== null && patKind.kind === PatKindTag.Object)) return;
    const properties = patKind.value;
    for (const prop of properties.each(PatProp)) {
      // A rest element has no key.
      const key = prop.key();
      if (key === null) continue;
      const propName = nameOfKey(key) ?? UNDEFINED;
      const propType = propTypes.get(propName);
      let isPropRequired: boolean;
      if (propType !== null) {
        isPropRequired = propType.isRequired === true;
      } else if (propType === null && isInObjectPrototype(propName)) {
        // `propTypes[propName]` also finds `Object.prototype`'s properties.
        isPropRequired = false;
      } else {
        continue;
      }
      const x = prop.default() !== null;
      let message: Message;
      if (isPropRequired && x) message = NO_DEFAULT_WITH_REQUIRED;
      else if (!isPropRequired && !x) message = SHOULD_ASSIGN_OBJECT_DEFAULT;
      else continue;
      cx.report(prop, message).data("name", propName).drop();
    }
  }
}

const enum Functions {
  DefaultArguments,
  DefaultProps,
  Ignore,
}

const NO_DEFAULT_WITH_REQUIRED: Message = Message.new(
  "noDefaultWithRequired",
  'propType "{{name}}" is required and should not have a defaultProps declaration.',
);

const SHOULD_HAVE_DEFAULT: Message = Message.new(
  "shouldHaveDefault",
  'propType "{{name}}" is not required, but has no corresponding defaultProps declaration.',
);

const NO_DEFAULT_PROPS_WITH_FUNCTION: Message = Message.new(
  "noDefaultPropsWithFunction",
  "Don\xe2\x80\x99t use defaultProps with function components.",
);

const SHOULD_ASSIGN_OBJECT_DEFAULT: Message = Message.new(
  "shouldAssignObjectDefault",
  'propType "{{name}}" is not required, but has no corresponding default argument value.',
);

const DESTRUCTURE_IN_SIGNATURE: Message = Message.new(
  "destructureInSignature",
  "Must destructure props in the function signature to initialize an optional prop.",
);
