#!/usr/bin/env ruby

# Copyright (C) 2015-2017 Apple Inc. All rights reserved.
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

require "pathname"

class Opcode
    attr_reader :name, :custom, :overloads
    attr_reader :attributes

    def initialize(name, custom)
        @name = name
        @custom = custom
        @attributes = {}
        unless custom
            @overloads = []
        end
    end

    def masmName
        name[0].downcase + name[1..-1]
    end
end

class Arg
    attr_reader :role, :bank, :width

    def initialize(role, bank, width)
        @role = role
        @bank = bank
        @width = width
    end
    
    def self.widthCode(width)
        if width == "Ptr"
            "pointerWidth()"
        else
            "Width#{width}"
        end
    end

    def widthCode
        Arg.widthCode(width)
    end
    
    def self.roleCode(role)
        case role
        when "U"
            "Use"
        when "D"
            "Def"
        when "ZD"
            "ZDef"
        when "UD"
            "UseDef"
        when "UZD"
            "UseZDef"
        when "UA"
            "UseAddr"
        when "S"
            "Scratch"
        when "ED"
            "EarlyDef"
        when "EZD"
            "EarlyZDef"
        when "LU"
            "LateUse"
        else
            raise
        end
    end
    
    def roleCode
        Arg.roleCode(role)
    end
    
    def to_s
        "#{role}:#{bank}:#{width}"
    end
end

class Overload
    attr_reader :signature, :forms

    def initialize(signature, forms)
        @signature = signature
        @forms = forms
    end
end

class Kind
    attr_reader :name
    attr_accessor :custom

    def initialize(name)
        @name = name
        @custom = false
    end

    def ==(other)
        if other.is_a? String
            @name == other
        else
            @name == other.name and @custom == other.custom
        end
    end

    def Kind.argKinds(kind)
        if kind == "Addr"
            ["Addr", "Stack", "CallArg"]
        else
            [kind]
        end
    end

    def argKinds
        Kind.argKinds(kind)
    end
end

class Form
    attr_reader :kinds, :altName, :archs

    def initialize(kinds, altName, archs)
        @kinds = kinds
        @altName = altName
        @archs = archs
    end
end

class Origin
    attr_reader :fileName, :lineNumber
    
    def initialize(fileName, lineNumber)
        @fileName = fileName
        @lineNumber = lineNumber
    end
    
    def to_s
        "#{fileName}:#{lineNumber}"
    end
end

class Token
    attr_reader :origin, :string
    
    def initialize(origin, string)
        @origin = origin
        @string = string
    end
    
    def ==(other)
        if other.is_a? Token
            @string == other.string
        else
            @string == other
        end
    end
    
    def =~(other)
        @string =~ other
    end
    
    def to_s
        "#{@string.inspect} at #{origin}"
    end
    
    def parseError(*comment)
        if comment.empty?
            raise "Parse error: #{to_s}"
        else
            raise "Parse error: #{to_s}: #{comment[0]}"
        end
    end
end

def lex(str, fileName)
    fileName = Pathname.new(fileName)
    result = []
    lineNumber = 1
    while not str.empty?
        case str
        when /\A\#([^\n]*)/
            # comment, ignore
        when /\A\n/
            # newline, ignore
            lineNumber += 1
        when /\A([a-zA-Z0-9_]+)/
            result << Token.new(Origin.new(fileName, lineNumber), $&)
        when /\A([ \t\r]+)/
            # whitespace, ignore
        when /\A[,:*\/]/
            result << Token.new(Origin.new(fileName, lineNumber), $&)
        else
            raise "Lexer error at #{Origin.new(fileName, lineNumber).to_s}, unexpected sequence #{str[0..20].inspect}"
        end
        str = $~.post_match
    end
    result
end

def isRole(token)
    token =~ /\A((U)|(D)|(UD)|(ZD)|(UZD)|(UA)|(S)|(ED)|(EZD)|(LU))\Z/
end

def isGF(token)
    token =~ /\A((G)|(F))\Z/
end

def isKind(token)
    token =~ /\A((Tmp)|(Imm)|(BigImm)|(BitImm)|(BitImm64)|(FPImm32)|(FPImm64)|(FPImm128)|(ZeroReg)|(SimpleAddr)|(Addr)|(ExtendedOffsetAddr)|(Index)|(PreIndex)|(PostIndex)|(RelCond)|(ResCond)|(DoubleCond)|(StatusCond)|(SIMDInfo))\Z/
end

def isArch(token)
    token =~ /\A((x86_64_avx)|(x86_64)|(arm64e)|(arm64_lse)|(arm64_sha3)|(arm64)|(64))\Z/
end

def isWidth(token)
    token =~ /\A((8)|(16)|(32)|(64)|(Ptr)|(128))\Z/
end

def isKeyword(token)
    isRole(token) or isGF(token) or isKind(token) or isArch(token) or isWidth(token) or
        token == "custom" or token == "as"
end

def isIdentifier(token)
    token =~ /\A([a-zA-Z0-9_]+)\Z/ and not isKeyword(token)
end

