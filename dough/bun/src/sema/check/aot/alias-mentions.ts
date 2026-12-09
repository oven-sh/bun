"use on demand";
"use among threads";
import { divCeil } from "../../../../rust/integers.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec } from "../../../../rust/vec.ts";
import { Relaxed, addressOfElement, catchUp, u64, wrapU64 } from "dough";
import type { TypeNodeId } from "../../hir.ts";
import type { FileId } from "../../program.ts";

const NODES_PER_WORD: usize = 32;
const IS_KNOWN: u64 = 1n;
const IS_KNOWN_TO_MENTION: u64 = 3n;

export class AliasMentions implements Value {
  constructor(readonly files: Lasting<(Lasting<u64[]> | null)[]>) {}

  static bitPosition(node: TypeNodeId): BitPosition {
    "use inline";
    return new BitPosition(Math.trunc(node / NODES_PER_WORD), (node % NODES_PER_WORD) * 2);
  }

  get(file: FileId, node: TypeNodeId): boolean | null {
    const bitPosition = AliasMentions.bitPosition(node);
    const { word, shift } = bitPosition;
    if (file >= this.files.length) return null;
    const isSet = this.files[file] !== null;
    catchUp();
    if (!isSet) return null;
    const words = this.files[file]!;
    if (word >= words.length) return null;
    const known: u64 = (words[word] >> u64(shift)) & IS_KNOWN_TO_MENTION;
    return known !== 0n ? known === IS_KNOWN_TO_MENTION : null;
  }

  note(file: FileId, node: TypeNodeId, nodeCount: usize, mentionsAlias: boolean): void {
    if (file >= this.files.length) return;
    if (this.files[file] === null) {
      const turn = beginOnce(addressOfElement(this.files, file));
      try {
        if (this.files[file] === null) {
          this.files[file] = null;
          const end = divCeil(nodeCount, NODES_PER_WORD);
          const all: Pinned<Vec<u64>> = new Vec<u64>();
          all.reserve(end);
          for (let i = 0; i < end; i++) all.push(0n);
          this.files[file] = all.all();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const words = this.files[file]!;
    const bitPosition = AliasMentions.bitPosition(node);
    const { word, shift } = bitPosition;
    const known = mentionsAlias ? IS_KNOWN_TO_MENTION : IS_KNOWN;
    if (word < words.length) {
      const old = Relaxed.or(words, word, wrapU64(known << u64(shift)));
    }
  }
}

class BitPosition implements Value {
  constructor(
    readonly word: usize,
    readonly shift: usize,
  ) {}
}
