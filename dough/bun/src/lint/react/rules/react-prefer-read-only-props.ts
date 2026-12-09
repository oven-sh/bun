"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { sortSliceUnstable } from "../../../collections/index-sort.ts";
import type { Member } from "../../ast/decl.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore2 } from "../../fix.ts";
import { Components } from "../util-components.ts";
import { DeclaredPropTypes } from "../util-components-list.ts";
import { declared } from "../util-prop-types.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { FLAGS_READONLY, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that props are read-only. */
export class PreferReadOnlyProps implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "prefer-read-only-props", Kind.None).withFixable(Fixable.Code).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): PreferReadOnlyProps {
    return new PreferReadOnlyProps();
  }

  start(file: File): true | null {
    return Components.mayHaveAny(file) || null;
  }

  finish(cx: Pinned<Cx<PreferReadOnlyProps>>): void {
    const file = cx.base.file;
    const propTypes = declared([]);
    // Signatures only come from types, so a file without any has nothing to report.
    let hasType: boolean = false;
    propTypes.nodes(file, (node, given) => {
      const holds =
        node.kind === NodeKind.Class || node.kind === NodeKind.Func
          ? true
          : node.kind === NodeKind.Member
            ? node.value.ty() !== null
            : false;
      hasType ||= holds;
    });
    if (!hasType) return;
    const components = pinned(Components.new(file).with(propTypes));
    components.finish();
    for (const id of components.getList().all()) {
      const declaredPropTypes = components.component(id).declaredPropTypes;
      if (declaredPropTypes === null) continue;
      const entries = declaredPropTypes.entries;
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
      for (const [, at] of all) {
        if (at >= entries.length) continue;
        const [name, value] = entries.room[at];
        const propName = cowDeref_U8s(name);
        const node = value.node;
        if (node !== null && node.kind === NodeKind.Member) {
          const signature = node.value;
          if (signature.kind() === MemberKind.Property && !isReadonly(signature)) {
            const gone = pinned(
              cx
                .report(signature, READ_ONLY_PROP)
                .data<Pinned<Buf>>("name", Buf.of(propName))
                .fix(fixer => pinned(fixerInsertBefore2(fixer, signature, "readonly "))),
            );
            gone.drop();
          }
        }
      }
      for (const entriesCow of entriesCows) {
        if (DeclaredPropTypes.integer(cowDeref_U8s(entriesCow[0])) !== null) continue;
        const [name, value] = entriesCow;
        const propName = cowDeref_U8s(name);
        // Methods, getters and setters are `TSMethodSignature`s.
        const node = value.node;
        if (node !== null && node.kind === NodeKind.Member) {
          const signature = node.value;
          if (signature.kind() === MemberKind.Property && !isReadonly(signature)) {
            const gone = pinned(
              cx
                .report(signature, READ_ONLY_PROP)
                .data<Pinned<Buf>>("name", Buf.of(propName))
                .fix(fixer => pinned(fixerInsertBefore2(fixer, signature, "readonly "))),
            );
            gone.drop();
          }
        }
      }
    }
  }
}

const READ_ONLY_PROP: Message = Message.new("readOnlyProp", "Prop '{{name}}' should be read-only.");

/** Upstream's `isReadonly`. Nothing is read-only without a type annotation. */
function isReadonly(signature: Member): boolean {
  return signature.ty() !== null && (signature.flags() & FLAGS_READONLY) !== 0;
}
