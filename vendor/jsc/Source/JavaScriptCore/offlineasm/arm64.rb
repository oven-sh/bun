# Copyright (C) 2011-2024 Apple Inc. All rights reserved.
# Copyright (C) 2014 University of Szeged. All rights reserved.
#
# Redistribution and use in source and binary forms, with or without
# modification, are permitted provided that the following conditions
# are met:
# 1. Redistributions of source code must retain the above copyright
#    notice, this list of conditions and the following disclaimer.
# 2. Redistributions in binary form must reproduce the above copyright
#    notice, this list of conditions and the following disclaimer in the
#    documentation and/or other materials provided with the distribution.
#
# THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
# AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
# THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
# PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
# BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
# CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
# SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
# INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
# CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
# ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
# THE POSSIBILITY OF SUCH DAMAGE.

require "ast"
require "opt"
require "risc"

# Naming conventions:
#
# x<number>  => GPR. This is both the generic name of the register, and the name used
#               to indicate that the register is used in 64-bit mode.
# w<number>  => GPR in 32-bit mode. This is the low 32-bits of the GPR. If it is
#               mutated then the high 32-bit part of the register is zero filled.
# q<number>  => FPR. This is the generic name of the register.
# d<number>  => FPR used as an IEEE 64-bit binary floating point number (i.e. double).
#
# GPR conventions, to match the baseline JIT:
#
#  x0  => t0, a0, wa0, r0
#  x1  => t1, a1, wa1, r1
#  x2  => t2, a2, wa2
#  x3  => t3, a3, wa3
#  x4  => t4, a4, wa4
#  x5  => t5, a5, wa5
#  x6  => t6, a6, wa6
#  x7  => t7, a7, wa7
#  x8  => t8
#  x9  => t9, ws0
# x10  => t10, ws1
# x11  => t11, ws2
# x12  => t12, ws3
# x13  =>                  (scratch)
# x16  =>                  (scratch)
# x17  =>                  (scratch)
# x25  =>             csr6 (metadataTable)
# x26  =>             csr7 (PB)
# x27  =>             csr8 (numberTag)
# x28  =>             csr9
# x29  => cfr
#  sp  => sp
#  lr  => lr
#
# FPR conventions, to match the baseline JIT:
#
#  q0  => ft0, fa0, wfa0, fr
#  q1  => ft1, fa1, wfa1
#  q2  => ft2, fa2, wfa2
#  q3  => ft3, fa3, wfa3
#  q4  => ft4,      wfa4          (unused in baseline)
#  q5  => ft5,      wfa5          (unused in baseline)
#  q6  =>           wfa6          (unused in baseline)
#  q7  =>           wfa7          (unused in baseline)
#  q8  => csfr0                   (Only the lower 64 bits)
#  q9  => csfr1                   (Only the lower 64 bits)
# q10  => csfr2                   (Only the lower 64 bits)
# q11  => csfr3                   (Only the lower 64 bits)
# q12  => csfr4                   (Only the lower 64 bits)
# q13  => csfr5                   (Only the lower 64 bits)
# q14  => csfr6                   (Only the lower 64 bits)
# q15  => csfr7                   (Only the lower 64 bits)
#
# Vector registers:
# q16  => v0, v0_b, v0_h, v0_i, v0_q
# q17  => v1, v1_b, v1_h, v1_i, v1_q
# q18  => v2, v2_b, v2_h, v2_i, v2_q
# q19  => v3, v3_b, v3_h, v3_i, v3_q
# q20  => v4, v4_b, v4_h, v4_i, v4_q
# q21  => v5, v5_b, v5_h, v5_i, v5_q
# q22  => v6, v6_b, v6_h, v6_i, v6_q
# q23  => v7, v7_b, v7_h, v7_i, v7_q
# Shared for FPR/Vector
# q31  => scratch

def arm64GPRName(name, kind)
    raise "bad GPR name #{name}" unless name =~ /^x/
    number = name[1..-1]
    case kind
    when :word
        "w" + number
    when :ptr
        prefix = $currentSettings["ADDRESS64"] ? "x" : "w"
        prefix + number
    when :quad
        "x" + number
    else
        raise "Wrong kind: #{kind}"
    end
end

def arm64FPRName(name, kind)
    raise "bad FPR name #{name}" unless name =~ /^q/
    case kind
    when :double
        "d" + name[1..-1]
    when :float
        "s" + name[1..-1]
    when :vector
        "v" + name[1..-1]
    when :vector_with_interpretation
        "q" + name[1..-1]
    else
        raise "bad FPR kind #{kind}"
    end
end

def arm64VecName(name, kind)
    raise "bad vector name #{name}" unless name =~ /^v/
    case kind
    when :vector
        "v" + name[1..-1]
    when :vector_with_interpretation
        "q" + name[1..-1]
    else
        raise "bad FPR kind #{kind}"
    end
end

class SpecialRegister
    def arm64Operand(kind)
        case @name
        when /^x/
            arm64GPRName(@name, kind)
        when /^q/
            arm64FPRName(@name, kind)
        else
            raise "Bad name: #{@name}"
        end
    end
end

ARM64_EXTRA_GPRS = [SpecialRegister.new("x16"), SpecialRegister.new("x17"), SpecialRegister.new("x13")]
ARM64_EXTRA_FPRS = [SpecialRegister.new("q31")]

class RegisterID
    def arm64Operand(kind)
        case @name
        when 't0'
            arm64GPRName('x0', kind)
        when 't1'
            arm64GPRName('x1', kind)
        when 't2'
            arm64GPRName('x2', kind)
        when 't3'
            arm64GPRName('x3', kind)
        when 't4'
            arm64GPRName('x4', kind)
        when 't5'
            arm64GPRName('x5', kind)
        when 't6'
            arm64GPRName('x6', kind)
        when 't7'
            arm64GPRName('x7', kind)
        when 't8'
            arm64GPRName('x8', kind)
        when 't9'
            arm64GPRName('x9', kind)
        when 't10'
            arm64GPRName('x10', kind)
        when 't11'
            arm64GPRName('x11', kind)
        when 't12'
            arm64GPRName('x12', kind)
        when 'cfr'
            arm64GPRName('x29', kind)
        when 'csr0'
            arm64GPRName('x19', kind)
        when 'csr1'
            arm64GPRName('x20', kind)
        when 'csr2'
            arm64GPRName('x21', kind)
        when 'csr3'
            arm64GPRName('x22', kind)
        when 'csr4'
            arm64GPRName('x23', kind)
        when 'csr5'
            arm64GPRName('x24', kind)
        when 'csr6'
            arm64GPRName('x25', kind)
        when 'csr7'
            arm64GPRName('x26', kind)
        when 'csr8'
            arm64GPRName('x27', kind)
        when 'csr9'
            arm64GPRName('x28', kind)
        when 'sp'
            'sp'
        when 'lr'
            'x30'
        when 'zr'
            case kind
            when :word
                "wzr"
            when :ptr
                prefix = $currentSettings["ADDRESS64"] ? "x" : "w"
                prefix + "zr"
            when :quad
                "xzr"
            else
                raise "bad zr kind #{kind}"
            end
        else
            raise "Bad register name #{@name} at #{codeOriginString}"
        end
    end
end

class FPRegisterID
    def arm64Operand(kind)
        case @name
        when 'ft0'
            arm64FPRName('q0', kind)
        when 'ft1'
            arm64FPRName('q1', kind)
        when 'ft2'
            arm64FPRName('q2', kind)
        when 'ft3'
            arm64FPRName('q3', kind)
        when 'ft4'
            arm64FPRName('q4', kind)
        when 'ft5'
            arm64FPRName('q5', kind)
        when 'ft6'
            arm64FPRName('q6', kind)
        when 'ft7'
            arm64FPRName('q7', kind)
        when 'csfr0'
            arm64FPRName('q8', kind)
        when 'csfr1'
            arm64FPRName('q9', kind)
        when 'csfr2'
            arm64FPRName('q10', kind)
        when 'csfr3'
            arm64FPRName('q11', kind)
        when 'csfr4'
            arm64FPRName('q12', kind)
        when 'csfr5'
            arm64FPRName('q13', kind)
        when 'csfr6'
            arm64FPRName('q14', kind)
        when 'csfr7'
            arm64FPRName('q15', kind)
        else
            raise "Bad register name #{@name} at #{codeOriginString}"
        end
    end
end

class VecRegisterID
    def arm64Operand(kind)
        case @name
        when 'v0'
            arm64VecName('v16', kind)
        when 'v0_b'
            arm64VecName('v16.b', kind)
        when 'v0_h'
            arm64VecName('v16.h', kind)
        when 'v0_i'
            arm64VecName('v16.s', kind)
        when 'v0_q'
            arm64VecName('v16.d', kind)
        when 'v1'
            arm64VecName('v17', kind)
        when 'v1_b'
            arm64VecName('v17.b', kind)
        when 'v1_h'
            arm64VecName('v17.h', kind)
        when 'v1_i'
            arm64VecName('v17.s', kind)
        when 'v1_q'
            arm64VecName('v17.d', kind)
        when 'v2'
            arm64VecName('v18', kind)
        when 'v2_b'
            arm64VecName('v18.b', kind)
        when 'v2_h'
            arm64VecName('v18.h', kind)
        when 'v2_i'
            arm64VecName('v18.s', kind)
        when 'v2_q'
            arm64VecName('v18.d', kind)
        when 'v3'
            arm64VecName('v19', kind)
        when 'v3_b'
            arm64VecName('v19.b', kind)
        when 'v3_h'
            arm64VecName('v19.h', kind)
        when 'v3_i'
            arm64VecName('v19.s', kind)
        when 'v3_q'
            arm64VecName('v19.d', kind)
        when 'v4'
            arm64VecName('v20', kind)
        when 'v4_b'
            arm64VecName('v20.b', kind)
        when 'v4_h'
            arm64VecName('v20.h', kind)
        when 'v4_i'
            arm64VecName('v20.s', kind)
        when 'v4_q'
            arm64VecName('v20.d', kind)
        when 'v5'
            arm64VecName('v21', kind)
        when 'v5_b'
            arm64VecName('v21.b', kind)
        when 'v5_h'
            arm64VecName('v21.h', kind)
        when 'v5_i'
            arm64VecName('v21.s', kind)
        when 'v5_q'
            arm64VecName('v21.d', kind)
        when 'v6'
            arm64VecName('v22', kind)
        when 'v6_b'
            arm64VecName('v22.b', kind)
        when 'v6_h'
            arm64VecName('v22.h', kind)
        when 'v6_i'
            arm64VecName('v22.s', kind)
        when 'v6_q'
            arm64VecName('v22.d', kind)
        when 'v7'
            arm64VecName('v23', kind)
        when 'v7_b'
            arm64VecName('v23.b', kind)
        when 'v7_h'
            arm64VecName('v23.h', kind)
        when 'v7_i'
            arm64VecName('v23.s', kind)
        when 'v7_q'
            arm64VecName('v23.d', kind)
        else
            raise "Bad register name #{@name} at #{codeOriginString}"
        end
    end
end

class Immediate
    def arm64Operand(kind)
        "\##{value}"
    end
end

class Address
    def arm64Operand(kind)
        case kind
        when :vector, :vector_with_interpretation
            raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value < -256 or offset.value > 65520
        when :quad, :double
            raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value < -256 or offset.value > 32760
        when :ptr
            if $currentSettings["ADDRESS64"]
                raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value < -256 or offset.value > 32760
            else
                raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value < -256 or offset.value > 16380
            end
        when :word, :int, :float
            raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value < -256 or offset.value > 16380
        else
            raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value < -256 or offset.value > 8190
        end
        offset.value.zero? \
            ? "[#{base.arm64Operand(:quad)}]"
            : "[#{base.arm64Operand(:quad)}, \##{offset.value}]"
    end

    def arm64SimpleAddressOperand(kind)
        raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value != 0
        "[#{base.arm64Operand(:quad)}]"
    end
    
    def arm64PairAddressOperand(kind)
        raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value < -512 or offset.value > 504
        "[#{base.arm64Operand(:quad)}, \##{offset.value}]"
    end

    def arm64EmitLea(destination, kind)
        offset.value.zero? \
            ? ($asm.puts "mov #{destination.arm64Operand(kind)}, #{base.arm64Operand(kind)}")
            : ($asm.puts "add #{destination.arm64Operand(kind)}, #{base.arm64Operand(kind)}, \##{offset.value}")
    end
