#!/usr/bin/env ruby
# Where offlineasm inserts BTI with BRANCH_TARGET_IDENTIFICATION.

$: << File.expand_path("../../../Source/JavaScriptCore/offlineasm", __dir__)
require "arm64"
require "instructions"

def label(name, isGlobal: true, alignTo: nil)
    result = Label.forName(nil, name, true)
    alignTo ? result.setAligned(alignTo) : (result.setGlobal if isGlobal)
    result
end
def instruction(opcode, *operands) Instruction.new(nil, opcode, operands) end
def lower(*nodes) arm64InsertBTI(nodes).map { | node | node.is_a?(Instruction) ? node.opcode : "label" }.join(" ") end

register = RegisterID.forName(nil, "t0")
tag = Immediate.new(nil, 1)
nonGlobal = label("_nonGlobal", isGlobal: false)
failures = {
    "label indirectCallOrJumpTarget nop" => lower(label("_function"), instruction("nop")),
    "label indirectJumpTarget nop" => lower(label("_llint_op_add"), instruction("nop")),
    "label indirectJumpTarget ret" => lower(label("_slot", alignTo: 64), instruction("ret")),
    "label label indirectJumpTarget nop" => lower(label("_llint_op_sub"), label("_llint_op_sub_wide16"), instruction("nop")),
    "label label indirectCallOrJumpTarget nop" => lower(label("_called"), label("_llint_op_mul"), instruction("nop")),
    "label nop" => lower(label("_private", isGlobal: false), instruction("nop")),
    "jmp label nop" => lower(instruction("jmp", LabelReference.new(nil, nonGlobal)), nonGlobal, instruction("nop")),
    "pcrtoaddr label indirectCallOrJumpTarget nop" => lower(instruction("pcrtoaddr", LabelReference.new(nil, nonGlobal), register), nonGlobal, instruction("nop")),
    "jmp" => lower(instruction("jmp", register)),
    "move indirectTailCall" => lower(instruction("jmp", register, tag)),
    "loadp indirectTailCall" => lower(instruction("jmp", Address.new(nil, register, Immediate.new(nil, 8)), tag)),
}.reject { | expected, got | expected == got }
failures.each { | expected, got | puts "FAIL\n  expected #{expected}\n  got      #{got}" }
puts "offlineasm: #{failures.size} failed"
exit failures.empty?
