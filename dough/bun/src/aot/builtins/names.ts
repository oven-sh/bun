"use on demand";
"use among threads";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, chunkByList, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, catchUp } from "dough";
import { ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF, isNameOfLanguageMemberWithCode } from "./runtime-uses.ts";
import { BuiltinKind } from "./table/entries.ts";
import { INTRINSICS, IntrinsicKind, IntrinsicPosition, intrinsicOf } from "./table/syntax.ts";
import { BUILTIN_NAME_COUNT, type BuiltinName } from "../../codegen/aot-builtin-ids.ts";
import {
  ENTRIES_THAT_HAND_OUT_THE_GLOBAL_OBJECT,
  NAMES_OF_METHODS_CALLING_STARTUP_LOADS,
  isSymbolName,
  lookupEntry,
  textOfName,
} from "../../codegen/aot-builtin-table.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Interner, OfU32, type SemaAtom } from "../../sema/atom.ts";

const PRIVATE_PREFIX: Bytes = bytesOf("$");

const SYMBOL_KEY_PREFIX: Bytes = bytesOf("$$");

export class BuiltinNames implements Value {
  readonly namesOfLanguageMembersAt: Inline<Lasting<(Lasting<(u32 | null)[]> | null)[]>, 1>;

  get namesOfLanguageMembers(): Lasting<(BuiltinName | null)[]> | null {
    return this.namesOfLanguageMembersAt[0];
  }

  set namesOfLanguageMembers(x: Lasting<(BuiltinName | null)[]> | null) {
    this.namesOfLanguageMembersAt[0] = x;
  }

  constructor(
    readonly byAtom: Inline<Pinned<HashMap<SemaAtom, BuiltinName, typeof OfU32>>>,
    readonly byPrivateAtom: Inline<Pinned<HashMap<SemaAtom, BuiltinName, typeof OfU32>>>,
    readonly bySymbolKeyAtom: Inline<Pinned<HashMap<SemaAtom, BuiltinName, typeof OfU32>>>,
    readonly textsOfSymbolsThatHostLooksFor: Lasting<SemaAtom[]>,
    namesOfLanguageMembers: Lasting<(BuiltinName | null)[]> | null,
    readonly namesLeadingToHookOfInstanceof: Lasting<SemaAtom[]>,
    readonly namesOfMethodsThatHandOutGlobalObject: Lasting<SemaAtom[]>,
    readonly atoms: Lasting<(SemaAtom | null)[]>,
  ) {
    this.namesOfLanguageMembersAt = [namesOfLanguageMembers];
  }

  static new(atoms: Pinned<Interner>): Pinned<BuiltinNames> {
    const all: Pinned<Vec<SemaAtom | null>> = new Vec<u32 | null>();
    all.reserve(BUILTIN_NAME_COUNT);
    for (let i = 0; i < BUILTIN_NAME_COUNT; i++) all.push(internTextName(atoms, i));
    const nameAtoms = all.all();
    const count = Math.min(BUILTIN_NAME_COUNT, nameAtoms.length);
    const map = pinned(HashMap.default2<SemaAtom, BuiltinName, typeof OfU32>(OfU32));
    for (let i = 0; i < count; i++) {
      const f = ([name, atom]: [BuiltinName, SemaAtom | null]): [SemaAtom, BuiltinName] | null => {
        if (atom === null) return null;
        return [atom, name];
      };
      const atom = f([i, nameAtoms[i]]);
      if (atom === null) continue;
      const [k, v] = atom;
      map.insert(k, v);
    }
    const chunk = chunkByList(INTRINSICS, (left, right) => left[0] === right[0]);
    const map2 = pinned(HashMap.default2<SemaAtom, BuiltinName, typeof OfU32>(OfU32));
    for (const item of chunk) {
      const name = item[0][0];
      const k = internWithPrefix(atoms, PRIVATE_PREFIX, name);
      map2.insert(k, name);
    }
    const intrinsicPositions = chunkByList(INTRINSICS, (left, right) => left[0] === right[0]);
    const map3 = pinned(HashMap.default2<SemaAtom, BuiltinName, typeof OfU32>(OfU32));
    for (const intrinsicPosition of intrinsicPositions) {
      const name = intrinsicPosition[0][0];
      if (!isSymbolKey(name)) continue;
      const k = internWithPrefix(atoms, SYMBOL_KEY_PREFIX, name);
      map3.insert(k, name);
    }
    const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
    for (const item of ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF) {
      const nameAtom = nameAtoms[lookupEntry(item).name];
      if (nameAtom === null) continue;
      vec.push(nameAtom);
    }
    const namesLeadingToHookOfInstanceof = vec.all();
    const vec2: Pinned<Vec<SemaAtom>> = new Vec<u32>();
    for (const item of ENTRIES_THAT_HAND_OUT_THE_GLOBAL_OBJECT) {
      const holder = lookupEntry(item).holder;
      if (!(holder !== null && lookupEntry(holder).kind === BuiltinKind.Prototype)) continue;
      const nameAtom = nameAtoms[lookupEntry(item).name];
      if (nameAtom === null) continue;
      vec2.push(nameAtom);
    }
    const namesOfMethodsThatHandOutGlobalObject = vec2.all();
    const vec3: Pinned<Vec<SemaAtom>> = new Vec<u32>();
    vec3.reserve(NAMES_OF_METHODS_CALLING_STARTUP_LOADS.length);
    for (const item of NAMES_OF_METHODS_CALLING_STARTUP_LOADS) vec3.push(atoms.intern(textOfName(item)));
    const textsOfSymbolsThatHostLooksFor = vec3.all();
    return new BuiltinNames(
      /* byAtom */ map.moved(),
      /* byPrivateAtom */ map2.moved(),
      /* bySymbolKeyAtom */ map3.moved(),
      textsOfSymbolsThatHostLooksFor,
      /* namesOfLanguageMembers */ null,
      namesLeadingToHookOfInstanceof,
      namesOfMethodsThatHandOutGlobalObject,
      nameAtoms,
    );
  }

