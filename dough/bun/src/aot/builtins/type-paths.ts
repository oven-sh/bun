"use on demand";
"use among threads";
import { bytesOf } from "../../../rust/bytes.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, madeTimes, mappedList, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { addressOfElement, latin1, subarray } from "dough";
import { BuiltinKind, type ClassData, type Platforms, type TypeName } from "./table/entries.ts";
import { BUILTIN_CLASS_ALL, BUILTIN_ID_ALL, BuiltinId, type RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import {
  classData,
  existsOn,
  isSymbolName,
  lookupEntry,
  members,
  moduleBySpecifier,
  moduleData,
  textOfName,
} from "../../codegen/aot-builtin-table.ts";
import { sortByU32 } from "../../model/sort-by-number.ts";
import { BuiltinTypePath, BuiltinValuePath, Denotation } from "../../sema/check/aot/builtin-types.ts";

function splitModule(path: Lasting<string[]>): [string | null, Lasting<string[]>] {
  "use inline";
  if (path.length > 0) {
    const first = path[0];
    const rest = subarray(path, 1);
    if (moduleBySpecifier(bytesOf(first)) !== null) return [first, rest];
  }
  return [null, path];
}

function declaredDenotation(data: Pinned<ClassData>, name: TypeName): Denotation {
  "use inline";
  if (data.hasInstanceTest && !name.isView) return Denotation.Exact;
  return Denotation.View;
}

export function builtinTypePaths(): Vec<BuiltinTypePath> {
  const paths = pinned(new Vec<BuiltinTypePath>());
  for (const class_ of BUILTIN_CLASS_ALL) {
    const data = classData(class_);
    const all = data.typeNames;
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const name = all[i];
      const [module, names] = splitModule(name.path);
      paths.push(new BuiltinTypePath(class_, /* typeName */ i, module, names, declaredDenotation(data, name)));
    }
  }
  return paths.moved();
}

class ValueSpan implements Value {
  constructor(readonly id: BuiltinId) {}
}

export class BuiltinValuePaths implements Value {
  constructor(
    readonly names: Inline<Pinned<Vec<string>>>,
    readonly values: Inline<Pinned<Vec<ValueSpan>>>,
  ) {}

  static listOf(platform: Platforms): Lasting<BuiltinValuePath[]> {
    if (LISTS[platform] === null) {
      const turn = beginOnce(addressOfElement(LISTS, platform));
      try {
        if (LISTS[platform] === null) {
          LISTS[platform] = null as Pinned<Vec<BuiltinValuePath>> | null;
          if (PATHS[platform] === null) {
            const turn = beginOnce(addressOfElement(PATHS, platform));
            try {
              if (PATHS[platform] === null) {
                PATHS[platform] = null as Pinned<BuiltinValuePaths> | null;
                PATHS[platform] = BuiltinValuePaths.collect(platform);
              }
            } finally {
              endOnce(turn);
            }
          }
          LISTS[platform] = PATHS[platform]!.paths();
        }
      } finally {
        endOnce(turn);
      }
    }
    return LISTS[platform]!.all();
  }

  static collect(platform: Platforms): Pinned<BuiltinValuePaths> {
    const paths = pinned(new BuiltinValuePaths(new Vec<string>(), new Vec<ValueSpan>()));
    for (const id of BUILTIN_ID_ALL) {
      if (!canHaveCallSignatures(lookupEntry(id).kind) || !existsOn(id, platform)) continue;
      const publishedPath: [string | null, Pinned<Vec<string>>] | null = findPublishedPath(id);
      if (publishedPath === null) continue;
      const reversedNames = publishedPath[1];
      if (reversedNames.length === 0) continue;
      paths.values.push(new ValueSpan(id));
      const all: Lasting<string[]> = reversedNames.all();
      for (let i = all.length - 1; i >= 0; i--) paths.names.push(all[i]);
    }
    paths.addMembersUnderSecondNames(platform);
    sortByU32(paths.values.all(), (value: ValueSpan): u32 => value.id);
    return paths;
  }

  addMembersUnderSecondNames(this: Pinned<BuiltinValuePaths>, platform: Platforms): void {
    for (const secondName of BUILTIN_ID_ALL) {
      const object = lookupEntry(secondName).sameObjectAs;
      if (object === null) continue;
      if (!existsOn(secondName, platform)) continue;
      const publishedPath: [string | null, Pinned<Vec<string>>] | null = findPublishedPath(secondName);
      if (publishedPath === null) continue;
      const reversedNames = publishedPath[1];
      for (const member of members(object)) {
        const entry = lookupEntry(member);
        if (!canHaveCallSignatures(entry.kind) || !existsOn(member, platform) || isSymbolName(entry.name)) continue;
        const bytes = textOfName(entry.name);
        if (!isUtf8(bytes)) continue;
        const name = latin1(bytes);
        this.values.push(new ValueSpan(member));
        const all: Lasting<string[]> = reversedNames.all();
        for (let i = all.length - 1; i >= 0; i--) this.names.push(all[i]);
        this.names.push(name);
      }
    }
  }

  paths(this: Pinned<BuiltinValuePaths>): Vec<BuiltinValuePath> {
    "use inline";
    return mappedList<ValueSpan, BuiltinValuePath>(this.values.all(), item => new BuiltinValuePath()).moved();
  }
}

function canHaveCallSignatures(kind: BuiltinKind): boolean {
  "use inline";
  return !(
    kind === BuiltinKind.Namespace ||
    kind === BuiltinKind.Prototype ||
    kind === BuiltinKind.Constant ||
    kind === BuiltinKind.NativeBinding
  );
}

function findPublishedPath(id: BuiltinId): [string | null, Pinned<Vec<string>>] | null {
  const reversedNames = pinned(new Vec<string>(64));
  let member: BuiltinId = id;
  for (;;) {
    const entry = lookupEntry(member);
    const holder = entry.holder;
    if (holder === null) {
      const entryModule: RuntimeModule | null = entry.module;
      if (entryModule === null) return null;
      const module = moduleData(entryModule).specifier;
      return [module, reversedNames];
    }
    if (isSymbolName(entry.name) || lookupEntry(holder).kind === BuiltinKind.Prototype) return null;
    const bytes = textOfName(entry.name);
    if (!isUtf8(bytes)) return null;
    reversedNames.push(latin1(bytes));
    if ((holder as BuiltinId) === BuiltinId.GlobalThis) return [null, reversedNames];
    member = holder as BuiltinId;
  }
}

const PATHS: Lasting<(Pinned<BuiltinValuePaths> | null)[]> = madeTimes<Pinned<BuiltinValuePaths> | null>(32, () => null);
const LISTS: Lasting<(Pinned<Vec<BuiltinValuePath>> | null)[]> = madeTimes<Pinned<Vec<BuiltinValuePath>> | null>(32, () => null);
