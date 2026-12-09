"use on demand";
"use among threads";
import { bytesOf } from "../../../rust/bytes.ts";
import { Vec, mappedList, pinned, roomy } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { BuiltinKind, Mutability, type Platforms } from "../builtins/table/entries.ts";
import { REPORTED_NODEJS_VERSION } from "../../bun-core/env.ts";
import { package_json_version } from "../../bun-core/global.ts";
import { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import {
  canonicalId,
  existsOn,
  isCallable,
  isSymbolName,
  lookupEntry,
  members,
  textOfName,
  wellKnownSymbol,
} from "../../codegen/aot-builtin-table.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { ConstantKind } from "../../sema/fold.ts";
import { Define, DefinePath, DefineRootKind, type DefineValue, DefineValueKind, RuntimeValueKind } from "../../sema/fold/inputs.ts";

class LockedPathWalk implements Value {
  constructor(
    readonly platform: Platforms,
    readonly atoms: Pinned<Interner>,
    readonly names: Inline<Pinned<Vec<SemaAtom>>>,
    readonly holders: Inline<Pinned<Vec<BuiltinId>>>,
    readonly defines: Inline<Pinned<Vec<Define>>>,
  ) {}

  addLocation(this: Pinned<LockedPathWalk>, location: BuiltinId): void {
    const object = canonicalId(location);
    const entry = lookupEntry(location);
    const kind = runtimeValueKind(object);
    if (kind === null) return;
    if (entry.mutability !== Mutability.AlwaysLocked || isSymbolName(entry.name) || !existsOn(location, this.platform)) return;
    const name = this.atoms.intern(textOfName(entry.name));
    this.names.push(name);
    this.defines.push(
      new Define(
        new DefinePath(
          { kind: DefineRootKind.Global, value: this.names.room[0] },
          allocSliceCopy(subarray(this.names.room, 1, this.names.length)),
        ),
        { kind: DefineValueKind.RuntimeValue, value: kind },
      ),
    );
    if (!this.holders.all().includes(object)) {
      this.holders.push(object);
      for (const member of members(object)) this.addLocation(member);
      if (this.holders.length > 0) this.holders.pop();
    }
    if (this.names.length > 0) this.names.pop();
  }
}

function runtimeValueKind(object: BuiltinId): RuntimeValueKind | null {
  if (isCallable(object)) return RuntimeValueKind.Function;
  const kind = lookupEntry(object).kind;
  if (kind === BuiltinKind.Namespace || kind === BuiltinKind.Prototype) return RuntimeValueKind.Object;
  if (kind === BuiltinKind.Constant) return wellKnownSymbol(object) !== null ? RuntimeValueKind.Symbol : null;
  return null;
}

export function lockedBuiltinDefines(platform: Platforms, atoms: Pinned<Interner>): Vec<Define> {
  const walk = pinned(
    new LockedPathWalk(platform, atoms, /* names */ new Vec<u32>(), /* holders */ new Vec<BuiltinId>(), /* defines */ new Vec<Define>()),
  );
  for (const global of members(BuiltinId.GlobalThis)) walk.addLocation(global);
  walk.addLocation(BuiltinId.GlobalThis);
  return walk.defines.moved();
}

const enum KnownValueKind {
  Object,
  True,
  Text,
}
type KnownValue =
  | { readonly kind: KnownValueKind.Object }
  | { readonly kind: KnownValueKind.True }
  | { readonly kind: KnownValueKind.Text; readonly value: string };

const RUNTIME_IDENTITY: Lasting<[Lasting<string[]>, KnownValue][]> = [
  [["process", "isBun"], { kind: KnownValueKind.True }],
  [["process", "versions"], { kind: KnownValueKind.Object }],
  [["process", "versions", "bun"], { kind: KnownValueKind.Text, value: package_json_version }],
  [["process", "versions", "node"], { kind: KnownValueKind.Text, value: REPORTED_NODEJS_VERSION }],
  [["process", "release"], { kind: KnownValueKind.Object }],
  [["process", "release", "name"], { kind: KnownValueKind.Text, value: "node" }],
];

export function runtimeIdentityDefines(atoms: Pinned<Interner>): Vec<Define> {
  const globalThis = atoms.intern(letters("globalThis"));
  const defines = pinned(roomy<Define>(2 * 6));
  for (const item of RUNTIME_IDENTITY) {
    const [names, known] = item;
    const names2 = mappedList<string, u32>(names, item => atoms.intern(bytesOf(item)));
    let value: DefineValue;
    switch (known.kind) {
      case KnownValueKind.Object:
        value = { kind: DefineValueKind.RuntimeValue, value: RuntimeValueKind.Object };
        break;
      case KnownValueKind.True:
        value = { kind: DefineValueKind.RuntimeConstant, value: { kind: ConstantKind.Boolean, value: true } };
        break;
      case KnownValueKind.Text: {
        const text = known.value;
        value = { kind: DefineValueKind.RuntimeConstant, value: { kind: ConstantKind.String, value: atoms.intern(bytesOf(text)) } };
        break;
      }
    }
    const all: Lasting<[u32, Lasting<u32[]>][]> = [
      [names2.room[0], subarray(names2.room, 1, names2.length)],
      [globalThis, names2.all()],
    ];
    for (const [root, members] of all) {
      defines.push(new Define(new DefinePath({ kind: DefineRootKind.Global, value: root }, allocSliceCopy(members)), value));
    }
  }
  return defines.moved();
}