end

class BaseIndex
    def arm64Operand(kind)
        raise "Invalid offset #{offset.value} at #{codeOriginString}" if offset.value != 0
        scaleShift.zero? \
            ? "[#{base.arm64Operand(:quad)}, #{index.arm64Operand(:quad)}]"
            : "[#{base.arm64Operand(:quad)}, #{index.arm64Operand(:quad)}, lsl \##{scaleShift}]"
    end

    def arm64EmitLea(destination, kind)
        scaleShift.zero? \
            ? ($asm.puts "add #{destination.arm64Operand(kind)}, #{base.arm64Operand(kind)}, #{index.arm64Operand(kind)}")
            : ($asm.puts "add #{destination.arm64Operand(kind)}, #{base.arm64Operand(kind)}, #{index.arm64Operand(kind)}, lsl \##{scaleShift}")
    end

    def arm64PairAddressOperand(kind)
        raise "Unconverted base index address #{address.value} at #{codeOriginString}"
    end
end

class AbsoluteAddress
    def arm64Operand(kind)
        raise "Unconverted absolute address #{address.value} at #{codeOriginString}"
    end
    def arm64PairAddressOperand(kind)
        raise "Unconverted absolute address #{address.value} at #{codeOriginString}"
    end
end

# FIXME: We could support AbsoluteAddress for lea, but we don't.

#
# Actual lowering code follows.
#

# Pre- and post-indexed accesses fold the offset into the base register as a side effect of the
# access. The lowerings that legalise an out-of-range offset compute the address into a temporary
# instead, which would drop that writeback without a diagnostic, so these opcodes are kept out of
# those lowerings and their offset has to be encodable exactly as written. Post-indexed forms carry
# the increment as a separate operand, so their address has to be a bare base register.
ARM64_INDEXED_LOAD_STORE_OFFSETS = {
    "loadqinc" => 0..0,
    "loadbinc" => 0..0,
    "loadbpreinc" => -256..255,
}

def isArm64IndexedLoadStore(opcode)
    ARM64_INDEXED_LOAD_STORE_OFFSETS.key? opcode
end

def arm64IndexedLoadStoreAddress(opcode, operand)
    raise "#{opcode} needs an address with an immediate offset at #{operand.codeOriginString}" unless operand.is_a? Address
    raise "#{opcode} offset #{operand.offset.value} out of range at #{operand.codeOriginString}" unless ARM64_INDEXED_LOAD_STORE_OFFSETS[opcode].include? operand.offset.value
    operand
end

def isMalformedArm64LoadStoreAddress(opcode, operand)
    malformed = false
    if operand.is_a? Address
        offset = operand.offset.value
        case opcode
        when "loadv", "storev"
            malformed ||= !( (-256..255).include?(offset) || ((0..65520).include?(offset) && (offset % 16).zero?) )
        when "loadp", "storep", "loadq", "storeq"
            if $currentSettings["ADDRESS64"] or opcode =~ /q$/
                malformed ||= !( (-256..255).include?(offset) || ((0..32760).include?(offset) && (offset % 8).zero?) )
            else
                malformed ||= !( (-256..255).include?(offset) || ((0..16380).include?(offset) && (offset % 4).zero?) )
            end
        when "loadd", "stored"
            malformed ||= !( (-256..255).include?(offset) || ((0..32760).include?(offset) && (offset % 8).zero?) )
        when "loadi", "loadis", "storei", "loadf", "storef"
            malformed ||= !( (-256..255).include?(offset) || ((0..16380).include?(offset) && (offset % 4).zero?) )
        when "loadh", "loadhsi", "loadhsq", "storeh"
            malformed ||= !( (-256..255).include?(offset) || ((0..8190).include?(offset) && (offset % 2).zero?) )
        when "loadb", "loadbsi", "loadbsq", "storeb"
            malformed ||= !(-256..4095).include?(offset)
        when /^atomic/, /^loadlinkacq/, /^storecondrel/
            malformed ||= (offset != 0)
        when *ARM64_INDEXED_LOAD_STORE_OFFSETS.keys
            malformed ||= (not ARM64_INDEXED_LOAD_STORE_OFFSETS[opcode].include? offset)
        else
            # This is just a conservative estimate of the max offset.
            malformed ||= (not (-256..4095).include? offset)
        end
    end
    malformed
end

def isMalformedArm64LoadStorePairAddress(opcode, operand)
    malformed = false
    if operand.is_a? Address
        case opcode
        when /pairi$/
            alignment = 4
        when /pairq$/, /paird$/
            alignment = 8
        when /pairv$/
            alignment = 16
        else
            raise "Unknown pair instruction #{opcode}"
        end

        # ARM64 load/store pair offset range is 7-bit signed imm * alignment
        min_offset = -64 * alignment
        max_offset = 63 * alignment
        malformed ||= (not (min_offset..max_offset).include? operand.offset.value)
        malformed ||= (not (operand.offset.value % alignment).zero?)
    end
    malformed
end

def arm64LowerMalformedLoadStoreAddresses(list)
    newList = []

    list.each {
        | node |
        if node.is_a? Instruction
            if node.opcode =~ /^storepair/
                if isMalformedArm64LoadStorePairAddress(node.opcode, node.operands[2])
                    address = node.operands[2]
                    tmp = Tmp.new(codeOrigin, :gpr)
                    newList << Instruction.new(node.codeOrigin, "move", [address.offset, tmp])
                    newList << Instruction.new(node.codeOrigin, node.opcode, [node.operands[0], node.operands[1], BaseIndex.new(node.codeOrigin, address.base, tmp, Immediate.new(codeOrigin, 1), Immediate.new(codeOrigin, 0))], node.annotation)
                else
                    newList << node
                end
            elsif node.opcode =~ /^loadpair/
                if isMalformedArm64LoadStorePairAddress(node.opcode, node.operands[0])
                    address = node.operands[0]
                    tmp = Tmp.new(codeOrigin, :gpr)
                    newList << Instruction.new(node.codeOrigin, "move", [address.offset, tmp])
                    newList << Instruction.new(node.codeOrigin, node.opcode, [BaseIndex.new(node.codeOrigin, address.base, tmp, Immediate.new(codeOrigin, 1), Immediate.new(codeOrigin, 0)), node.operands[1], node.operands[2]], node.annotation)
                else
                    newList << node
                end
            elsif node.opcode =~ /^store/ and isMalformedArm64LoadStoreAddress(node.opcode, node.operands[1])
                address = node.operands[1]
                tmp = Tmp.new(codeOrigin, :gpr)
                newList << Instruction.new(node.codeOrigin, "move", [address.offset, tmp])
                newList << Instruction.new(node.codeOrigin, node.opcode, [node.operands[0], BaseIndex.new(node.codeOrigin, address.base, tmp, Immediate.new(codeOrigin, 1), Immediate.new(codeOrigin, 0))], node.annotation)
            elsif node.opcode =~ /^load/ and not isArm64IndexedLoadStore(node.opcode) and isMalformedArm64LoadStoreAddress(node.opcode, node.operands[0])
                address = node.operands[0]
                tmp = Tmp.new(codeOrigin, :gpr)
                newList << Instruction.new(node.codeOrigin, "move", [address.offset, tmp])
                newList << Instruction.new(node.codeOrigin, node.opcode, [BaseIndex.new(node.codeOrigin, address.base, tmp, Immediate.new(codeOrigin, 1), Immediate.new(codeOrigin, 0)), node.operands[1]], node.annotation)
            else
                newList << node
            end
        else
            newList << node
        end
    }
    newList
end

def arm64LowerLabelReferences(list)
    newList = []
    list.each {
        | node |
        if node.is_a? Instruction
            case node.opcode
            when "loadi", "loadis", "loadp", "loadq", "loadb", "loadbsi", "loadbsq", "loadh", "loadhsi", "loadhsq", "leap", "loadd", "loadf", "loadv"
                labelRef = node.operands[0]
                if labelRef.is_a? LabelReference
                    dest = node.operands[1]
                    addrReg = (dest.is_a?(FPRegisterID) or dest.is_a?(VecRegisterID) or (dest.is_a?(Tmp) and dest.kind == :fpr)) ? Tmp.new(node.codeOrigin, :gpr) : dest
                    newList << Instruction.new(codeOrigin, "globaladdr", [LabelReference.new(node.codeOrigin, labelRef.label), addrReg])
                    if node.opcode != "leap" or labelRef.offset != 0
                        newList << Instruction.new(codeOrigin, node.opcode, [Address.new(node.codeOrigin, addrReg, Immediate.new(node.codeOrigin, labelRef.offset)), dest])
                    end
                else
                    newList << node
                end
            else
                newList << node
            end
        else
            newList << node
        end
    }
    newList
end

def arm64LowerTransfers(list)
    newList = []
    list.each {
        | node |
        if node.is_a? Instruction
            case node.opcode
            when "transferi", "transferq", "transferp"
                suffix = node.opcode[-1, 1]
                tmp = Tmp.new(node.codeOrigin, :gpr)
                newList << Instruction.new(node.codeOrigin, "load" + suffix, [node.operands[0], tmp], node.annotation)
                newList << Instruction.new(node.codeOrigin, "store" + suffix, [tmp, node.operands[1]], node.annotation)
            else
                newList << node
            end
        else
            newList << node
        end
    }
    newList
end

def arm64CheckNoFallThrough(list, section, location)
    last = list.reverse_each.find { | node | node.is_a? Instruction or node.is_a? Label or node.is_a? LocalLabel }
    return if last.nil?
    return if last.is_a? Instruction and (last.opcode == "section" or last.opcode == "break" or not hasFallThrough(last.opcode))
    raise "Control can fall through the end of section #{section} at #{location}: end the code before it with jmp, ret or break"
end

# Also runs on the sequences that an instruction lowers itself to, in the middle of a section.
def arm64BranchToOtherSectionsThroughVeneers(list)
    section = $asm.section
    list.each {
        | node |
        if node.is_a? Instruction and node.opcode == "section"
            section = node.operands[0].value
        elsif node.is_a? Label
            node.section = section
        end
    }

    newList = []
    veneers = {}
    veneerCount = 0
    section = $asm.section
    putVeneers = lambda {
        veneers.each {
            | target, veneer |
            newList << veneer
            newList << Instruction.new(veneer.codeOrigin, "jmp", [LabelReference.new(veneer.codeOrigin, target)])
        }
        veneers = {}
    }
    list.each {
        | node |
        if node.is_a? Instruction and node.opcode == "section"
            arm64CheckNoFallThrough(newList, section, node.codeOriginString)
            putVeneers.call
            section = node.operands[0].value
        elsif node.is_a? Instruction and isBranch(node.opcode) and node.operands.last.is_a? LabelReference
            target = node.operands.last.label
            if target.section and target.section != section
                unless veneers[target]
                    veneerCount += 1
                    veneers[target] = Label.forName(node.codeOrigin, "#{target.name}_veneer_#{veneerCount}", true)
                    veneers[target].section = section
                end
                node = Instruction.new(node.codeOrigin, node.opcode, node.operands[0..-2] + [LabelReference.new(node.codeOrigin, veneers[target])], node.annotation)
            end
        end
        newList << node
    }
    unless veneers.empty?
        arm64CheckNoFallThrough(newList, section, "the end of the code")
        putVeneers.call
    end
    newList
