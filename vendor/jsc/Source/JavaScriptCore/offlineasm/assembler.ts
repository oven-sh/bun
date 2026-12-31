// Copyright (C) 2011-2022 Apple Inc. All rights reserved.
// Copyright (C) 2026 Anthropic PBC.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

import type { CodeOrigin } from "./ast.ts";
import { config } from "./config.ts";

const DEFAULT_SECTION = "trampolines";

// The output is 10 MB. As one rope it would be a million cells for each collection to visit.
const CHUNK_LENGTH = 64 * 1024;

const paddings: string[] = [];

function padEnd(text: string, columns: number): string {
  const missing = columns - text.length;
  return missing > 0 ? text + (paddings[missing] ??= " ".repeat(missing)) : text;
}

class Assembler {
  section = DEFAULT_SECTION;
  rewriteInstruction: ((text: string) => string[]) | undefined;

  // What goes in front of and behind the next line.
  debugAnnotation: string | undefined;
  annotation: string | undefined;
  codeOrigin: CodeOrigin | undefined;
  private internalComment: string | undefined;

  private chunks: Buffer[] = [];
  private output = "";
  private lastCodeOrigin: string | undefined;
  private lastDebugAnnotation: string | undefined;
  private numLocalLabels = 0;
  private numGlobalLabels = 0;
  private deferredOSDarwinActions: (() => void)[] = [];
  private deferredNextLabelActions: (() => void)[] = [];
  private count = 0;
  private newlineSpacerState: "none" | "global" | "annotation" = "none";

  private resetAsm(): void {
    this.section = DEFAULT_SECTION;
    this.rewriteInstruction = undefined;
    this.debugAnnotation = undefined;
    this.chunks = [];
    this.lastDebugAnnotation = undefined;
    this.numLocalLabels = 0;
    this.numGlobalLabels = 0;
    this.deferredOSDarwinActions = [];
    this.deferredNextLabelActions = [];
    this.count = 0;
    this.newlineSpacerState = "none";
  }

  /** Returns the text of what `body` emits. */
  inAsm(sourceFilePaths: readonly string[], body: () => void): Buffer[] {
    this.resetAsm();
    this.putLine("");
    this.putStr("OFFLINE_ASM_BEGIN");
    if (config.enableDebugAnnotations) sourceFilePaths.forEach((path, index) => this.putStr(`".file ${index + 1} \\"${path}\\"\\n"`));

    body();

    const comment = this.lastComment();
    if (comment) this.putLine(comment);
    if (this.deferredOSDarwinActions.length) {
      this.putStr("#if OS(DARWIN)");
      this.runDeferredNextLabelActions();
      for (const action of this.deferredOSDarwinActions) action();
      this.putStr("#endif // OS(DARWIN)");
    }
    this.putStr("OFFLINE_ASM_END");
    this.flush();
    return this.chunks;
  }

  deferOSDarwinAction(action: () => void): void {
    this.deferredOSDarwinActions.push(action);
  }

  private runDeferredNextLabelActions(): void {
    for (const action of this.deferredNextLabelActions) action();
    this.deferredNextLabelActions = [];
  }

  newUID(): number {
    return ++this.count;
  }

  private putLine(line: string): void {
    this.output = this.output + line + "\n";
    if (this.output.length > CHUNK_LENGTH) this.flush();
  }

  private flush(): void {
    this.chunks.push(Buffer.from(this.output));
    this.output = "";
  }

  // Concatenates all the various components of the comment to dump, and resets them.
  private lastComment(): string {
    let result = "";
    if (this.annotation) result += " " + this.annotation;
    if (this.internalComment) result += " " + this.internalComment;
    const codeOrigin = this.codeOrigin?.toString();
    if (codeOrigin !== undefined && codeOrigin !== this.lastCodeOrigin) {
      this.lastCodeOrigin = codeOrigin;
      result += " " + codeOrigin;
    }
    this.annotation = undefined;
    this.codeOrigin = undefined;
    this.internalComment = undefined;
    return result && "//" + result;
  }

