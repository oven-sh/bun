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

import * as Fits from "./Fits.ts";

export function upcaseFirst(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export class Argument {
  readonly name: string;
  readonly type: string;
  readonly index: number;
  readonly fieldName: string;

  constructor(name: string, type: string, index: number) {
    this.name = name.endsWith("?") ? name.slice(0, -1) : name;
    this.type = type;
    this.index = index;
    this.fieldName = `m_${this.name}`;
  }

  field(): string {
    return `${this.type} ${this.fieldName};`;
  }

  createParam(): string {
    return `${this.type} ${this.name}`;
  }

  createReferenceParam(): string {
    return `${this.type}& ${this.name}`;
  }

  fitsCheck(size: string): string {
    return Fits.check(size, this.name, this.type);
  }

  loadFromStream(index: number, size: string): string {
    return `${this.fieldName}(${Fits.convert(size, `stream[${index}]`, this.type)})`;
  }

  setter(): string {
    const { type } = this;
    const capitalizedName = this.name.split("_").map(upcaseFirst).join("");
    return `\
    template<typename Functor>
    void set${capitalizedName}(${type} value, Functor func)
    {
        if (isWide32())
            set${capitalizedName}<OpcodeSize::Wide32>(value, func);
        else if (isWide16())
            set${capitalizedName}<OpcodeSize::Wide16>(value, func);
        else
            set${capitalizedName}<OpcodeSize::Narrow>(value, func);
    }

    template <OpcodeSize size, typename Functor>
    void set${capitalizedName}(${type} value, Functor func)
    {
        if (!${Fits.check("size", "value", type)})
            value = func();
        auto* stream = std::bit_cast<typename TypeBySize<size>::unsignedType*>(reinterpret_cast<uint8_t*>(this) + ${this.index} * size + PaddingBySize<size>::value + OpcodeIDWidthBySize<JSOpcodeTraits, size>::opcodeIDSize);
        *stream = ${Fits.convert("size", "value", type)};
    }
`;
  }
}