end

def arm64FixSpecialRegisterArithmeticMode(list)
    newList = []
    def usesSpecialRegister(node)
        node.children.any? {
            |operand|
            if operand.is_a? RegisterID and operand.name =~ /sp/
                true
            elsif operand.is_a? Address or operand.is_a? BaseIndex
                usesSpecialRegister(operand)
            else
                false
            end
        }
    end


    list.each {
        | node |
        if node.is_a? Instruction
            case node.opcode
            when "addp", "subp", "mulp", "divp", "leap"
                if not $currentSettings["ADDRESS64"] and usesSpecialRegister(node)
                    newOpcode = node.opcode.sub(/(.*)p/, '\1q')
                    node = Instruction.new(node.codeOrigin, newOpcode, node.operands, node.annotation)
                end
            when /^bp/
                if not $currentSettings["ADDRESS64"] and usesSpecialRegister(node)
                    newOpcode = node.opcode.sub(/^bp(.*)/, 'bq\1')
                    node = Instruction.new(node.codeOrigin, newOpcode, node.operands, node.annotation)
                end
            end
        end
        newList << node
    }
    newList
end

# A label gets a BTI if C++ can name it or the code takes its address. Consecutive labels share one, because code relies on their addresses being equal.
# A jmp with a tag is a tail call.
def arm64InsertBTI(list)
    addressTakenLabels = Set.new
    list.each {
        | node |
        next unless node.is_a? Instruction
        next if isBranch(node.opcode) or ["jmp", "call"].include?(node.opcode)
        node.operands.each {
            | operand |
            raise "The address of a local label is taken at #{node.codeOriginString}" if operand.is_a? LocalLabelReference
            addressTakenLabels << operand.label if operand.is_a? LabelReference
        }
    }
    isOnlyJumpedTo = lambda { | label | label.alignTo or label.name =~ /\A_llint_(aot_)?op_|_return_location(_wide16|_wide32)?\z/ }

    newList = []
    pendingLabels = []
    list.each {
        | node |
        if node.is_a? Label
            pendingLabels << node if node.global? or addressTakenLabels.include?(node)
        elsif node.is_a? Instruction or node.is_a? LocalLabel
            isCode = (node.is_a? LocalLabel or node.opcode != "section")
            if isCode and not pendingLabels.empty?
                newList << Instruction.new(node.codeOrigin, pendingLabels.all?(&isOnlyJumpedTo) ? "indirectJumpTarget" : "indirectCallOrJumpTarget", [])
            end
            pendingLabels = []
            if node.is_a? Instruction and node.opcode == "jmp" and node.operands.size > 1 and not node.operands[0].label?
                target = SpecialRegister.new("x16")
                newList << Instruction.new(node.codeOrigin, node.operands[0].address? ? "loadp" : "move", [node.operands[0], target])
                node = Instruction.new(node.codeOrigin, "indirectTailCall", [], node.annotation)
            end
        end
        newList << node
    }
    newList
end

# The rules for which immediates are valid for and/or/xor/tst instructions are fairly involved, see https://dinfuehr.github.io/blog/encoding-of-immediate-values-on-aarch64/
def arm64BuildValidLogicalImmediates
    valid64 = {}
    valid32 = {}
    rotate = lambda { |value, n, size|
        mask = (1 << size) - 1
        shiftedValue = value << n
        (shiftedValue & mask) | ((shiftedValue & ~mask) >> size)
    }
    replicate = lambda { |value, size, targetSize|
        until size == targetSize do
            value = value | (value << size)
            size *= 2
        end
        value
    }
    size = 2
    until size > 64 do
        for numberOfOnes in 1..(size - 1) do
            for rotation in 0..(size - 1) do
                immediate = (1 << numberOfOnes) - 1
                immediate = rotate.call(immediate, rotation, size)
                imm64 = replicate.call(immediate, size, 64)
                valid64[imm64] = true
                valid64[imm64 - (1 << 64)] = true if imm64 >= (1 << 63)
                if size <= 32
                    imm32 = replicate.call(immediate, size, 32)
                    valid32[imm32] = true
                    valid32[imm32 - (1 << 32)] = true if imm32 >= (1 << 31)
                end
            end
        end
        size *= 2
    end
    [valid64, valid32]
end

ARM64_VALID_LOGICAL_IMMEDIATES_64, ARM64_VALID_LOGICAL_IMMEDIATES_32 = arm64BuildValidLogicalImmediates

class Sequence
    def getModifiedListARM64(result = @list)
        result = arm64InsertBTI(result) if $currentSettings["BRANCH_TARGET_IDENTIFICATION"]
        result = riscDropTags(result)
        getModifiedListARM64Common(result)
    end
    def getModifiedListARM64Common(result = @list)
        result = arm64BranchToOtherSectionsThroughVeneers(result)
        result = riscLowerNot(result)
        result = riscLowerSimpleBranchOps(result)

        result = $currentSettings["ADDRESS64"] ? riscLowerHardBranchOps64(result) : riscLowerHardBranchOps(result)
        result = riscLowerShiftOps(result)
        result = arm64LowerTransfers(result)
        result = arm64LowerMalformedLoadStoreAddresses(result)
        result = arm64LowerLabelReferences(result)
        result = riscLowerMalformedAddresses(result) {
            | node, address |
            next true if isArm64IndexedLoadStore(node.opcode)
            isLoadStorePairOp = false
            case node.opcode
            when "loadb", "loadbsi", "loadbsq", "storeb", /^bb/, /^btb/, /^cb/, /^tb/, "loadlinkacqb", "storecondrelb", /^atomic[a-z]+b$/
                size = 1
            when "loadh", "loadhsi", "loadhsq", "orh", "storeh", "loadlinkacqh", "storecondrelh", /^atomic[a-z]+h$/
                size = 2
            when "loadi", "loadis", "storei", "addi", "andi", "lshifti", "muli", "negi",
                "noti", "ori", "rshifti", "urshifti", "subi", "xori", /^bi/, /^bti/,
                /^ci/, /^ti/, "addis", "subis", "mulis", "smulli", "leai", "loadf", "storef", "loadlinkacqi", "storecondreli",
                /^atomic[a-z]+i$/, "transferi"
                size = 4
            when "loadp", "storep", "loadq", "storeq", "loadqinc", "loadd", "stored", "lshiftp", "lshiftq", "negp", "negq", "rshiftp", "rshiftq",
                "urshiftp", "urshiftq", "addp", "addq", "mulp", "mulq", "andp", "andq", "orp", "orq", "subp", "subq", "xorp", "xorq", "addd",
                "divd", "subd", "muld", "sqrtd", /^bp/, /^bq/, /^btp/, /^btq/, /^cp/, /^cq/, /^tp/, /^tq/, /^bd/, "transferq", "transferp",
                "jmp", "call", "leap", "leaq", "loadlinkacqq", "storecondrelq", /^atomic[a-z]+q$/, "loadv", "storev"
                size = $currentSettings["ADDRESS64"] ? 8 : 4
            when "loadpairi", "storepairi"
                size = 4
                isLoadStorePairOp = true
            when "loadpairq", "loadpairp", "storepairq", "storepairp", "loadpaird", "storepaird"
                size = 8
                isLoadStorePairOp = true
            when "loadpairv", "storepairv"
                size = 16
                isLoadStorePairOp = true
            else
                raise "Bad instruction #{node.opcode} for heap access at #{node.codeOriginString}: #{node.dump}"
            end
            
            if address.is_a? BaseIndex
                registerOffsetForm = $currentSettings["ADDRESS64"] &&
                    !isLoadStorePairOp &&
                    node.opcode !~ /^atomic|^loadlinkacq|^storecondrel|^loadv$|^storev$/
                address.offset.value == 0 and
                    (node.opcode =~ /^lea/ or
                     (registerOffsetForm and (address.scaleValue == 1 or address.scaleValue == size)))
            elsif address.is_a? Address
                if isLoadStorePairOp
                    not isMalformedArm64LoadStorePairAddress(node.opcode, address)
                else
                    not isMalformedArm64LoadStoreAddress(node.opcode, address)
                end
            else
                false
            end
        }

        result = riscLowerMisplacedImmediates(result, ["storeb", "storeh", "storei", "storep", "storeq"])

        result = riscLowerMalformedImmediates(result, 0..4095, ARM64_VALID_LOGICAL_IMMEDIATES_64, ARM64_VALID_LOGICAL_IMMEDIATES_32)

        result = riscLowerMisplacedAddresses(result)
        result = riscLowerMalformedAddresses(result) {
            | node, address |
            case node.opcode
            when *ARM64_INDEXED_LOAD_STORE_OFFSETS.keys
                true
            when /^loadpair/, /^storepair/
                not address.is_a? Address or not isMalformedArm64LoadStorePairAddress(node.opcode, address)
            when /^loadlinkacq/, /^storecondrel/, /^atomic/
                not address.is_a? Address or address.offset.value == 0
            when /^load/, /^store/, /^transfer/
                not address.is_a? Address or not isMalformedArm64LoadStoreAddress(node.opcode, address)
            when /^lea/
                true
            else
                raise "Bad instruction #{node.opcode} for heap access at #{node.codeOriginString}"
            end
        }
        result = riscLowerTest(result) {
            | node |
            not arm64TestBitBranchOperands(node.opcode, node.operands).nil? or
                not arm64TestLogicalImmBranchOperands(node.opcode, node.operands).nil?
        }
        result = arm64FixSpecialRegisterArithmeticMode(result)
        result = assignRegistersToTemporaries(result, :gpr, ARM64_EXTRA_GPRS)
        result = assignRegistersToTemporaries(result, :fpr, ARM64_EXTRA_FPRS)
        return result
    end
end

def arm64Operands(operands, kinds)
    if kinds.is_a? Array
        raise "Mismatched operand lists: #{operands.inspect} and #{kinds.inspect}" if operands.size != kinds.size
    else
        kinds = operands.map{ kinds }
    end
    (0...operands.size).map {
        | index |
        operands[index].arm64Operand(kinds[index])
    }.join(', ')
end

def arm64FlippedOperands(operands, kinds)
    if kinds.is_a? Array
        kinds = [kinds[-1]] + kinds[0..-2]
    end
    arm64Operands([operands[-1]] + operands[0..-2], kinds)
end

# TAC = three address code.
def arm64TACOperands(operands, kind)
    if operands.size == 3
        return arm64FlippedOperands(operands, kind)
    end
    
    raise unless operands.size == 2
    
    return operands[1].arm64Operand(kind) + ", " + arm64FlippedOperands(operands, kind)
end

def emitARM64AddShift(opcode, operands, kind)
    raise unless operands.size == 4
    raise unless operands[0].register?
    raise unless operands[1].register?
    raise unless operands[3].register?
    raise unless operands[2].immediate?

    regs = [operands[3], operands[0], operands[1]]

    $asm.puts "#{opcode} #{arm64Operands(regs, kind)}, lsl \##{operands[2].value}"

end

def emitARM64Add(opcode, operands, kind)
    if operands.size == 3
        raise unless operands[1].register?
        raise unless operands[2].register?
        
        if operands[0].immediate?
            if operands[0].value == 0 and opcode !~ /s$/
                if operands[1] != operands[2]
                    $asm.puts "mov #{arm64FlippedOperands(operands[1..2], kind)}"
                end
            else
                $asm.puts "#{opcode} #{arm64Operands(operands.reverse, kind)}"
            end
            return
        end
        
        raise unless operands[0].register?
        $asm.puts "#{opcode} #{arm64FlippedOperands(operands, kind)}"
        return
    end
    
    raise unless operands.size == 2
    
    if operands[0].immediate? and operands[0].value == 0 and opcode !~ /s$/
        return
    end
    
    $asm.puts "#{opcode} #{arm64TACOperands(operands, kind)}"
end

