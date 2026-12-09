"use on demand";
import { Buf, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiLower, isAsciiUpper } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import type { Source } from "../ast/index.ts";
import { immutableLastIndexOfChar, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { optionBoxMimallocArenaDefault } from "../common/answers.ts";
import type { Writer } from "../js-printer/index.ts";
import { type ResolvedSourceTag, resolvedSourceTagFeature, resolvedSourceTagTryFromName } from "./index.ts";
import { isBunTest } from "./virtual-machine.ts";
import { isRemoved } from "../model/removable-features/state.ts";
import { isAbsolute } from "../paths/index.ts";
import { jsCellDefault } from "../ptr/index.ts";
import { exposeInternalsEnabled } from "../resolve-builtins/hardcoded-module.ts";
import { Feature } from "../trim/removable-features/index.ts";

export class ModuleLoader implements Value {
  constructor(
    public transpileSourceCodeArena: true | null,
    /** Taken while a module is printed, and put back so that the next one reuses its buffer. */
    public sourceCodePrinter: Pinned<Writer> | null,
    public evalSource: Pinned<Source> | null,
    /** User's `-e` bytes under `--interactive` (see `Eval.interactiveScript`). */
    public interactiveEvalScript: Bytes | null,
  ) {}

  moved(): ModuleLoader {
    return new ModuleLoader(this.transpileSourceCodeArena, this.sourceCodePrinter, this.evalSource, this.interactiveEvalScript);
  }

  become(this: Pinned<ModuleLoader>, other: ModuleLoader): void {
    this.transpileSourceCodeArena = other.transpileSourceCodeArena;
    this.sourceCodePrinter = other.sourceCodePrinter;
    this.evalSource = other.evalSource;
    this.interactiveEvalScript = other.interactiveEvalScript;
  }

  static default(): Pinned<ModuleLoader> {
    "use inline";
    return new ModuleLoader(
      /* transpileSourceCodeArena */ jsCellDefault<true | null>(optionBoxMimallocArenaDefault),
      /* sourceCodePrinter */ null,
      /* evalSource */ null,
      /* interactiveEvalScript */ null,
    );
  }
}

/** Dumps the module source to a file in /tmp/bun-debug-src/{filepath} */
export const enum FetchFlags {
  Transpile,
  PrintSource,
}

export function fetchFlagsDisableTranspiling(self: FetchFlags): boolean {
  return self !== FetchFlags.Transpile;
}

/** Under `bun test`, "vitest" and "@jest/globals" resolve to builtin modules. */
export function aliasCfg(): boolean {
  return isBunTest[0];
}

/** Node's `--expose-internals`. */
export function exposedInternalTag(spec: Bytes): [Pinned<Buf>, ResolvedSourceTag] | null {
  const rest = stripPrefix(spec, "internal/");
  if (rest === null) return null;
  if (!exposeInternalsEnabled()) return null;
  const name = pinned(new Buf(9 + rest.length));
  name.addText("internal:");
  name.add(rest);
  const tag = resolvedSourceTagTryFromName(name.bytes());
  if (tag === null) return null;
  if (resolvedSourceTagFeature(tag) === Feature.InternalForTesting && isRemoved(Feature.InternalForTesting)) return null;
  return [name, tag];
}

function namespaceAndPath(specifier: Bytes): [Bytes, Bytes] {
  const namespace = extractNamespace(specifier);
  if (namespace.length === 0) return [namespace, specifier];
  return [namespace, specifier.subarray(namespace.length + 1)];
}

export function onLoadNamespaceAndPath(key: Bytes): [Bytes, Bytes] | null {
  "use inline";
  return hasExtensionOrNamespace(key) ? namespaceAndPath(key) : null;
}

/**
 * The `namespace:` prefix of `specifier`, or `b""` if it has none
 * (Windows drive-letter prefixes are not namespaces).
 */
function extractNamespace(specifier: Bytes): Bytes {
  "use inline";
  const colon = indexOfCharUsize(specifier, ch(":"));
  if (colon === null) return NOTHING;
  return specifier.subarray(0, colon);
}

function hasExtensionOrNamespace(specifier: Bytes): boolean {
  const lastDot = immutableLastIndexOfChar(specifier, ch("."));
  if (lastDot !== null) {
    const ext = specifier.subarray(lastDot + 1);
    // '.' followed by either a letter or a non-ascii character
    // maybe there are non-ascii file extensions?
    // we mostly want to cheaply rule out "../" and ".." and "./"
    if (ext.length !== 0 && (isAsciiLower(ext[0]) || isAsciiUpper(ext[0]) || ext[0] > 127)) return true;
  }
  return !isAbsolute(specifier) && indexOfCharUsize(specifier, ch(":")) !== null;
}
