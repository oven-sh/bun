// Copyright (C) 2012-2021 Apple Inc. All rights reserved.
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
import {
  Address,
  asLabelReference,
  BaseIndex,
  FPRegisterID,
  Immediate,
  immediateValue,
  LabelReference,
  RegisterID,
  type Instruction,
  type Node,
} from "./ast.ts";
import { lowerDefault, type Backend } from "./backends.ts";
import { config } from "./config.ts";

// The CLoop llint backend generates portable C++ from the offlineasm sources,
// with a few instructions modeled on the x86 backend to support building for
// X64 targets.

const CLOOP_ACCESSORS = {
  intptr: ".i()",
  uintptr: ".u()",
  int32: ".i32()",
  uint32: ".u32()",
  int16: ".i16()",
  uint16: ".u16()",
  int64: ".i64()",
  uint64: ".u64()",
  int8: ".i8()",
  uint8: ".u8()",
  int8Ptr: ".i8p()",
  voidPtr: ".vp()",
  nativeFunc: ".nativeFunc()",
  double: ".d()",
  float: ".f()",
  bitsAsDouble: ".bitsAsDouble()",
  bitsAsInt64: ".bitsAsInt64()",
  opcode: ".opcode()",
};

type Type = keyof typeof CLOOP_ACCESSORS;
type WordType = "intptr" | "uintptr" | "int32" | "uint32" | "int64" | "uint64";
type Operands = readonly Node[];

const INTEGER_TYPES = new Set<Type>(["int8", "int16", "int32", "int64", "intptr", "uint8", "uint32", "uint64", "uintptr"]);

const CLOOP_REGISTERS = new Map([
  ["t0", "t0"],
  ["t1", "t1"],
  ["t2", "t2"],
  ["t3", "t3"],
  ["t4", "pc"],
  ["t5", "t5"],
  ["t6", "t6"],
  ["t7", "t7"],
  ["csr0", "pcBase"],
  ["csr1", "numberTag"],
  ["csr2", "notCellMask"],
  ["csr3", "metadataTable"],
  ["cfr", "cfr"],
  ["lr", "lr"],
  ["sp", "sp"],
  ["ft0", "d0"],
  ["ft1", "d1"],
  ["ft2", "d2"],
  ["ft3", "d3"],
  ["ft4", "d4"],
  ["ft5", "d5"],
]);

function badOperand(operand: Node | undefined, expected: string): Error {
  return new Error(`Expected ${expected} for C_LOOP but got ${operand === undefined ? "nothing" : `'${operand.dump()}'`}`);
}

function isCLoopRegister(operand: Node): operand is RegisterID | FPRegisterID {
  return operand instanceof RegisterID || operand instanceof FPRegisterID;
}

function clDump(operand: Node): string {
  if (operand instanceof Immediate) return `${operand.value}`;
  const name = isCLoopRegister(operand) ? CLOOP_REGISTERS.get(operand.name) : undefined;
  if (name === undefined) throw badOperand(operand, "an immediate or an emulated register");
  return name;
}

function clLValue(operand: Node, type: Type = "intptr"): string {
  if (operand instanceof Immediate) throw new Error("Immediate cannot be used as an LValue");
  return isCLoopRegister(operand) ? clDump(operand) : clValue(operand, type);
}

function clValue(operand: Node, type: Type = "intptr"): string {
  if (isCLoopRegister(operand)) return clDump(operand) + CLOOP_ACCESSORS[type];
  if (operand instanceof Immediate) {
    // Hex, because the C++ compiler complains about 0x8000000000000000 written as a positive decimal integer.
    if (INTEGER_TYPES.has(type)) return `${type}_t(${operand.value < 0n ? operand.value : `0x${operand.value.toString(16)}`})`;
  } else if (operand instanceof Address || operand instanceof BaseIndex) {
    if (INTEGER_TYPES.has(type)) return memRef(operand, `${type}_t`);
    if (type === "opcode") return memRef(operand, "Opcode");
    if (type === "nativeFunc" && operand instanceof Address) return memRef(operand, "NativeFunction");
  }
  throw badOperand(operand, `an operand of type ${type}`);
}

function cLabel(operand: Node): string {
  return asLabelReference(operand).cLabel();
}

function pointerExpr(operand: Node): string {
  if (operand instanceof Address) {
    const base = clValue(operand.base, "int8Ptr");
    const offset = immediateValue(operand.offset);
    return offset === 0n ? base : offset > 0n ? `${base} + ${offset}` : `${base} - ${-offset}`;
  }
  if (operand instanceof BaseIndex) {
    const indexed = `${clValue(operand.base, "int8Ptr")} + (${clValue(operand.index)} << ${operand.scaleShift()})`;
    return immediateValue(operand.offset) === 0n ? indexed : `${indexed} + ${clValue(operand.offset)}`;
  }
  throw badOperand(operand, "an address");
}

function memRef(operand: Node, cType: string): string {
  if (operand instanceof LabelReference && cType === "intptr_t") return `*CAST<intptr_t*>(&${operand.cLabel()})`;
  return `*CAST<${cType}*>(${pointerExpr(operand)})`;
}

