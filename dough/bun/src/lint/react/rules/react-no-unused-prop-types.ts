"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { Pulled, Vec, mappedList, pinned, reversePart } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { sortSliceUnstable } from "../../../collections/index-sort.ts";
import { OfBytesAndBoolean } from "../../../common/manuals.ts";
import { KeyKindTag } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { nodeSpan } from "../../ast/node.ts";
import { TypeKindTag, type TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { getPropertyNameNode } from "../util-ast.ts";
import { Components } from "../util-components.ts";
import {
  ChildrenKind,
  type ComponentsListComponent,
  type DeclaredPropType,
  DeclaredPropTypes,
  PropTypeKind,
  type UsedPropType,
} from "../util-components-list.ts";
import { declared } from "../util-prop-types.ts";
import { UNDEFINED } from "../util-prop-types-declaration.ts";
import { used } from "../util-used-prop-types.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow definitions of unused propTypes. */
export class NoUnusedPropTypes implements Value {
  constructor(
    readonly ignore: Pinned<Vec<Bytes>>,
    readonly customValidators: Pinned<Vec<Bytes>>,
    readonly skipShapeProps: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-unused-prop-types", Kind.None).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoUnusedPropTypes {
    const options2 = optionsObject(options, 0);
    const key = "ignore";
    const ignore = mappedList<string, Bytes>(objectStrings(options2, key).all(), item => bytesNear(item));
    const key2 = "customValidators";
    const list = pinned(objectStrings(options2, key2));
    return new NoUnusedPropTypes(
      ignore,
      mappedList<string, Bytes>(list.all(), item => bytesNear(item)),
      objectBoolOr(options2, "skipShapeProps", true),
    );
  }

  start(file: File): true | null {
    return Components.mayHaveAny(file) || null;
  }

  finish(cx: Pinned<Cx<NoUnusedPropTypes>>): void {
    const file = cx.base.file;
    const propTypes = declared(this.customValidators.all());
    // An import doesn't count as a declaration.
    let hasDeclaration: boolean = false;
    propTypes.nodes(file, (node, given) => {
      hasDeclaration ||= node.kind !== NodeKind.Stmt;
    });
    if (!hasDeclaration) return;
    // Files without JSX rarely have a component. Running only the detection first costs a quarter of the full pass.
    if (!file.hasExprs([ExprTag.Jsx])) {
      const detection = pinned(Components.new(file));
      detection.finish();
      if (pinned(detection.getList()).length === 0) return;
    }
    const components = pinned(Components.new(file).with(propTypes).with(used(file)));
    components.finish();
    for (const id of components.getList().all()) {
      const component = components.component(id);
      if (!component.ignoreUnusedPropTypesValidation) this.reportUnusedPropTypes(component, cx);
    }
  }

  /** Upstream's `reportUnusedPropTypes`, including `reportUnusedPropType` and `isPropUsed`. */
  reportUnusedPropTypes(component: Pinned<ComponentsListComponent>, cx: Pinned<Cx<NoUnusedPropTypes>>): void {
    const self = this;
    const declaredPropTypes = component.declaredPropTypes;
    if (!(declaredPropTypes !== null && !declaredPropTypes.isEmpty())) return;
    const componentUsedPropTypes = component.usedPropTypes;
    const usedPropTypes: Lasting<UsedPropType[]> = componentUsedPropTypes !== null ? componentUsedPropTypes.all() : [];
    const set = pinned(HashSet.default2<[Bytes, boolean], typeof OfBytesAndBoolean>(OfBytesAndBoolean));
    for (const usedPropType of usedPropTypes) set.insert([usedPropType.name, usedPropType.isNumber]);
    const pending = pinned(new Vec<Pinned<DeclaredPropType>>());
    const entries = declaredPropTypes.entries;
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
    pushAll(
      pending,
      new Pulled<Pinned<DeclaredPropType>>(
        [],
        (function* (): Generator<Pinned<DeclaredPropType>> {
          for (const [, at] of integersAll) {
            if (at >= entries.length) continue;
            const entry = entries.room[at];
            yield entry[1];
          }
          for (const cow of cows) {
            if (DeclaredPropTypes.integer(cowDeref_U8s(cow[0])) !== null) continue;
            yield cow[1];
          }
        })(),
      ),
    );
    while (pending.length > 0) {
      const prop = pending.pop();
      const kind = prop.kind;
      const isShape = kind !== null && (kind === PropTypeKind.Shape || kind === PropTypeKind.Exact);
      if ((isShape && self.skipShapeProps) || (prop.node !== null && isAnnotatedWithNever(prop.node))) continue;
      const cow = prop.fullName;
      const fullName = cow !== null ? cowDeref_U8s(cow) : null;
      // Upstream compares with `===` and `indexOf`, so a number never equals a string. In a shape the full name
      // is a string.
      const propNode = prop.node;
      const isNumber = propNode !== null && hasNonStringKey(propNode);
      const isIgnored2 =
        !(
          isNumber &&
          (prop.fullName === null || prop.name === null
            ? prop.fullName === null && prop.name === null
            : isSame(cowDeref_U8s(prop.fullName), cowDeref_U8s(prop.name)))
        ) &&
        fullName !== null &&
        self.ignore.all().some(x => isSame(fullName, x));
      // If no prop is used at all, a shape isn't used either.
      let isPropUsed = set.all.length !== 0;
      if (isPropUsed) {
        let holds = isShape;
        if (!holds) {
          const cow = prop.name;
          if (cow !== null) {
            const name = cowDeref_U8s(cow);
            let text = isText(name, "__ANY_KEY__");
            if (!text) {
              text = set.has([name, isNumber]);
            }
            holds = text;
          } else {
            holds = false;
          }
        }
        isPropUsed = holds;
      }
      const node = prop.node;
      if (node !== null && !isIgnored2 && !isPropUsed) {
        // `prop.node.key || prop.node`
        const key = node.kind === NodeKind.Expr ? null : getPropertyNameNode(node);
        const report = pinned(cx.report(key ?? nodeSpan(node), UNUSED_PROP_TYPE));
        const fullName = prop.fullName;
        let cow: Cow<Bytes, Pinned<Buf>> | null;
        if (fullName !== null) {
          const fullNameCow: Cow<Bytes, Pinned<Buf>> = fullName.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: fullName.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(fullName.value.bytes())) };
          cow = fullNameCow;
        } else {
          cow = null;
        }
        report.data("name", cow ?? { kind: CowKind.Borrowed, value: UNDEFINED }).drop();
      }
      const children = prop.children;
      switch (children.kind) {
        case ChildrenKind.None:
          break;
        case ChildrenKind.Named: {
          const children2 = children.value;
          const entries = children2.entries;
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
          pushAll(
            pending,
            new Pulled<Pinned<DeclaredPropType>>(
              [],
              (function* (): Generator<Pinned<DeclaredPropType>> {
                for (const [, at] of all) {
                  if (at >= entries.length) continue;
                  const entry = entries.room[at];
                  yield entry[1];
                }
                for (const entriesCow of entriesCows) {
                  if (DeclaredPropTypes.integer(cowDeref_U8s(entriesCow[0])) !== null) continue;
                  yield entriesCow[1];
                }
              })(),
            ),
          );
          break;
        }
        case ChildrenKind.Union: {
          const children2 = children.value;
          const declaredPropTypes = children2.all();
          pushAll(
            pending,
            new Pulled<Pinned<DeclaredPropType>>(
              [],
              (function* (): Generator<Pinned<DeclaredPropType>> {
                for (const declaredPropType of declaredPropTypes) yield declaredPropType;
              })(),
            ),
          );
          break;
        }
      }
    }
  }
}