class Parser
    def initialize(data, fileName)
        @tokens = lex(data, fileName)
        @idx = 0
    end

    def token
        @tokens[@idx]
    end

    def advance
        @idx += 1
    end

    def parseError(*comment)
        if token
            token.parseError(*comment)
        else
            if comment.empty?
                raise "Parse error at end of file"
            else
                raise "Parse error at end of file: #{comment[0]}"
            end
        end
    end

    def consume(string)
        parseError("Expected #{string}") unless token == string
        advance
    end

    def consumeIdentifier
        result = token.string
        parseError("Expected identifier") unless isIdentifier(result)
        advance
        result
    end

    def consumeRole
        result = token.string
        parseError("Expected role (U, D, UD, ZD, UZD, UA, or S)") unless isRole(result)
        advance
        result
    end

    def consumeBank
        result = token.string
        parseError("Expected bank (G or F)") unless isGF(result)
        advance
        result
    end

    def consumeKind
        result = token.string
        parseError("Expected kind (Imm, BigImm, BitImm, BitImm64, FPImm32, FPImm64, FPImm128, ZeroReg, Tmp, SimpleAddr, Addr, ExtendedOffsetAddr, Index, PreIndex, PostIndex, RelCond, ResCond, DoubleCond, or StatusCond)") unless isKind(result)
        advance
        result
    end

    def consumeWidth
        result = token.string
        parseError("Expected width (8, 16, 32, 64, or 128)") unless isWidth(result)
        advance
        result
    end

    def parseArchs
        return nil unless isArch(token)

        result = []
        while isArch(token)
            case token.string
            when "x86_64"
                result << "X86_64"
            when "x86_64_avx"
                result << "X86_64_AVX"
            when "arm64"
                result << "ARM64"
            when "arm64e"
                result << "ARM64E"
            when "arm64_lse"
                result << "ARM64_LSE"
            when "arm64_sha3"
                result << "ARM64_SHA3"
            when "64"
                result << "X86_64"
                result << "ARM64"
            else
                raise token.string
            end
            advance
        end

        consume(":")
        @lastArchs = result
    end

    def consumeArchs
        result = @lastArchs
        @lastArchs = nil
        result
    end

    def parseAndConsumeArchs
        parseArchs
        consumeArchs
    end

    def intersectArchs(left, right)
        return left unless right
        return right unless left

        left.select {
            | value |
            right.find {
                | otherValue |
                value == otherValue
            }
        }
    end

    def setPreservesFlags(opcode, archs)
        previousArchs = opcode.attributes[:preservesFlags]
        parseError("Conflicting directives on preserving flags") if previousArchs and previousArchs != archs
        opcode.attributes[:preservesFlags] = archs
    end

    def parse
        result = {}
        
        loop {
            break if @idx >= @tokens.length

            if token == "custom"
                consume("custom")
                opcodeName = consumeIdentifier

                parseError("Cannot overload a custom opcode") if result[opcodeName]

                result[opcodeName] = Opcode.new(opcodeName, true)
            else
                opcodeArchs = parseAndConsumeArchs

                opcodeName = consumeIdentifier

                if result[opcodeName]
                    opcode = result[opcodeName]
                    parseError("Cannot overload a custom opcode") if opcode.custom
                else
                    opcode = Opcode.new(opcodeName, false)
                    result[opcodeName] = opcode
                end

                signature = []
                forms = []
                
                if isRole(token)
                    loop {
                        role = consumeRole
                        consume(":")
                        bank = consumeBank
                        consume(":")
                        width = consumeWidth
                        
                        signature << Arg.new(role, bank, width)
                        
                        break unless token == ","
                        consume(",")
                    }
                end

                while token == "/"
                    consume("/")
                    case token.string
                    when "branch"
                        opcode.attributes[:branch] = true
                        opcode.attributes[:terminal] = true
                    when "terminal"
                        opcode.attributes[:terminal] = true
                    when "effects"
                        opcode.attributes[:effects] = true
                    when "return"
                        opcode.attributes[:return] = true
                        opcode.attributes[:terminal] = true
                    when "nocode"
                        opcode.attributes[:nocode] = true
                    when "definesFlags"
                        opcode.attributes[:definesFlags] = true
                    when "usesFlags"
                        opcode.attributes[:usesFlags] = true
                    when "preservesFlags"
                        setPreservesFlags(opcode, :everywhere)
                    when "preservesFlagsOnARM64"
                        setPreservesFlags(opcode, :arm64)
                    when "accessesMemoryFirst"
                        opcode.attributes[:accessesMemoryFirst] = true
                    when "mayFault"
                        opcode.attributes[:mayFault] = true
                    else
                        parseError("Bad / directive")
                    end
                    advance
                end

                # Attributes are shared by every overload of an opcode, so this has to reject an
                # unsupported signature on any of them, not just the one carrying /nocode.
                if opcode.attributes[:nocode]
                    parseError("/nocode opcode cannot take arguments") unless signature.empty?
                    parseError("/nocode opcode cannot be a terminal") if opcode.attributes[:terminal]
                    parseError("/nocode opcode cannot be restricted to an architecture") if opcodeArchs
                end

                if opcode.attributes[:definesFlags] or opcode.attributes[:usesFlags]
                    parseError("/definesFlags and /usesFlags need /effects") unless opcode.attributes[:effects]
                end
                if opcode.attributes[:definesFlags] and opcode.attributes[:preservesFlags]
                    parseError("An opcode cannot define and preserve the flags")
                end

                parseArchs
                if isKind(token)
                    loop {
                        kinds = []
                        altName = nil
                        formArchs = consumeArchs
                        loop {
                            kinds << Kind.new(consumeKind)

                            if token == "*"
                                parseError("Can only apply * to Tmp") unless kinds[-1].name == "Tmp"
                                kinds[-1].custom = true
                                consume("*")
                            end

                            break unless token == ","
                            consume(",")
                        }

                        if token == "as"
                            consume("as")
                            altName = consumeIdentifier
                        end

                        parseError("Form has wrong number of arguments for overload") unless kinds.length == signature.length
                        kinds.each_with_index {
                            | kind, index |
                            if kind.name == "Imm" or kind.name == "BigImm" or kind.name == "BitImm" or kind.name == "BitImm64"
                                if signature[index].role != "U"
                                    parseError("Form has an immediate for a non-use argument")
                                end
                                if signature[index].bank != "G"
                                    parseError("Form has an immediate for a non-general-purpose argument")
                                end
                            end
                            if kind.name == "FPImm32" or kind.name == "FPImm64" or kind.name == "FPImm128"
                                if signature[index].role != "U"
                                    parseError("Form has an immediate for a non-use argument")
                                end
                                if signature[index].bank != "F"
                                    parseError("Form has an immediate for a non-floating-point-purpose argument")
                                end
                            end
                            if kind.name == "ZeroReg"
                                if signature[index].role != "U"
                                    parseError("Zero immediate must be a use argument")
                                end
                                if signature[index].bank != "G"
                                    parseError("Zero immediate must be a general-purpose argument")
                                end
                            end
                        }
                        forms << Form.new(kinds, altName, intersectArchs(opcodeArchs, formArchs))

                        parseArchs
                        break unless isKind(token)
                    }
                end

                if signature.length == 0
                    raise unless forms.length == 0
                    forms << Form.new([], nil, opcodeArchs)
                end

                opcode.overloads << Overload.new(signature, forms)
            end
        }

        result
    end
end

$fileName = ARGV[0]

parser = Parser.new(IO::read($fileName), $fileName)
$opcodes = parser.parse

def writeH(filename)
    File.open("Air#{filename}.h", "w") {
        | outp |
        
        outp.puts "// Generated by opcode_generator.rb from #{File.basename($fileName)} -- do not edit!"
        
        outp.puts "#pragma once"

        yield outp
    }
end

writeH("Opcode") {
    | outp |
    outp.puts "#include <wtf/Compiler.h>"
    outp.puts "#include <wtf/Platform.h>"
    outp.puts "WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN"
    outp.puts ""
    outp.puts "#if ENABLE(B3_JIT)"
    outp.puts ""
    outp.puts "#include <JavaScriptCore/JSExportMacros.h>"
    outp.puts "#include <cstdint>"
    outp.puts ""
    outp.puts "#pragma push_macro(\"RotateLeft32\")"
    outp.puts "#pragma push_macro(\"RotateLeft64\")"
    outp.puts "#pragma push_macro(\"RotateRight32\")"
    outp.puts "#pragma push_macro(\"RotateRight64\")"
    outp.puts "#pragma push_macro(\"StoreFence\")"
    outp.puts "#pragma push_macro(\"LoadFence\")"
    outp.puts "#pragma push_macro(\"MemoryFence\")"
    outp.puts "#undef RotateLeft32"
    outp.puts "#undef RotateLeft64"
    outp.puts "#undef RotateRight32"
    outp.puts "#undef RotateRight64"
    outp.puts "#undef StoreFence"
    outp.puts "#undef LoadFence"
    outp.puts "#undef MemoryFence"
    
    outp.puts "namespace JSC { namespace B3 { namespace Air {"
    outp.puts "enum Opcode : uint16_t {"
    $opcodes.keys.each {
        | opcode |
        outp.puts "    #{opcode},"
    }
    outp.puts "};"

    outp.puts "static const unsigned numOpcodes = #{$opcodes.keys.size};"
    outp.puts "} } } // namespace JSC::B3::Air"
    
    outp.puts "namespace WTF {"
    outp.puts "class PrintStream;"
    outp.puts "JS_EXPORT_PRIVATE void printInternal(PrintStream&, JSC::B3::Air::Opcode);"
    outp.puts "} // namespace WTF"

    outp.puts "#pragma pop_macro(\"RotateLeft32\")"
    outp.puts "#pragma pop_macro(\"RotateLeft64\")"
    outp.puts "#pragma pop_macro(\"RotateRight32\")"
    outp.puts "#pragma pop_macro(\"RotateRight64\")"
    outp.puts "#pragma pop_macro(\"StoreFence\")"
    outp.puts "#pragma pop_macro(\"LoadFence\")"
    outp.puts "#pragma pop_macro(\"MemoryFence\")"

    outp.puts "#endif // ENABLE(B3_JIT)"
    outp.puts ""
    outp.puts "WTF_ALLOW_UNSAFE_BUFFER_USAGE_END"
}