  private putFormatted(text: string): void {
    const comment = this.lastComment();
    if (comment) text = padEnd(text, config.preferredCommentStartColumn) + " " + comment;
    if (config.enableDebugAnnotations) {
      const annotation = this.debugAnnotation === this.lastDebugAnnotation ? "" : (this.debugAnnotation ?? "");
      text = padEnd(annotation, config.preferredDebugAnnotationColumns) + text;
      this.lastDebugAnnotation = this.debugAnnotation;
      this.debugAnnotation = undefined;
    }
    this.putLine(text);
  }

  // Puts a C Statement in the output stream.
  putc(line: string): void {
    this.putFormatted("    " + line);
  }

  private putAnnotation(prefix: string): void {
    if (this.annotation === undefined) return;
    this.putLine(prefix + this.annotation);
    this.annotation = undefined;
  }

  putLocalAnnotation(): void {
    this.putAnnotation("    // ");
  }

  putGlobalAnnotation(): void {
    this.putsNewlineSpacerIfAppropriate("annotation");
    this.putAnnotation("// ");
  }

  putStr(text: string): void {
    this.putLine(config.enableDebugAnnotations ? " ".repeat(config.preferredDebugAnnotationColumns) + text : text);
  }

  puts(line: string): void {
    if (this.rewriteInstruction === undefined) return this.putFormatted('    "' + line + ' \\n"');
    for (const text of this.rewriteInstruction(line)) this.putFormatted('    "' + text + ' \\n"');
  }

  private putsNewlineSpacerIfAppropriate(state: "global" | "annotation"): void {
    if (this.newlineSpacerState === state) return;
    this.putLine("");
    this.newlineSpacerState = state;
  }

  putsLabel(labelName: string, isGlobal: boolean, isExport: boolean, isAligned: boolean, alignTo: string | undefined): void {
    this.runDeferredNextLabelActions();
    ++this.numGlobalLabels;
    this.putsNewlineSpacerIfAppropriate("global");
    if (config.enableLabelCountComments) this.internalComment = `Global Label ${this.numGlobalLabels}`;
    if (isGlobal) {
      if (isAligned) {
        if (isExport) this.putFormatted(`OFFLINE_ASM_GLOBAL_EXPORT_LABEL(${labelName})`);
        else if (alignTo !== undefined) this.putFormatted(`OFFLINE_ASM_ALIGNED_GLOBAL_LABEL(${labelName}, ${alignTo})`);
        else this.putFormatted(`OFFLINE_ASM_GLOBAL_LABEL(${labelName})`);
      } else if (isExport) this.putFormatted(`OFFLINE_ASM_UNALIGNED_GLOBAL_EXPORT_LABEL(${labelName})`);
      else this.putFormatted(`OFFLINE_ASM_UNALIGNED_GLOBAL_LABEL(${labelName})`);
    } else if (labelName.startsWith("llint_op_")) {
      this.putFormatted(`OFFLINE_ASM_OPCODE_LABEL(${labelName.slice("llint_".length)})`);
    } else {
      if (alignTo !== undefined) this.putFormatted(`OFFLINE_ASM_ALIGN_TRAP(${alignTo})`);
      this.putFormatted(`OFFLINE_ASM_GLUE_LABEL(${labelName})`);
    }
    if (config.emitELFDebugDirectives) {
      this.deferredNextLabelActions.push(() => {
        this.putStr(`    ".size ${labelName} , . - ${labelName} \\n"`);
        this.putStr(`    ".type ${labelName} , function \\n"`);
      });
    }
    this.newlineSpacerState = "none"; // After a global label, we can use another spacer.
  }

  putsSection(name: string): void {
    this.runDeferredNextLabelActions();
    this.section = name;
    this.putStr(`OFFLINE_ASM_SECTION(${name})`);
  }

  putsLocalLabel(labelName: string): void {
    ++this.numLocalLabels;
    this.putLine("");
    if (config.enableLabelCountComments) this.internalComment = `Local Label ${this.numLocalLabels}`;
    this.putFormatted(`  OFFLINE_ASM_LOCAL_LABEL(${labelName})`);
  }
}

export const asm = new Assembler();
