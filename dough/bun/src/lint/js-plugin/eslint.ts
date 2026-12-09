"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { Vec, only, pinned } from "../../../rust/vec.ts";
import { Relaxed, ch } from "dough";
import { ThrownVecU8 } from "../../common/records.ts";
import { type LintMessage, writeJson } from "../linter/message.ts";
import { type Json, JsonKind } from "../../sema/json.ts";

/**
 * `flags`, the `Configuration`'s id, the path's length, the length of the path's prefix
 * that is the file's path on disk, the path, the text.
 */
export const LINT: u32 = 20;

/** JSON: `[id, run, configuration]`. */
export const CONFIGURE: u32 = 21;

/** First bytes of a call's result, numbered after those in `processor.rs`. */
export const NEEDS_CONFIGURATION: u8 = ch("4");

export const NOT_INSTALLED: u8 = ch("5");
export const PLUGIN_PROTOCOL_ERROR: Bytes = bytesOf("Internal error while running JavaScript plugins. This is a bug in Bun.");
const NEXT_ID: Lasting<u32[]> = only<u32>(0);

/** A file's config. */
export class Configuration implements Value {
  constructor(
    public id: u32,
    /**
     * `{ object, parser, plugins }`, as `builtConfiguration` in `worker/eslint.js` reads it. `null` for
     * `Configuration.whole`.
     */
    readonly json: Bytes,
  ) {}

  static new(built: Json): Configuration {
    "use inline";
    const json = pinned(new Buf());
    writeJson(json, built);
    return new Configuration(Relaxed.add(NEXT_ID, 0, 1), json.bytes());
  }

  /** Uses whatever the config file has for a file. A realm runs the whole config file. */
  static whole(): Configuration {
    "use inline";
    return Configuration.new({ kind: JsonKind.Null });
  }
}

/** Text to lint. */
export class Text implements Value {
  constructor(
    /** ESLint's `filename`. */
    readonly path: Bytes,
    /**
     * The length of the prefix of `path` that is ESLint's `physicalFilename`. That's all of it, unless this is a block
     * extracted by a processor.
     */
    readonly physicalPathLen: usize,
    readonly text: Bytes,
    /** ESLint's `disableFixes`. */
    readonly withoutFixes: boolean,
  ) {}
}

/** The result of ESLint's `Linter` for a text. */
export class Linted implements Value {
  constructor(
    readonly messages: Pinned<Vec<Pinned<LintMessage>>>,
    readonly suppressed: Pinned<Vec<Pinned<LintMessage>>>,
    /** JSON: ESLint's `usedDeprecatedRules`. */
    readonly deprecated: Pinned<Buf>,
  ) {}
}

/** Why ESLint's `Linter` returned no result. */
export const enum EslintFailureKind {
  /** The project has no `eslint`. */
  NotInstalled,
  Thrown,
}
export type EslintFailure =
  { readonly kind: EslintFailureKind.NotInstalled } | { readonly kind: EslintFailureKind.Thrown; readonly value: Pinned<Buf> };

export function eslintFailureFrom(message: Pinned<Buf>): EslintFailure {
  return { kind: EslintFailureKind.Thrown, value: message };
}

export class ThrownEslintFailure {
  constructor(readonly error: EslintFailure) {}
}

export function viaVecU8<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    throw new ThrownEslintFailure(eslintFailureFrom(e.error));
  }
}
