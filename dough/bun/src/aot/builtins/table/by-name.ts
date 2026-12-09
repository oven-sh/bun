"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { only } from "../../../../rust/vec.ts";
import { addressOfElement, letters } from "dough";
import { BuiltinId, type RuntimeModule } from "../../../codegen/aot-builtin-ids.ts";
import {
  canonicalId,
  findName,
  lookupEntry,
  moduleBySpecifier,
  namespaceOf,
  ownMember,
  rootOf,
} from "../../../codegen/aot-builtin-table.ts";

class Found implements Value {
  unused: u8 = 0;

  constructor(
    readonly testRunner: RuntimeModule | null,
    readonly jest: BuiltinId | null,
    readonly plugin: BuiltinId | null,
    readonly pathResolvers: [BuiltinId | null, BuiltinId | null],
    readonly expect: BuiltinId | null,
  ) {}
}

function found(): Pinned<Found> {
  if (FOUND[0] === null) {
    const turn = beginOnce(addressOfElement(FOUND, 0));
    try {
      if (FOUND[0] === null) {
        FOUND[0] = null;
        const memberOfBun = (name: Bytes): BuiltinId | null => {
          const builtinName = findName(name);
          if (builtinName === null) return null;
          const member = ownMember(BuiltinId.Bun, builtinName);
          if (member === null) return null;
          return canonicalId(member);
        };
        const testRunner = moduleBySpecifier(letters("bun:test"));
        const exportOfRunner = (name: Bytes): BuiltinId | null => {
          if (testRunner === null) return null;
          const builtinName = findName(name);
          if (builtinName === null) return null;
          const export_ = ownMember(namespaceOf(testRunner), builtinName);
          if (export_ === null) return null;
          return canonicalId(export_);
        };
        FOUND[0] = new Found(
          testRunner,
          /* jest */ memberOfBun(letters("jest")),
          /* plugin */ memberOfBun(letters("plugin")),
          /* pathResolvers */ [memberOfBun(letters("resolveSync")), memberOfBun(letters("resolve"))],
          /* expect */ exportOfRunner(letters("expect")),
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  return FOUND[0]!;
}

const FOUND: Lasting<(Pinned<Found> | null)[]> = only<Pinned<Found> | null>(null);

export function testRunner(): RuntimeModule | null {
  "use inline";
  return found().testRunner;
}

export function isTestRunner(module: RuntimeModule): boolean {
  "use inline";
  return found().testRunner === module;
}

export function isOfTestRunner(id: BuiltinId): boolean {
  const module = lookupEntry(rootOf(id)).module;
  return module !== null && isTestRunner(module);
}

export function returnsTestRunner(id: BuiltinId): boolean {
  "use inline";
  return found().jest === canonicalId(id);
}

export function isOfExpect(id: BuiltinId): boolean {
  let holder: BuiltinId | null = id;
  for (;;) {
    if (holder === null) break;
    if (found().expect === canonicalId(holder)) return true;
    holder = lookupEntry(holder).holder;
  }
  return false;
}

/** `Bun.resolveSync` or `Bun.resolve` */
export function isPathResolver(id: BuiltinId): boolean {
  "use inline";
  const parts = found().pathResolvers;
  const canonicalId2 = canonicalId(id);
  return canonicalId2 === parts[0] || canonicalId2 === parts[1];
}

export function isPlugin(id: BuiltinId): boolean {
  "use inline";
  return found().plugin === canonicalId(id);
}
