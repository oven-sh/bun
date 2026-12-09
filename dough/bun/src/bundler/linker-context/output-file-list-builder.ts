"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { type Chunk, contentSourcemap } from "../chunk.ts";
import type { LinkerContext } from "../linker-context.ts";
import { ThrownOutputFileListError } from "./records.ts";
import { compileModeIsStandaloneHtml, sourceMapOptionHasExternalFiles } from "../options.ts";
import { OutputFile } from "../output-file.ts";

export class OutputFileList implements Value {
  constructor(
    readonly outputFiles: Inline<Pinned<Vec<Pinned<OutputFile>>>>,
    public indexForChunk: u32,
    public indexForSourcemapsAndBytecode: u32 | null,
    public additionalOutputFilesStart: u32,
    public totalInsertions: u32,
  ) {}

  static init(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): OutputFileList {
    const [length, supplementaryFileCount]: [u32, u32] = OutputFileList.calculateOutputFileListCapacity(c, chunks);
    const outputFiles = pinned(roomy<Pinned<OutputFile>>(length));
    const x = (): Pinned<OutputFile> => {
      return OutputFile.zeroValue();
    };
    outputFiles.resizeWith(length, x);
    return new OutputFileList(
      outputFiles.moved(),
      /* indexForChunk */ 0,
      /* indexForSourcemapsAndBytecode */ supplementaryFileCount === 0 ? null : chunks.length,
      /* additionalOutputFilesStart */ (chunks.length + supplementaryFileCount) >>> 0,
      /* totalInsertions */ 0,
    );
  }

  take(this: Pinned<OutputFileList>): Vec<Pinned<OutputFile>> {
    // A source map, bytecode or module info file is counted before it is made, and one that is not made after all
    // (a chunk JSC cannot generate bytecode for) leaves its slot unclaimed. Slots are handed out in order, so the
    // unclaimed ones are the end of their region: they go, and every file keeps the index it was given except the
    // additional files after them, which nothing refers to by index.
    const claimedEnd = this.indexForSourcemapsAndBytecode;
    if (claimedEnd !== null && claimedEnd < this.additionalOutputFilesStart) {
      const all = this.outputFiles.drain(claimedEnd, this.additionalOutputFilesStart).all();
      this.additionalOutputFilesStart = claimedEnd;
    }
    // TODO: should this return an error
    // Set the length just in case so the list doesn't have undefined memory
    this.outputFiles.truncate(this.totalInsertions);
    return this.outputFiles.taken().moved();
  }

  static calculateOutputFileListCapacity(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): [u32, u32] {
    let sourceMapCount: usize;
    if (sourceMapOptionHasExternalFiles(c.options.sourceMaps)) {
      let count: usize = 0;
      for (const chunk of chunks) if (sourceMapOptionHasExternalFiles(contentSourcemap(chunk.content, c.options.sourceMaps))) count++;
      sourceMapCount = count;
    } else {
      sourceMapCount = 0;
    }
    let bytecodeCount: usize;
    if (c.options.generateBytecodeCache) {
      let count = 0;
      for (const chunk of chunks) {
        if (!c.chunkGetsBytecode(chunk)) continue;
        count++;
      }
      bytecodeCount = count;
    } else {
      bytecodeCount = 0;
    }
    const moduleInfoCount = c.options.generatesModuleInfo() ? bytecodeCount : 0;
    const additionalOutputFilesCount = compileModeIsStandaloneHtml(c.options.compileMode) ? 0 : c.graph.additionalOutputFiles.length;
    return [
      chunks.length + sourceMapCount + bytecodeCount + moduleInfoCount + additionalOutputFilesCount,
      sourceMapCount + bytecodeCount + moduleInfoCount,
    ];
  }

  insertForChunk(this: Pinned<OutputFileList>, outputFile: Pinned<OutputFile>): u32 {
    "use inline";
    const index = this.getIndexForChunk();
    this.outputFiles.room[index] = outputFile;
    this.totalInsertions = (this.totalInsertions + 1) >>> 0;
    return index;
  }

  insertForSourcemapOrBytecode(this: Pinned<OutputFileList>, outputFile: Pinned<OutputFile>): u32 {
    const index = this.indexForSourcemapOrBytecode();
    if (index === null) throw new ThrownOutputFileListError(true);
    this.outputFiles.room[index] = outputFile;
    this.totalInsertions = (this.totalInsertions + 1) >>> 0;
    return index;
  }

  insertAdditionalOutputFiles(this: Pinned<OutputFileList>, additionalOutputFiles: Pinned<Vec<Pinned<OutputFile>>>): void {
    // Ownership move: `OutputFile` is not `Clone`, so drain by value into
    // the target window.
    const len = additionalOutputFiles.length;
    const dest = this.getMutableAdditionalOutputFiles();
    const all = additionalOutputFiles.drainFrom(0);
    for (let i = 0; i < all.length; i++) {
      const of = all[i];
      dest[i] = of;
    }
    this.totalInsertions = (this.totalInsertions + len) >>> 0;
  }

  getMutableAdditionalOutputFiles(this: Pinned<OutputFileList>): Lasting<Pinned<OutputFile>[]> {
    "use inline";
    return subarray(this.outputFiles.room, this.additionalOutputFilesStart, this.outputFiles.length);
  }

  getIndexForChunk(this: Pinned<OutputFileList>): u32 {
    "use inline";
    const result = this.indexForChunk;
    this.indexForChunk = (this.indexForChunk + 1) >>> 0;
    return result;
  }

  indexForSourcemapOrBytecode(this: Pinned<OutputFileList>): u32 | null {
    "use inline";
    const result = this.indexForSourcemapsAndBytecode;
    if (result === null) return null;
    const indexForSourcemapsAndBytecode = this.indexForSourcemapsAndBytecode;
    if (indexForSourcemapsAndBytecode === null) unreachable();
    this.indexForSourcemapsAndBytecode = (indexForSourcemapsAndBytecode + 1) >>> 0;
    return result;
  }
}

export function FromFrom(): string {
  return "NoSourceMapsOrBytecode";
}

export function outputFileListErrorFmt(formatter: Formatter): true | null {
  "use inline";
  formatter.add("NoSourceMapsOrBytecode");
  return true;
}