def emitARM64Mul(opcode, operands, kind)
    if operands.size == 2 and operands[0].is_a? Immediate
        imm = operands[0].value
        if imm > 0 and isPowerOfTwo(imm)
            emitARM64LShift([Immediate.new(nil, Math.log2(imm).to_i), operands[1]], kind)
            return
        end
    end

    $asm.puts "madd #{arm64TACOperands(operands, kind)}, #{arm64GPRName('xzr', kind)}"
end

def emitARM64Sub(opcode, operands, kind)
    if operands.size == 3
        raise unless operands[0].register?
        raise unless operands[2].register?

        if operands[1].immediate?
            if operands[1].value == 0 and opcode !~ /s$/
                if operands[0] != operands[2]
                    $asm.puts "mov #{arm64FlippedOperands([operands[0], operands[2]], kind)}"
                end
                return
            end
        end
    end

    if operands.size == 2
        if operands[0].immediate? and operands[0].value == 0 and opcode !~ /s$/
            return
        end
    end

    emitARM64TAC(opcode, operands, kind)
end

def emitARM64Unflipped(opcode, operands, kind)
    $asm.puts "#{opcode} #{arm64Operands(operands, kind)}"
end

def emitARM64TAC(opcode, operands, kind)
    $asm.puts "#{opcode} #{arm64TACOperands(operands, kind)}"
end

def emitARM64LogicalTAC(opcode, operands, kind)
    width = (kind == :quad or (kind == :ptr and $currentSettings["ADDRESS64"])) ? 64 : 32
    mask = (1 << width) - 1
    if operands.size == 3 and operands[0].immediate?
        operands = [operands[1], operands[0], operands[2]]
    end
    if operands.size == 3 and operands[1].immediate?
        $asm.puts "#{opcode} #{operands[2].arm64Operand(kind)}, #{operands[0].arm64Operand(kind)}, \#0x#{(operands[1].value & mask).to_s(16)}"
        return
    end
    if operands.size == 2 and operands[0].immediate?
        $asm.puts "#{opcode} #{operands[1].arm64Operand(kind)}, #{operands[1].arm64Operand(kind)}, \#0x#{(operands[0].value & mask).to_s(16)}"
        return
    end
    emitARM64TAC(opcode, operands, kind)
end

def emitARM64Div(opcode, operands, kind)
    if operands.size == 2
        operands = [operands[1], operands[1], operands[0]]
    elsif operands.size == 3
        operands = [operands[2], operands[1], operands[0]]
    else
        raise
    end
    $asm.puts "#{opcode} #{arm64Operands(operands, kind)}"
end

def emitARM64TACWithOperandSuffix(opcode, operands, kind)
    raise unless [:float, :double].include? kind
    size = kind == :float ? 8 : 16
    operands = operands.map { |operand|
        raise unless operand.is_a? FPRegisterID
        "#{operand.arm64Operand(:vector)}.#{size}b"
    }
    if operands.length == 2
      operands = [operands[1], operands[1], operands[0]]
    else
      raise unless operands.length == 3
      operands = [operands[2], operands[0], operands[1]]
    end
    $asm.puts "#{opcode} #{operands.join(", ")}"
end

def emitARM64(opcode, operands, kind)
    $asm.puts "#{opcode} #{arm64FlippedOperands(operands, kind)}"
end

def emitARM64Access(opcode, opcodeNegativeOffset, register, memory, kind)
    if memory.is_a? Address and memory.offset.value < 0
        raise unless -256 <= memory.offset.value
        $asm.puts "#{opcodeNegativeOffset} #{register.arm64Operand(kind)}, #{memory.arm64Operand(kind)}"
        return
    end

    $asm.puts "#{opcode} #{register.arm64Operand(kind)}, #{memory.arm64Operand(kind)}"
end

def arm64BitSizeForKind(kind)
    case kind
    when :word
        32
    when :ptr
        $currentSettings["ADDRESS64"] ? 64 : 32
    when :quad
        64
    else
        raise "Unexpected shift kind #{kind}"
    end
end

def emitARM64Shift(opcodeRegs, opcodeImmediate, operands, kind)
    bitSize = arm64BitSizeForKind(kind)
    if operands.size == 3 and operands[1].immediate?
        maskedAmount = operands[1].value & (bitSize - 1)
        if maskedAmount == 0
            $asm.puts "mov #{operands[2].arm64Operand(kind)}, #{operands[0].arm64Operand(kind)}"
            return
        end
        magicNumbers = yield maskedAmount
        $asm.puts "#{opcodeImmediate} #{operands[2].arm64Operand(kind)}, #{operands[0].arm64Operand(kind)}, \##{magicNumbers[0]}, \##{magicNumbers[1]}"
        return
    end
    
    if operands.size == 2 and operands[0].immediate?
        maskedAmount = operands[0].value & (bitSize - 1)
        if maskedAmount == 0
            if bitSize == 32
                $asm.puts "mov #{operands[1].arm64Operand(kind)}, #{operands[1].arm64Operand(kind)}"
            end
            return
        end
        magicNumbers = yield maskedAmount
        $asm.puts "#{opcodeImmediate} #{operands[1].arm64Operand(kind)}, #{operands[1].arm64Operand(kind)}, \##{magicNumbers[0]}, \##{magicNumbers[1]}"
        return
    end
    
    emitARM64TAC(opcodeRegs, operands, kind)
end

def emitARM64LShift(operands, kind)
    emitARM64Shift("lslv", "ubfm", operands, kind) {
        | value |
        case kind
        when :word
            [32 - value, 31 - value]
        when :ptr
            bitSize = $currentSettings["ADDRESS64"] ? 64 : 32
            [bitSize - value, bitSize - 1 - value]
        when :quad
            [64 - value, 63 - value]
        end
    }
end

def emitARM64Branch(opcode, operands, kind, branchOpcode)
    emitARM64Unflipped(opcode, operands[0..-2], kind)
    $asm.puts "#{branchOpcode} #{operands[-1].asmLabel}"
end

def arm64TestBitBranchOperands(opcode, operands)
    return nil unless opcode =~ /^bt[ibpq]n?z$/ and operands.size == 3 and operands[2].is_a? LocalLabelReference
    if operands[0].immediate? and operands[1].register?
        mask = operands[0]
        register = operands[1]
    elsif operands[1].immediate? and operands[0].register?
        register = operands[0]
        mask = operands[1]
    else
        return nil
    end
    return nil unless isPowerOfTwo(mask.value)
    [register, mask.value.bit_length - 1, operands[2]]
end

def arm64TestLogicalImmBranchOperands(opcode, operands)
    return nil unless opcode =~ /^bt([ibpq])n?z$/ and operands.size == 3 and operands[2].is_a? LocalLabelReference
    sizeChar = $1
    if operands[0].immediate? and operands[1].register?
        mask = operands[0]
        register = operands[1]
    elsif operands[1].immediate? and operands[0].register?
        register = operands[0]
        mask = operands[1]
    else
        return nil
    end
    validSet = (sizeChar == "q" or (sizeChar == "p" and $currentSettings["ADDRESS64"])) \
        ? ARM64_VALID_LOGICAL_IMMEDIATES_64 \
        : ARM64_VALID_LOGICAL_IMMEDIATES_32
    return nil unless validSet.include?(mask.value)
    [register, mask, operands[2]]
end

def emitARM64TestBitBranch(opcode, operands, kind)
    width = (kind == :quad or (kind == :ptr and $currentSettings["ADDRESS64"])) ? 64 : 32
    if (bitBranch = arm64TestBitBranchOperands(opcode, operands))
        register, bit, label = bitBranch
        raise "Bit #{bit} does not fit in #{width} bits" unless bit < width
        $asm.puts "#{opcode =~ /nz$/ ? "tbnz" : "tbz"} #{register.arm64Operand(bit < 32 ? :word : :quad)}, ##{bit}, #{label.asmLabel}"
    else
        register, mask, label = arm64TestLogicalImmBranchOperands(opcode, operands)
        $asm.puts "tst #{register.arm64Operand(kind)}, \#0x#{(mask.value & ((1 << width) - 1)).to_s(16)}"
        $asm.puts "#{opcode =~ /nz$/ ? "b.ne" : "b.eq"} #{label.asmLabel}"
    end
end

def emitARM64CompareFP(operands, kind, compareCode)
    emitARM64Unflipped("fcmp", operands[0..-2], kind)
    $asm.puts "cset #{operands[-1].arm64Operand(:word)}, #{compareCode}"
end

def emitARM64Compare(operands, kind, compareCode)
    emitARM64Unflipped("subs #{arm64GPRName('xzr', kind)}, ", operands[0..-2], kind)
    $asm.puts "csinc #{operands[-1].arm64Operand(:word)}, wzr, wzr, #{compareCode}"
end

def emitARM64MoveImmediate(value, target)
    numberOfFilledHalfWords = 0
    numberOfZeroHalfWords = 0
    [48, 32, 16, 0].each {
        | shift |
        currentValue = (value >> shift) & 0xffff
        if currentValue == 0xffff
            numberOfFilledHalfWords += 1
        end
        if currentValue == 0
            numberOfZeroHalfWords += 1
        end
    }
    fillOtherHalfWordsWithOnes = (numberOfFilledHalfWords > numberOfZeroHalfWords)

    first = true
    [48, 32, 16, 0].each {
        | shift |
        currentValue = (value >> shift) & 0xffff
        next if currentValue == (fillOtherHalfWordsWithOnes ? 0xffff : 0) and (shift != 0 or !first)
        if first
            if fillOtherHalfWordsWithOnes
                shift.zero? \
                    ? ($asm.puts "movn #{target.arm64Operand(:quad)}, \##{(~currentValue) & 0xffff}")
                    : ($asm.puts "movn #{target.arm64Operand(:quad)}, \##{(~currentValue) & 0xffff}, lsl \##{shift}")
            else
                shift.zero? \
                    ? ($asm.puts "movz #{target.arm64Operand(:quad)}, \##{currentValue}")
                    : ($asm.puts "movz #{target.arm64Operand(:quad)}, \##{currentValue}, lsl \##{shift}")
            end
            first = false
        else
            shift.zero? \
                ? ($asm.puts "movk #{target.arm64Operand(:quad)}, \##{currentValue}")
                : ($asm.puts "movk #{target.arm64Operand(:quad)}, \##{currentValue}, lsl \##{shift}")
        end
    }
end