# From here on, we don't try to emit properly indented code, since we're using a recursive pattern
# matcher.

def matchForms(outp, speed, forms, columnIndex, columnGetter, filter, callback, emitLeafBreak = true)
    return if forms.length == 0

    if filter[forms]
        return
    end

    if columnIndex >= forms[0].kinds.length
        raise "Did not reduce to one form: #{forms.inspect}" unless forms.length == 1
        callback[forms[0]]
        outp.puts "break;" if emitLeafBreak
        return
    end
    
    groups = {}
    forms.each {
        | form |
        kind = form.kinds[columnIndex].name
        if groups[kind]
            groups[kind] << form
        else
            groups[kind] = [form]
        end
    }

    if speed == :fast and groups.length == 1
        matchForms(outp, speed, forms, columnIndex + 1, columnGetter, filter, callback, emitLeafBreak)
        return
    end

    outp.puts "switch (#{columnGetter[columnIndex]}) {"
    groups.each_pair {
        | key, value |
        Kind.argKinds(key).each {
            | argKind |
            outp.puts "case Arg::#{argKind}:"
        }
        matchForms(outp, speed, value, columnIndex + 1, columnGetter, filter, callback, emitLeafBreak)
        outp.puts "break;"
    }
    outp.puts "default:"
    outp.puts "break;"
    outp.puts "}"
end

def matchInstOverload(outp, speed, inst)
    outp.puts "switch (#{inst}->kind.opcode) {"
    $opcodes.values.each {
        | opcode |
        outp.puts "case Opcode::#{opcode.name}:"
        if opcode.custom
            yield opcode, nil
        else
            needOverloadSwitch = ((opcode.overloads.size != 1) or speed == :safe)
            argsExpr = inst == "this" ? "args" : "#{inst}->args()"
            outp.puts "switch (#{argsExpr}.size()) {" if needOverloadSwitch
            opcode.overloads.each {
                | overload |
                outp.puts "case #{overload.signature.length}:" if needOverloadSwitch
                yield opcode, overload
                outp.puts "break;" if needOverloadSwitch
            }
            if needOverloadSwitch
                outp.puts "default:"
                outp.puts "break;"
                outp.puts "}"
            end
        end
        outp.puts "break;"
    }
    outp.puts "default:"
    outp.puts "break;"
    outp.puts "}"
end
    
def matchInstOverloadForm(outp, speed, inst)
    matchInstOverload(outp, speed, inst) {
        | opcode, overload |
        if opcode.custom
            yield opcode, nil, nil
        else
            columnGetter = proc {
                | columnIndex |
                argsExpr = inst == "this" ? "args" : "#{inst}->args()"
                "#{argsExpr}[#{columnIndex}].kind()"
            }
            filter = proc { false }
            callback = proc {
                | form |
                yield opcode, overload, form
            }
            matchForms(outp, speed, overload.forms, 0, columnGetter, filter, callback)
        end
    }
end

$runTimeArchs = {
    "ARM64_LSE" => "ARM64",
    "ARM64_SHA3" => "ARM64",
    "X86_64_AVX" => "X86_64"
}
$runTimeArchQueries = {
    "ARM64_LSE" => "supportsLSE",
    "ARM64_SHA3" => "supportsSHA3",
    "X86_64_AVX" => "supportsAVX"
}

# A form of a run-time arch is valid when the CPU the code is generated for has the feature,
# so a generated function that tests such a form needs a CPUFeatureSet named features in scope.
def writeRunTimeArchQueries(outp)
    $runTimeArchs.each_pair {
        | arch, compileTimeArch |
        outp.puts "inline bool is#{arch}(CPUFeatureSet features)"
        outp.puts "{"
        outp.puts "#if CPU(#{compileTimeArch})"
        outp.puts "return MacroAssembler::#{$runTimeArchQueries[arch]}(features);"
        outp.puts "#else"
        outp.puts "UNUSED_PARAM(features);"
        outp.puts "return false;"
        outp.puts "#endif"
        outp.puts "}"
    }
end

def compileTimeArch(arch)
    $runTimeArchs[arch] || arch
end

def beginArchs(outp, archs)
    return unless archs
    if archs.empty?
        outp.puts "#if 0"
        return
    end
    compileTime = archs.map { | arch | compileTimeArch(arch) }
    if compileTime.empty?
        outp.puts("#if 1")
    else
        outp.puts("#if " + compileTime.map {
                      | arch |
                      "CPU(#{arch})"
                  }.join(" || "))
    end
    outp.puts("if (" + archs.map {
                  | arch |
                  $runTimeArchs.has_key?(arch) ? "is#{arch}(features)" : "is#{arch}()"
              }.join(" || ") + ") {")
end

def endArchs(outp, archs)
    return unless archs
    outp.puts "}"
    outp.puts "#endif"
end

def opcodesWithAttribute(attribute, value)
    $opcodes.values.select {
        | opcode |
        opcode.attributes[attribute] == value
    }
end

def writeTrueCases(outp, opcodes)
    return if opcodes.empty?
    opcodes.each {
        | opcode |
        outp.puts "case Opcode::#{opcode.name}:"
    }
    outp.puts "return true;"
end

def writeOpcodePredicate(outp, name)
    outp.puts "inline bool #{name}(Opcode opcode)"
    outp.puts "{"
    outp.puts "switch (opcode) {"
    yield
    outp.puts "default:"
    outp.puts "return false;"
    outp.puts "}"
    outp.puts "}"
end

def opcodeCompileTimeArchs(opcode)
    return nil if opcode.custom
    forms = opcode.overloads.flat_map(&:forms)
    return nil if forms.any? { | form | form.archs.nil? }
    forms.flat_map { | form | form.archs.map { | arch | compileTimeArch(arch) } }.uniq
end

def opcodeCompileTimeGuard(opcode)
    archs = opcodeCompileTimeArchs(opcode)
    return nil unless archs
    return "0" if archs.empty?
    archs.map { | arch | "CPU(#{arch})" }.join(" || ")
end

def emitUnderOpcodeCompileTimeGuard(outp, opcode, extraGuard: nil, elseBranch: nil)
    guard = opcodeCompileTimeGuard(opcode)
    if guard == "0"
        elseBranch.call if elseBranch
        return
    end
    combinedGuard = if extraGuard && guard
        "#{extraGuard} && (#{guard})"
    else
        extraGuard || guard
    end
    outp.puts "#if #{combinedGuard}" if combinedGuard
    yield
    if combinedGuard && elseBranch
        outp.puts "#else"
        elseBranch.call
    end
    outp.puts "#endif" if combinedGuard
end

