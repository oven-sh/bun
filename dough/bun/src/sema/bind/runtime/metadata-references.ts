"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { SemaAtom } from "../../atom.ts";
import {
  type DesignKey,
  type DesignValue,
  DesignValueKind,
  type Metadata,
  type MetadataCollector,
  type MetadataGlobal,
  type MetadataReference,
  hasDecorators,
  hasParameterDecorator,
  isDecoratableMember,
  isLegacyDecoratedMember,
  metadataSerialized,
  serializedMetadataGlobals,
} from "../decorator-metadata.ts";
import type { ScopeId } from "../index.ts";
import { type ClassId, type MemberId, MemberKind, fnIdSome, memberIdFrom } from "../../hir.ts";
import type { NodeData } from "../../node.ts";

export class PendingReference implements Value {
  constructor(
    readonly reference: MetadataReference,
    readonly scope: ScopeId,
    readonly name: SemaAtom,
    readonly node: NodeData,
  ) {}
}

class SerializedGlobals implements Value {
  constructor(readonly firstMembers: Inline<Pinned<Vec<[MetadataGlobal, MemberId]>>>) {}

  moved(): SerializedGlobals {
    return new SerializedGlobals(this.firstMembers.moved());
  }

  static default(): SerializedGlobals {
    return new SerializedGlobals(new Vec<[MetadataGlobal, u32]>(72));
  }

  add(this: Pinned<SerializedGlobals>, member: MemberId, metadata: Metadata): void {
    const parts = serializedMetadataGlobals(metadataSerialized(metadata));
    for (const global of [parts[0], parts[1]] as const) {
      if (global === null) continue;
      if (!this.firstMembers.all().some(x => x[0] === global)) this.firstMembers.push([global, member]);
    }
  }

  addList(this: Pinned<SerializedGlobals>, member: MemberId, list: Lasting<Metadata[]>): void {
    "use inline";
    for (const metadata of list) this.add(member, metadata);
  }

  addEntries(this: Pinned<SerializedGlobals>, member: MemberId, entries: Pinned<Vec<[DesignKey, DesignValue]>>): void {
    const all = entries.all();
    for (const [, value] of all) {
      if (value.kind === DesignValueKind.Type) {
        const metadata = value.value;
        this.add(member, metadata);
      } else {
        this.addList(member, value.value.all());
      }
    }
  }
}

export function collectClass(collector: Pinned<MetadataCollector>, class_: ClassId): SerializedGlobals {
  const hir = collector.hir;
  const serialized = pinned(SerializedGlobals.default());
  let hasConstructorImplementation: boolean = false;
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const member = memberIdFrom(i);
    const node = hir.members[member];
    if (node.kind !== MemberKind.Constructor) {
      const entries = pinned(collector.collectMember(member));
      if (isLegacyDecoratedMember(hir, member)) serialized.addEntries(member, entries);
      continue;
    }
    const constructor_ = fnIdSome(node.func);
    if (constructor_ === null) continue;
    const parameters = pinned(collector.collectConstructor(class_, constructor_));
    if (hasConstructorImplementation || !isDecoratableMember(hir, member)) continue;
    hasConstructorImplementation = true;
    if (hasDecorators(hir, hir.classes[class_].modifiers) || hasParameterDecorator(hir, member))
      serialized.addList(member, parameters.all());
  }
  return serialized.moved();
}
