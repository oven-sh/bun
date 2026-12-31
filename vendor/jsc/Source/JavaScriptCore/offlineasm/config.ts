// Copyright (C) 2012-2022 Apple Inc. All rights reserved.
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

export const config = {
  preferredCommentStartColumn: 40,
  preferredDebugAnnotationColumns: 18,

  // Turns on dumping of the count of labels:
  //
  //    OFFLINE_ASM_GLOBAL_LABEL(llint_op_enter)  // Global Label 8
  enableLabelCountComments: false,

  // Turns on dumping of source file and line numbers:
  //
  //    "movq -8(%r13), %rcx \n"   // LowLevelInterpreter64.asm:185
  enableCodeOriginComments: true,

  // Turns on dumping of the annotations (`// ...`) of the source asm files:
  //
  //    "movq -8(%r13), %rcx \n"   // t2<CodeBlock> = cfr.CodeBlock
  enableInstrAnnotations: false,

  // Turns on generation of DWARF2 debug annotations for file and line numbers.
  // Allows for source level debugging of the original .asm files in a debugger.
  enableDebugAnnotations: process.env.CMAKE_CXX_COMPILER_ID === "GNU" && process.env.GCC_OFFLINEASM_SOURCE_MAP === "ON",

  emitELFDebugDirectives: false,
};

export const BACKENDS = ["X86_64", "ARM64", "ARM64E", "RISCV64", "C_LOOP"] as const;
export type BackendName = (typeof BACKENDS)[number];
export type Settings = Record<string, boolean>;

/** What is being lowered for. It changes between the configurations of one run. */
export const target: { backend: BackendName; settings: Settings; platform: string | undefined } = {
  backend: "X86_64",
  settings: {},
  platform: undefined,
};
