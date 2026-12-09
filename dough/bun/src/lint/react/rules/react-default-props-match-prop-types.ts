"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Components } from "../util-components.ts";
import { type DeclaredPropTypes, DefaultPropsKind } from "../util-components-list.ts";
import { defaults } from "../util-default-props.ts";
import { declared, isInObjectPrototype } from "../util-prop-types.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce all defaultProps have a corresponding non-required PropType. */
export class DefaultPropsMatchPropTypes implements Value {
  constructor(readonly allowRequiredDefaults: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "default-props-match-prop-types", Kind.None).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): DefaultPropsMatchPropTypes {
    "use inline";
    const allowRequiredDefaults = objectBoolOr(optionsObject(options, 0), "allowRequiredDefaults", false);
    return new DefaultPropsMatchPropTypes(allowRequiredDefaults);
  }

  start(file: File): true | null {
    // A `PrivateIdentifier`'s `name` doesn't include the `#`.
    const names = "getDefaultProps";
    const names2 = "#defaultProps";
    const names3 = "#getDefaultProps";
    return (bitsOfNames(["defaultProps", names, names2, names3]).some(x => mentionsBit(file, x)) && Components.mayHaveAny(file)) || null;
  }

  finish(cx: Pinned<Cx<DefaultPropsMatchPropTypes>>): void {
    const defaultProps = defaults();
    // Fast path: most files that mention the name use it for something else.
    let hasDeclaration: boolean = false;
    defaultProps.nodes(cx.base.file, (given, given2) => {
      hasDeclaration = true;
    });
    if (!hasDeclaration) return;
    const components = pinned(Components.new(cx.base.file).with(declared([])).with(defaultProps));
    components.finish();
    for (const id of components.getList().all()) {
      const component = components.component(id);
      const defaultProps = component.defaultProps;
      if (defaultProps !== null && defaultProps.kind === DefaultPropsKind.Known) {
        const defaultProps2 = defaultProps.value;
        const propTypes = component.declaredPropTypes;
        if (propTypes !== null) this.reportInvalidDefaultProps(propTypes, defaultProps2.all(), cx);
      }
    }
  }

  reportInvalidDefaultProps(
    propTypes: Pinned<DeclaredPropTypes>,
    defaultProps: Lasting<[Cow<Bytes, Pinned<Buf>>, Node][]>,
    cx: Pinned<Cx<DefaultPropsMatchPropTypes>>,
  ): void {
    if (propTypes.isEmpty()) return;
    for (const [defaultPropName, node] of defaultProps) {
      const prop = propTypes.get(cowDeref_U8s(defaultPropName));
      if (prop !== null && (this.allowRequiredDefaults || prop.isRequired !== true)) continue;
      let message: Message;
      if (prop !== null) {
        // `propTypes[name]` finds a function inherited from `Object.prototype`.
        message = REQUIRED_HAS_DEFAULT;
      } else {
        if (prop === null && isInObjectPrototype(cowDeref_U8s(defaultPropName))) continue;
        message = DEFAULT_HAS_NO_TYPE;
      }
      const report = pinned(cx.report(node, message));
      const cow: Cow<Bytes, Pinned<Buf>> = defaultPropName.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: defaultPropName.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(defaultPropName.value.bytes())) };
      report.data("name", cow).drop();
    }
  }
}

const REQUIRED_HAS_DEFAULT: Message = Message.new("requiredHasDefault", 'defaultProp "{{name}}" defined for isRequired propType.');
const DEFAULT_HAS_NO_TYPE: Message = Message.new("defaultHasNoType", 'defaultProp "{{name}}" has no corresponding propTypes declaration.');