function cloopEmitLea(source: Node, destination: Node, type: Type): void {
  if (source instanceof LabelReference) {
    asm.putc(`${clLValue(destination, "voidPtr")} = CAST<void*>(&${source.cLabel()});`);
    if (source.offset !== 0n) asm.putc(`${clLValue(destination, "int8Ptr")} = ${clValue(destination, "int8Ptr")} + ${source.offset};`);
  } else if (source instanceof Address) {
    asm.putc(`${clLValue(destination, "int8Ptr")} = ${clValue(source.base, "int8Ptr")} + ${clValue(source.offset, type)};`);
  } else if (source instanceof BaseIndex) {
    if (immediateValue(source.offset) !== 0n) throw new Error(`Malformed BaseIndex, offset should be zero at ${source.codeOrigin}`);
    asm.putc(`${clLValue(destination, "int8Ptr")} = ${pointerExpr(source)};`);
  } else {
    throw badOperand(source, "an address or a label");
  }
}

function cloopEmitTruncatingAssignment(dst: Node, type: Type, value: string): void {
  if (dst instanceof RegisterID && (type === "int32" || type === "uint32")) value = `(uint32_t)(${value})`;
  else if (dst instanceof RegisterID && type === "int16") value = `(uint16_t)(${value})`;
  asm.putc(`${clLValue(dst, type)} = ${value};`);
}

function cloopEmitOperation(operands: Operands, type: WordType | "double" | "int16", operator: string): void {
  if (operands.length !== 2 && operands.length !== 3) throw new Error(`Expected 2 or 3 operands but got ${operands.length}`);
  const op1 = operands[operands.length === 3 ? 0 : 1];
  const op2 = operands[operands.length === 3 ? 1 : 0];
  cloopEmitTruncatingAssignment(operands[operands.length - 1], type, `${clValue(op1, type)} ${operator} ${clValue(op2, type)}`);
}

function cloopEmitShiftOperation(operands: Operands, type: WordType, operator: string): void {
  const dst = operands[operands.length === 3 ? 2 : 1];
  const shiftMask = type.endsWith("32") ? "0x1f" : type.endsWith("64") ? "0x3f" : "((sizeof(uintptr_t) == 8) ? 0x3f : 0x1f)";
  cloopEmitTruncatingAssignment(dst, type, `${clValue(operands[1], type)} ${operator} (${clValue(operands[0], "intptr")} & ${shiftMask})`);
}

function cloopEmitUnaryOperation(operands: Operands, type: WordType, operator: string): void {
  if (operands.length !== 1) throw new Error(`Expected 1 operand but got ${operands.length}`);
  cloopEmitTruncatingAssignment(operands[0], type, `${operator}${clValue(operands[0], type)}`);
}

function cloopEmitCompareDoubleWithNaNCheckAndBranch(operands: Operands, condition: string): void {
  asm.putc(`if (std::isnan(${clValue(operands[0], "double")}) || std::isnan(${clValue(operands[1], "double")})`);
  asm.putc(`    || (${clValue(operands[0], "double")} ${condition} ${clValue(operands[1], "double")}))`);
  asm.putc(`    goto ${cLabel(operands[2])};`);
}

function cloopEmitCompareAndSet(operands: Operands, type: Type, comparator: string): void {
  asm.putc(`${clLValue(operands[2], type)} = (${clValue(operands[0], type)} ${comparator} ${clValue(operands[1], type)});`);
}

function cloopEmitCompareAndBranch(operands: Operands, type: Type, comparator: string): void {
  asm.putc(`if (${clValue(operands[0], type)} ${comparator} ${clValue(operands[1], type)})`);
  asm.putc(`    goto ${cLabel(operands[2])};`);
}

/** `conditionTest` is a comparator and a right-hand side, e.g. "< 0". Of three operands, the second is a mask. */
function cloopGenerateConditionExpression(operands: Operands, type: Type, conditionTest: string): string {
  const op1 = clValue(operands[0], type);
  if (operands.length === 2) return `${op1} ${conditionTest}`;
  if (operands.length === 3) return `(${op1} & ${clValue(operands[1], type)}) ${conditionTest}`;
  throw new Error(`Expected 2 or 3 operands but got ${operands.length}`);
}

function cloopEmitTestAndBranchIf(operands: Operands, type: Type, conditionTest: string): void {
  asm.putc(`if (${cloopGenerateConditionExpression(operands, type, conditionTest)})`);
  asm.putc(`    goto ${cLabel(operands[operands.length - 1])};`);
}

function cloopEmitTestSet(operands: Operands, type: Type, conditionTest: string): void {
  // The result is a boolean condition.  Hence, the result type is always an
  // int.  The passed in type is only used for the values being tested in
  // the condition test.
  asm.putc(`${clLValue(operands[operands.length - 1])} = (${cloopGenerateConditionExpression(operands, type, conditionTest)});`);
}

function cloopEmitOpAndBranch(operands: Operands, operator: string, type: "intptr" | "int32" | "int64", conditionTest: string): void {
  const tempType = `${type}_t`;
  asm.putc("{");
  asm.putc(`    ${tempType} temp = ${clValue(operands[1], type)} ${operator} ${clValue(operands[0], type)};`);
  asm.putc(`    ${clLValue(operands[1], type)} = temp;`);
  asm.putc(`    if (temp ${conditionTest})`);
  asm.putc(`        goto  ${cLabel(operands[2])};`);
  asm.putc("}");
}

