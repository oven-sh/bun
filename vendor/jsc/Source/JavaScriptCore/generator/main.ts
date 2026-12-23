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

import { parseArgs } from "node:util";
import { run } from "./DSL.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    bytecodes_h: { type: "string", short: "b" },
    bytecode_structs_h: { type: "string", short: "s" },
    init_bytecodes_asm: { type: "string", short: "a" },
    bytecode_indices_h: { type: "string", short: "i" },
    bytecode_dumper: { type: "string" },
    // main.rb requires it, and generates nothing from it.
    wasm_json: { type: "string" },
  },
});

function missing(argument: string): never {
  console.error(`missing argument: ${argument}
usage: main.ts --bytecodes_h FILE --bytecode_structs_h FILE --init_bytecodes_asm FILE --bytecode_indices_h FILE --bytecode_dumper FILE <bytecode-list-file>`);
  process.exit(1);
}

run({
  bytecodesFilename: values.bytecodes_h ?? missing("--bytecodes_h"),
  bytecodeStructsFilename: values.bytecode_structs_h ?? missing("--bytecode_structs_h"),
  initAsmFilename: values.init_bytecodes_asm ?? missing("--init_bytecodes_asm"),
  bytecodeIndicesFilename: values.bytecode_indices_h ?? missing("--bytecode_indices_h"),
  bytecodeDumperFilename: values.bytecode_dumper ?? missing("--bytecode_dumper"),
  bytecodeList: positionals.length === 1 ? positionals[0]! : missing("<bytecode-list-file>"),
});
