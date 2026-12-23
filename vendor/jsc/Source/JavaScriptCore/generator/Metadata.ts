// Copyright (C) 2018-2019 Apple Inc. All rights reserved.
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

import { Argument, upcaseFirst } from "./Argument.ts";
import * as Fits from "./Fits.ts";
import type { Opcode } from "./Opcode.ts";

/** From the name of a field to its type, or to the members of an anonymous union. */
export type MetadataFields = Map<string, string | MetadataFields>;

function generateOffsetOfFunctions(prefix: string, fieldNames: string[]): string {
  return fieldNames
    .map(name => `${prefix}static constexpr ptrdiff_t offsetOf${upcaseFirst(name)}() { return OBJECT_OFFSETOF(Metadata, m_${name}); }`)
    .join("\n");
}

function convertFields(prefix: string, fields: MetadataFields, fieldNames: string[]): string {
  return Array.from(fields, ([field, type]) => {
    if (typeof type !== "string") return `${prefix}union {\n${convertFields(prefix + "    ", type, fieldNames)}\n${prefix}};`;
    fieldNames.push(field);
    return `${prefix}${type} m_${field};`;
  }).join("\n");
}

export class Metadata {
  readonly fieldName = "m_metadataID";
  readonly emitterLocal = new Argument("__metadataID", "unsigned", -1);
  readonly fields: MetadataFields;
  readonly initializers: Map<string, string>;

  constructor(fields: MetadataFields, initializers = new Map<string, string>()) {
    this.fields = fields;
    this.initializers = initializers;
  }

  struct(op: Opcode): string {
    const fieldNames: string[] = [];
    const prefix = "        ";
    const fields = convertFields(prefix, this.fields, fieldNames);

    const initializers = Array.from(this.initializers, ([metadata, arg]) => `m_${metadata}(__op.m_${arg})`);
    const inits = initializers.length ? `\n            : ${initializers.join("\n            , ")}\n       ` : "";

    return `
    struct Metadata {
        WTF_MAKE_NONCOPYABLE(Metadata);

    public:
        ${op.opcodeID()}
        Metadata(const ${op.capitalizedName}&${inits ? " __op" : ""})${inits} { }

${fields}
${generateOffsetOfFunctions(prefix, fieldNames)}
    };
`;
  }

  accessor(): string {
    return `
    Metadata& metadata(CodeBlock* codeBlock) const
    {
        return codeBlock->metadata<Metadata>(opcodeID, ${this.fieldName});
    }
`;
  }

  field(prefix: string): string {
    return `\n${prefix}unsigned ${this.fieldName};`;
  }

  loadFromStream(index: number, size: string): string {
    return `${this.fieldName}(${Fits.convert(size, `stream[${index}]`, "unsigned")})`;
  }

  createEmitterLocal(): string {
    return `\n        auto ${this.emitterLocal.name} = gen->addMetadataFor(opcodeID);`;
  }
}
