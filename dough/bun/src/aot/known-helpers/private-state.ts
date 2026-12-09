"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId } from "../../codegen/aot-builtin-table.ts";

const METHODS_OF_COLLECTIONS: Lasting<BuiltinId[]> = [
  BuiltinId.WeakSet,
  BuiltinId.WeakMapPrototypeGet,
  BuiltinId.WeakMapPrototypeHas,
  BuiltinId.WeakMapPrototypeSet,
  BuiltinId.WeakSetPrototypeAdd,
  BuiltinId.WeakSetPrototypeHas,
];

export function replacesMethodOfCollections(replaced: Lasting<u32[]>): boolean {
  const isListed = (id: BuiltinId): boolean => !(searchBy(replaced, x => orderOf(x, id)) instanceof ThrownUsize);
  return METHODS_OF_COLLECTIONS.some(x => isListed(canonicalId(x)) || isListed(x));
}

export class FilePrivateStates implements Value {}
