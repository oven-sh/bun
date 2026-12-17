// Copyright (C) 2018-2021 Apple Inc. All rights reserved.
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

import { readFileSync } from "node:fs";
import { BytecodeListParser } from "./BytecodeListParser.ts";
import * as GeneratedFile from "./GeneratedFile.ts";
import { Opcode } from "./Opcode.ts";
import type { Section, SectionConfig } from "./Section.ts";

interface Options {
  bytecodeList: string;
  bytecodesFilename: string;
  bytecodeStructsFilename: string;
  bytecodeDumperFilename: string;
  initAsmFilename: string;
  bytecodeIndicesFilename: string;
}

export function run(options: Options): void {
  const bytecodeList = readFileSync(options.bytecodeList, "utf8");
  const sections = new BytecodeListParser(bytecodeList, options.bytecodeList).parse();
  const opcodesFor = (file: keyof SectionConfig) => sections.flatMap(section => (section.config[file] ? section.opcodes : []));
  const opcodesWithStructs = opcodesFor("emit_in_structs_file");

  writeBytecodes(sections, bytecodeList, options.bytecodesFilename);
  writeBytecodeStructs(opcodesWithStructs, bytecodeList, options.bytecodeStructsFilename);
  writeBytecodeDumper(opcodesWithStructs, bytecodeList, options.bytecodeDumperFilename);
  writeInitAsm(opcodesFor("emit_in_asm_file"), bytecodeList, options.initAsmFilename);
  writeIndices(opcodesWithStructs, bytecodeList, options.bytecodeIndicesFilename);
}

function writeBytecodes(sections: Section[], bytecodeList: string, filename: string): void {
  const numOpcodes = sections.reduce((sum, section) => sum + section.opcodes.length, 0);
  GeneratedFile.create(filename, bytecodeList, {
    prefix: "#pragma once\n",
    body: [
      ...sections.map(section => section.headerHelpers(numOpcodes)),
      ...sections.filter(section => section.config.emit_in_structs_file).map(section => section.forEachStruct()),
    ].join("\n"),
  });
}

function writeBytecodeStructs(opcodes: Opcode[], bytecodeList: string, filename: string): void {
  GeneratedFile.create(filename, bytecodeList, {
    prefix: `\
#pragma once

#include "ArithProfile.h"
#include "ArrayAllocationProfile.h"
#include "BytecodeDumper.h"
#include "Fits.h"
#include "GetByIdMetadata.h"
#include "Instruction.h"
#include "IterationModeMetadata.h"
#include "JSPropertyNameEnumerator.h"
#include "Opcode.h"
#include "PrivateFieldPutKind.h"
#include "PutByStatus.h"
#include "PutByIdFlags.h"
#include "ToThisStatus.h"

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class BasicBlockLocation;

void dumpBytecode(BytecodeDumperBase<JSInstructionStream>* dumper, JSInstructionStream::Offset, const JSInstruction*);

`,
    body: `\
${Opcode.operandNames(opcodes)}

${opcodes.map(opcode => opcode.struct()).join("\n")}

${Opcode.reemitBytecode(opcodes)}

`,
    suffix: `\
} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
`,
  });
}

function writeBytecodeDumper(opcodes: Opcode[], bytecodeList: string, filename: string): void {
  GeneratedFile.create(filename, bytecodeList, {
    prefix: `\
#include "config.h"
#include "BytecodeDumper.h"

#include "ButterflyInlines.h"
#include "BytecodeStructs.h"

namespace JSC {
`,
    body: `${Opcode.dumpBytecode(opcodes)}\n`,
    suffix: "} // namespace JSC",
  });
}

function writeInitAsm(opcodes: Opcode[], bytecodeList: string, filename: string): void {
  const entries = ["trampoline", "bytecode", "webAssembly"].map(section => {
    const members = opcodes.map((opcode, id) => ({ opcode, id })).filter(({ opcode }) => opcode.asmSection === section);
    const lines = [
      ...members.map(({ opcode, id }) => opcode.setEntryAddress(id)),
      ...members.map(({ opcode, id }) => opcode.setEntryAddressWide16(id)),
      ...members.map(({ opcode, id }) => opcode.setEntryAddressWide32(id)),
    ];
    return `${section}Entries(macro ()\n${lines.join("\n")}\nend)`;
  });
  GeneratedFile.create(filename, bytecodeList, { isAsm: true, body: entries.join("\n") });
}

function writeIndices(opcodes: Opcode[], bytecodeList: string, filename: string): void {
  GeneratedFile.create(filename, bytecodeList, {
    prefix: "namespace JSC {\n",
    body: opcodes.map(opcode => opcode.structIndices()).join("\n"),
    suffix: "\n} // namespace JSC",
  });
}
