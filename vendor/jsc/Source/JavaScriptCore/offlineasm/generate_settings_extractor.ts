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
import { cppMagicNumbers, OFFSET_HEADER_MAGIC_NUMBERS } from "./offsets.ts";
import { parse } from "./parser.ts";
import { selfHash } from "./self_hash.ts";
import { canonicalizeBackendNames, codeInAllConfigurations, numberOfConfigurations } from "./settings.ts";

const commandLine = parseCommandLine(["asmFile", "outputFile", "backends"]);
const [asmFile, outputFile, backendList] = commandLine.operands;
const backends = canonicalizeBackendNames(splitList(backendList));

const program = parse(asmFile, commandLine);
const inputHash = `// SettingsExtractor input hash: ${program.hash} ${selfHash()} ${backends.join(" ")}\n`;
if (isUpToDate(commandLine, outputFile, inputHash, "first")) process.exit(0);

const length = numberOfConfigurations(program) * (1 + OFFSET_HEADER_MAGIC_NUMBERS.length);
const headerMagic = cppMagicNumbers(OFFSET_HEADER_MAGIC_NUMBERS);
const entries = codeInAllConfigurations(program, backends, index => `${headerMagic}${index},\n`);
writeOutput(
  commandLine,
  program,
  outputFile,
  `${inputHash}static constexpr int64_t settingsExtractorTable[${length}] = {\n${entries}};\n`,
  "first",
);