  get(this: Pinned<BuiltinNames>, atom: SemaAtom): BuiltinName | null {
    return this.byAtom.get(atom);
  }

  getPrivate(this: Pinned<BuiltinNames>, atom: SemaAtom): BuiltinName | null {
    return this.byPrivateAtom.get(atom);
  }

  getSymbolKey(this: Pinned<BuiltinNames>, atom: SemaAtom): BuiltinName | null {
    return this.bySymbolKeyAtom.get(atom);
  }

  leadsToHookOfInstanceof(this: Pinned<BuiltinNames>, atom: SemaAtom): boolean {
    return this.namesLeadingToHookOfInstanceof.includes(atom);
  }

  findNameOfLanguageMember(this: Pinned<BuiltinNames>, atom: SemaAtom): BuiltinName | null {
    if (this.namesOfLanguageMembersAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.namesOfLanguageMembersAt, 0));
      try {
        if (this.namesOfLanguageMembersAt[0] === null) {
          this.namesOfLanguageMembersAt[0] = null;
          const all = this.atoms;
          const count = Math.min(BUILTIN_NAME_COUNT, all.length);
          const ofLanguage = pinned(new Vec<[u32, u32]>());
          for (let name = 0; name < count; name++) {
            const item = all[name];
            if (!isNameOfLanguageMemberWithCode(name)) continue;
            const f = ([name, atom]: [BuiltinName, SemaAtom | null]): [SemaAtom, BuiltinName] | null => {
              if (atom === null) return null;
              return [atom, name];
            };
            const atom = f([name, item]);
            if (atom === null) continue;
            ofLanguage.push(atom);
          }
          const ofLanguageAll = ofLanguage.all();
          let best: usize | null = null;
          let top: usize | null = null;
          for (const [item] of ofLanguageAll) {
            if (top === null || orderOf(item, top) >= 0) {
              best = item;
              top = item;
            }
          }
          const names = pinned(vecOf(filled<u32 | null>(best !== null ? best + 1 : 0, null)));
          const all2 = ofLanguage.all();
          for (const [atom, name] of all2) names.room[atom] = name;
          this.namesOfLanguageMembersAt[0] = names.all();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const names = this.namesOfLanguageMembersAt[0]!;
    if (atom >= names.length) return null;
    return names[atom];
  }

  isTextOfSymbolThatHostLooksFor(this: Pinned<BuiltinNames>, text: SemaAtom): boolean {
    return this.textsOfSymbolsThatHostLooksFor.includes(text);
  }

  isNameOfMethodThatHandsOutGlobalObject(this: Pinned<BuiltinNames>, text: SemaAtom): boolean {
    return this.namesOfMethodsThatHandOutGlobalObject.includes(text);
  }

  atomOf(this: Pinned<BuiltinNames>, name: BuiltinName): SemaAtom | null {
    "use inline";
    if (name >= this.atoms.length) return null;
    return this.atoms[name];
  }
}

function isSymbolKey(name: BuiltinName): boolean {
  "use inline";
  const intrinsic = intrinsicOf(name, IntrinsicPosition.Member);
  if (intrinsic !== null && intrinsic.kind === IntrinsicKind.SymbolKey) return true;
  return false;
}

function internTextName(atoms: Pinned<Interner>, name: BuiltinName): SemaAtom | null {
  return !isSymbolName(name) ? atoms.intern(textOfName(name)) : null;
}

function internWithPrefix(atoms: Pinned<Interner>, prefix: Bytes, name: BuiltinName): SemaAtom {
  return atoms.intern(concat(prefix, textOfName(name)).bytes());
}
