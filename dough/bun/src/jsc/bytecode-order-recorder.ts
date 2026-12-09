"use on demand";
import { Buf, orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { absent } from "../../rust/system.ts";
import { Vec, pinned, sortPart } from "../../rust/vec.ts";
import { letters } from "dough";
import { split } from "../bun-core/string/immutable.ts";
import { type Named, NamedKind, namedNames, writeNames } from "../bundler/bytecode-order.ts";
import { type BytecodeOrderNames, BytecodeOrderNamesKind, BytecodeOrderTextKind } from "../codegen/generated-bindgen-bun-jsc.ts";
import { type Builtins, type Module, ThrownBuiltinsError } from "../exe-format/builtins.ts";
import type { FunctionIdentities } from "../js-parser/function-identities.ts";

/**
 * `bun:internal-for-testing`: what an order file calls the code of `text` (a `"module"` or `"script"` whose other chunks'
 * paths start with the third argument, a `"builtin"`, or the specifier of an `"internal"` module, undefined if there is
 * none), as `M <name>` and `<start> <kind> <name>` lines, or null for a text that has no names.
 */
export function namesForTesting(text: Bytes, kind: BytecodeOrderTextKind, chunkPaths: Bytes | null): BytecodeOrderNames {
  // One path to a line.
  const iterator = split(chunkPaths ?? NOTHING, letters("\n"));
  const chunkPaths2 = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length === 0) continue;
    chunkPaths2.push(next);
  }
  sortPart(chunkPaths2.room, 0, chunkPaths2.length, (x, y) => orderOfBytes(x, y));
  const chunk = (isEsm: boolean): Named => ({ kind: NamedKind.Chunk, text, isEsm, chunkPaths: chunkPaths2.all() });
  let names: FunctionIdentities | null;
  switch (kind) {
    case BytecodeOrderTextKind.Module:
      names = namedNames(chunk(true));
      break;
    case BytecodeOrderTextKind.Script:
      names = namedNames(chunk(false));
      break;
    case BytecodeOrderTextKind.Builtin:
      names = namedNames({ kind: NamedKind.InternalModule, value: text });
      break;
    default: {
      // `text` is the specifier of one of this executable's internal modules, which are all ASCII.
      let builtins: Pinned<Builtins> | null;
      try {
        absent("bun_jsc::cached_bytecode::__bun_jsc_host_builtins");
      } catch (e) {
        if (!(e instanceof ThrownBuiltinsError)) throw e;
        builtins = null;
      }
      let module: Module | null;
      if (builtins !== null) {
        const f = (builtins: Pinned<Builtins>): Module | null => {
          const x = builtins.find(text);
          if (x === null) return null;
          return builtins.module(x);
        };
        module = f(builtins);
      } else {
        module = null;
      }
      if (module === null) return { kind: BytecodeOrderNamesKind.Unknown };
      names = namedNames({ kind: NamedKind.InternalModule, value: module.source });
      break;
    }
  }
  if (names === null) return { kind: BytecodeOrderNamesKind.Unnamed };
  const lines = pinned(new Buf());
  writeNames(lines, names);
  return { kind: BytecodeOrderNamesKind.Lines, value: lines };
}
