// Made by tools/from-rust/bun.sh.
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { checkedDivUsize } from "../../rust/rare.ts";
import { Changes, Content, EntropyEntropy, EntropyHuffmanTable, FormatEncoding } from "./records.ts";
import { Reuse } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Tuning, ZstdDecoderErrorError } from "./records-3.ts";
import { LITERAL_TABLES_EMPTY, literalTablesCompress, literalTablesCopyFrom } from "./zstd-encoder-entropy-literals.ts";
import {
  CODE_TABLES_EMPTY,
  chosenTripsOldDecoders,
  codeTablesAccept,
  codeTablesChoose,
  codeTablesChosen,
  codeTablesCopyFrom,
  codesChoiceModes,
  writeCount,
} from "./zstd-encoder-entropy-codes.ts";
import { strategyWorthItBelow } from "./zstd-encoder-parameters.ts";
import { writeStream } from "./zstd-model-bun-zstd-encoder-entropy.ts";

export function ENTROPY_ENTROPY_EMPTY(cpu: D): Pinned<EntropyEntropy> {
  return pinned(new EntropyEntropy(LITERAL_TABLES_EMPTY(cpu).moved(), CODE_TABLES_EMPTY(cpu).moved()));
}

export function entropyEntropyCopyFrom(cpu: D, entropyEntropy: Pinned<EntropyEntropy>, other: Pinned<EntropyEntropy>): void {
  literalTablesCopyFrom(cpu, entropyEntropy.literals, other.literals);
  codeTablesCopyFrom(cpu, entropyEntropy.codes, other.codes);
}

export function entropyEntropyAccept(cpu: D, entropyEntropy: Pinned<EntropyEntropy>, changes: Changes): void {
  if (changes.hasNewLiteralTable) {
    const old: Pinned<EntropyHuffmanTable> | null = entropyEntropy.literals.current;
    entropyEntropy.literals.current = entropyEntropy.literals.candidate;
    entropyEntropy.literals.candidate = old;
    entropyEntropy.literals.reuse = Reuse.IfComplete as Reuse;
  }
  const choice = changes.codes;
  if (choice !== null) {
    codeTablesAccept(cpu, entropyEntropy.codes, choice);
    return;
  }
}

/** `None` if it is not worth compressing. */
export function entropyEntropyCompress(
  cpu: D,
  entropyEntropy: Pinned<EntropyEntropy>,
  content: Pinned<Content>,
  tuning: Tuning,
  out: Bytes,
): [usize, Changes] | null {
  const worthItBelow = strategyWorthItBelow(cpu, tuning.strategy, content.bytes.length);
  let result: [usize, Changes] | null | ThrownZstdDecoderErrorError;
  try {
    result = entropyEntropyWriteSections(cpu, entropyEntropy, content, tuning, out);
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownZstdDecoderErrorError && result.error === ZstdDecoderErrorError.DstSizeTooSmall) return null;
  const result2 = result as [usize, Changes] | null | ThrownZstdDecoderErrorError;
  if (result2 instanceof ThrownZstdDecoderErrorError) throw result2;
  return result2 !== null && result2[0] < worthItBelow ? result2 : null;
}

export function entropyEntropyWriteSections(
  cpu: D,
  entropyEntropy: Pinned<EntropyEntropy>,
  given: Pinned<Content>,
  tuning: Tuning,
  out: Bytes,
): [usize, Changes] | null {
  const sequences: Lasting<u32[]> = given.sequences;
  const literals = given.literals;
  const counts: Lasting<u32[]> = given.counts;
  const literalsPerSequence: usize | null = checkedDivUsize(literals.length, Math.trunc(sequences.length / 3));
  const hasFewMatches = literalsPerSequence !== null && literalsPerSequence >= 20;
  const x: [usize, FormatEncoding] = literalTablesCompress(cpu, entropyEntropy.literals, literals, tuning, hasFewMatches, out);
  let written: usize = x[0];
  const encoding = x[1];
  let changes: Changes = new Changes(encoding === FormatEncoding.Compressed, null);
  if (!(written <= out.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const out2: Bytes = out.subarray(written);
  const countLen2 = writeCount(cpu, Math.trunc(sequences.length / 3), out2);
  written += countLen2;
  if (Math.trunc(sequences.length / 3) === 0) return [written, changes];
  const out3: Bytes = countLen2 <= out2.length ? out2.subarray(countLen2) : NOTHING;
  if (!(out3.length > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const out4 = out3.subarray(1);
  const out5 = out4;
  const chosen = codeTablesChoose(cpu, entropyEntropy.codes, sequences, counts, tuning.strategy, out5);
  out3[0] = codesChoiceModes(cpu, chosen.choice);
  if (!(chosen.len <= out5.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const out6: Bytes = out5.subarray(chosen.len);
  const x2: usize | null = writeStream(cpu, codeTablesChosen(cpu, entropyEntropy.codes, chosen.choice), sequences, out6);
  if (x2 === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  if (chosenTripsOldDecoders(cpu, chosen, x2)) return null;
  changes = changes.withCodes(chosen.choice);
  return [written + 1 + chosen.len + x2, changes];
}
