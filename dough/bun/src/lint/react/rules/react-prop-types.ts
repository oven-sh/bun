"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Components } from "../util-components.ts";
import {
  ChildrenKind,
  type ComponentsListComponent,
  type DeclaredPropType,
  DeclaredPropTypes,
  type UsedPropType,
} from "../util-components-list.ts";
import { declared, isInObjectPrototype } from "../util-prop-types.ts";
import { used } from "../util-used-prop-types.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { estreeParent } from "../../utils/estree-compat.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow missing props validation in a React component definition. */
export class PropTypes implements Value {
  constructor(
    readonly ignore: Pinned<Vec<Bytes>>,
    readonly customValidators: Pinned<Vec<Bytes>>,
    readonly skipUndeclared: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "prop-types", Kind.None).recommended().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): PropTypes {
    const options2 = optionsObject(options, 0);
    const key = "ignore";
    const ignore = mappedList<string, Bytes>(objectStrings(options2, key).all(), item => bytesNear(item));
    const key2 = "customValidators";
    const list = pinned(objectStrings(options2, key2));
    return new PropTypes(
      ignore,
      mappedList<string, Bytes>(list.all(), item => bytesNear(item)),
      objectBoolOr(options2, "skipUndeclared", false),
    );
  }

  start(file: File): true | null {
    return Components.mayHaveAny(file) || null;
  }

  finish(cx: Pinned<Cx<PropTypes>>): void {
    const self = this;
    const file = cx.base.file;
    // The prop type stages visit every function, and files without JSX rarely have a component, so detect those
    // first.
    if (!file.hasExprs([ExprTag.Jsx])) {
      const detection = pinned(Components.new(file));
      detection.finish();
      if (detection.getLength() === 0) return;
    }
    const components = pinned(Components.new(file).with(declared(self.customValidators.all())).with(used(file)));
    components.finish();
    const nothing = pinned(DeclaredPropTypes.default());
    const enclosingMemo = pinned(AncestorMemo.default<Node>());
    for (const id of components.getList().all()) {
      const component = components.component(id);
      const componentUsedPropTypes = component.usedPropTypes;
      const usedPropTypes: Lasting<UsedPropType[]> = componentUsedPropTypes !== null ? componentUsedPropTypes.all() : [];
      if (usedPropTypes.length === 0 || !self.mustBeValidated(component) || self.checkNestedComponent(component, components)) continue;
      // Upstream's `isDeclaredInComponent` checks the component and every component enclosing it.
      const declaring = pinned(new Vec<Pinned<DeclaredPropTypes>>());
      let certain: Node | null = component.node;
      for (;;) {
        if (certain === null) break;
        const componentId = components.get(certain);
        const declaredPropTypes = componentId !== null ? components.component(componentId).declaredPropTypes : null;
        declaring.push(declaredPropTypes ?? nothing);
        certain = enclosingMemo.findWith(certain, estreeParent, (given, parent) => {
          const componentId = components.get(parent);
          return componentId !== null && components.component(componentId).confidence >= 2 ? parent : null;
        });
      }
      self.reportUndeclaredPropTypes(usedPropTypes, declaring.all(), cx);
    }
  }

  mustBeValidated(component: Pinned<ComponentsListComponent>): boolean {
    "use inline";
    const isSkippedByConfig = this.skipUndeclared && component.declaredPropTypes === null;
    return component.usedPropTypes !== null && !component.ignorePropsValidation && !isSkippedByConfig;
  }

  /** Upstream's `checkNestedComponent`. Returns false where upstream throws. */
  checkNestedComponent(component: Pinned<ComponentsListComponent>, components: Pinned<Components>): boolean {
    const componentNode = component.node;
    if (componentNode.kind !== NodeKind.Expr) return false;
    const node = componentNode.value;
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
    const call = kind.value;
    const argument = call.args().first(Expr);
    if (!(argument !== null && !argument.isChainRoot())) return false;
    if (!call.callee().isIdent("memo") || argument.callee()?.isIdent("forwardRef") !== true) return false;
    // No other node that can be a component starts where the argument does.
    const componentId = components.get({ kind: NodeKind.Expr, value: argument });
    const forwardComponent = componentId !== null ? components.component(componentId) : null;
    return (
      forwardComponent !== null &&
      forwardComponent.confidence >= 2 &&
      (forwardComponent.ignorePropsValidation || this.mustBeValidated(forwardComponent))
    );
  }

  reportUndeclaredPropTypes(
    usedPropTypes: Lasting<UsedPropType[]>,
    declaring: Lasting<Pinned<DeclaredPropTypes>[]>,
    cx: Pinned<Cx<PropTypes>>,
  ): void {
    for (const propType of usedPropTypes) {
      const allNames = propType.allNames.all();
      let isIgnored: boolean;
      if (allNames.length > 0) {
        const name = allNames[0];
        isIgnored = this.ignore.all().some(x => isSame(name, x));
      } else {
        isIgnored = false;
      }
      if (!isIgnored && !declaring.some(x => internalIsDeclaredInComponent(x, allNames))) {
        const all = pinned(new Buf());
        let isFirst = true;
        for (const allName of allNames) {
          if (!isFirst) all.push(ch("."));
          isFirst = false;
          all.add(allName);
        }
        const name = pinned(replaceOwned(all.bytes(), letters(".__COMPUTED_PROP__"), letters("[]")));
        cx.report(propType.at, MISSING_PROP_TYPE).data("name", name).drop();
      }
    }
  }
}

const MISSING_PROP_TYPE: Message = Message.new("missingPropType", "'{{name}}' is missing in props validation");

/** Upstream's `internalIsDeclaredInComponent`. Pass `null` for the `children` of a prop type that has none. */
function internalIsDeclaredInComponent(declaredPropTypes: Pinned<DeclaredPropTypes> | null, keyList: Lasting<Bytes[]>): boolean {
  if (keyList.length === 0) return true;
  const key = keyList[0];
  const rest = subarray(keyList, 1);
  // If it's a computed property, we can't make any further analysis, but is valid
  const isComputed = isText(key, "__COMPUTED_PROP__");
  if (declaredPropTypes === null) return isComputed;
  const propType = declaredPropTypes.get(key);
  if (propType !== null) return accepts(propType, keyList);
  // `__proto__` finds `Object.prototype`, an object without a `type`. The other keys find functions, which have
  // no `children`.
  if (isInObjectPrototype(key)) return isText(key, "__proto__") || internalIsDeclaredInComponent(null, rest);
  // If not, check if this type accepts any key
  const declaredPropTypesLetters = declaredPropTypes.get(letters("__ANY_KEY__"));
  return declaredPropTypesLetters !== null ? accepts(declaredPropTypesLetters, keyList) : isComputed;
}

/** The rest of `internalIsDeclaredInComponent`, once it has the `propType` for `keyList`'s first key. */
function accepts(propType: Pinned<DeclaredPropType>, keyList: Lasting<Bytes[]>): boolean {
  const rest: Lasting<Bytes[]> = 1 <= keyList.length ? subarray(keyList, 1) : [];
  const children = propType.children;
  if (propType.kind === null) return true;
  switch (children.kind) {
    case ChildrenKind.Union: {
      const unionTypes = children.value;
      // At the last key, a union accepts anything.
      return rest.length === 0 || unionTypes.all().some(x => accepts(x, keyList));
    }
    case ChildrenKind.Named: {
      const children2 = children.value;
      return internalIsDeclaredInComponent(children2, rest);
    }
    case ChildrenKind.None:
      return internalIsDeclaredInComponent(null, rest);
  }
}
