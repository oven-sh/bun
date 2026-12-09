"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { Vec } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch, letters, u64 } from "dough";
import { immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import type { Fixes } from "./lint.ts";
import { LintResult } from "../linter/index.ts";
import type { LintMessage } from "../linter/message.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";

export class Text implements Value {
  constructor(
    /** ESLint's `filename`. */
    readonly path: Bytes,
    /** How many leading bytes of `path` are the path of the file on disk. */
    readonly physicalPathLen: usize,
    readonly text: Bytes,
    readonly fixes: Fixes,
  ) {}
}

export function thrown(message: Pinned<Buf>): LintResult {
  "use inline";
  return new LintResult(
    /* messages */ new Vec<Pinned<LintMessage>>(),
    /* suppressed */ new Vec<Pinned<LintMessage>>(),
    /* skippedRules */ new Vec<Bytes>(),
    /* handedBack */ null,
    /* needsAnotherLinter */ false,
    /* thrown */ message,
    /* lineStarts */ null,
    /* runKeys */ new Vec<[u64, Wide]>(),
    /* toleratedErrors */ 0,
  );
}

/**
 * The result for a text that only the `eslint` package can lint, when it isn't installed. The caller adds the text to
 * [`Context.needsEslint`]: `Context.verifyProcessedText` for a file, `Context.verifyBlock` for a part of
 * one.
 */
export function needsEslint(): LintResult {
  "use inline";
  return new LintResult(
    /* messages */ new Vec<Pinned<LintMessage>>(),
    /* suppressed */ new Vec<Pinned<LintMessage>>(),
    /* skippedRules */ new Vec<Bytes>(),
    /* handedBack */ null,
    /* needsAnotherLinter */ true,
    /* thrown */ null,
    /* lineStarts */ null,
    /* runKeys */ new Vec<[u64, Wide]>(),
    /* toleratedErrors */ 0,
  );
}

/** ESLint's error for a `processor` that doesn't exist. */
export function noSuchProcessor(config: Pinned<ResolvedConfig>): Buf {
  const processorId = config.processor ?? NOTHING;
  const at = immutableLastIndexOfChar(processorId, ch("/"));
  let plugin: Bytes;
  let name: Bytes;
  if (at !== null) {
    plugin = cut(processorId, 0, at);
    name = cut(processorId, at + 1);
  } else {
    plugin = NOTHING;
    name = processorId;
  }
  return concat(letters('Key "processor": Could not find "'), name, letters('" in plugin "'), plugin, letters('".'));
}