def emitMasmCall(outp, opcode, overload, form)
    if form.altName
        methodName = form.altName
    else
        methodName = opcode.masmName
    end
    outp.print "jit.#{methodName}("
    form.kinds.each_with_index {
        | kind, index |
        if index != 0
            outp.print ", "
        end
        case kind.name
        when "Tmp"
            if overload.signature[index].bank == "G"
                outp.print "args[#{index}].gpr()"
            else
                outp.print "args[#{index}].fpr()"
            end
        when "Imm", "BitImm", "FPImm32"
            outp.print "args[#{index}].asTrustedImm32()"
        when "BigImm"
            outp.print "args[#{index}].asTrustedBigImm()"
        when "BitImm64", "FPImm64"
            outp.print "args[#{index}].asTrustedImm64()"
        when "FPImm128"
            outp.print "args[#{index}].asV128()"
        when "ZeroReg"
            outp.print "args[#{index}].asZeroReg()"
        when "SimpleAddr", "Addr", "ExtendedOffsetAddr"
            outp.print "args[#{index}].asAddress()"
        when "Index"
            outp.print "args[#{index}].asBaseIndex()"
        when "PreIndex"
            outp.print "args[#{index}].asPreIndexAddress()"
        when "PostIndex"
            outp.print "args[#{index}].asPostIndexAddress()"
        when "RelCond"
            outp.print "args[#{index}].asRelationalCondition()"
        when "ResCond"
            outp.print "args[#{index}].asResultCondition()"
        when "DoubleCond"
            outp.print "args[#{index}].asDoubleCondition()"
        when "StatusCond"
            outp.print "args[#{index}].asStatusCondition()"
        when "SIMDInfo"
            outp.print "args[#{index}].simdInfo()"
        end
    }
    outp.print ")"
end

$instInlineCapacity = 3

def emitArgsBinding(outp, overloads, instRefExpr)
    arities = overloads.map { | overload | overload.signature.length }
    maxArity = arities.max
    minArity = arities.min
    return if maxArity == 0
    if maxArity <= $instInlineCapacity
        outp.puts "auto* args = CodeGenerator::inlineArgsData(#{instRefExpr});"
    elsif minArity > $instInlineCapacity
        outp.puts "auto* args = CodeGenerator::outOfLineArgsData(#{instRefExpr});"
    else
        outp.puts "auto* args = CodeGenerator::argsData(#{instRefExpr});"
    end
end

def filterOverloadsForCPU(opcode, targetCPU)
    result = []
    opcode.overloads.each {
        | overload |
        filteredForms = []
        overload.forms.each {
            | form |
            if form.archs.nil?
                filteredForms << Form.new(form.kinds, form.altName, nil)
                next
            end
            matching = form.archs.select { | a | compileTimeArch(a) == targetCPU or (targetCPU == "ARM64" and a == "ARM64E") }
            next if matching.empty?
            remaining = matching.include?(targetCPU) ? nil : matching
            filteredForms << Form.new(form.kinds, form.altName, remaining)
        }
        result << Overload.new(overload.signature, filteredForms) unless filteredForms.empty?
    }
    result
end

def trivialSingleForm?(overloads)
    overloads.size == 1 and overloads[0].forms.size == 1 and overloads[0].forms[0].archs.nil?
end

def emitOverloadSwitch(outp, overloads, instExpr)
    testsRunTimeArch = overloads.any? {
        | overload |
        overload.forms.any? { | form | form.archs and form.archs.any? { | arch | $runTimeArchs.has_key?(arch) } }
    }
    outp.puts "CPUFeatureSet features = jit.policy().features;" if testsRunTimeArch
    needOverloadSwitch = (overloads.size != 1)
    outp.puts "switch (#{instExpr}argsSize()) {" if needOverloadSwitch
    overloads.each {
        | overload |
        outp.puts "case #{overload.signature.length}:" if needOverloadSwitch
        columnGetter = proc { | columnIndex | "args[#{columnIndex}].kind()" }
        filter = proc { false }
        callback = proc {
            | form |
            beginArchs(outp, form.archs)
            yield overload, form
            endArchs(outp, form.archs)
        }
        matchForms(outp, :fast, overload.forms, 0, columnGetter, filter, callback, false)
        outp.puts "break;" if needOverloadSwitch
    }
    if needOverloadSwitch
        outp.puts "default:"
        outp.puts "break;"
        outp.puts "}"
    end
    outp.puts "RELEASE_ASSERT_NOT_REACHED();"
end

def emitNonTerminalBody(outp, opcode, overloads)
    outp.puts "    UNUSED_PARAM(context);"
    emitArgsBinding(outp, overloads, "*insts.data()")
    if trivialSingleForm?(overloads)
        overload = overloads[0]
        form = overload.forms[0]
        emitMasmCall(outp, opcode, overload, form)
        outp.puts ";"
        outp.puts "    AIR_GENERATE_NEXT();"
    else
        emitOverloadSwitch(outp, overloads, "insts.data()->") {
            | overload, form |
            emitMasmCall(outp, opcode, overload, form)
            outp.puts ";"
            outp.puts "AIR_GENERATE_GOTO_NEXT();"
        }
        outp.puts "dispatchNext:"
        outp.puts "AIR_GENERATE_NEXT();"
    end
end

def emitTerminalReturn(outp, opcode, overload, form, useOpgenReturn)
    if opcode.attributes[:branch]
        outp.print(useOpgenReturn ? "OPGEN_RETURN(" : "    return ")
        emitMasmCall(outp, opcode, overload, form)
        outp.puts(useOpgenReturn ? ");" : ";")
    else
        outp.print "    " unless useOpgenReturn
        emitMasmCall(outp, opcode, overload, form)
        outp.puts ";"
        outp.puts(useOpgenReturn ? "OPGEN_RETURN(CCallHelpers::Jump());" : "    return CCallHelpers::Jump();")
    end
end

def emitTerminalBody(outp, opcode, overloads)
    emitArgsBinding(outp, overloads, "inst")
    if trivialSingleForm?(overloads)
        overload = overloads[0]
        form = overload.forms[0]
        outp.puts "    UNUSED_PARAM(inst);" if overload.signature.empty?
        emitTerminalReturn(outp, opcode, overload, form, false)
    else
        emitOverloadSwitch(outp, overloads, "inst.") {
            | overload, form |
            emitTerminalReturn(outp, opcode, overload, form, true)
        }
    end
end

def opcodeAllFormsUnrestricted?(opcode)
    opcode.overloads.all? { | overload | overload.forms.all? { | form | form.archs.nil? } }
end

def emitPerCPUBodies(outp, opcode)
    if opcodeAllFormsUnrestricted?(opcode)
        yield opcode.overloads
        return
    end
    arm64Overloads = filterOverloadsForCPU(opcode, "ARM64")
    x86Overloads = filterOverloadsForCPU(opcode, "X86_64")
    otherOverloads = filterOverloadsForCPU(opcode, :other)
    firstBranch = true
    unless arm64Overloads.empty?
        outp.puts "#if CPU(ARM64)"
        yield arm64Overloads
        firstBranch = false
    end
    unless x86Overloads.empty?
        outp.puts(firstBranch ? "#if CPU(X86_64)" : "#elif CPU(X86_64)")
        yield x86Overloads
        firstBranch = false
    end
    unless otherOverloads.empty?
        outp.puts(firstBranch ? "#if 1" : "#else")
        yield otherOverloads
        firstBranch = false
    end
    outp.puts "#endif" unless firstBranch
end

maxNumOperands = 0
$opcodes.values.each {
    | opcode |
    next if opcode.custom
    opcode.overloads.each {
        | overload |
        maxNumOperands = overload.signature.length if overload.signature.length > maxNumOperands
    }
}

formTableWidth = (maxNumOperands + 1) * maxNumOperands / 2

