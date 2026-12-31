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
import { lower, selectBackend } from "./backends.ts";
import { config, target } from "./config.ts";
import { isUpToDate, parseCommandLine, splitList, writeOutput } from "./driver.ts";
import { buildOffsetsMap, offsetsAndConfigurationIndexForVariants } from "./offsets.ts";
import { parse } from "./parser.ts";
import { selfHash, sha1 } from "./self_hash.ts";
import { configurationAt, cppSettingsTest } from "./settings.ts";
import { demacroify, resolve } from "./transform.ts";

const commandLine = parseCommandLine(["asmFile", "offsetsFile", "outputFile", "variants"], ["platform", "binary-format"]);
const [asmFile, offsetsFile, outputFile, variants] = commandLine.operands;
const configurationList = offsetsAndConfigurationIndexForVariants(offsetsFile, splitList(variants));

// This option is currently only used to specify Windows for label lowering
target.platform = commandLine.options.get("platform");
// We want this in all ELF systems we support, except for C_LOOP (we'll disable it later on if we are building cloop)
config.emitELFDebugDirectives = commandLine.options.get("binary-format") === "ELF";

const program = parse(asmFile, commandLine);
const configurationHash = sha1(configurationList.map(({ index, offsets }) => [...offsets, index].join(" ")).join(" "));
const inputHash = `// offlineasm input hash: ${program.hash} ${configurationHash} ${selfHash()} ${sha1(target.platform ?? "")}\n`;
if (isUpToDate(commandLine, outputFile, inputHash, "last")) process.exit(0);

const output: Buffer[] = [];
for (const { index, offsets } of configurationList) {
  const { backend, settings } = configurationAt(program, index);
  await selectBackend(backend, settings);

  // There could be multiple backends we are generating for, but the C_LOOP is
  // always by itself so this won't affect the generation for any other backend.
  if (backend === "C_LOOP") {
    config.enableDebugAnnotations = false;
    config.preferredCommentStartColumn = 60;
    config.emitELFDebugDirectives = false;
  }

  const expansion = demacroify(program.body, settings);
  if (expansion.error) throw new Error(`Invalid configuration. Error at: ${expansion.error}`);
  const sequence = resolve(expansion, buildOffsetsMap(expansion.constants, offsets));
  const code = asm.inAsm(program.sourceFilePaths, () => lower(sequence));
  output.push(Buffer.from(`${cppSettingsTest(settings)}\n`), ...code, Buffer.from("#endif\n"));
}
writeOutput(commandLine, program, outputFile, Buffer.concat([...output, Buffer.from(inputHash)]), "last");