const UNUSED_PROP_TYPE: Message = Message.new("unusedPropType", "'{{name}}' PropType is defined but prop is never used");

/** `node.typeAnnotation.typeAnnotation.type === "TSNeverKeyword"` */
function isAnnotatedWithNever(node: Node): boolean {
  let annotation: TypeNode | null;
  if (node.kind === NodeKind.Member) {
    annotation = node.value.ty();
  } else if (node.kind === NodeKind.Expr) {
    // An assertion's `typeAnnotation` is its type. Type operators and mapped types have a `typeAnnotation` too.
    const kind = node.value.kind();
    if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies) {
      const kind2 = kind.ty.kind();
      if (kind2.kind === TypeKindTag.Keyof || kind2.kind === TypeKindTag.Readonly || kind2.kind === TypeKindTag.Unique) {
        annotation = kind2.value;
      } else if (kind2.kind === TypeKindTag.Mapped) {
        annotation = kind2.value.ty();
      } else {
        annotation = null;
      }
    } else {
      annotation = null;
    }
  } else {
    annotation = null;
  }
  if (annotation === null) return false;
  const kind = annotation.kind();
  return kind.kind === TypeKindTag.Keyword && kind.value === Keyword.Never;
}

/** True if `getKeyValue` of `node`'s key isn't a string, e.g. `1`, `[1n]`, `[null]` or `[/a/]`. */
function hasNonStringKey(node: Node): boolean {
  if (node.kind !== NodeKind.Prop) return false;
  const property = node.value;
  const key = property.key();
  const keyKind = key !== null ? key.kind : null;
  if (keyKind !== null && (keyKind.kind === KeyKindTag.Number || keyKind.kind === KeyKindTag.ComputedNumber)) return true;
  if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
    const tag = keyKind.value.tag();
    return !(tag === ExprTag.Ident || tag === ExprTag.String);
  }
  return false;
}

/** Pushes `props` onto the `pending` stack in reverse, so the first one is popped first. */
function pushAll(pending: Pinned<Vec<Pinned<DeclaredPropType>>>, props: Pulled<Pinned<DeclaredPropType>>): void {
  const from = pending.length;
  while (!!props.has()) pending.push(props.take());
  if (from <= pending.length) {
    const added = subarray(pending.room, from, pending.length);
    reversePart(added, 0, added.length);
  }
}
