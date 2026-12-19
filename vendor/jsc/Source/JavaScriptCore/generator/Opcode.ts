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

import { Argument } from "./Argument.ts";
import { Metadata, type MetadataFields } from "./Metadata.ts";
import type { SectionConfig } from "./Section.ts";

export interface OpcodeConfig {
  extras?: { asm_section?: string };
  args?: Map<string, string>;
  metadata?: MetadataFields;
  metadata_initializers?: Map<string, string>;
  tmps?: string[];
  checkpoints?: string[];
}

const Size = { Narrow: "OpcodeSize::Narrow", Wide16: "OpcodeSize::Wide16", Wide32: "OpcodeSize::Wide32" };

const opcodeIDArgument = new Argument("opcodeID", "OpcodeID", 0);
const opWide16 = new Argument("op_wide16", "OpcodeID", 0);
const opWide32 = new Argument("op_wide32", "OpcodeID", 0);

let nextID = 0;

export class Opcode {
  id = -1;
  readonly unprefixedName: string;
  readonly name: string;
  readonly fullName: string;
  readonly capitalizedName: string;
  readonly asmSection: string;
  readonly args: Argument[];
  readonly metadata: Metadata | undefined;
  readonly tmps: string[] | undefined;
  readonly checkpoints: string[] | undefined;
  readonly fields: (Argument | Metadata)[];
  readonly length: number;

  constructor(section: SectionConfig, name: string, config: OpcodeConfig) {
    this.unprefixedName = name;
    this.name = (section.op_prefix ?? "") + name;
    this.fullName = (section.asm_prefix ?? "") + this.name;
    this.capitalizedName = this.name
      .toLowerCase()
      .split("_")
      .map(word => word.replace(/^\d*[a-z]/, start => start.toUpperCase()))
      .join("");
    this.asmSection = config.extras?.asm_section ?? "bytecode";
    this.args = Array.from(config.args ?? [], ([argName, type], index) => new Argument(argName, type, index));
    this.metadata = config.metadata && new Metadata(config.metadata, config.metadata_initializers);
    this.tmps = config.tmps;
    this.checkpoints = config.checkpoints;
    this.fields = this.metadata ? [...this.args, this.metadata] : this.args;
    this.length = this.fields.length;
  }

  createID(): void {
    this.id = nextID++;
  }

  printArgs(print: (arg: Argument) => string): string {
    return this.args.map(print).join("\n");
  }

  trailingArgs(print: (arg: Argument) => string): string {
    return this.args.length ? ", " + this.args.map(print).join(", ") : "";
  }

  struct(): string {
    return `\
struct ${this.capitalizedName} : public JSInstruction {
    ${this.opcodeID()}
    ${this.lengthValue()}
    ${this.temps()}
    ${this.checkpointValues()}


${this.emitter()}
${this.reemitter()}
${this.dumper()}
${this.constructors()}
${this.setters()}${this.metadataStructAndAccessor()}
${this.members()}
};
${this.checkpointSizeAssert()}
`;
  }

  opcodeID(): string {
    return `static constexpr OpcodeID opcodeID = ${this.name};`;
  }

  lengthValue(): string {
    return `static constexpr size_t length = ${this.length};`;
  }

  checkpointValues(): string {
    if (!this.checkpoints) return "";
    const values = this.checkpoints.map(checkpoint => `        ${checkpoint},`);
    return ["enum Checkpoints : uint8_t {", ...values, "        numberOfCheckpoints,", "    };"].join("\n");
  }

  checkpointSizeAssert(): string {
    if (!this.checkpoints) return "";
    const { capitalizedName } = this;
    return `static_assert(${capitalizedName}::length + 1 > ${capitalizedName}::numberOfCheckpoints, "FullBytecodeLivess relies on the length of ${capitalizedName} being greater than the number of checkpoints");`;
  }

  temps(): string {
    if (!this.tmps) return "";
    return ["enum Tmps : uint8_t {", ...this.tmps.map(tmp => `        ${tmp},`), "    };"].join("\n");
  }

