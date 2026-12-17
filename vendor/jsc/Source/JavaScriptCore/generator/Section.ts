// Copyright (C) 2018 Apple Inc. All rights reserved.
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

import { Opcode, type OpcodeConfig } from "./Opcode.ts";

export interface SectionConfig {
  emit_in_h_file?: boolean;
  emit_in_structs_file?: boolean;
  emit_in_asm_file?: boolean;
  emit_opcode_id_string_values_in_h_file?: boolean;
  macro_name_component?: string;
  asm_prefix?: string;
  op_prefix?: string;
  preserve_order?: boolean;
}

type Fail = (message: string) => never;

function isSIMD(opcode: Opcode): boolean {
  return opcode.name.toLowerCase().includes("simd");
}

export class Section {
  readonly name: string;
  readonly config: SectionConfig;
  readonly opcodes: Opcode[] = [];

  constructor(name: string, config: SectionConfig) {
    this.name = name;
    this.config = config;
  }

  addOpcode(name: string, config: OpcodeConfig): void {
    this.opcodes.push(new Opcode(this.config, name, config));
  }

  end(fail: Fail): void {
    const { name, config, opcodes } = this;
    if ((config.emit_in_h_file || config.emit_in_structs_file) && !config.macro_name_component)
      fail(`section '${name}' has no macro_name_component`);
    if (config.emit_in_h_file && !opcodes.length) fail(`section '${name}' has no opcodes`);
    if (config.emit_in_structs_file && opcodes.every(opcode => opcode.metadata || opcode.checkpoints))
      fail(`section '${name}' needs an opcode that has neither metadata nor checkpoints`);

    if (config.preserve_order) this.validate(fail);
    else this.sort(fail);
    for (const opcode of opcodes) opcode.createID();
  }

  sort(fail: Fail): void {
    for (const opcode of this.opcodes) {
      if (opcode.checkpoints && !opcode.metadata) fail(`Bytecodes with checkpoints should have metadata: ${opcode.name}`);
    }
    // Section.rb's comparator is not a consistent order. This is the order that glibc's merge sort makes of it.
    // SIMD opcodes should always use higher bytecode ids since they are more rare.
    const rank = (opcode: Opcode) => (opcode.checkpoints ? 0 : isSIMD(opcode) ? 3 : opcode.metadata ? 1 : 2);
    this.opcodes.sort((a, b) => rank(a) - rank(b));
  }

  // The order has to be [opcodes_with_checkpoint] ++ [opcodes_with_metadata] ++ [non_simd_opcodes] ++ [simd_opcodes].
  validate(fail: Fail): void {
    const found = (what: string) => fail(`invalid order of bytecodes in section '${this.name}': found ${what}`);
    let firstNonCheckpoint: Opcode | undefined;
    let firstNonMetadata: Opcode | undefined;
    let lastSIMD: Opcode | undefined;
    for (const opcode of this.opcodes) {
      if (!opcode.checkpoints) firstNonCheckpoint ??= opcode;
      else if (firstNonCheckpoint)
        found(`opcode '${opcode.name}' with checkpoints after '${firstNonCheckpoint.name}', which doesn't contain checkpoints`);

      if (!opcode.metadata) firstNonMetadata ??= opcode;
      else if (firstNonMetadata)
        found(`opcode '${opcode.name}' with metadata after '${firstNonMetadata.name}', which doesn't contain metadata`);

      if (isSIMD(opcode)) lastSIMD = opcode;
      else if (lastSIMD) found(`non-simd opcode '${opcode.name}' after '${lastSIMD.name}'`);
    }
  }

  headerHelpers(numOpcodes: number): string {
    const { config, opcodes } = this;
    const component = config.macro_name_component!;
    let out = "";
    if (config.emit_in_h_file) {
      out += `#define FOR_EACH_${component}_ID(macro) \\\n`;
      for (const opcode of opcodes) out += `    macro(${opcode.name}, ${opcode.length}) \\\n`;
      out += "\n";

      out += `#define NUMBER_OF_${component}_IDS ${opcodes.length}\n`;
      out += `#define MAX_LENGTH_OF_${component}_IDS ${Math.max(...opcodes.map(opcode => opcode.length))}\n`;
    }

    if (config.emit_in_structs_file) {
      const numWithCheckpoints = opcodes.findIndex(opcode => !opcode.checkpoints);
      out += `static constexpr unsigned ${component.toLowerCase()}CheckpointCountTable[] = {\n`;
      for (const opcode of opcodes.slice(0, numWithCheckpoints)) out += `    ${opcode.checkpoints!.length},\n`;
      out += "};\n\n";
      out += `#define NUMBER_OF_${component}_WITH_CHECKPOINTS ${numWithCheckpoints}\n\n`;

      const numWithMetadata = opcodes.findIndex(opcode => !opcode.metadata);
      const withMetadata = opcodes.slice(0, numWithMetadata);
      out += `#define FOR_EACH_${component}_METADATA_SIZE(macro) \\\n`;
      for (const opcode of withMetadata) out += `    macro(sizeof(${opcode.capitalizedName}::Metadata))\\\n`;
      out += `\n#define NUMBER_OF_${component}_WITH_METADATA ${numWithMetadata}\n\n`;

      out += `#define FOR_EACH_${component}_METADATA_ALIGNMENT(macro) \\\n`;
      for (const opcode of withMetadata) out += `    macro(alignof(${opcode.capitalizedName}::Metadata))\\\n`;
      out += "\n";
    }

    if (config.emit_opcode_id_string_values_in_h_file) {
      for (const opcode of opcodes) out += `#define ${opcode.name}_value_string "${opcode.id}"\n`;
      for (const opcode of opcodes) out += `#define ${opcode.name}_wide16_value_string "${numOpcodes + opcode.id}"\n`;
      for (const opcode of opcodes) out += `#define ${opcode.name}_wide32_value_string "${numOpcodes * 2 + opcode.id}"\n`;
    }
    return out;
  }

  forEachStruct(): string {
    return `\
#define FOR_EACH_${this.config.macro_name_component}_STRUCT(macro) \\
${this.opcodes.map(op => `    macro(${op.capitalizedName}) \\`).join("\n")}
`;
  }
}
