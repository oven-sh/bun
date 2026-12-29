#!/usr/bin/env ruby
#
# Copyright (c) 2026 Apple Inc. All rights reserved.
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

# Generates WTF::AtomStrings, the process-wide static atoms, from AtomStrings.yaml.
#
# Each YAML list entry is either a plain string, or a mapping with "string", an optional "name" (required when the
# string is not a valid C++ identifier), and optional "aliases", a list of extra names for the same atom. The accessor
# is the name (default: the string) followed by "Atom". The 256 single Latin-1 characters are always generated; an
# entry with a one-character string names that character's atom.

require "optparse"
require "psych"

SINGLE_CHARACTER_COUNT = 256
IDENTIFIER = /\A[A-Za-z_][A-Za-z0-9_]*\z/
RESERVED_NAMES = ["singleCharacter", "null", "empty"]

Entry = Struct.new(:string, :name, :aliases, :index, :line)

def fail_with(message)
    $stderr.puts "GenerateAtomStrings.rb: error: #{message}"
    exit 1
end

def scalar_value(node, input, what)
    fail_with("#{input}:#{node.start_line + 1}: #{what} must be a scalar") unless node.is_a?(Psych::Nodes::Scalar)
    node.value
end

def parse_entries(input)
    document = Psych.parse_file(input)
    root = document && document.root
    fail_with("#{input}: top level must be a list") unless root.is_a?(Psych::Nodes::Sequence)

    root.children.map do |node|
        line = node.start_line + 1
        if node.is_a?(Psych::Nodes::Scalar)
            Entry.new(node.value, nil, [], nil, line)
        elsif node.is_a?(Psych::Nodes::Mapping)
            fields = {}
            node.children.each_slice(2) do |key, value|
                key = scalar_value(key, input, "key")
                fail_with("#{input}:#{line}: unknown key \"#{key}\"") unless ["string", "name", "aliases"].include?(key)
                fail_with("#{input}:#{line}: duplicate key \"#{key}\"") if fields.key?(key)
                if key == "aliases"
                    fail_with("#{input}:#{line}: \"aliases\" must be a list") unless value.is_a?(Psych::Nodes::Sequence)
                    fields[key] = value.children.map { |child| scalar_value(child, input, "alias") }
                else
                    fields[key] = scalar_value(value, input, "\"#{key}\"")
                end
            end
            fail_with("#{input}:#{line}: mapping entry needs \"string\"") unless fields.key?("string")
            Entry.new(fields["string"], fields["name"], fields["aliases"] || [], nil, line)
        else
            fail_with("#{input}:#{line}: entry must be a string or a mapping")
        end
    end
end

def validate_and_index(entries, input)
    strings = {}
    names = {}
    nextIndex = SINGLE_CHARACTER_COUNT
    entries.each do |entry|
        where = "#{input}:#{entry.line}"
        fail_with("#{where}: empty string; use emptyAtom()") if entry.string.empty?
        entry.string.each_char do |character|
            fail_with("#{where}: \"#{entry.string}\" has a character above U+00FF") if character.ord > 0xFF
        end
        if entry.name.nil?
            fail_with("#{where}: \"#{entry.string}\" is not a C++ identifier; give it a \"name\"") unless entry.string =~ IDENTIFIER
            entry.name = entry.string
        end
        fail_with("#{where}: duplicate string \"#{entry.string}\" (first at line #{strings[entry.string].line})") if strings.key?(entry.string)
        strings[entry.string] = entry
        ([entry.name] + entry.aliases).each do |name|
            fail_with("#{where}: name \"#{name}\" is not a C++ identifier") unless name =~ IDENTIFIER
            fail_with("#{where}: name \"#{name}\" is reserved") if RESERVED_NAMES.include?(name)
            fail_with("#{where}: duplicate name \"#{name}\" (first at line #{names[name].line})") if names.key?(name)
            names[name] = entry
        end

        if entry.string.length == 1
            entry.index = entry.string.ord
        else
            entry.index = nextIndex
            nextIndex += 1
        end
    end
    nextIndex
end

def cpp_literal(codes)
    escaped = codes.map do |code|
        if code == 0x22
            "\\\""
        elsif code == 0x5C
            "\\\\"
        elsif code >= 0x20 && code < 0x7F
            code.chr
        else
            format("\\%03o", code)
        end
    end
    "\"#{escaped.join}\""
end

LICENSE = <<~END
/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

// Generated by GenerateAtomStrings.rb from AtomStrings.yaml. Do not edit.
END

def write_header(path, entries, count)
    out = []
    out << LICENSE
    out << "#pragma once"
    out << ""
    out << "#include <array>"
    out << "#include <wtf/text/AtomString.h>"
    out << ""
    out << "#define WTF_FOR_EACH_STATIC_ATOM_STRING(macro) \\"
    entries.each { |entry| ([entry.name] + entry.aliases).each { |name| out << "    macro(#{name}) \\" } }
    out << ""
    out << ""
    out << "namespace WTF::AtomStrings {"
    out << ""
    out << "inline constexpr unsigned singleCharacterCount = #{SINGLE_CHARACTER_COUNT};"
    out << "inline constexpr unsigned count = #{count};"
    out << ""
    out << "struct Storage {"
    out << "    std::array<StaticAtomString, count> atoms;"
    out << "};"
    out << ""
    out << "inline const AtomString& singleCharacterAtom(Latin1Character character)"
    out << "{"
    out << "    SUPPRESS_MEMORY_UNSAFE_CAST return *reinterpret_cast<const AtomString*>(&data.atoms[character]);"
    out << "}"
    out << ""
    entries.each do |entry|
        ([entry.name] + entry.aliases).each do |name|
            out << "inline const AtomString& #{name}Atom() { SUPPRESS_MEMORY_UNSAFE_CAST return *reinterpret_cast<const AtomString*>(&std::get<#{entry.index}>(data.atoms)); }"
        end
    end
    out << ""
    out << "} // namespace WTF::AtomStrings"
    File.write(path, out.join("\n") + "\n")
end

def write_data(path, entries, count)
    literals = Array.new(count)
    (0...SINGLE_CHARACTER_COUNT).each { |code| literals[code] = cpp_literal([code]) }
    entries.each do |entry|
        literals[entry.index] = cpp_literal(entry.string.each_char.map(&:ord)) if entry.index >= SINGLE_CHARACTER_COUNT
    end

    out = []
    out << LICENSE
    out << "#pragma once"
    out << ""
    out << "namespace WTF::AtomStrings {"
    out << ""
    out << "static constinit std::array<StringImpl::StaticStringImpl, count> impls { {"
    literals.each { |literal| out << "    StringImpl::StaticStringImpl(#{literal}, StringImpl::StringAtom)," }
    out << "} };"
    out << ""
    out << "constinit const Storage data { { {"
    (0...count).each { |index| out << "    &impls[#{index}]," }
    out << "} } };"
    out << ""
    out << "} // namespace WTF::AtomStrings"
    File.write(path, out.join("\n") + "\n")
end

options = {}
OptionParser.new do |parser|
    parser.banner = "Usage: GenerateAtomStrings.rb --input AtomStrings.yaml --header AtomStrings.h --data AtomStringsData.h"
    parser.on("--input PATH") { |value| options[:input] = value }
    parser.on("--header PATH") { |value| options[:header] = value }
    parser.on("--data PATH") { |value| options[:data] = value }
end.parse!

[:input, :header, :data].each { |key| fail_with("missing --#{key}") unless options[key] }

entries = parse_entries(options[:input])
count = validate_and_index(entries, options[:input])
write_header(options[:header], entries, count)
write_data(options[:data], entries, count)