  emitter(): string {
    const { metadata } = this;
    const typedArgs = this.trailingArgs(arg => arg.createParam());
    const typedReferenceArgs = this.trailingArgs(arg => arg.createReferenceParam());
    const untypedArgs = this.trailingArgs(arg => arg.name);
    const metadataParam = metadata ? `, ${metadata.emitterLocal.createParam()}` : "";
    const metadataArg = metadata ? `, ${metadata.emitterLocal.name}` : "";
    const checked = [opcodeIDArgument, ...this.args];
    if (metadata) checked.push(metadata.emitterLocal);

    const withoutMetadataID = metadata
      ? `
    template<OpcodeSize __size, typename BytecodeGenerator, FitsAssertion shouldAssert = Assert>
    static bool emit(BytecodeGenerator* gen${typedArgs})
    {${metadata.createEmitterLocal()}
        return emit<__size, BytecodeGenerator, shouldAssert>(gen${untypedArgs}${metadataArg});
    }

    template<OpcodeSize __size, typename BytecodeGenerator>
    static bool checkWithoutMetadataID(BytecodeGenerator* gen${typedArgs})
    {
        decltype(gen->addMetadataFor(opcodeID)) __metadataID { };
        return checkImpl<__size, BytecodeGenerator>(gen${untypedArgs}${metadataArg});
    }
`
      : "";

    return `\
    template<typename BytecodeGenerator>
    static void emit(BytecodeGenerator* gen${typedArgs})
    {
        emitWithSmallestSizeRequirement<OpcodeSize::Narrow, BytecodeGenerator>(gen${untypedArgs});
    }
${withoutMetadataID}
    template<OpcodeSize __size, typename BytecodeGenerator, FitsAssertion shouldAssert = Assert, bool recordOpcode = true>
    static bool emit(BytecodeGenerator* gen${typedArgs}${metadataParam})
    {
        bool didEmit = emitImpl<__size, recordOpcode, BytecodeGenerator>(gen${untypedArgs}${metadataArg});
        if (shouldAssert == Assert)
            ASSERT(didEmit);
        return didEmit;
    }

    template<OpcodeSize __size, typename BytecodeGenerator>
    static void emitWithSmallestSizeRequirement(BytecodeGenerator* gen${typedArgs})
    {
        ${metadata?.createEmitterLocal() ?? ""}
        if (static_cast<unsigned>(__size) <= static_cast<unsigned>(OpcodeSize::Narrow)) {
            if (emit<OpcodeSize::Narrow, BytecodeGenerator, NoAssert, true>(gen${untypedArgs}${metadataArg}))
                return;
        }
        if (static_cast<unsigned>(__size) <= static_cast<unsigned>(OpcodeSize::Wide16)) {
            if (emit<OpcodeSize::Wide16, BytecodeGenerator, NoAssert, true>(gen${untypedArgs}${metadataArg}))
                return;
        }
        emit<OpcodeSize::Wide32, BytecodeGenerator, Assert, true>(gen${untypedArgs}${metadataArg});
    }

private:
    template<OpcodeSize __size, typename BytecodeGenerator>
    static bool checkImpl(BytecodeGenerator* gen${typedReferenceArgs}${metadataParam})
    {
        UNUSED_PARAM(gen);
        return ${checked.map(arg => arg.fitsCheck("__size")).join("\n            && ")}
            && (__size == OpcodeSize::Narrow ? ${opcodeIDArgument.fitsCheck(Size.Narrow)} : ${opcodeIDArgument.fitsCheck(Size.Wide16)})
            && (__size == OpcodeSize::Wide16 ? ${opWide16.fitsCheck(Size.Narrow)} : true)
            && (__size == OpcodeSize::Wide32 ? ${opWide32.fitsCheck(Size.Narrow)} : true);
    }

    template<OpcodeSize __size, bool recordOpcode, typename BytecodeGenerator>
    static bool emitImpl(BytecodeGenerator* gen${typedArgs}${metadataParam})
    {
        ${this.checkpoints ? "gen->setUsesCheckpoints();" : ""}
        if (checkImpl<__size>(gen${untypedArgs}${metadataArg})) {
            if (recordOpcode)
                gen->recordOpcode(opcodeID);
            gen->template writeOpcode<__size>(opcodeID${untypedArgs}${metadataArg});
            return true;
        }
        return false;
    }

public:`;
  }

  dumper(): string {
    return `\
    void dump(BytecodeDumperBase<JSInstructionStream>* dumper, JSInstructionStream::Offset __location, int __sizeShiftAmount)
    {
        dumper->printLocationAndOp(__location, &"**${this.unprefixedName}"[2 - __sizeShiftAmount]);
${this.printArgs(arg => `        dumper->dumpOperand("${arg.name}", ${arg.fieldName}, ${arg.index === 0});`)}
    }
`;
  }

  reemitter(): string {
    const mapped = this.printArgs(
      arg => `        auto __mapped_${arg.name} = __mapper(BytecodeOperandName::${arg.name}, ${arg.fieldName});`,
    );
    const mappedArgs = this.trailingArgs(arg => `__mapped_${arg.name}`);
    const visited = this.printArgs(arg => `        __visitor(BytecodeOperandName::${arg.name}, ${arg.fieldName});`);
    return `\
    template<typename Visitor>
    void visitOperands(Visitor& __visitor) const
    {
        UNUSED_PARAM(__visitor);
${visited}
    }

    template<typename BytecodeGenerator, typename Mapper>
    void reemit(BytecodeGenerator* gen, OpcodeSize __minimumSize, Mapper& __mapper) const
    {
        UNUSED_PARAM(__mapper);
${mapped}
        switch (__minimumSize) {
        case OpcodeSize::Narrow:
            emitWithSmallestSizeRequirement<OpcodeSize::Narrow, BytecodeGenerator>(gen${mappedArgs});
            return;
        case OpcodeSize::Wide16:
            emitWithSmallestSizeRequirement<OpcodeSize::Wide16, BytecodeGenerator>(gen${mappedArgs});
            return;
        case OpcodeSize::Wide32:
            emitWithSmallestSizeRequirement<OpcodeSize::Wide32, BytecodeGenerator>(gen${mappedArgs});
            return;
        }
    }
`;
  }

