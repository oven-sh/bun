// Copyright (C) 2011 Apple Inc. All rights reserved.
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

import { BACKENDS, type BackendName, type Settings } from "./config.ts";
import type { Program } from "./parser.ts";

// A configuration is a backend and a value for each of the other settings. Its index is the number of the backend followed by one
// bit for each setting, 0 for true. All backends are counted, so that asm.ts need not know which ones the extractors were made for.

function isBackend(name: string): name is BackendName {
  return BACKENDS.some(backend => backend === name);
}

/** Leaves out what is not a backend. */
export function canonicalizeBackendNames(names: readonly string[]): BackendName[] {
  return [...new Set(names.map(name => name.toUpperCase().replace(/^ARM64_32$/, "ARM64")))].filter(isBackend);
}

function nonBackendSettings(program: Program): string[] {
  return [...program.settings].filter(name => !isBackend(name));
}

function backendSettings(backend: BackendName): Settings {
  return Object.fromEntries(BACKENDS.map(name => [name, name === backend]));
}

export function numberOfConfigurations(program: Program): number {
  return BACKENDS.length << nonBackendSettings(program).length;
}

export function configurationAt(program: Program, index: number): { backend: BackendName; settings: Settings } {
  if (index < 0 || index >= numberOfConfigurations(program))
    throw new Error(`There is no configuration ${index}: the extractor is out of date`);
  const names = nonBackendSettings(program);
  const backend = BACKENDS[index >> names.length];
  const settings = backendSettings(backend);
  names.forEach((name, position) => (settings[name] = !((index >> (names.length - 1 - position)) & 1)));
  return { backend, settings };
}

function cppSettingTest(name: string, value: boolean): string {
  return `${value ? "" : "!"}OFFLINE_ASM_${name}`;
}

/** The C++ code that tests if we are in the configuration with the given settings. */
export function cppSettingsTest(settings: Settings): string {
  const tests = Object.entries(settings).map(([name, value]) => cppSettingTest(name, value));
  return `#if ${tests.join(" && ")}`;
}

/** The guarded result of `code` for each configuration of the given backends. */
export function codeInAllConfigurations(program: Program, backends: readonly BackendName[], code: (index: number) => string): string {
  const tests = nonBackendSettings(program).map(name => [true, false].map(value => ` && ${cppSettingTest(name, value)}`));
  function combine(test: string, index: number, position: number): string {
    if (position === tests.length) return `${test}\n${code(index)}#endif\n`;
    return combine(test + tests[position][0], index * 2, position + 1) + combine(test + tests[position][1], index * 2 + 1, position + 1);
  }
  return BACKENDS.map((backend, index) =>
    backends.includes(backend) ? combine(cppSettingsTest(backendSettings(backend)), index, 0) : "",
  ).join("");
}
