// Copyright (C) 2011-2023 Apple Inc. All rights reserved.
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

import { isUpToDate, parseCommandLine, splitList, writeOutput } from "./driver.ts";
import {
  configurationIndicesForVariants,
  cppMagicNumbers,
  OFFSET_HEADER_MAGIC_NUMBERS,
  OFFSET_MAGIC_NUMBERS,
  sortConstants,
} from "./offsets.ts";
import { parse } from "./parser.ts";
import { selfHash, sha1 } from "./self_hash.ts";
import { canonicalizeBackendNames, configurationAt, cppSettingsTest } from "./settings.ts";
import { demacroify, type Expansion } from "./transform.ts";

function extractorTable(configIndex: number, { error, constants }: Expansion): string {
  if (error) return `#error "Invalid configuration. Error at: ${error}"\n`;
  const { offsets, sizes, consts } = sortConstants(constants);
  const values = [
    configIndex,
    ...offsets.map(offset => `OFFLINE_ASM_OFFSETOF(${offset.struct}, ${offset.field})`),
    ...sizes.map(size => `sizeof(${size.name})`),
    ...consts.map((_, index) => `constValue${index}`),
  ];
  const magic = cppMagicNumbers(OFFSET_MAGIC_NUMBERS);
  return [
    // Windows complains about signed integers being cast to unsigned but we just want the bits.
    ...consts.map((constant, index) => `constexpr int64_t constValue${index} = static_cast<int64_t>(${constant.name});\n`),
    "static constexpr int64_t offsetExtractorTable[] = {\n",
    cppMagicNumbers(OFFSET_HEADER_MAGIC_NUMBERS),
    ...values.map(value => `${magic}${value},\n`),
    "};\n",
  ].join("");
}

const commandLine = parseCommandLine(["asmFile", "settingsFile", "outputFile", "backends", "variants"]);
const [asmFile, settingsFile, outputFile, backendList, variants] = commandLine.operands;
const backends = canonicalizeBackendNames(splitList(backendList));
const configurationList = configurationIndicesForVariants(settingsFile, splitList(variants));

const program = parse(asmFile, commandLine);
const configurationHash = sha1(configurationList.join(" "));
const inputHash = `// OffsetExtractor input hash: ${program.hash} ${configurationHash} ${selfHash()} ${backends.join(" ")}\n`;
if (isUpToDate(commandLine, outputFile, inputHash, "first")) process.exit(0);

let output = inputHash;
for (const configIndex of configurationList) {
  const { backend, settings } = configurationAt(program, configIndex);
  if (!backends.includes(backend)) continue;
  output += `${cppSettingsTest(settings)}\n${extractorTable(configIndex, demacroify(program.body, settings))}#endif\n`;
}
writeOutput(commandLine, program, outputFile, output, "first");