writeH("OpcodeUtils") {
    | outp |
    outp.puts "#include <wtf/Compiler.h>"
    outp.puts "WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN"
    outp.puts ""
    outp.puts "#if ENABLE(B3_JIT)"

    outp.puts "#include \"AirCustom.h\""
    outp.puts "#include \"AirInst.h\""
    outp.puts "#include \"AirFormTable.h\""

    # The undefs have to follow every #include: <windows.h> defines macros named
    # after some opcodes, so anything that pulls it in later would put them back.
    outp.puts "#pragma push_macro(\"RotateLeft32\")"
    outp.puts "#pragma push_macro(\"RotateLeft64\")"
    outp.puts "#pragma push_macro(\"RotateRight32\")"
    outp.puts "#pragma push_macro(\"RotateRight64\")"
    outp.puts "#pragma push_macro(\"StoreFence\")"
    outp.puts "#pragma push_macro(\"LoadFence\")"
    outp.puts "#pragma push_macro(\"MemoryFence\")"
    outp.puts "#undef RotateLeft32"
    outp.puts "#undef RotateLeft64"
    outp.puts "#undef RotateRight32"
    outp.puts "#undef RotateRight64"
    outp.puts "#undef StoreFence"
    outp.puts "#undef LoadFence"
    outp.puts "#undef MemoryFence"

    outp.puts "namespace JSC { namespace B3 { namespace Air {"
    
    outp.puts "inline bool opgenHiddenTruth() { return true; }"
    outp.puts "template<typename T>"
    outp.puts "inline T* opgenHiddenPtrIdentity(T* pointer) { return pointer; }"
    outp.puts "#define OPGEN_RETURN(value) do {\\"
    outp.puts "    if (opgenHiddenTruth())\\"
    outp.puts "        return value;\\"
    outp.puts "} while (false)"

    outp.puts "template<typename Functor>"
    outp.puts "ALWAYS_INLINE void Inst::forEachArg(NOESCAPE const Functor& functor)"
    outp.puts "{"
    outp.puts "if (kind.opcode == Opcode::Patch) {"
    outp.puts "    if (const uint8_t* forms = patchForms()) {"
    outp.puts "        auto args = this->args();"
    outp.puts "        functor(args[0], Arg::Use, GP, pointerWidth());"
    outp.puts "        for (size_t i = 1; i < args.size(); ++i) {"
    outp.puts "            uint8_t form = forms[i - 1];"
    outp.puts "            functor(args[i], decodeFormRole(form), decodeFormBank(form), decodeFormWidth(form));"
    outp.puts "        }"
    outp.puts "        return;"
    outp.puts "    }"
    outp.puts "}"
    outp.puts "switch (kind.opcode) {"
    $opcodes.values.each {
        | opcode |
        if opcode.custom
            outp.puts "case Opcode::#{opcode.name}:"
        end
    }
    outp.puts "forEachArgCustom(functor);"
    outp.puts "return;"
    outp.puts "default:"
    outp.puts "forEachArgSimple(functor);"
    outp.puts "return;"
    outp.puts "}"
    outp.puts "}"
    
    outp.puts "template<typename Func>"
    outp.puts "ALWAYS_INLINE void Inst::forEachArgSimple(NOESCAPE const Func& func)"
    outp.puts "{"
    outp.puts "    auto args = this->args();"
    outp.puts "    size_t numOperands = args.size();"
    outp.puts "    size_t formOffset = (numOperands - 1) * numOperands / 2;"
    outp.puts "    const uint8_t* formBase = g_formTable + kind.opcode * #{formTableWidth} + formOffset;"
    outp.puts "    for (size_t i = 0; i < numOperands; ++i) {"
    outp.puts "        uint8_t form = formBase[i];"
    outp.puts "        func(args[i], decodeFormRole(form), decodeFormBank(form), decodeFormWidth(form));"
    outp.puts "    }"
    outp.puts "}"

    outp.puts "ALWAYS_INLINE const uint8_t* Inst::fixedForms(unsigned& firstArgWithForm)"
    outp.puts "{"
    outp.puts "    switch (kind.opcode) {"
    outp.puts "    case Opcode::Patch: {"
    outp.puts "        const uint8_t* forms = patchForms();"
    outp.puts "        firstArgWithForm = 1;"
    outp.puts "        return forms ? forms - 1 : nullptr;"
    outp.puts "    }"
    $opcodes.values.each {
        | opcode |
        if opcode.custom and opcode.name != "Patch"
            outp.puts "    case Opcode::#{opcode.name}:"
        end
    }
    outp.puts "        return nullptr;"
    outp.puts "    default: {"
    outp.puts "        size_t numOperands = m_size;"
    outp.puts "        firstArgWithForm = 0;"
    outp.puts "        return g_formTable + kind.opcode * #{formTableWidth} + (numOperands - 1) * numOperands / 2;"
    outp.puts "    }"
    outp.puts "    }"
    outp.puts "}"

    writeRunTimeArchQueries(outp)

    outp.puts "template<typename... Arguments>"
    outp.puts "ALWAYS_INLINE bool isValidForm(CPUFeatureSet features, Opcode opcode, Arguments... arguments)"
    outp.puts "{"
    outp.puts "UNUSED_PARAM(features);"
    outp.puts "Arg::Kind kinds[sizeof...(Arguments)] = { arguments... };"
    outp.puts "switch (opcode) {"
    $opcodes.values.each {
        | opcode |
        outp.puts "case Opcode::#{opcode.name}:"
        if opcode.custom
            outp.puts "OPGEN_RETURN(#{opcode.name}Custom::isValidFormStatic(arguments...));"
        else
            outp.puts "switch (sizeof...(Arguments)) {"
            opcode.overloads.each {
                | overload |
                outp.puts "case #{overload.signature.length}:"
                columnGetter = proc { | columnIndex | "opgenHiddenPtrIdentity(kinds)[#{columnIndex}]" }
                filter = proc { false }
                callback = proc {
                    | form |
                    # This conservatively says that Stack is not a valid form for UseAddr,
                    # because it's only valid if it's not a spill slot. This is consistent with
                    # isValidForm() being conservative and it also happens to be practical since
                    # we don't really use isValidForm for deciding when Stack is safe.
                    overload.signature.length.times {
                        | index |
                        if overload.signature[index].role == "UA"
                            outp.puts "if (opgenHiddenPtrIdentity(kinds)[#{index}] == Arg::Stack)"
                            outp.puts "    return false;"
                        end
                    }
                    
                    notCustom = (not form.kinds.detect { | kind | kind.custom })
                    if notCustom
                        beginArchs(outp, form.archs)
                        outp.puts "OPGEN_RETURN(true);"
                        endArchs(outp, form.archs)
                    end
                }
                matchForms(outp, :safe, overload.forms, 0, columnGetter, filter, callback)
                outp.puts "break;"
            }
            outp.puts "default:"
            outp.puts "break;"
            outp.puts "}"
        end
        outp.puts "break;"
    }
    outp.puts "default:"
    outp.puts "break;"
    outp.puts "}"
    outp.puts "return false; "
    outp.puts "}"

    outp.puts "inline bool isDefinitelyTerminal(Opcode opcode)"
    outp.puts "{"
    outp.puts "switch (opcode) {"
    didFindTerminals = false
    $opcodes.values.each {
        | opcode |
        if opcode.attributes[:terminal]
            outp.puts "case Opcode::#{opcode.name}:"
            didFindTerminals = true
        end
    }
    if didFindTerminals
        outp.puts "return true;"
    end
    outp.puts "default:"
    outp.puts "return false;"
    outp.puts "}"
    outp.puts "}"

    outp.puts "inline bool isReturn(Opcode opcode)"
    outp.puts "{"
    outp.puts "switch (opcode) {"
    didFindReturns = false
    $opcodes.values.each {
        | opcode |
        if opcode.attributes[:return]
            outp.puts "case Opcode::#{opcode.name}:"
            didFindReturns = true
        end
    }
    if didFindReturns
        outp.puts "return true;"
    end
    outp.puts "default:"
    outp.puts "return false;"
    outp.puts "}"
    outp.puts "}"

    writeOpcodePredicate(outp, "definesFlags") {
        writeTrueCases(outp, opcodesWithAttribute(:definesFlags, true))
    }

    writeOpcodePredicate(outp, "usesFlags") {
        writeTrueCases(outp, opcodesWithAttribute(:usesFlags, true))
    }

    writeOpcodePredicate(outp, "preservesFlags") {
        writeTrueCases(outp, opcodesWithAttribute(:preservesFlags, :everywhere))
        outp.puts "#if CPU(ARM64)"
        writeTrueCases(outp, opcodesWithAttribute(:preservesFlags, :arm64))
        outp.puts "#endif"
    }

    writeOpcodePredicate(outp, "accessesMemoryFirst") {
        writeTrueCases(outp, opcodesWithAttribute(:accessesMemoryFirst, true))
    }

    writeOpcodePredicate(outp, "mayFault") {
        writeTrueCases(outp, opcodesWithAttribute(:mayFault, true))
    }

    writeOpcodePredicate(outp, "mayZeroExtendWord") {
        writeTrueCases(outp, $opcodes.values.select {
            | opcode |
            !opcode.custom and opcode.overloads.any? {
                | overload |
                overload.signature.any? {
                    | arg |
                    ["ZD", "UZD", "EZD"].include?(arg.role) and arg.bank == "G" and ["8", "16", "32"].include?(arg.width)
                }
            }
        })
    }
    
    outp.puts "} } } // namespace JSC::B3::Air"

    outp.puts "#pragma pop_macro(\"RotateLeft32\")"
    outp.puts "#pragma pop_macro(\"RotateLeft64\")"
    outp.puts "#pragma pop_macro(\"RotateRight32\")"
    outp.puts "#pragma pop_macro(\"RotateRight64\")"
    outp.puts "#pragma pop_macro(\"StoreFence\")"
    outp.puts "#pragma pop_macro(\"LoadFence\")"
    outp.puts "#pragma pop_macro(\"MemoryFence\")"

    outp.puts "#endif // ENABLE(B3_JIT)"
    outp.puts ""
    outp.puts "WTF_ALLOW_UNSAFE_BUFFER_USAGE_END"
}