# ARM64Assembler::putSigningLinkRegister() for what lies between the quotes of a string of C.
def arm64SigningLinkRegister(text)
    lines = text.gsub("\\t", " ").gsub(%r{/\*.*?\*/}, " ").split(/\\[nr]/)
    lines.flat_map { | line | line.sub(%r{//.*}, "").split(";") }.map(&:strip).reject(&:empty?).flat_map { | instruction | arm64InstructionSigningLinkRegister(instruction) }
end

def arm64InstructionSigningLinkRegister(instruction)
    sign, authenticate, strip, validate = "hint #27", "hint #31", "hint #7", "ldrb wzr, [x30]" # PACIBSP, AUTIBSP, XPACLRI
    linkRegister = /\b(?:[wx]30|lr)\b/i
    numberIn = lambda { | text | text =~ /\A[,\s]*#?(-?(?:0x\h+|0|[1-9]\d*))\z/i && Integer($1) }
    return [$1, *arm64SigningLinkRegister($2)] if instruction =~ /\A([^\s:,#\[]+\s*:)\s*(\S.*)\z/
    mnemonic, operands = instruction.split(nil, 2)
    hint = numberIn[operands] if mnemonic =~ /\Ahint\z/i
    return [] if mnemonic =~ /\A(?:pac(?!ga)|aut|xpac)/i or [7, 8, 10, 12, 14, *24..31].include? hint or instruction == validate
    return [instruction] if operands !~ linkRegister or mnemonic =~ /\A(?:br|blr|ret|cb[a-z]+|tbn?z|cc?m[pn]|tst|prfu?m)\z/i

    registersIn = lambda { | text | text.scan(/\b(?:[wx]\d+|[bhsdqvz]\d+|w?sp|fp|lr|ip[01])\b/i) }
    data, address, behind = operands.match(/\A(.*?)(?:,\s*\[(.*)\](.*))?\z/).captures
    unless address
        compares = mnemonic =~ /\A(?:add|sub|and|bic)s\z/i && data =~ /\A[wx]zr\b/i
        computes = mnemonic =~ /\A(?:adrp?|mov[knz]?|mvn|(?:add|sub|adc|sbc|neg|ngc|and|bic)s?|or[nr]|eo[nr]|ls[lr]|asr|ror|extr|[su]?bf[a-z]+|[su]xt[bhw]|cs?(?:el|etm?|inc|inv|neg)|rbit|rev\d*|cl[sz])\z/i
        isMadeOfItselfAndConstants = computes && registersIn[data].all?(linkRegister)
        return compares || isMadeOfItselfAndConstants ? [instruction] : [sign, instruction, authenticate, validate]
    end
    return [instruction] if data !~ linkRegister and registersIn[behind].empty?

    isLoad = mnemonic =~ /\Ald/i
    isIt = data.split(/,\s*/).map { | register | register.match?(/\A(?:x30|lr)\z/i) }
    base, offset = address.split(/,\s*/, 2)
    index = offset if offset =~ /\A(?:[wx]|fp|lr)/i
    offsetBefore = offset && !index ? numberIn[offset] : 0
    step = behind.empty? ? 0 : behind.strip == "!" ? offsetBefore : numberIn[behind]
    unless mnemonic =~ /\A(?:ld|st)(?:[ut]?r|n?p)\z/i and isIt.any? and offsetBefore and step and not (isLoad and address =~ linkRegister)
        return [sign, instruction, strip] if mnemonic =~ /\Ast(?:[ut]?r[bh]?|n?p)\z/i
        copiesNothingOut = mnemonic =~ /\Ald(?:(?:ap)?[ut]?r(?:s?[bhw])?|t?n?p|psw|ra[ab])\z/i || (mnemonic =~ /\A(?:ld|st)[1-4]r?\z/i && base =~ linkRegister)
        return [*(sign unless copiesNothingOut), instruction, authenticate, validate]
    end
    offsetAfter = offsetBefore - step
    baseIsStackPointer = base =~ /\Asp\z/i
    if baseIsStackPointer and not index and isIt.index(true) == isIt.size - 1 and (isLoad ? offsetAfter : offsetBefore) + 8 * isIt.size == 0
        return isLoad ? [instruction, authenticate, validate] : [sign, instruction, strip]
    end

    add = lambda {
        | to, from, distance |
        next ["#{distance < 0 ? "sub" : "add"} #{to}, #{from}, ##{distance.abs}"] if distance < 0x1000
        ["add #{to}, #{from}, ##{distance >> 12}, lsl #12", "add #{to}, #{to}, ##{distance & 0xfff}"]
    }
    withAddressBehindWordInX16 = lambda {
        | offsetOfWord, *middle |
        ["stp x16, x17, [sp, #-16]!", *("add x16, #{base}, #{index}" if index), *add["x16", index ? "x16" : base, offsetOfWord + 8 + (baseIsStackPointer ? 16 : 0)], *middle, "ldp x16, x17, [sp], #16"]
    }
    rest = "#{mnemonic} #{data.gsub(linkRegister, "xzr")}, [#{address}]#{behind}"
    if isLoad
        rest = step.zero? ? [] : add[base, base, step] if registersIn[data].all?(linkRegister)
        return [*withAddressBehindWordInX16[offsetBefore + 8 * isIt.index(true), "ldur x17, [x16, #-8]", "hint #14", "mov x30, x17"], *rest, validate] # AUTIB1716
    end
    [rest, *isIt.each_index.select { | i | isIt[i] }.flat_map { | i | withAddressBehindWordInX16[offsetAfter + 8 * i, "mov x17, x30", "hint #10", "stur x17, [x16, #-8]"] }] # PACIB1716
end

class Instruction
    def lowerARM64
        case opcode
        when "beginSigningLinkRegister", "endSigningLinkRegister"
            isOn = opcode == "beginSigningLinkRegister" && $currentSettings["RETURN_ADDRESS_SIGNING"]
            $asm.rewriteInstruction = isOn ? method(:arm64SigningLinkRegister) : nil
        when "indirectJumpTarget"
            $asm.puts "hint #36" # BTI j
        when "indirectCallOrJumpTarget"
            $asm.puts "hint #38" # BTI jc
        when "indirectTailCall"
            $asm.puts "br x16"
        when 'addi'
            emitARM64Add("add", operands, :word)
        when 'addis'
            emitARM64Add("adds", operands, :word)
        when 'addp'
            emitARM64Add("add", operands, :ptr)
        when 'addps'
            emitARM64Add("adds", operands, :ptr)
        when 'addq'
            emitARM64Add("add", operands, :quad)
        when 'addlshiftp'
            emitARM64AddShift("add", operands, :quad)
        when 'orlshifti'
            emitARM64AddShift("orr", operands, :word)
        when 'addqs'
            emitARM64Add("adds", operands, :quad)
        when 'subqs'
            emitARM64Sub("subs", operands, :quad)
        when "adcq"
            emitARM64TAC("adc", operands, :quad)
        when "sbcq"
            emitARM64TAC("sbc", operands, :quad)
        when "smulhq"
            emitARM64TAC("smulh", operands, :quad)
        when "umulhq"
            emitARM64TAC("umulh", operands, :quad)
        when "andi"
            emitARM64LogicalTAC("and", operands, :word)
        when "andp"
            emitARM64LogicalTAC("and", operands, :ptr)
        when "andq"
            emitARM64LogicalTAC("and", operands, :quad)
        when "ori"
            emitARM64LogicalTAC("orr", operands, :word)
        when "orp"
            emitARM64LogicalTAC("orr", operands, :ptr)
        when "orq"
            emitARM64LogicalTAC("orr", operands, :quad)
        when "orh"
            emitARM64LogicalTAC("orr", operands, :word) # not :half because 16-bit registers don't exist on ARM.
        when "xori"
            emitARM64LogicalTAC("eor", operands, :word)
        when "xorp"
            emitARM64LogicalTAC("eor", operands, :ptr)
        when "xorq"
            emitARM64LogicalTAC("eor", operands, :quad)
        when 'divi'
            emitARM64Div("udiv", operands, :word)
        when 'divis'
            emitARM64Div("sdiv", operands, :word)
        when 'divq'
            emitARM64Div("udiv", operands, :quad)
        when 'divqs'
            emitARM64Div("sdiv", operands, :quad)
        when "lshifti"
            emitARM64LShift(operands, :word)
        when "lshiftp"
            emitARM64LShift(operands, :ptr)
        when "lshiftq"
            emitARM64LShift(operands, :quad)
        when "rshifti"
            emitARM64Shift("asrv", "sbfm", operands, :word) {
                | value |
                [value, 31]
            }
        when "rshiftp"
            emitARM64Shift("asrv", "sbfm", operands, :ptr) {
                | value |
                bitSize = $currentSettings["ADDRESS64"] ? 64 : 32
                [value, bitSize - 1]
            }
        when "rshiftq"
            emitARM64Shift("asrv", "sbfm", operands, :quad) {
                | value |
                [value, 63]
            }
        when "urshifti"
            emitARM64Shift("lsrv", "ubfm", operands, :word) {
                | value |
                [value, 31]
            }
        when "urshiftp"
            emitARM64Shift("lsrv", "ubfm", operands, :ptr) {
                | value |
                bitSize = $currentSettings["ADDRESS64"] ? 64 : 32
                [value, bitSize - 1]
            }
        when "urshiftq"
            emitARM64Shift("lsrv", "ubfm", operands, :quad) {
                | value |
                [value, 63]
            }
        when "muli"
            emitARM64Mul('mul', operands, :word)
        when "mulp"
            emitARM64Mul('mul', operands, :ptr)
        when "mulq"
            emitARM64Mul('mul', operands, :quad)
        when "subi"
            emitARM64Sub("sub", operands, :word)
        when "subp"
            emitARM64Sub("sub", operands, :ptr)
        when "subq"
            emitARM64Sub("sub", operands, :quad)
        when "subis"
            emitARM64Sub("subs", operands, :word)
        when "negi"
            $asm.puts "sub #{operands[0].arm64Operand(:word)}, wzr, #{operands[0].arm64Operand(:word)}"
        when "negp"
            $asm.puts "sub #{operands[0].arm64Operand(:ptr)}, #{arm64GPRName('xzr', :ptr)}, #{operands[0].arm64Operand(:ptr)}"
        when "negq"
            $asm.puts "sub #{operands[0].arm64Operand(:quad)}, xzr, #{operands[0].arm64Operand(:quad)}"
        when "notq"
            $asm.puts "mvn #{operands[0].arm64Operand(:quad)}, #{operands[0].arm64Operand(:quad)}"
        when "loadi"
            emitARM64Access("ldr", "ldur", operands[1], operands[0], :word)
        when "loadis"
            emitARM64Access("ldrsw", "ldursw", operands[1], operands[0], :quad)
        when "loadp"
            emitARM64Access("ldr", "ldur", operands[1], operands[0], :ptr)
        when "loadq"
            emitARM64Access("ldr", "ldur", operands[1], operands[0], :quad)
        when "loadqinc"
            address = arm64IndexedLoadStoreAddress("loadqinc", operands[0])
            $asm.puts "ldr #{operands[1].arm64Operand(:quad)}, #{address.arm64Operand(:quad)}, #{operands[2].value}"
        when "loadbinc"
            address = arm64IndexedLoadStoreAddress("loadbinc", operands[0])
            $asm.puts "ldrb #{operands[1].arm64Operand(:word)}, #{address.arm64Operand(:word)}, #{operands[2].value}"
        when "loadbpreinc"
            address = arm64IndexedLoadStoreAddress("loadbpreinc", operands[0])
            $asm.puts "ldrb #{operands[1].arm64Operand(:word)}, [#{address.base.arm64Operand(:ptr)}, \##{address.offset.value}]!"
        when "storei"
            emitARM64Unflipped("str", operands, :word)
        when "storep"
            emitARM64Unflipped("str", operands, :ptr)
        when "storeq"
            emitARM64Unflipped("str", operands, :quad)
        when "loadb"
            emitARM64Access("ldrb", "ldurb", operands[1], operands[0], :word)
        when "loadbsi"
            emitARM64Access("ldrsb", "ldursb", operands[1], operands[0], :word)
        when "loadbsq"
            emitARM64Access("ldrsb", "ldursb", operands[1], operands[0], :quad)
        when "storeb"
            emitARM64Unflipped("strb", operands, :word)
        when "transferi"
            $asm.puts "// transferi"
            tmp = ARM64_EXTRA_GPRS[1]
            emitARM64Access("ldr", "ldur", tmp, operands[0], :word)
            emitARM64Unflipped("str", [tmp, operands[1]], :word)
        when "transferq"
            $asm.puts "// transferq"
            tmp = ARM64_EXTRA_GPRS[1]
            emitARM64Access("ldr", "ldur", tmp, operands[0], :quad)
            emitARM64Unflipped("str", [tmp, operands[1]], :quad)
        when "transferp"
            $asm.puts "// transferp"
            tmp = ARM64_EXTRA_GPRS[1]
            emitARM64Access("ldr", "ldur", tmp, operands[0], :ptr)
            emitARM64Unflipped("str", [tmp, operands[1]], :ptr)
        when "loadh"
            emitARM64Access("ldrh", "ldurh", operands[1], operands[0], :word)
        when "loadhsi"
            emitARM64Access("ldrsh", "ldursh", operands[1], operands[0], :word)
        when "loadhsq"
            emitARM64Access("ldrsh", "ldursh", operands[1], operands[0], :quad)
        when "storeh"
            emitARM64Unflipped("strh", operands, :word)
        when "loadd"
            emitARM64Access("ldr", "ldur", operands[1], operands[0], :double)
        when "stored"
            emitARM64Unflipped("str", operands, :double)
        when "loadv"
            emitARM64Access("ldr", "ldur", operands[1], operands[0], :vector_with_interpretation)
        when "storev"
            emitARM64Unflipped("str", operands, :vector_with_interpretation)
        when "addd"
            emitARM64TAC("fadd", operands, :double)
        when "divd"
            emitARM64TAC("fdiv", operands, :double)
        when "subd"
            emitARM64TAC("fsub", operands, :double)
        when "muld"
            emitARM64TAC("fmul", operands, :double)
        when "sqrtd"
            emitARM64("fsqrt", operands, :double)
        when "bdeq"
            emitARM64Branch("fcmp", operands, :double, "b.eq")
        when "bdneq"
            emitARM64Unflipped("fcmp", operands[0..1], :double)
            isUnordered = LocalLabel.unique(codeOrigin, "bdneq")
            $asm.puts "b.vs #{LocalLabelReference.new(codeOrigin, isUnordered).asmLabel}"
            $asm.puts "b.ne #{operands[2].asmLabel}"
            isUnordered.lower($activeBackend)
        when "bdgt"
            emitARM64Branch("fcmp", operands, :double, "b.gt")
        when "bdgteq"
            emitARM64Branch("fcmp", operands, :double, "b.ge")
        when "bdlt"
            emitARM64Branch("fcmp", operands, :double, "b.mi")
        when "bdlteq"
            emitARM64Branch("fcmp", operands, :double, "b.ls")
        when "bdequn"
            emitARM64Unflipped("fcmp", operands[0..1], :double)
            $asm.puts "b.vs #{operands[2].asmLabel}"
            $asm.puts "b.eq #{operands[2].asmLabel}"
        when "bdnequn"
            emitARM64Branch("fcmp", operands, :double, "b.ne")
        when "bdgtun"
            emitARM64Branch("fcmp", operands, :double, "b.hi")
        when "bdgtequn"
            emitARM64Branch("fcmp", operands, :double, "b.pl")
        when "bdltun"
            emitARM64Branch("fcmp", operands, :double, "b.lt")
        when "bdltequn"
            emitARM64Branch("fcmp", operands, :double, "b.le")
        when "btd2i"
            # FIXME: May be a good idea to just get rid of this instruction, since the interpreter
            # currently does not use it.
            raise "ARM64 does not support this opcode yet, #{codeOriginString}"
        when "td2i"
            emitARM64("fcvtzs", operands, [:double, :word])
        when "bcd2i"
            # Zero takes the branch, as on x86: it may be -0.
            scratch = ARM64_EXTRA_FPRS[0]
            emitARM64("fcvtzs", operands[0..1], [:double, :word])
            $asm.puts "cbz #{operands[1].arm64Operand(:word)}, #{operands[2].asmLabel}"
            emitARM64("scvtf", [operands[1], scratch], [:word, :double])
            emitARM64Branch("fcmp", [operands[0], scratch, operands[2]], :double, "b.ne")
        when "movdz"
            # FIXME: Remove it or support it.
            raise "ARM64 does not support this opcode yet, #{codeOriginString}"
        when "pop"
            operands.each_slice(2) {
                | ops |
                # Note that the operands are in the reverse order of the case for push.
                # This is due to the fact that order matters for pushing and popping, and 
                # on platforms that only push/pop one slot at a time they pop their 
                # arguments in the reverse order that they were pushed. In order to remain 
                # compatible with those platforms we assume here that that's what has been done.

                # So for example, if we did push(A, B, C, D), we would then pop(D, C, B, A).
                # But since the ordering of arguments doesn't change on arm64 between the stp and ldp 
                # instructions we need to flip flop the argument positions that were passed to us.
                $asm.puts "ldp #{ops[1].arm64Operand(:quad)}, #{ops[0].arm64Operand(:quad)}, [sp], #16"
            }
        when "popv"
            operands.each { 
                | op |
                $asm.puts "ldr #{op.arm64Operand(:vector_with_interpretation)}, [sp], #16"
            }
        when "push"
            operands.each_slice(2) {
                | ops |
                $asm.puts "stp #{ops[0].arm64Operand(:quad)}, #{ops[1].arm64Operand(:quad)}, [sp, #-16]!"
            }
        when "pushv"
            operands.each { 
                | op |
                $asm.puts "str #{op.arm64Operand(:vector_with_interpretation)}, [sp, #-16]!"
            }
        when "move"
            if operands[0].immediate?
                emitARM64MoveImmediate(operands[0].value, operands[1])
            elsif operands[0].arm64Operand(:quad) != operands[1].arm64Operand(:quad)
                emitARM64("mov", operands, :quad)
            end
        when "moved"
            emitARM64("fmov", operands, :double)
        when "sxi2p"
            emitARM64("sxtw", operands, [:word, :ptr])
        when "sxi2q"
            emitARM64("sxtw", operands, [:word, :quad])
        when "zxi2p"
            emitARM64("uxtw", operands, [:word, :ptr])
        when "zxi2q"
            emitARM64("uxtw", operands, [:word, :quad])
        when "sxb2i"
            emitARM64("sxtb", operands, [:word, :word])
        when "sxh2i"
            emitARM64("sxth", operands, [:word, :word])
        when "sxb2q", "sxb2p"
            emitARM64("sxtb", operands, [:word, :quad])
        when "sxh2q"
            emitARM64("sxth", operands, [:word, :quad])
        when "nop"
            $asm.puts "nop"
        when "bieq", "bbeq"
            if operands[0].immediate? and operands[0].value == 0
                $asm.puts "cbz #{operands[1].arm64Operand(:word)}, #{operands[2].asmLabel}"
            elsif operands[1].immediate? and operands[1].value == 0
                $asm.puts "cbz #{operands[0].arm64Operand(:word)}, #{operands[2].asmLabel}"
            else
                emitARM64Branch("subs wzr, ", operands, :word, "b.eq")
            end
        when "bpeq"
            if operands[0].immediate? and operands[0].value == 0
                $asm.puts "cbz #{operands[1].arm64Operand(:ptr)}, #{operands[2].asmLabel}"
            elsif operands[1].immediate? and operands[1].value == 0
                $asm.puts "cbz #{operands[0].arm64Operand(:ptr)}, #{operands[2].asmLabel}"
            else
                emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.eq")
            end
        when "bqeq"
            if operands[0].immediate? and operands[0].value == 0
                $asm.puts "cbz #{operands[1].arm64Operand(:quad)}, #{operands[2].asmLabel}"
            elsif operands[1].immediate? and operands[1].value == 0
                $asm.puts "cbz #{operands[0].arm64Operand(:quad)}, #{operands[2].asmLabel}"
            else
                emitARM64Branch("subs xzr, ", operands, :quad, "b.eq")
            end
        when "bineq", "bbneq"
            if operands[0].immediate? and operands[0].value == 0
                $asm.puts "cbnz #{operands[1].arm64Operand(:word)}, #{operands[2].asmLabel}"
            elsif operands[1].immediate? and operands[1].value == 0
                $asm.puts "cbnz #{operands[0].arm64Operand(:word)}, #{operands[2].asmLabel}"
            else
                emitARM64Branch("subs wzr, ", operands, :word, "b.ne")
            end
        when "bpneq"
            if operands[0].immediate? and operands[0].value == 0
                $asm.puts "cbnz #{operands[1].arm64Operand(:ptr)}, #{operands[2].asmLabel}"
            elsif operands[1].immediate? and operands[1].value == 0
                $asm.puts "cbnz #{operands[0].arm64Operand(:ptr)}, #{operands[2].asmLabel}"
            else
                emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.ne")
            end
        when "bqneq"
            if operands[0].immediate? and operands[0].value == 0
                $asm.puts "cbnz #{operands[1].arm64Operand(:quad)}, #{operands[2].asmLabel}"
            elsif operands[1].immediate? and operands[1].value == 0
                $asm.puts "cbnz #{operands[0].arm64Operand(:quad)}, #{operands[2].asmLabel}"
            else
                emitARM64Branch("subs xzr, ", operands, :quad, "b.ne")
            end
        when "btiz", "btinz", "btbz", "btbnz"
            emitARM64TestBitBranch(opcode, operands, :word)
        when "btpz", "btpnz"
            emitARM64TestBitBranch(opcode, operands, :ptr)
        when "btqz", "btqnz"
            emitARM64TestBitBranch(opcode, operands, :quad)
        when "bia", "bba"
            emitARM64Branch("subs wzr, ", operands, :word, "b.hi")
        when "bpa"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.hi")
        when "bqa"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.hi")
        when "biaeq", "bbaeq"
            emitARM64Branch("subs wzr, ", operands, :word, "b.hs")
        when "bpaeq"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.hs")
        when "bqaeq"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.hs")
        when "bib", "bbb"
            emitARM64Branch("subs wzr, ", operands, :word, "b.lo")
        when "bpb"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.lo")
        when "bqb"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.lo")
        when "bibeq", "bbbeq"
            emitARM64Branch("subs wzr, ", operands, :word, "b.ls")
        when "bpbeq"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.ls")
        when "bqbeq"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.ls")
        when "bigt", "bbgt"
            emitARM64Branch("subs wzr, ", operands, :word, "b.gt")
        when "bpgt"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.gt")
        when "bqgt"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.gt")
        when "bigteq", "bbgteq"
            emitARM64Branch("subs wzr, ", operands, :word, "b.ge")
        when "bpgteq"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.ge")
        when "bqgteq"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.ge")
        when "bilt", "bblt"
            emitARM64Branch("subs wzr, ", operands, :word, "b.lt")
        when "bplt"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.lt")
        when "bqlt"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.lt")
        when "bilteq", "bblteq"
            emitARM64Branch("subs wzr, ", operands, :word, "b.le")
        when "bplteq"
            emitARM64Branch("subs #{arm64GPRName('xzr', :ptr)}, ", operands, :ptr, "b.le")
        when "bqlteq"
            emitARM64Branch("subs xzr, ", operands, :quad, "b.le")
        when "jmp"
            if operands[0].label?
                $asm.puts "b #{operands[0].asmLabel}"
            else
                emitARM64Unflipped("br", operands, :quad)
            end
        when "call"
            if operands[0].label?
                $asm.puts "bl #{operands[0].asmLabel}"
            else
                emitARM64Unflipped("blr", operands, :quad)
            end
        when "break"
            $asm.puts "brk \#\" STRINGIZE_VALUE_OF(WTF_FATAL_CRASH_CODE) \""
        when "ret"
            $asm.puts "hint #31" if $currentSettings["RETURN_ADDRESS_SIGNING"] # AUTIBSP
            $asm.puts "ret"
        when "tagReturnAddress", "untagReturnAddress"
            # What arm64e.rb does, in hints. The ones that take a modifier other than sp have it in x16 and the pointer in
            # x17, which hold nothing between two instructions (ARM64_EXTRA_GPRS).
            if $currentSettings["RETURN_ADDRESS_SIGNING"] and not $asm.rewriteInstruction
                raise unless operands.size == 1 and operands[0].is_a? RegisterID
                sign = opcode == "tagReturnAddress"
                if operands[0].name == "sp"
                    $asm.puts "hint ##{sign ? 27 : 31}" # PACIBSP, AUTIBSP
                else
                    $asm.puts "mov x16, #{operands[0].arm64Operand(:quad)}"
                    $asm.puts "mov x17, x30"
                    $asm.puts "hint ##{sign ? 10 : 14}" # PACIB1716, AUTIB1716
                    $asm.puts "mov x30, x17"
                end
                # See MacroAssemblerARM64::validateUntaggedPtr().
                $asm.puts "ldrb wzr, [x30]" unless sign
            end
        when "tagCodePtr"
            # With a register for the modifier it signs a return address that is not in lr.
            if $currentSettings["RETURN_ADDRESS_SIGNING"]
                raise unless operands.size == 2 and operands.all? { |operand| operand.is_a? RegisterID }
                $asm.puts "mov x16, #{operands[1].arm64Operand(:quad)}"
                $asm.puts "mov x17, #{operands[0].arm64Operand(:quad)}"
                $asm.puts "hint #10" # PACIB1716
                $asm.puts "mov #{operands[0].arm64Operand(:quad)}, x17"
            end
        when "removeCodePtrTag"
            if $currentSettings["RETURN_ADDRESS_SIGNING"]
                raise unless operands.size == 1 and operands[0].is_a? RegisterID
                $asm.puts "mov x17, x30"
                $asm.puts "mov x30, #{operands[0].arm64Operand(:quad)}"
                $asm.puts "hint #7" # XPACLRI
                $asm.puts "mov #{operands[0].arm64Operand(:quad)}, x30"
                $asm.puts "mov x30, x17"
            end
        when "cieq", "cbeq"
            emitARM64Compare(operands, :word, "ne")
        when "cpeq"
            emitARM64Compare(operands, :ptr, "ne")
        when "cqeq"
            emitARM64Compare(operands, :quad, "ne")
        when "cineq", "cbneq"
            emitARM64Compare(operands, :word, "eq")
        when "cpneq"
            emitARM64Compare(operands, :ptr, "eq")
        when "cqneq"
            emitARM64Compare(operands, :quad, "eq")
        when "cia", "cba"
            emitARM64Compare(operands, :word, "ls")
        when "cpa"
            emitARM64Compare(operands, :ptr, "ls")
        when "cqa"
            emitARM64Compare(operands, :quad, "ls")
        when "ciaeq", "cbaeq"
            emitARM64Compare(operands, :word, "lo")
        when "cpaeq"
            emitARM64Compare(operands, :ptr, "lo")
        when "cqaeq"
            emitARM64Compare(operands, :quad, "lo")
        when "cib", "cbb"
            emitARM64Compare(operands, :word, "hs")
        when "cpb"
            emitARM64Compare(operands, :ptr, "hs")
        when "cqb"
            emitARM64Compare(operands, :quad, "hs")
        when "cibeq", "cbbeq"
            emitARM64Compare(operands, :word, "hi")
        when "cpbeq"
            emitARM64Compare(operands, :ptr, "hi")
        when "cqbeq"
            emitARM64Compare(operands, :quad, "hi")
        when "cilt", "cblt"
            emitARM64Compare(operands, :word, "ge")
        when "cplt"
            emitARM64Compare(operands, :ptr, "ge")
        when "cqlt"
            emitARM64Compare(operands, :quad, "ge")
        when "cilteq", "cblteq"
            emitARM64Compare(operands, :word, "gt")
        when "cplteq"
            emitARM64Compare(operands, :ptr, "gt")
        when "cqlteq"
            emitARM64Compare(operands, :quad, "gt")
        when "cigt", "cbgt"
            emitARM64Compare(operands, :word, "le")
        when "cpgt"
            emitARM64Compare(operands, :ptr, "le")
        when "cqgt"
            emitARM64Compare(operands, :quad, "le")
        when "cigteq", "cbgteq"
            emitARM64Compare(operands, :word, "lt")
        when "cpgteq"
            emitARM64Compare(operands, :ptr, "lt")
        when "cqgteq"
            emitARM64Compare(operands, :quad, "lt")
        when "peek"
            $asm.puts "ldr #{operands[1].arm64Operand(:quad)}, [sp, \##{operands[0].value * 8}]"
        when "poke"
            $asm.puts "str #{operands[0].arm64Operand(:quad)}, [sp, \##{operands[1].value * 8}]"
        when "fp2d"
            emitARM64("fmov", operands, [:ptr, :double])
        when "fq2d"
            emitARM64("fmov", operands, [:quad, :double])
        when "fd2p"
            emitARM64("fmov", operands, [:double, :ptr])
        when "fd2q"
            emitARM64("fmov", operands, [:double, :quad])
        when "bo"
            $asm.puts "b.vs #{operands[0].asmLabel}"
        when "bs"
            $asm.puts "b.mi #{operands[0].asmLabel}"
        when "bz"
            $asm.puts "b.eq #{operands[0].asmLabel}"
        when "bnz"
            $asm.puts "b.ne #{operands[0].asmLabel}"
        when "bc"
            $asm.puts "b.hs #{operands[0].asmLabel}"
        when "leai"
            operands[0].arm64EmitLea(operands[1], :word)
        when "leap"
            operands[0].arm64EmitLea(operands[1], :ptr)
        when "leaq"
            operands[0].arm64EmitLea(operands[1], :quad)
        when "smulli"
            $asm.puts "smaddl #{operands[2].arm64Operand(:quad)}, #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, xzr"
        when "memfence"
            $asm.puts "dmb sy"
        when "fence"
            $asm.puts "dmb ish"
        when "bfiq"
            $asm.puts "bfi #{operands[3].arm64Operand(:quad)}, #{operands[0].arm64Operand(:quad)}, #{operands[1].value}, #{operands[2].value}"
        when "pcrtoaddr"
            labelRef = operands[0]
            register = operands[1].arm64Operand(:quad)
            if labelRef.is_a?(LabelReference) and (labelRef.externOrGlobal? or labelRef.label.section != $asm.section)
                $asm.putStr("#if OS(DARWIN)")
                $asm.puts "adrp #{register}, #{labelRef.asmLabel}@PAGE"
                $asm.puts "add #{register}, #{register}, #{labelRef.asmLabel}@PAGEOFF"
                $asm.putStr("#else")
                $asm.puts "adrp #{register}, #{labelRef.asmLabel}"
                $asm.puts "add #{register}, #{register}, :lo12:#{labelRef.asmLabel}"
                $asm.putStr("#endif")
            else
                $asm.puts "adr #{register}, #{labelRef.asmLabel}"
            end

        when "globaladdr"
            uid = $asm.newUID

            # On Darwin, use Macho-O GOT relocation specifiers, along with
            # the labels required for the .loh directive.
            $asm.putStr("#if OS(DARWIN)")
            $asm.puts "Ljsc_llint_loh_adrp_#{uid}:"
            $asm.puts "adrp #{operands[1].arm64Operand(:quad)}, #{operands[0].asmLabel}@GOTPAGE"
            $asm.puts "Ljsc_llint_loh_ldr_#{uid}:"

            $asm.putStr("#if CPU(ADDRESS32)")
            $asm.puts "ldr #{operands[1].arm64Operand(:word)}, [#{operands[1].arm64Operand(:quad)}, #{operands[0].asmLabel}@GOTPAGEOFF]"
            $asm.putStr("#else")
            $asm.puts "ldr #{operands[1].arm64Operand(:quad)}, [#{operands[1].arm64Operand(:quad)}, #{operands[0].asmLabel}@GOTPAGEOFF]"
            $asm.putStr("#endif")

            # On Linux/FreeBSD, use ELF GOT relocation specifiers.
            $asm.putStr("#elif OS(LINUX) || OS(FREEBSD)")

            $asm.puts "adrp #{operands[1].arm64Operand(:quad)}, :got:#{operands[0].asmLabel}"
            $asm.putStr("#if CPU(ADDRESS32)")
            $asm.puts "ldr #{operands[1].arm64Operand(:word)}, [#{operands[1].arm64Operand(:quad)}, :got_lo12:#{operands[0].asmLabel}]"
            $asm.putStr("#else")
            $asm.puts "ldr #{operands[1].arm64Operand(:quad)}, [#{operands[1].arm64Operand(:quad)}, :got_lo12:#{operands[0].asmLabel}]"
            $asm.putStr("#endif")

            # On Windows, use COFF-style addressing.
            $asm.putStr("#elif OS(WINDOWS)")

            $asm.puts "adrp #{operands[1].arm64Operand(:quad)}, #{operands[0].asmLabel}"
            $asm.puts "add #{operands[1].arm64Operand(:quad)}, #{operands[1].arm64Operand(:quad)}, :lo12:#{operands[0].asmLabel}"

            # Throw a compiler error everywhere else.
            $asm.putStr("#else")
            $asm.putStr("#error Missing globaladdr implementation")
            $asm.putStr("#endif")

            $asm.deferOSDarwinAction {
                # On Darwin, also include the .loh directive using the generated labels.
                $asm.puts ".loh AdrpLdrGot Ljsc_llint_loh_adrp_#{uid}, Ljsc_llint_loh_ldr_#{uid}"
            }

        when "andf", "andd"
            emitARM64TACWithOperandSuffix("and", operands, :double)
        when "orf", "ord"
            emitARM64TACWithOperandSuffix("orr", operands, :double)
        when "lrotatei"
            tmp = Tmp.new(codeOrigin, :gpr)
            Sequence.new(codeOrigin, [
                Instruction.new(codeOrigin, "move", [operands[0], tmp]),
                Instruction.new(codeOrigin, "negq", [tmp]),
                Instruction.new(codeOrigin, "rrotatei", [tmp, operands[1]]),
            ]).lower($activeBackend)
        when "lrotateq"
            tmp = Tmp.new(codeOrigin, :gpr)
            Sequence.new(codeOrigin, [
                Instruction.new(codeOrigin, "move", [operands[0], tmp]),
                Instruction.new(codeOrigin, "negq", [tmp]),
                Instruction.new(codeOrigin, "rrotateq", [tmp, operands[1]]),
            ]).lower($activeBackend)
        when "rrotatei"
            emitARM64TAC("ror", operands, :word)
        when "rrotateq"
            emitARM64TAC("ror", operands, :quad)
        when "loadf"
            emitARM64Access("ldr", "ldur", operands[1], operands[0], :float)
        when "storef"
            emitARM64Unflipped("str", operands, :float)
        when "addf"
            emitARM64TAC("fadd", operands, :float)
        when "divf"
            emitARM64TAC("fdiv", operands, :float)
        when "subf"
            emitARM64TAC("fsub", operands, :float)
        when "mulf"
            emitARM64TAC("fmul", operands, :float)
        when "sqrtf"
            emitARM64("fsqrt", operands, :float)
        when "floorf"
            emitARM64("frintm", operands, :float)
        when "floord"
            emitARM64("frintm", operands, :double)
        when "roundf"
            emitARM64("frintn", operands, :float)
        when "roundd"
            emitARM64("frintn", operands, :double)
        when "truncatef"
            emitARM64("frintz", operands, :float)
        when "truncated"
            emitARM64("frintz", operands, :double)
        when "truncatef2i"
            emitARM64("fcvtzu", operands, [:float, :word])
        when "truncatef2q"
            emitARM64("fcvtzu", operands, [:float, :quad])
        when "truncated2q"
            emitARM64("fcvtzu", operands, [:double, :quad])
        when "truncated2i"
            emitARM64("fcvtzu", operands, [:double, :word])
        when "truncatef2is"
            emitARM64("fcvtzs", operands, [:float, :word])
        when "truncated2is"
            emitARM64("fcvtzs", operands, [:double, :word])
        when "truncatef2qs"
            emitARM64("fcvtzs", operands, [:float, :quad])
        when "truncated2qs"
            emitARM64("fcvtzs", operands, [:double, :quad])
        when "ci2d"
            emitARM64("ucvtf", operands, [:word, :double])
        when "ci2ds"
            emitARM64("scvtf", operands, [:word, :double])
        when "ci2f"
            emitARM64("ucvtf", operands, [:word, :float])
        when "ci2fs"
            emitARM64("scvtf", operands, [:word, :float])
        when "cq2f"
            emitARM64("ucvtf", operands, [:quad, :float])
        when "cq2fs"
            emitARM64("scvtf", operands, [:quad, :float])
        when "cq2d"
            emitARM64("ucvtf", operands, [:quad, :double])
        when "cq2ds"
            emitARM64("scvtf", operands, [:quad, :double])
        when "cd2f"
            emitARM64("fcvt", operands, [:double, :float])
        when "cf2d"
            emitARM64("fcvt", operands, [:float, :double])
        when "bfeq"
            emitARM64Branch("fcmp", operands, :float, "b.eq")
        when "bfgt"
            emitARM64Branch("fcmp", operands, :float, "b.gt")
        when "bflt"
            emitARM64Branch("fcmp", operands, :float, "b.mi")
        when "bfgtun"
            emitARM64Branch("fcmp", operands, :float, "b.hi")
        when "bfgtequn"
            emitARM64Branch("fcmp", operands, :float, "b.pl")
        when "bfltun"
            emitARM64Branch("fcmp", operands, :float, "b.lt")
        when "bfltequn"
            emitARM64Branch("fcmp", operands, :float, "b.le")
        when "tzcnti"
            emitARM64("rbit", operands, :word)
            emitARM64("clz", [operands[1], operands[1]], :word)
        when "tzcntq"
            emitARM64("rbit", operands, :quad)
            emitARM64("clz", [operands[1], operands[1]], :quad)
        when "lzcnti"
            emitARM64("clz", operands, :word)
        when "lzcntq"
            emitARM64("clz", operands, :quad)
        when "absf"
            emitARM64("fabs", operands, :float)
        when "absd"
            emitARM64("fabs", operands, :double)
        when "negf"
            emitARM64("fneg", operands, :float)
        when "negd"
            emitARM64("fneg", operands, :double)
        when "ceilf"
            emitARM64("frintp", operands, :float)
        when "ceild"
            emitARM64("frintp", operands, :double)
        when "cfeq"
            emitARM64CompareFP(operands, :float, "eq")
        when "cdeq"
            emitARM64CompareFP(operands, :double, "eq")
        when "cfneq"
            $asm.puts "mov #{operands[2].arm64Operand(:word)}, wzr"
            emitARM64Unflipped("fcmp", operands[0..1], :float)
            isUnordered = LocalLabel.unique(codeOrigin, "cdneq")
            $asm.puts "b.vs #{LocalLabelReference.new(codeOrigin, isUnordered).asmLabel}"
            $asm.puts "cset #{operands[2].arm64Operand(:word)}, ne"
            isUnordered.lower($activeBackend)
        when "cdneq"
            $asm.puts "mov #{operands[2].arm64Operand(:word)}, wzr"
            emitARM64Unflipped("fcmp", operands[0..1], :double)
            isUnordered = LocalLabel.unique(codeOrigin, "cdneq")
            $asm.puts "b.vs #{LocalLabelReference.new(codeOrigin, isUnordered).asmLabel}"
            $asm.puts "cset #{operands[2].arm64Operand(:word)}, ne"
            isUnordered.lower($activeBackend)
        when "cfnequn"
            emitARM64CompareFP(operands, :float, "ne")
        when "cdnequn"
            emitARM64CompareFP(operands, :double, "ne")
        when "cflt"
            emitARM64CompareFP(operands, :float, "mi")
        when "cdlt"
            emitARM64CompareFP(operands, :double, "mi")
        when "cflteq"
            emitARM64CompareFP(operands, :float, "ls")
        when "cdlteq"
            emitARM64CompareFP(operands, :double, "ls")
        when "cfgt"
            emitARM64CompareFP(operands, :float, "gt")
        when "cdgt"
            emitARM64CompareFP(operands, :double, "gt")
        when "cfgteq"
            emitARM64CompareFP(operands, :float, "ge")
        when "cdgteq"
            emitARM64CompareFP(operands, :double, "ge")
        when "fi2f"
            emitARM64("fmov", operands, [:word, :float])
        when "ff2i"
            emitARM64("fmov", operands, [:float, :word])
        when "tls_loadp"
            tmp = ARM64_EXTRA_GPRS[0].arm64Operand(:ptr)
            if operands[0].immediate?
              offset = "\##{operands[0].value * 8}"
            else
              offset = "#{operands[0].arm64Operand(:quad)}, lsl #3"
            end
            $asm.puts "mrs #{tmp}, tpidrro_el0"
            $asm.puts "#if !HAVE(SIMPLIFIED_FAST_TLS_BASE)"
            $asm.puts "bic #{tmp}, #{tmp}, #7"
            $asm.puts "#endif"

            $asm.puts "ldr #{operands[1].arm64Operand(:ptr)}, [#{tmp}, #{offset}]"
        when "tls_storep"
            tmp = ARM64_EXTRA_GPRS[0].arm64Operand(:ptr)
            if operands[1].immediate?
              offset = "\##{operands[1].value * 8}"
            else
              offset = "#{operands[1].arm64Operand(:quad)}, lsl #3"
            end
            $asm.puts "mrs #{tmp}, tpidrro_el0"
            $asm.puts "#if !HAVE(SIMPLIFIED_FAST_TLS_BASE)"
            $asm.puts "bic #{tmp}, #{tmp}, #7"
            $asm.puts "#endif"
            $asm.puts "str #{operands[0].arm64Operand(:ptr)}, [#{tmp}, #{offset}]"
        when "loadlinkacqb"
            $asm.puts "ldaxrb #{operands[1].arm64Operand(:word)}, #{operands[0].arm64Operand(:word)}"
        when "loadlinkacqh"
            $asm.puts "ldaxrh #{operands[1].arm64Operand(:word)}, #{operands[0].arm64Operand(:word)}"
        when "loadlinkacqi"
            $asm.puts "ldaxr #{operands[1].arm64Operand(:word)}, #{operands[0].arm64Operand(:word)}"
        when "loadlinkacqq"
            $asm.puts "ldaxr #{operands[1].arm64Operand(:quad)}, #{operands[0].arm64Operand(:quad)}"
        when "storecondrelb"
            $asm.puts "stlxrb #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}"
        when "storecondrelh"
            $asm.puts "stlxrh #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}"
        when "storecondreli"
            $asm.puts "stlxr #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}"
        when "storecondrelq"
            $asm.puts "stlxr #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:quad)}, #{operands[2].arm64Operand(:quad)}"
        when "atomicxchgaddb"
            $asm.puts "ldaddalb #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgaddh"
            $asm.puts "ldaddalh #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgaddi"
            $asm.puts "ldaddal #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgaddq"
            $asm.puts "ldaddal #{operands[0].arm64Operand(:quad)}, #{operands[2].arm64Operand(:quad)}, #{operands[1].arm64SimpleAddressOperand(:quad)}"
        when "atomicxchgclearb"
            $asm.puts "ldclralb #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgclearh"
            $asm.puts "ldclralh #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgcleari"
            $asm.puts "ldclral #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgclearq"
            $asm.puts "ldclral #{operands[0].arm64Operand(:quad)}, #{operands[2].arm64Operand(:quad)}, #{operands[1].arm64SimpleAddressOperand(:quad)}"
        when "atomicxchgorb"
            $asm.puts "ldsetalb #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgorh"
            $asm.puts "ldsetalh #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgori"
            $asm.puts "ldsetal #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgorq"
            $asm.puts "ldsetal #{operands[0].arm64Operand(:quad)}, #{operands[2].arm64Operand(:quad)}, #{operands[1].arm64SimpleAddressOperand(:quad)}"
        when "atomicxchgxorb"
            $asm.puts "ldeoralb #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgxorh"
            $asm.puts "ldeoralh #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgxori"
            $asm.puts "ldeoral #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgxorq"
            $asm.puts "ldeoral #{operands[0].arm64Operand(:quad)}, #{operands[2].arm64Operand(:quad)}, #{operands[1].arm64SimpleAddressOperand(:quad)}"
        when "atomicxchgb"
            $asm.puts "swpalb #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgh"
            $asm.puts "swpalh #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgi"
            $asm.puts "swpal #{operands[0].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[1].arm64SimpleAddressOperand(:word)}"
        when "atomicxchgq"
            $asm.puts "swpal #{operands[0].arm64Operand(:quad)}, #{operands[2].arm64Operand(:quad)}, #{operands[1].arm64SimpleAddressOperand(:quad)}"
        when "atomicweakcasb"
            $asm.puts "casalb #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, #{operands[2].arm64SimpleAddressOperand(:word)}"
        when "atomicweakcash"
            $asm.puts "casalh #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, #{operands[2].arm64SimpleAddressOperand(:word)}"
        when "atomicweakcasi"
            $asm.puts "casal #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, #{operands[2].arm64SimpleAddressOperand(:word)}"
        when "atomicweakcasq"
            $asm.puts "casal #{operands[0].arm64Operand(:quad)}, #{operands[1].arm64Operand(:quad)}, #{operands[2].arm64SimpleAddressOperand(:quad)}"
        when "atomicloadb"
            $asm.puts "ldarb #{operands[1].arm64Operand(:word)}, #{operands[0].arm64SimpleAddressOperand(:word)}"
        when "atomicloadh"
            $asm.puts "ldarh #{operands[1].arm64Operand(:word)}, #{operands[0].arm64SimpleAddressOperand(:word)}"
        when "atomicloadi"
            $asm.puts "ldar #{operands[1].arm64Operand(:word)}, #{operands[0].arm64SimpleAddressOperand(:word)}"
        when "atomicloadq"
            $asm.puts "ldar #{operands[1].arm64Operand(:quad)}, #{operands[0].arm64SimpleAddressOperand(:quad)}"
        when "loadpairq", "loadpairp"
            $asm.puts "ldp #{operands[1].arm64Operand(:quad)}, #{operands[2].arm64Operand(:quad)}, #{operands[0].arm64PairAddressOperand(:quad)}"
        when "loadpairi"
            $asm.puts "ldp #{operands[1].arm64Operand(:word)}, #{operands[2].arm64Operand(:word)}, #{operands[0].arm64PairAddressOperand(:quad)}"
        when "storepairq", "storepairp"
            $asm.puts "stp #{operands[0].arm64Operand(:quad)}, #{operands[1].arm64Operand(:quad)}, #{operands[2].arm64PairAddressOperand(:quad)}"
        when "storepairi"
            $asm.puts "stp #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:word)}, #{operands[2].arm64PairAddressOperand(:quad)}"
        when "loadpaird"
            $asm.puts "ldp #{operands[1].arm64Operand(:double)}, #{operands[2].arm64Operand(:double)}, #{operands[0].arm64PairAddressOperand(:double)}"
        when "storepaird"
            $asm.puts "stp #{operands[0].arm64Operand(:double)}, #{operands[1].arm64Operand(:double)}, #{operands[2].arm64PairAddressOperand(:double)}"
        when "loadpairv"
            $asm.puts "ldp #{operands[1].arm64Operand(:vector_with_interpretation)}, #{operands[2].arm64Operand(:vector_with_interpretation)}, #{operands[0].arm64PairAddressOperand(:vector_with_interpretation)}"
        when "storepairv"
            $asm.puts "stp #{operands[0].arm64Operand(:vector_with_interpretation)}, #{operands[1].arm64Operand(:vector_with_interpretation)}, #{operands[2].arm64PairAddressOperand(:vector_with_interpretation)}"

        ########
        # SIMD #
        ########

        when "umovb"
            $asm.puts "umov #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:vector)}[#{operands[2].value}]"
        when "umovh"
            $asm.puts "umov #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:vector)}[#{operands[2].value}]"
        when "umovi"
            $asm.puts "umov #{operands[0].arm64Operand(:word)}, #{operands[1].arm64Operand(:vector)}[#{operands[2].value}]"
        when "umovq"
            $asm.puts "umov #{operands[0].arm64Operand(:quad)}, #{operands[1].arm64Operand(:vector)}[#{operands[2].value}]"

        else
            lowerDefault
        end
    end
end