function cloopEmitOpAndBranchIfOverflow(operands: Operands, operator: "+" | "-" | "*", type: "int32"): void {
  const tempType = `${type}_t`;
  const operation = operator === "+" ? "add" : operator === "-" ? "sub" : "multiply";
  asm.putc("{");
  asm.putc(`    ${tempType} result;`);
  asm.putc(
    `    bool success = WTF::ArithmeticOperations<${tempType}, ${tempType}, ${tempType}>::${operation}(${clValue(operands[1], type)}, ${clValue(operands[0], type)}, result);`,
  );
  asm.putc(`    ${clLValue(operands[1], type)} = (uint32_t)(result);`);
  asm.putc("    if (!success)");
  asm.putc(`        goto ${cLabel(operands[2])};`);
  asm.putc("}");
}

// operands: callTarget, currentFrame, currentPC
function cloopEmitCallSlowPath(operands: Operands): void {
  asm.putc("{");
  asm.putc("    cloopStack.setCurrentStackPointer(sp.vp());");
  asm.putc(`    UGPRPair result = ${cLabel(operands[0])}(${clDump(operands[1])}, ${clDump(operands[2])});`);
  asm.putc("    decodeResult(result, t0, t1);");
  asm.putc("}");
}

function cloopEmitCallSlowPathVoid(operands: Operands): void {
  asm.putc("cloopStack.setCurrentStackPointer(sp.vp());");
  asm.putc(`${cLabel(operands[0])}(${clDump(operands[1])}, ${clDump(operands[2])});`);
}

function cloopEmitCallSlowPath3(operands: Operands): void {
  asm.putc("{");
  asm.putc("    cloopStack.setCurrentStackPointer(sp.vp());");
  asm.putc(`    UGPRPair result = ${cLabel(operands[0])}(${clDump(operands[1])}, ${clDump(operands[2])}, ${clDump(operands[3])});`);
  asm.putc("    decodeResult(result, t0, t1);");
  asm.putc("}");
}

function cloopEmitCallSlowPath4(operands: Operands): void {
  asm.putc("{");
  asm.putc("    cloopStack.setCurrentStackPointer(sp.vp());");
  asm.putc(
    `    UGPRPair result = ${cLabel(operands[0])}(${clDump(operands[1])}, ${clDump(operands[2])}, ${clDump(operands[3])}, ${clDump(operands[4])});`,
  );
  asm.putc("    decodeResult(result, t0, t1);");
  asm.putc("}");
}