  static operandNames(opcodes: Opcode[]): string {
    const names = new Set(opcodes.flatMap(op => op.args.map(arg => arg.name)));
    return `\
enum class BytecodeOperandName : uint16_t {
${Array.from(names, name => `    ${name},`).join("\n")}
};`;
  }

  static reemitBytecode(opcodes: Opcode[]): string {
    return `\
template<typename BytecodeGenerator, typename Mapper>
void reemitInstruction(const JSInstruction* __instruction, BytecodeGenerator* gen, OpcodeSize __minimumSize, Mapper& __mapper)
{
    switch (__instruction->opcodeID()) {
${casesCalling(opcodes, "reemit(gen, __minimumSize, __mapper)")}
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

template<typename Visitor>
void visitInstructionOperands(const JSInstruction* __instruction, Visitor& __visitor)
{
    switch (__instruction->opcodeID()) {
${casesCalling(opcodes, "visitOperands(__visitor)")}
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}`;
  }

  constructors(): string {
    const { capitalizedName, fields } = this;
    const init = (size: string) => (fields.length ? `: ${fields.map((arg, i) => arg.loadFromStream(i, size)).join("\n        , ")}` : "");

    return `\
    ${capitalizedName}(const uint8_t* stream)
        ${init(Size.Narrow)}
    {
        ASSERT_UNUSED(stream, static_cast<OpcodeID>(std::bit_cast<const typename OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Narrow>::opcodeType*>(stream)[-1]) == opcodeID);
    }

    ${capitalizedName}(const uint16_t* stream)
        ${init(Size.Wide16)}
    {
        ASSERT_UNUSED(stream, static_cast<OpcodeID>(std::bit_cast<const typename OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Wide16>::opcodeType*>(stream)[-1]) == opcodeID);
    }


    ${capitalizedName}(const uint32_t* stream)
        ${init(Size.Wide32)}
    {
        ASSERT_UNUSED(stream, static_cast<OpcodeID>(std::bit_cast<const typename OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Wide32>::opcodeType*>(stream)[-1]) == opcodeID);
    }

    static ${capitalizedName} decode(const uint8_t* stream)
    {
        // A pointer is pointing to the first operand (opcode and prefix are not included).
        if (*stream == op_wide32)
            return { std::bit_cast<const uint32_t*>(stream + /* prefix */ 1 + OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Wide32>::opcodeIDSize) };
        if (*stream == op_wide16)
            return { std::bit_cast<const uint16_t*>(stream + /* prefix */ 1 + OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Wide16>::opcodeIDSize) };
        return { stream + OpcodeIDWidthBySize<JSOpcodeTraits, OpcodeSize::Narrow>::opcodeIDSize };
    }
`;
  }

  setters(): string {
    return this.printArgs(arg => arg.setter());
  }

  metadataStructAndAccessor(): string {
    return this.metadata ? this.metadata.struct(this) + this.metadata.accessor() : "";
  }

  members(): string {
    return this.printArgs(arg => `    ${arg.field()}`) + (this.metadata?.field("    ") ?? "");
  }

  setEntryAddress(id: number): string {
    return `setEntryAddress(${id}, _${this.fullName})`;
  }

  setEntryAddressWide16(id: number): string {
    return `setEntryAddressWide16(${id}, _${this.fullName}_wide16)`;
  }

  setEntryAddressWide32(id: number): string {
    return `setEntryAddressWide32(${id}, _${this.fullName}_wide32)`;
  }

  structIndices(): string {
    return this.fields.map((field, index) => `const unsigned ${this.capitalizedName}_${field.fieldName}_index = ${index};`).join("\n");
  }

  static dumpBytecode(opcodes: Opcode[]): string {
    return `\
void dumpBytecode(BytecodeDumperBase<JSInstructionStream>* dumper, JSInstructionStream::Offset __location, const JSInstruction* __instruction)
{
    switch (__instruction->opcodeID()) {
${casesCalling(opcodes, "dump(dumper, __location, __instruction->sizeShiftAmount())")}
    default:
        ASSERT_NOT_REACHED();
    }
}`;
  }
}

function casesCalling(opcodes: Opcode[], call: string): string {
  return opcodes.map(op => `    case ${op.name}:\n        __instruction->as<${op.capitalizedName}>().${call};\n        break;`).join("\n");
}