writeH("OpcodeGenerated") {
    | outp |
    outp.puts "#include <wtf/Compiler.h>"
    outp.puts "WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN"
    outp.puts ""
    outp.puts "#if ENABLE(B3_JIT)"

    outp.puts "#include \"AirCodeGenerator.h\""
    outp.puts "#include \"AirInstInlines.h\""
    outp.puts "#include \"B3ProcedureInlines.h\""
    outp.puts "#include \"CCallHelpers.h\""
    outp.puts "#include \"wtf/PrintStream.h\""

    # The undefs have to follow every #include: <windows.h> defines macros named
    # after some opcodes, so anything that pulls it in later would put them back.
    outp.puts "#pragma push_macro(\"RotateLeft32\")"
    outp.puts "#pragma push_macro(\"RotateLeft64\")"
    outp.puts "#pragma push_macro(\"RotateRight32\")"
    outp.puts "#pragma push_macro(\"RotateRight64\")"
    outp.puts "#pragma push_macro(\"StoreFence\")"
    outp.puts "#pragma push_macro(\"LoadFence\")"
    outp.puts "#pragma push_macro(\"MemoryFence\")"
    outp.puts "#undef RotateLeft32"
    outp.puts "#undef RotateLeft64"
    outp.puts "#undef RotateRight32"
    outp.puts "#undef RotateRight64"
    outp.puts "#undef StoreFence"
    outp.puts "#undef LoadFence"
    outp.puts "#undef MemoryFence"

    outp.puts "namespace WTF {"
    outp.puts "void printInternal(PrintStream& out, JSC::B3::Air::Opcode opcode)"
    outp.puts "{"
    outp.puts "    switch (opcode) {"
    $opcodes.keys.each {
        | opcode |
        outp.puts "    case JSC::B3::Air::Opcode::#{opcode}:"
        outp.puts "        out.print(\"#{opcode}\");"
        outp.puts "        return;"
    }
    outp.puts "    }"
    outp.puts "    RELEASE_ASSERT_NOT_REACHED();"
    outp.puts "}"
    outp.puts "} // namespace WTF"
    outp.puts "namespace JSC { namespace B3 { namespace Air {"
    
    outp.puts "const uint8_t g_formTable[#{$opcodes.size * formTableWidth}] = {"
    $opcodes.values.each {
        | opcode |
        overloads = [nil] * (maxNumOperands + 1)
        unless opcode.custom
            opcode.overloads.each {
                | overload |
                overloads[overload.signature.length] = overload
            }
        end
        
        (0..maxNumOperands).each {
            | numOperands |
            overload = overloads[numOperands]
            if overload
                outp.puts "// #{opcode.name} #{overload.signature.join(', ')}"
                numOperands.times {
                    | index |
                    arg = overload.signature[index]
                    outp.print "ENCODE_INST_FORM(Arg::#{arg.roleCode}, #{arg.bank}P, #{arg.widthCode}), "
                }
            else
                outp.puts "// Invalid: #{opcode.name} with numOperands = #{numOperands}"
                numOperands.times {
                    outp.print "INVALID_INST_FORM, "
                }
            end
            outp.puts
        }
    }
    outp.puts "};"
    
    outp.puts "void Inst::forEachArgCustom(ScopedLambda<EachArgCallback> lambda)"
    outp.puts "{"
    outp.puts "switch (kind.opcode) {"
    $opcodes.values.each {
        | opcode |
        if opcode.custom
            outp.puts "case Opcode::#{opcode.name}:"
            outp.puts "#{opcode.name}Custom::forEachArg(*this, lambda);"
            outp.puts "break;"
        end
    }
    outp.puts "default:"
    outp.puts "dataLog(\"Bad call to forEachArgCustom, not custom opcode: \", kind, \"\\n\");"
    outp.puts "RELEASE_ASSERT_NOT_REACHED();"
    outp.puts "}"
    outp.puts "}"
    
    outp.puts "bool Inst::isValidForm(CPUFeatureSet features)"
    outp.puts "{"
    outp.puts "UNUSED_PARAM(features);"
    outp.puts "auto args = this->args();"
    matchInstOverloadForm(outp, :safe, "this") {
        | opcode, overload, form |
        if opcode.custom
            outp.puts "OPGEN_RETURN(#{opcode.name}Custom::isValidForm(*this));"
        else
            beginArchs(outp, form.archs)
            needsMoreValidation = false
            overload.signature.length.times {
                | index |
                arg = overload.signature[index]
                kind = form.kinds[index]
                needsMoreValidation |= kind.custom

                # Some kinds of Args reqire additional validation.
                case kind.name
                when "Tmp"
                    outp.puts "if (!args[#{index}].tmp().is#{arg.bank}P())"
                    outp.puts "OPGEN_RETURN(false);"
                when "Imm"
                    outp.puts "if (!Arg::isValidImmForm(args[#{index}].value()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "BitImm"
                    outp.puts "if (!Arg::isValidBitImmForm(args[#{index}].value()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "BitImm64"
                    outp.puts "if (!Arg::isValidBitImm64Form(args[#{index}].value()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "FPImm32"
                    outp.puts "if (!Arg::isValidFPImm32Form(args[#{index}].value()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "FPImm64"
                    outp.puts "if (!Arg::isValidFPImm64Form(args[#{index}].value()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "FPImm128"
                    outp.puts "if (!Arg::isValidFPImm128Form(args[#{index}].asV128()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "SimpleAddr"
                    outp.puts "if (!args[#{index}].ptr().isGP())"
                    outp.puts "OPGEN_RETURN(false);"
                when "Addr"
                    if arg.role == "UA"
                        outp.puts "if (args[#{index}].isStack() && args[#{index}].stackSlot()->isSpill())"
                        outp.puts "OPGEN_RETURN(false);"
                    end
                    outp.puts "if (!Arg::isValidAddrForm(this->kind.opcode, args[#{index}].offset()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "ExtendedOffsetAddr"
                    if arg.role == "UA"
                        outp.puts "if (args[#{index}].isStack() && args[#{index}].stackSlot()->isSpill())"
                        outp.puts "OPGEN_RETURN(false);"
                    end
                when "Index"
                    outp.puts "if (!Arg::isValidIndexForm(args[#{index}].scale(), args[#{index}].offset(), #{arg.widthCode}))"
                    outp.puts "OPGEN_RETURN(false);"
                when "PreIndex"
                    outp.puts "if (!Arg::isValidIncrementIndexForm(args[#{index}].offset()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "PostIndex"
                    outp.puts "if (!Arg::isValidIncrementIndexForm(args[#{index}].offset()))"
                    outp.puts "OPGEN_RETURN(false);"
                when "BigImm"
                when "RelCond"
                when "ResCond"
                when "DoubleCond"
                when "StatusCond"
                when "ZeroReg"
                when "SIMDInfo"
                else
                    raise "Unexpected kind: #{kind.name}"
                end
            }
            if needsMoreValidation
                outp.puts "if (!is#{opcode.name}Valid(*this))"
                outp.puts "OPGEN_RETURN(false);"
            end
            outp.puts "OPGEN_RETURN(true);"
            endArchs(outp, form.archs)
        end
    }
    outp.puts "return false;"
    outp.puts "}"

    outp.puts "bool Inst::admitsStack(unsigned argIndex)"
    outp.puts "{"
    outp.puts "auto args = this->args();"
    outp.puts "switch (kind.opcode) {"
    $opcodes.values.each {
        | opcode |
        outp.puts "case Opcode::#{opcode.name}:"

        numArgs = opcode.custom ? 0 : opcode.overloads.map {
            | overload |
            overload.signature.length
        }.max

        if opcode.custom
            outp.puts "OPGEN_RETURN(#{opcode.name}Custom::admitsStack(*this, argIndex));"
        elsif numArgs > 0
            # Switch on the argIndex.
            outp.puts "switch (argIndex) {"

            numArgs.times {
                | argIndex |
                outp.puts "case #{argIndex}:"

                # Check if all of the forms of all of the overloads either do, or don't, admit an address
                # at this index. We expect this to be a very common case.
                numYes = 0
                numNo = 0
                opcode.overloads.each {
                    | overload |
                    useAddr = (overload.signature[argIndex] and
                               overload.signature[argIndex].role == "UA")
                    overload.forms.each {
                        | form |
                        if form.kinds[argIndex] == "Addr" and not useAddr
                            numYes += 1
                        else
                            numNo += 1
                        end
                    }
                }

                # Note that we deliberately test numYes first because if we end up with no forms, we want
                # to say that Address is inadmissible.
                if numYes == 0
                    outp.puts "OPGEN_RETURN(false);"
                elsif numNo == 0
                    outp.puts "OPGEN_RETURN(true);"
                else
                    # Now do the full test.

                    needOverloadSwitch = (opcode.overloads.size != 1)

                    outp.puts "switch (args.size()) {" if needOverloadSwitch
                    opcode.overloads.each {
                        | overload |

                        useAddr = (overload.signature[argIndex] and
                                   overload.signature[argIndex].role == "UA")
                        
                        # Again, check if all of them do what we want.
                        numYes = 0
                        numNo = 0
                        overload.forms.each {
                            | form |
                            if form.kinds[argIndex] == "Addr" and not useAddr
                                numYes += 1
                            else
                                numNo += 1
                            end
                        }

                        if numYes == 0
                            # Don't emit anything, just drop to default.
                        elsif numNo == 0
                            outp.puts "case #{overload.signature.length}:" if needOverloadSwitch
                            outp.puts "OPGEN_RETURN(true);"
                            outp.puts "break;" if needOverloadSwitch
                        else
                            outp.puts "case #{overload.signature.length}:" if needOverloadSwitch

                            # This is how we test the hypothesis that changing this argument to an
                            # address yields a valid form.
                            columnGetter = proc {
                                | columnIndex |
                                if columnIndex == argIndex
                                    "Arg::Addr"
                                else
                                    "args[#{columnIndex}].kind()"
                                end
                            }
                            filter = proc {
                                | forms |
                                numYes = 0

                                forms.each {
                                    | form |
                                    if form.kinds[argIndex] == "Addr"
                                        numYes += 1
                                    end
                                }

                                if numYes == 0
                                    # Drop down, emit no code, since we cannot match.
                                    true
                                else
                                    # Keep going.
                                    false
                                end
                            }
                            callback = proc {
                                | form |
                                beginArchs(outp, form.archs)
                                outp.puts "OPGEN_RETURN(true);"
                                endArchs(outp, form.archs)
                            }
                            matchForms(outp, :safe, overload.forms, 0, columnGetter, filter, callback)

                            outp.puts "break;" if needOverloadSwitch
                        end
                    }
                    if needOverloadSwitch
                        outp.puts "default:"
                        outp.puts "break;"
                        outp.puts "}"
                    end
                end
                
                outp.puts "break;"
            }
            
            outp.puts "default:"
            outp.puts "break;"
            outp.puts "}"
        end
        
        outp.puts "break;"
    }
    outp.puts "default:";
    outp.puts "break;"
    outp.puts "}"
    outp.puts "return false;"
    outp.puts "}"

    outp.puts "bool Inst::admitsExtendedOffsetAddr(unsigned argIndex)"
    outp.puts "{"
    outp.puts "switch (kind.opcode) {"
    $opcodes.values.each {
        | opcode |
        if opcode.custom
            outp.puts "case Opcode::#{opcode.name}:"
            outp.puts "OPGEN_RETURN(#{opcode.name}Custom::admitsExtendedOffsetAddr(*this, argIndex));"
            outp.puts "break;"
        end
    }
    outp.puts "default:"
    outp.puts "break;"
    outp.puts "}"
    outp.puts "return false;"
    outp.puts "}"


    outp.puts "bool Inst::isTerminal()"
    outp.puts "{"
    outp.puts "switch (kind.opcode) {"
    foundTrue = false
    $opcodes.values.each {
        | opcode |
        if opcode.attributes[:terminal]
            outp.puts "case Opcode::#{opcode.name}:"
            foundTrue = true
        end
    }
    if foundTrue
        outp.puts "return true;"
    end
    $opcodes.values.each {
        | opcode |
        if opcode.custom
            outp.puts "case Opcode::#{opcode.name}:"
            outp.puts "return #{opcode.name}Custom::isTerminal(*this);"
        end
    }
    outp.puts "default:"
    outp.puts "return false;"
    outp.puts "}"
    outp.puts "}"

    outp.puts "bool Inst::needsFrame()"
    outp.puts "{"
    outp.puts "switch (kind.opcode) {"
    $opcodes.values.each {
        | opcode |
        if opcode.custom
            outp.puts "case Opcode::#{opcode.name}:"
            outp.puts "return #{opcode.name}Custom::needsFrame(*this);"
        end
    }
    outp.puts "default:"
    outp.puts "return false;"
    outp.puts "}"
    outp.puts "}"
    
    outp.puts "bool Inst::hasNonArgNonControlEffects()"
    outp.puts "{"
    outp.puts "if (kind.effects)"
    outp.puts "return true;"
    outp.puts "switch (kind.opcode) {"
    foundTrue = false
    $opcodes.values.each {
        | opcode |
        if opcode.attributes[:effects]
            outp.puts "case Opcode::#{opcode.name}:"
            foundTrue = true
        end
    }
    if foundTrue
        outp.puts "return true;"
    end
    $opcodes.values.each {
        | opcode |
        if opcode.custom
            outp.puts "case Opcode::#{opcode.name}:"
            outp.puts "return #{opcode.name}Custom::hasNonArgNonControlEffects(*this);"
        end
    }
    outp.puts "default:"
    outp.puts "return false;"
    outp.puts "}"
    outp.puts "}"
    
    outp.puts "bool Inst::hasNonArgEffects()"
    outp.puts "{"
    outp.puts "if (kind.effects)"
    outp.puts "return true;"
    outp.puts "switch (kind.opcode) {"
    foundTrue = false
    $opcodes.values.each {
        | opcode |
        if opcode.attributes[:terminal] or opcode.attributes[:effects]
            outp.puts "case Opcode::#{opcode.name}:"
            foundTrue = true
        end
    }
    if foundTrue
        outp.puts "return true;"
    end
    $opcodes.values.each {
        | opcode |
        if opcode.custom
            outp.puts "case Opcode::#{opcode.name}:"
            outp.puts "return #{opcode.name}Custom::hasNonArgEffects(*this);"
        end
    }
    outp.puts "default:"
    outp.puts "return false;"
    outp.puts "}"
    outp.puts "}"
    
    outp.puts "static_assert(Inst::inlineCapacity == #{$instInlineCapacity});"

    $opcodes.values.each {
        | opcode |
        next if opcode.attributes[:terminal] or opcode.name == "Patch"

        emitUnderOpcodeCompileTimeGuard(outp, opcode) {
            if opcode.custom
                outp.puts "static AIR_GENERATE_PRESERVE_NONE void generateOp_#{opcode.name}(AIR_GENERATE_HANDLER_PARAMS)"
                outp.puts "{"
                outp.puts "    CCallHelpers::Jump jump = #{opcode.name}Custom::generate(*insts.data(), jit, context);"
                outp.puts "    ASSERT_UNUSED(jump, !jump.isSet());"
                outp.puts "    AIR_GENERATE_NEXT();"
                outp.puts "}"
            elsif opcode.attributes[:nocode]
                outp.puts "static AIR_GENERATE_PRESERVE_NONE void generateOp_#{opcode.name}(AIR_GENERATE_HANDLER_PARAMS)"
                outp.puts "{"
                outp.puts "    UNUSED_PARAM(jit);"
                outp.puts "    UNUSED_PARAM(context);"
                outp.puts "    AIR_GENERATE_NEXT();"
                outp.puts "}"
            else
                outp.puts "static AIR_GENERATE_PRESERVE_NONE void generateOp_#{opcode.name}(AIR_GENERATE_HANDLER_PARAMS)"
                outp.puts "{"
                emitPerCPUBodies(outp, opcode) {
                    | overloads |
                    emitNonTerminalBody(outp, opcode, overloads)
                }
                outp.puts "}"
            end
        }
    }

    dispatchTableSize = 1
    dispatchTableSize <<= 1 while dispatchTableSize < $opcodes.size
    outp.puts "static_assert(GenerateDispatchTable::size == #{dispatchTableSize});"
    unreachableRow = proc { outp.puts "    CodeGenerator::generateUnreachable," }
    outp.puts "constinit const GenerateDispatchTable CodeGenerator::s_dispatchTable = { {"
    $opcodes.values.each {
        | opcode |
        if opcode.attributes[:terminal]
            handler = if opcode.name == "Jump"
                "CodeGenerator::generateOp_Jump"
            elsif opcode.attributes[:return]
                "CodeGenerator::generateOp_Return"
            elsif opcode.name == "Oops"
                "CodeGenerator::generateOp_Oops"
            elsif opcode.attributes[:branch]
                "CodeGenerator::generateOp_TerminalBranch"
            else
                raise "Unhandled terminal opcode #{opcode.name}"
            end
            emitUnderOpcodeCompileTimeGuard(outp, opcode, extraGuard: "HAVE(MUST_TAIL_CALL)", elseBranch: unreachableRow) {
                outp.puts "    #{handler},"
            }
        else
            handler = opcode.name == "Patch" ? "CodeGenerator::generateOp_Patch" : "generateOp_#{opcode.name}"
            emitUnderOpcodeCompileTimeGuard(outp, opcode, elseBranch: unreachableRow) {
                outp.puts "    #{handler},"
            }
        end
    }
    (dispatchTableSize - $opcodes.size).times {
        unreachableRow.call
    }
    outp.puts "} };"

    $opcodes.values.each {
        | opcode |
        next unless opcode.attributes[:terminal]

        emitUnderOpcodeCompileTimeGuard(outp, opcode) {
            outp.puts "static NEVER_INLINE CCallHelpers::Jump generateTerminal_#{opcode.name}(Inst& inst, CCallHelpers& jit)"
            outp.puts "{"
            emitPerCPUBodies(outp, opcode) {
                | overloads |
                emitTerminalBody(outp, opcode, overloads)
            }
            outp.puts "}"
        }
    }

    outp.puts "CCallHelpers::Jump Inst::generate(CCallHelpers& jit, GenerationContext& context)"
    outp.puts "{"
    outp.puts "    switch (kind.opcode) {"
    $opcodes.values.each {
        | opcode |
        next unless opcode.attributes[:terminal]
        emitUnderOpcodeCompileTimeGuard(outp, opcode) {
            outp.puts "    case Opcode::#{opcode.name}:"
            outp.puts "        return generateTerminal_#{opcode.name}(*this, jit);"
        }
    }
    outp.puts "    case Opcode::Patch:"
    outp.puts "        return PatchCustom::generate(*this, jit, context);"
    outp.puts "    default:"
    outp.puts "        return CodeGenerator::generateNonTerminal(*this, jit, context);"
    outp.puts "    }"
    outp.puts "}"
    outp.puts "#undef AIR_GENERATE_PRESERVE_NONE"
    outp.puts "#undef AIR_GENERATE_HANDLER_PARAMS"
    outp.puts "#undef AIR_GENERATE_UNUSED_DISPATCH_PARAMS"
    outp.puts "#undef AIR_GENERATE_NEXT"
    outp.puts "#undef AIR_GENERATE_GOTO_NEXT"

    outp.puts "} } } // namespace JSC::B3::Air"

    outp.puts "#pragma pop_macro(\"RotateLeft32\")"
    outp.puts "#pragma pop_macro(\"RotateLeft64\")"
    outp.puts "#pragma pop_macro(\"RotateRight32\")"
    outp.puts "#pragma pop_macro(\"RotateRight64\")"
    outp.puts "#pragma pop_macro(\"StoreFence\")"
    outp.puts "#pragma pop_macro(\"LoadFence\")"
    outp.puts "#pragma pop_macro(\"MemoryFence\")"
    outp.puts ""
    outp.puts "#endif // ENABLE(B3_JIT)"
    outp.puts ""
    outp.puts "WTF_ALLOW_UNSAFE_BUFFER_USAGE_END"
}
