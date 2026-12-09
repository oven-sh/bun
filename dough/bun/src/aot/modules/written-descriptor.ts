"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { type Aim, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { KNOWN_get, KNOWN_set, KNOWN_value, configurable, enumerable, writable } from "../../sema/atom.ts";
import { ConstantKind, type Decisions, FoldedValueKind } from "../../sema/fold.ts";
import { type ExprId, ExprKindTag, PropKeyKind, PropKind, propIdFrom } from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import type { FileInInArena } from "../../sema/node.ts";

export class WrittenDescriptor implements Value {
  constructor(
    readonly part: DescribedPart,
    public isEnumerable: boolean | null,
    readonly isConfigurable: boolean | null,
  ) {}

  static read(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>, descriptor: ExprId): Pinned<WrittenDescriptor> | null {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, descriptor)].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    const flag = (value2: ExprId): boolean | null => {
      const constant = decisions.constant(hir, fileInSkipTypeAssertions(hir, value2));
      switch (constant.kind) {
        case FoldedValueKind.Constant: {
          const constant2 = constant.value;
          switch (constant2.kind) {
            case ConstantKind.Boolean:
              return constant2.value;
            case ConstantKind.Undefined:
            case ConstantKind.Null:
              return false;
            case ConstantKind.Number:
            case ConstantKind.String:
            case ConstantKind.BigInt:
              return null;
          }
          unreachable();
        }
        case FoldedValueKind.ConstantOutsideDeadZone:
        case FoldedValueKind.Unknown:
          return null;
      }
      unreachable();
    };
    const ref: Gc<Ref<u32 | null>> = new Ref<u32 | null>(null);
    const getter: Gc<Ref<u32 | null>> = new Ref<u32 | null>(null);
    const setter: Gc<Ref<u32 | null>> = new Ref<u32 | null>(null);
    let isWritable: boolean | null = null;
    let isEnumerable: boolean | null = null;
    let isConfigurable: boolean | null = null;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = hir.props[propIdFrom(i)];
      const key = property.key;
      if (key.kind !== PropKeyKind.Name) return null;
      const name = key.value;
      switch (property.kind) {
        case PropKind.Init:
        case PropKind.Shorthand:
        case PropKind.Method:
          break;
        default:
          return null;
      }
      let part: Aim<ExprId | null>;
      if (name === KNOWN_value) {
        part = new ToRef<u32 | null>(ref);
      } else if (name === KNOWN_get) {
        part = new ToRef<u32 | null>(getter);
      } else if (name === KNOWN_set) {
        part = new ToRef<u32 | null>(setter);
      } else {
        if (name === writable) {
          const flag2 = flag(property.value);
          if (flag2 === null) return null;
          isWritable = flag2;
          continue;
        }
        if (name === enumerable) {
          const flag2 = flag(property.value);
          if (flag2 === null) return null;
          isEnumerable = flag2;
          continue;
        }
        if (name === configurable) {
          const flag2 = flag(property.value);
          if (flag2 === null) return null;
          isConfigurable = flag2;
          continue;
        }
        return null;
      }
      const old = aimed<u32 | null>(part);
      aim<u32 | null>(part, property.value);
      if (old !== null) return null;
    }
    const isData = ref.value !== null || isWritable !== null;
    const isAccessor = getter.value !== null || setter.value !== null;
    if (isAccessor && isData) return null;
    const part: DescribedPart =
      isAccessor && !isData
        ? { kind: DescribedPartKind.Accessor, getter: getter.value, setter: setter.value }
        : { kind: DescribedPartKind.Data, value: ref.value, isWritable };
    return new WrittenDescriptor(part, isEnumerable, isConfigurable);
  }
}

export const enum DescribedPartKind {
  Data,
  Accessor,
}
export type DescribedPart =
  | { readonly kind: DescribedPartKind.Data; readonly value: ExprId | null; readonly isWritable: boolean | null }
  | { readonly kind: DescribedPartKind.Accessor; readonly getter: ExprId | null; readonly setter: ExprId | null };