function lowerC_LOOP(node: Instruction): void {
  const operands = node.operands;
  switch (node.opcode) {
    case "addi":
      return cloopEmitOperation(operands, "int32", "+");
    case "addq":
      return cloopEmitOperation(operands, "int64", "+");
    case "addp":
      return cloopEmitOperation(operands, "intptr", "+");

    case "andi":
      return cloopEmitOperation(operands, "int32", "&");
    case "andq":
      return cloopEmitOperation(operands, "int64", "&");
    case "andp":
      return cloopEmitOperation(operands, "intptr", "&");

    case "ori":
      return cloopEmitOperation(operands, "int32", "|");
    case "orq":
      return cloopEmitOperation(operands, "int64", "|");
    case "orp":
      return cloopEmitOperation(operands, "intptr", "|");
    case "orh":
      return cloopEmitOperation(operands, "int16", "|");

    case "xori":
      return cloopEmitOperation(operands, "int32", "^");
    case "xorq":
      return cloopEmitOperation(operands, "int64", "^");
    case "xorp":
      return cloopEmitOperation(operands, "intptr", "^");

    case "lshifti":
      return cloopEmitShiftOperation(operands, "int32", "<<");
    case "lshiftq":
      return cloopEmitShiftOperation(operands, "int64", "<<");
    case "lshiftp":
      return cloopEmitShiftOperation(operands, "intptr", "<<");

    case "rshifti":
      return cloopEmitShiftOperation(operands, "int32", ">>");
    case "rshiftq":
      return cloopEmitShiftOperation(operands, "int64", ">>");
    case "rshiftp":
      return cloopEmitShiftOperation(operands, "intptr", ">>");

    case "urshifti":
      return cloopEmitShiftOperation(operands, "uint32", ">>");
    case "urshiftq":
      return cloopEmitShiftOperation(operands, "uint64", ">>");
    case "urshiftp":
      return cloopEmitShiftOperation(operands, "uintptr", ">>");

    case "muli":
      return cloopEmitOperation(operands, "int32", "*");
    case "mulq":
      return cloopEmitOperation(operands, "int64", "*");
    case "mulp":
      return cloopEmitOperation(operands, "intptr", "*");

    case "subi":
      return cloopEmitOperation(operands, "int32", "-");
    case "subq":
      return cloopEmitOperation(operands, "int64", "-");
    case "subp":
      return cloopEmitOperation(operands, "intptr", "-");

    case "negi":
      return cloopEmitUnaryOperation(operands, "int32", "-");
    case "negq":
      return cloopEmitUnaryOperation(operands, "int64", "-");
    case "negp":
      return cloopEmitUnaryOperation(operands, "intptr", "-");

    case "noti":
      return cloopEmitUnaryOperation(operands, "int32", "~");

    case "loadi":
      return asm.putc(`${clLValue(operands[1], "uint32")} = ${memRef(operands[0], "uint32_t")};`);
    case "loadis":
      return asm.putc(`${clLValue(operands[1], "int32")} = ${memRef(operands[0], "int32_t")};`);
    case "loadq":
      return asm.putc(`${clLValue(operands[1], "int64")} = ${memRef(operands[0], "int64_t")};`);
    case "loadp":
      // Load pointers zero-extended into the 64-bit register. On 32-bit a heap
      // address with the top bit set must not sign-extend, or the cell encoding
      // would gain a bogus number tag in the high bits.
      return asm.putc(`${clLValue(operands[1])} = ${memRef(operands[0], "uintptr_t")};`);
    case "storei":
      return asm.putc(`${memRef(operands[1], "int32_t")} = ${clValue(operands[0], "int32")};`);
    case "storeq":
      return asm.putc(`${memRef(operands[1], "int64_t")} = ${clValue(operands[0], "int64")};`);
    case "storep":
      return asm.putc(`${memRef(operands[1], "intptr_t")} = ${clValue(operands[0], "intptr")};`);
    case "loadb":
      return asm.putc(`${clLValue(operands[1], "intptr")} = ${memRef(operands[0], "uint8_t")};`);
    case "loadbsi":
      return asm.putc(`${clLValue(operands[1], "uint32")} = (uint32_t)((int32_t)${memRef(operands[0], "int8_t")});`);
    case "loadbsq":
      return asm.putc(`${clLValue(operands[1], "uint64")} = (int64_t)${memRef(operands[0], "int8_t")};`);
    case "storeb":
      return asm.putc(`${memRef(operands[1], "uint8_t")} = ${clValue(operands[0], "int8")};`);
    case "loadh":
      return asm.putc(`${clLValue(operands[1], "intptr")} = ${memRef(operands[0], "uint16_t")};`);
    case "loadhsi":
      return asm.putc(`${clLValue(operands[1], "uint32")} = (uint32_t)((int32_t)${memRef(operands[0], "int16_t")});`);
    case "loadhsq":
      return asm.putc(`${clLValue(operands[1], "uint64")} = (int64_t)${memRef(operands[0], "int16_t")};`);
    case "storeh":
      return asm.putc(`${memRef(operands[1], "uint16_t")} = ${clValue(operands[0], "int16")};`);
    case "loadd":
      return asm.putc(`${clLValue(operands[1], "double")} = ${memRef(operands[0], "double")};`);
    case "stored":
      return asm.putc(`${memRef(operands[1], "double")} = ${clValue(operands[0], "double")};`);
    case "loadf":
      return asm.putc(`${clLValue(operands[1], "float")}.setFloat(${memRef(operands[0], "float")});`);
    case "storef":
      return asm.putc(`${memRef(operands[1], "float")} = ${clValue(operands[0], "float")};`);
    case "transferi":
      return asm.putc(`${memRef(operands[1], "uint32_t")} = ${memRef(operands[0], "uint32_t")}`);
    case "transferq":
      return asm.putc(`${memRef(operands[1], "uint64_t")} = ${memRef(operands[0], "uint64_t")}`);
    case "transferp":
      return asm.putc(`${memRef(operands[1], "uintptr_t")} = ${memRef(operands[0], "uintptr_t")}`);
    case "addd":
      return cloopEmitOperation(operands, "double", "+");
    case "divd":
      return cloopEmitOperation(operands, "double", "/");
    case "subd":
      return cloopEmitOperation(operands, "double", "-");
    case "muld":
      return cloopEmitOperation(operands, "double", "*");

    // Convert an int value to its double equivalent, and store it in a double register.
    case "ci2ds":
      return asm.putc(`${clLValue(operands[1], "double")} = (double)${clValue(operands[0], "int32")}; // ci2ds`);

    case "cf2d":
      return asm.putc(`${clLValue(operands[1], "double")} = (double)${clValue(operands[0], "float")}; // cf2d`);
    case "cd2f":
      return asm.putc(`${clLValue(operands[1], "float")}.setFloat((float)${clValue(operands[0], "double")}); // cd2f`);

    case "bdeq":
      return cloopEmitCompareAndBranch(operands, "double", "==");
    case "bdneq":
      return cloopEmitCompareAndBranch(operands, "double", "!=");
    case "bdgt":
      return cloopEmitCompareAndBranch(operands, "double", ">");
    case "bdgteq":
      return cloopEmitCompareAndBranch(operands, "double", ">=");
    case "bdlt":
      return cloopEmitCompareAndBranch(operands, "double", "<");
    case "bdlteq":
      return cloopEmitCompareAndBranch(operands, "double", "<=");

    case "bdequn":
      return cloopEmitCompareDoubleWithNaNCheckAndBranch(operands, "==");
    case "bdnequn":
      return cloopEmitCompareDoubleWithNaNCheckAndBranch(operands, "!=");
    case "bdgtun":
      return cloopEmitCompareDoubleWithNaNCheckAndBranch(operands, ">");
    case "bdgtequn":
      return cloopEmitCompareDoubleWithNaNCheckAndBranch(operands, ">=");
    case "bdltun":
      return cloopEmitCompareDoubleWithNaNCheckAndBranch(operands, "<");
    case "bdltequn":
      return cloopEmitCompareDoubleWithNaNCheckAndBranch(operands, "<=");

    case "td2i":
      return asm.putc(`${clLValue(operands[1], "intptr")} = (uint32_t)(intptr_t)${clValue(operands[0], "double")}; // td2i`);

    case "bcd2i": // operands: srcDbl dstInt slowPath
      asm.putc("{ // bcd2i");
      asm.putc(`    double d = ${clValue(operands[0], "double")};`);
      asm.putc("    const int32_t asInt32 = int32_t(d);");
      asm.putc("    if (asInt32 != d || (!asInt32 && std::signbit(d))) // true for -0.0");
      asm.putc(`        goto  ${cLabel(operands[2])};`);
      asm.putc(`    ${clLValue(operands[1])} = (uint32_t)asInt32;`);
      asm.putc("}");
      return;

    case "move":
      // The emulated register is 64 bits wide and may hold a full EncodedJSValue,
      // so copy all 64 bits. Using :intptr would truncate on 32-bit and sign-extend
      // a pointer's top bit back into the high half, corrupting the value.
      return asm.putc(`${clLValue(operands[1], "int64")} = ${clValue(operands[0], "int64")};`);
    case "sxi2q":
      return asm.putc(`${clLValue(operands[1], "int64")} = ${clValue(operands[0], "int32")};`);
    case "zxi2q":
      return asm.putc(`${clLValue(operands[1], "uint64")} = ${clValue(operands[0], "uint32")};`);
    case "sxb2i":
      return asm.putc(`${clLValue(operands[1], "int32")} = ${clValue(operands[0], "int8")};`);
    case "sxh2i":
      return asm.putc(`${clLValue(operands[1], "int32")} = ${clValue(operands[0], "int16")};`);
    case "sxb2q":
    case "sxb2p":
      return asm.putc(`${clLValue(operands[1], "int64")} = ${clValue(operands[0], "int8")};`);
    case "sxh2q":
      return asm.putc(`${clLValue(operands[1], "int64")} = ${clValue(operands[0], "int16")};`);
    case "nop":
      return asm.putc("// nop");
    case "bbeq":
      return cloopEmitCompareAndBranch(operands, "int8", "==");
    case "bieq":
      return cloopEmitCompareAndBranch(operands, "int32", "==");
    case "bqeq":
      return cloopEmitCompareAndBranch(operands, "int64", "==");
    case "bpeq":
      return cloopEmitCompareAndBranch(operands, "intptr", "==");

    case "bbneq":
      return cloopEmitCompareAndBranch(operands, "int8", "!=");
    case "bineq":
      return cloopEmitCompareAndBranch(operands, "int32", "!=");
    case "bqneq":
      return cloopEmitCompareAndBranch(operands, "int64", "!=");
    case "bpneq":
      return cloopEmitCompareAndBranch(operands, "intptr", "!=");

    case "bba":
      return cloopEmitCompareAndBranch(operands, "uint8", ">");
    case "bia":
      return cloopEmitCompareAndBranch(operands, "uint32", ">");
    case "bqa":
      return cloopEmitCompareAndBranch(operands, "uint64", ">");
    case "bpa":
      return cloopEmitCompareAndBranch(operands, "uintptr", ">");

    case "bbaeq":
      return cloopEmitCompareAndBranch(operands, "uint8", ">=");
    case "biaeq":
      return cloopEmitCompareAndBranch(operands, "uint32", ">=");
    case "bqaeq":
      return cloopEmitCompareAndBranch(operands, "uint64", ">=");
    case "bpaeq":
      return cloopEmitCompareAndBranch(operands, "uintptr", ">=");

    case "bbb":
      return cloopEmitCompareAndBranch(operands, "uint8", "<");
    case "bib":
      return cloopEmitCompareAndBranch(operands, "uint32", "<");
    case "bqb":
      return cloopEmitCompareAndBranch(operands, "uint64", "<");
    case "bpb":
      return cloopEmitCompareAndBranch(operands, "uintptr", "<");

    case "bbbeq":
      return cloopEmitCompareAndBranch(operands, "uint8", "<=");
    case "bibeq":
      return cloopEmitCompareAndBranch(operands, "uint32", "<=");
    case "bqbeq":
      return cloopEmitCompareAndBranch(operands, "uint64", "<=");
    case "bpbeq":
      return cloopEmitCompareAndBranch(operands, "uintptr", "<=");

    case "bbgt":
      return cloopEmitCompareAndBranch(operands, "int8", ">");
    case "bigt":
      return cloopEmitCompareAndBranch(operands, "int32", ">");
    case "bqgt":
      return cloopEmitCompareAndBranch(operands, "int64", ">");
    case "bpgt":
      return cloopEmitCompareAndBranch(operands, "intptr", ">");

    case "bbgteq":
      return cloopEmitCompareAndBranch(operands, "int8", ">=");
    case "bigteq":
      return cloopEmitCompareAndBranch(operands, "int32", ">=");
    case "bqgteq":
      return cloopEmitCompareAndBranch(operands, "int64", ">=");
    case "bpgteq":
      return cloopEmitCompareAndBranch(operands, "intptr", ">=");

    case "bblt":
      return cloopEmitCompareAndBranch(operands, "int8", "<");
    case "bilt":
      return cloopEmitCompareAndBranch(operands, "int32", "<");
    case "bqlt":
      return cloopEmitCompareAndBranch(operands, "int64", "<");
    case "bplt":
      return cloopEmitCompareAndBranch(operands, "intptr", "<");

    case "bblteq":
      return cloopEmitCompareAndBranch(operands, "int8", "<=");
    case "bilteq":
      return cloopEmitCompareAndBranch(operands, "int32", "<=");
    case "bqlteq":
      return cloopEmitCompareAndBranch(operands, "int64", "<=");
    case "bplteq":
      return cloopEmitCompareAndBranch(operands, "intptr", "<=");

    case "btbz":
      return cloopEmitTestAndBranchIf(operands, "int8", "== 0");
    case "btiz":
      return cloopEmitTestAndBranchIf(operands, "int32", "== 0");
    case "btqz":
      return cloopEmitTestAndBranchIf(operands, "int64", "== 0");
    case "btpz":
      return cloopEmitTestAndBranchIf(operands, "intptr", "== 0");

    case "btbnz":
      return cloopEmitTestAndBranchIf(operands, "int8", "!= 0");
    case "btinz":
      return cloopEmitTestAndBranchIf(operands, "int32", "!= 0");
    case "btqnz":
      return cloopEmitTestAndBranchIf(operands, "int64", "!= 0");
    case "btpnz":
      return cloopEmitTestAndBranchIf(operands, "intptr", "!= 0");

    case "btbs":
      return cloopEmitTestAndBranchIf(operands, "int8", "< 0");
    case "btis":
      return cloopEmitTestAndBranchIf(operands, "int32", "< 0");
    case "btqs":
      return cloopEmitTestAndBranchIf(operands, "int64", "< 0");
    case "btps":
      return cloopEmitTestAndBranchIf(operands, "intptr", "< 0");

    // For jmp, we do not want to assume that we have COMPUTED_GOTO support.
    // Fortunately, the only times we should ever encounter indirect jmps is
    // when the jmp target is a CLoop opcode (by design).
    //
    // Hence, we check if the jmp target is a known label reference. If so,
    // we can emit a goto directly. If it is not a known target, then we set
    // the target in the opcode, and dispatch to it via whatever dispatch
    // mechanism is in used.
    case "jmp":
      if (operands[0].isLabel()) {
        // Handles jumps local or global labels.
        asm.putc(`goto ${cLabel(operands[0])};`);
      } else {
        // Handles jumps to some computed target.
        // NOTE: must be an opcode handler or a llint glue helper.
        asm.putc(`opcode = ${clValue(operands[0], "opcode")};`);
        asm.putc("DISPATCH_OPCODE();");
      }
      return;

    case "call":
      return asm.putc("CRASH(); // generic call instruction not supported by design!");
    case "break":
      return asm.putc("CRASH(); // break instruction not implemented.");
    case "ret":
      asm.putc("opcode = lr.opcode();");
      asm.putc("DISPATCH_OPCODE();");
      return;

    case "cbeq":
      return cloopEmitCompareAndSet(operands, "uint8", "==");
    case "cieq":
      return cloopEmitCompareAndSet(operands, "uint32", "==");
    case "cqeq":
      return cloopEmitCompareAndSet(operands, "uint64", "==");
    case "cpeq":
      return cloopEmitCompareAndSet(operands, "uintptr", "==");

    case "cbneq":
      return cloopEmitCompareAndSet(operands, "uint8", "!=");
    case "cineq":
      return cloopEmitCompareAndSet(operands, "uint32", "!=");
    case "cqneq":
      return cloopEmitCompareAndSet(operands, "uint64", "!=");
    case "cpneq":
      return cloopEmitCompareAndSet(operands, "uintptr", "!=");

    case "cba":
      return cloopEmitCompareAndSet(operands, "uint8", ">");
    case "cia":
      return cloopEmitCompareAndSet(operands, "uint32", ">");
    case "cqa":
      return cloopEmitCompareAndSet(operands, "uint64", ">");
    case "cpa":
      return cloopEmitCompareAndSet(operands, "uintptr", ">");

    case "cbaeq":
      return cloopEmitCompareAndSet(operands, "uint8", ">=");
    case "ciaeq":
      return cloopEmitCompareAndSet(operands, "uint32", ">=");
    case "cqaeq":
      return cloopEmitCompareAndSet(operands, "uint64", ">=");
    case "cpaeq":
      return cloopEmitCompareAndSet(operands, "uintptr", ">=");

    case "cbb":
      return cloopEmitCompareAndSet(operands, "uint8", "<");
    case "cib":
      return cloopEmitCompareAndSet(operands, "uint32", "<");
    case "cqb":
      return cloopEmitCompareAndSet(operands, "uint64", "<");
    case "cpb":
      return cloopEmitCompareAndSet(operands, "uintptr", "<");

    case "cbbeq":
      return cloopEmitCompareAndSet(operands, "uint8", "<=");
    case "cibeq":
      return cloopEmitCompareAndSet(operands, "uint32", "<=");
    case "cqbeq":
      return cloopEmitCompareAndSet(operands, "uint64", "<=");
    case "cpbeq":
      return cloopEmitCompareAndSet(operands, "uintptr", "<=");

    case "cbgt":
      return cloopEmitCompareAndSet(operands, "int8", ">");
    case "cigt":
      return cloopEmitCompareAndSet(operands, "int32", ">");
    case "cqgt":
      return cloopEmitCompareAndSet(operands, "int64", ">");
    case "cpgt":
      return cloopEmitCompareAndSet(operands, "intptr", ">");
    case "cdgt":
      return cloopEmitCompareAndSet(operands, "double", ">");

    case "cbgteq":
      return cloopEmitCompareAndSet(operands, "int8", ">=");
    case "cigteq":
      return cloopEmitCompareAndSet(operands, "int32", ">=");
    case "cqgteq":
      return cloopEmitCompareAndSet(operands, "int64", ">=");
    case "cpgteq":
      return cloopEmitCompareAndSet(operands, "intptr", ">=");
    case "cdgteq":
      return cloopEmitCompareAndSet(operands, "double", ">=");

    case "cblt":
      return cloopEmitCompareAndSet(operands, "int8", "<");
    case "cilt":
      return cloopEmitCompareAndSet(operands, "int32", "<");
    case "cqlt":
      return cloopEmitCompareAndSet(operands, "int64", "<");
    case "cplt":
      return cloopEmitCompareAndSet(operands, "intptr", "<");
    case "cdlt":
      return cloopEmitCompareAndSet(operands, "double", "<");

    case "cblteq":
      return cloopEmitCompareAndSet(operands, "int8", "<=");
    case "cilteq":
      return cloopEmitCompareAndSet(operands, "int32", "<=");
    case "cqlteq":
      return cloopEmitCompareAndSet(operands, "int64", "<=");
    case "cplteq":
      return cloopEmitCompareAndSet(operands, "intptr", "<=");
    case "cdlteq":
      return cloopEmitCompareAndSet(operands, "double", "<=");

    case "tbs":
      return cloopEmitTestSet(operands, "int8", "< 0");
    case "tis":
      return cloopEmitTestSet(operands, "int32", "< 0");
    case "tqs":
      return cloopEmitTestSet(operands, "int64", "< 0");
    case "tps":
      return cloopEmitTestSet(operands, "intptr", "< 0");

    case "tbz":
      return cloopEmitTestSet(operands, "int8", "== 0");
    case "tiz":
      return cloopEmitTestSet(operands, "int32", "== 0");
    case "tqz":
      return cloopEmitTestSet(operands, "int64", "== 0");
    case "tpz":
      return cloopEmitTestSet(operands, "intptr", "== 0");

    case "tbnz":
      return cloopEmitTestSet(operands, "int8", "!= 0");
    case "tinz":
      return cloopEmitTestSet(operands, "int32", "!= 0");
    case "tqnz":
      return cloopEmitTestSet(operands, "int64", "!= 0");
    case "tpnz":
      return cloopEmitTestSet(operands, "intptr", "!= 0");

    // 64-bit instruction: cdqi (based on X64)
    // Sign extends the lower 32 bits of t0, but put the sign extension into
    // the lower 32 bits of t1. Leave the upper 32 bits of t0 and t1 unchanged.
    case "cdqi":
      asm.putc("{ // cdqi");
      asm.putc("    int64_t temp = t0.i32(); // sign extend the low 32bit");
      asm.putc("    t0 = (uint32_t)temp; // low word");
      asm.putc("    t1 = (uint32_t)(temp >> 32); // high word");
      asm.putc("}");
      return;

    // 64-bit instruction: idivi op1 (based on X64)
    // Divide a 64-bit integer numerator by the specified denominator.
    // The numerator is specified in t0 and t1 as follows:
    //     1. low 32 bits of the numerator is in the low 32 bits of t0.
    //     2. high 32 bits of the numerator is in the low 32 bits of t1.
    //
    // The resultant quotient is a signed 32-bit int, and is to be stored
    // in the lower 32 bits of t0.
    // The resultant remainder is a signed 32-bit int, and is to be stored
    // in the lower 32 bits of t1.
    case "idivi":
      // Divide t1,t0 (EDX,EAX) by the specified arg, and store the remainder in t1,
      // and quotient in t0:
      asm.putc("{ // idivi");
      asm.putc("    int64_t dividend = (int64_t(t1.u32()) << 32) | t0.u32();");
      asm.putc(`    int64_t divisor = ${clValue(operands[0], "intptr")};`);
      asm.putc("    t1 = (uint32_t)(dividend % divisor); // remainder");
      asm.putc("    t0 = (uint32_t)(dividend / divisor); // quotient");
      asm.putc("}");
      return;

    // 64-bit instruction: fq2d int64Op dblOp (based on X64)
    // Copy a bit-encoded double in a 64-bit int register to a double register.
    case "fq2d":
      return asm.putc(`${clLValue(operands[1], "double")} = ${clValue(operands[0], "bitsAsDouble")}; // fq2d`);

    // 64-bit instruction: fd2q dblOp int64Op (based on X64 instruction set)
    // Copy a double as a bit-encoded double into a 64-bit int register.
    case "fd2q":
      return asm.putc(`${clLValue(operands[1], "int64")} = ${clValue(operands[0], "bitsAsInt64")}; // fd2q`);

    case "leai":
      return cloopEmitLea(operands[0], operands[1], "int32");
    case "leap":
      return cloopEmitLea(operands[0], operands[1], "intptr");

    case "baddio":
      return cloopEmitOpAndBranchIfOverflow(operands, "+", "int32");
    case "bsubio":
      return cloopEmitOpAndBranchIfOverflow(operands, "-", "int32");
    case "bmulio":
      return cloopEmitOpAndBranchIfOverflow(operands, "*", "int32");

    case "baddis":
      return cloopEmitOpAndBranch(operands, "+", "int32", "< 0");
    case "baddiz":
      return cloopEmitOpAndBranch(operands, "+", "int32", "== 0");
    case "baddinz":
      return cloopEmitOpAndBranch(operands, "+", "int32", "!= 0");

    case "baddqs":
      return cloopEmitOpAndBranch(operands, "+", "int64", "< 0");
    case "baddqz":
      return cloopEmitOpAndBranch(operands, "+", "int64", "== 0");
    case "baddqnz":
      return cloopEmitOpAndBranch(operands, "+", "int64", "!= 0");

    case "baddps":
      return cloopEmitOpAndBranch(operands, "+", "intptr", "< 0");
    case "baddpz":
      return cloopEmitOpAndBranch(operands, "+", "intptr", "== 0");
    case "baddpnz":
      return cloopEmitOpAndBranch(operands, "+", "intptr", "!= 0");

    case "bsubis":
      return cloopEmitOpAndBranch(operands, "-", "int32", "< 0");
    case "bsubiz":
      return cloopEmitOpAndBranch(operands, "-", "int32", "== 0");
    case "bsubinz":
      return cloopEmitOpAndBranch(operands, "-", "int32", "!= 0");

    case "borris":
      return cloopEmitOpAndBranch(operands, "|", "int32", "< 0");
    case "borriz":
      return cloopEmitOpAndBranch(operands, "|", "int32", "== 0");
    case "borrinz":
      return cloopEmitOpAndBranch(operands, "|", "int32", "!= 0");

    case "memfence":
      return;

    case "push":
      for (const op of operands) asm.putc(`PUSH(${clDump(op)});`);
      return;
    case "pop":
      for (const op of operands) asm.putc(`POP(${clDump(op)});`);
      return;

    // A convenience and compact call to crash because we don't want to use
    // the generic llint crash mechanism which relies on the availability
    // of the call instruction (which cannot be implemented in a generic
    // way, and can be abused if we made it just work for this special case).
    // Using a special cloopCrash instruction is cleaner.
    case "cloopCrash":
      return asm.putc("CRASH();");

    // We can't rely on the llint JS call mechanism which actually makes
    // use of the call instruction. Instead, we just implement JS calls
    // as an opcode dispatch.
    case "cloopCallJSFunction": {
      const uid = asm.newUID();
      asm.putc(`lr = getOpcode(llint_cloop_did_return_from_js_${uid});`);
      asm.putc(`opcode = ${clValue(operands[0], "opcode")};`);
      asm.putc("DISPATCH_OPCODE();");
      asm.putsLabel(`llint_cloop_did_return_from_js_${uid}`, false, false, false, undefined);
      return;
    }

    // We can't do generic function calls with an arbitrary set of args, but
    // fortunately we don't have to here. All native function calls always
    // have a fixed prototype of 2 args: the passed JSGlobalObject* and CallFrame*.
    case "cloopCallNative":
      asm.putc("cloopStack.setCurrentStackPointer(sp.vp());");
      asm.putc(`nativeFunc = ${clValue(operands[0], "nativeFunc")};`);
      asm.putc("functionReturnValue = JSValue::decode(nativeFunc(uncheckedDowncast<JSGlobalObject>(t0.cell()), t1.callFrame()));");
      asm.putc("t0 = JSValue::encode(functionReturnValue);");
      return;

    // We can't do generic function calls with an arbitrary set of args, but
    // fortunately we don't have to here. All slow path function calls always
    // have a fixed prototype too. See cloopEmitCallSlowPath() for details.
    case "cloopCallSlowPath":
      return cloopEmitCallSlowPath(operands);

    case "cloopCallSlowPathVoid":
      return cloopEmitCallSlowPathVoid(operands);

    case "cloopCallSlowPath3":
      return cloopEmitCallSlowPath3(operands);

    case "cloopCallSlowPath4":
      return cloopEmitCallSlowPath4(operands);

    // For debugging only. This is used to insert instrumentation into the
    // generated LLIntAssembly.h during llint development only. Do not use
    // for production code.
    case "cloopDo":
      return asm.putc(node.annotation ?? "");

    default:
      return lowerDefault(node);
  }
}

function recordMetaDataC_LOOP(node: Instruction): void {
  if (config.enableCodeOriginComments) asm.codeOrigin = node.codeOrigin;
  if (config.enableInstrAnnotations && node.opcode !== "cloopDo") asm.annotation = node.annotation;
}

export const backend: Backend = { recordMetaData: recordMetaDataC_LOOP, lowerInstruction: lowerC_LOOP };
