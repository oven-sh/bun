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

import { asm } from "./assembler.ts";
import { Instruction, Label, LocalLabel, LocalLabelReference, Sequence, Skip, SpecialRegister, valueString, type Node } from "./ast.ts";
import { config, target, type BackendName, type Settings } from "./config.ts";

export interface Backend {
  getModifiedList?(sequence: Sequence): readonly Node[];
  recordMetaData?(node: Instruction): void;
  lowerInstruction(node: Instruction): void;
}

const backendModules: Record<BackendName, () => Promise<{ backend: Backend }>> = {
  X86_64: () => import("./x86.ts"),
  ARM64: () => import("./arm64.ts"),
  ARM64E: () => import("./arm64e.ts"),
  RISCV64: () => import("./riscv64.ts"),
  C_LOOP: () => import("./cloop.ts"),
};

let activeBackend: Backend;

export async function selectBackend(name: BackendName, settings: Settings): Promise<void> {
  target.backend = name;
  target.settings = settings;
  activeBackend = (await backendModules[name]()).backend;
}

function recordMetaDataDefault(node: Instruction): void {
  if (config.enableCodeOriginComments) asm.codeOrigin = node.codeOrigin;
  if (config.enableInstrAnnotations) asm.annotation = node.annotation;
  if (config.enableDebugAnnotations) asm.debugAnnotation = node.codeOrigin.debugDirective();
}

export function lower(node: Node): void {
  if (node instanceof Instruction) {
    try {
      (activeBackend.recordMetaData ?? recordMetaDataDefault)(node);
      activeBackend.lowerInstruction(node);
    } catch (error) {
      if (error instanceof Error) error.message += ` (due to ${node.codeOrigin})`;
      throw error;
    }
  } else if (node instanceof LocalLabel) {
    asm.putsLocalLabel(node.labelString());
  } else if (node instanceof Label) {
    if (config.enableDebugAnnotations) asm.debugAnnotation = node.codeOrigin.debugDirective();
    asm.putsLabel(node.name.slice(1), node.global, node.export, node.aligned, node.alignTo?.dump());
  } else if (node instanceof Sequence) {
    (activeBackend.getModifiedList?.(node) ?? node.list).forEach(lower);
  } else if (!(node instanceof Skip)) {
    throw new Error(`Cannot lower '${node.dump()}' at ${node.codeOrigin}`);
  }
}

function emitOperand(operand: Node): string {
  if (operand instanceof SpecialRegister) throw new Error(`Cannot emit an operand that the backend had to move to ${operand.name}`);
  return operand instanceof LocalLabelReference ? operand.asmLabel() : operand.dump();
}

export function lowerDefault(node: Instruction): void {
  switch (node.opcode) {
    case "localAnnotation":
      return asm.putLocalAnnotation();
    case "globalAnnotation":
      return asm.putGlobalAnnotation();
    case "emit":
      return asm.puts(node.operands.map(emitOperand).join(""));
    case "section":
      return asm.putsSection(valueString(node.operands[0]));
    case "tagCodePtr":
    case "tagReturnAddress":
    case "untagReturnAddress":
    case "removeCodePtrTag":
    case "untagArrayPtr":
    case "removeArrayPtrTag":
    case "beginSigningLinkRegister":
    case "endSigningLinkRegister":
      return;
    default:
      throw new Error(`Unhandled opcode ${node.opcode} at ${node.codeOrigin}`);
  }
}
