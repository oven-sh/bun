// Copyright (C) 2011-2020 Apple Inc. All rights reserved.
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

import type { Settings } from "./config.ts";

export interface SourceFile {
  readonly name: string;
  readonly basename: string;
  readonly fileNumber: number;
}

export class CodeOrigin {
  readonly sourceFile: SourceFile;
  readonly lineNumber: number;
  private text: string | undefined;

  constructor(sourceFile: SourceFile, lineNumber: number) {
    this.sourceFile = sourceFile;
    this.lineNumber = lineNumber;
    this.text = undefined;
  }

  debugDirective(): string {
    return `".loc ${this.sourceFile.fileNumber} ${this.lineNumber}\\n"`;
  }

  toString(): string {
    return (this.text ??= `${this.sourceFile.basename}:${this.lineNumber}`);
  }

  labelStringExtension(): string {
    return `${this.sourceFile.basename.replace(".", "_")}_${this.lineNumber}`;
  }
}

/** For a node that comes from no source line. */
export const noOrigin = new CodeOrigin({ name: "", basename: "<none>", fileNumber: 0 }, 0);

// The bits of Node.needs: which functions of transform.ts have something to do in an operand.
export const SUBSTITUTE = 1;
export const BIND = 2;
export const FOLD = 4;

export abstract class Node {
  readonly codeOrigin: CodeOrigin;
  readonly needs: number;

  constructor(codeOrigin: CodeOrigin, needs = 0) {
    this.codeOrigin = codeOrigin;
    this.needs = needs;
  }

  abstract dump(): string;

  /** For operands only. */
  mapChildren(_transform: (child: Node) => Node): Node {
    return this;
  }

  isAddress(): boolean {
    return false;
  }

  isLabel(): boolean {
    return false;
  }

  isImmediate(): boolean {
    return false;
  }

  isRegister(): boolean {
    return false;
  }
}

export class Immediate extends Node {
  readonly value: bigint;

  constructor(codeOrigin: CodeOrigin, value: bigint) {
    super(codeOrigin);
    this.value = value;
  }

  dump(): string {
    return `${this.value}`;
  }

  override isImmediate(): boolean {
    return true;
  }
}

export function immediateValue(node: Node): bigint {
  if (node instanceof Immediate) return node.value;
  throw new Error(`Expected an immediate but got '${node.dump()}' at ${node.codeOrigin}`);
}

export type BinaryOperator = "+" | "-" | "*" | "|" | "&" | "^";

export class BinaryImmediate extends Node {
  readonly operator: BinaryOperator;
  readonly left: Node;
  readonly right: Node;

  constructor(codeOrigin: CodeOrigin, operator: BinaryOperator, left: Node, right: Node) {
    super(codeOrigin, FOLD | left.needs | right.needs);
    this.operator = operator;
    this.left = left;
    this.right = right;
  }

  override mapChildren(transform: (child: Node) => Node): Node {
    return new BinaryImmediate(this.codeOrigin, this.operator, transform(this.left), transform(this.right));
  }

  dump(): string {
    return `(${this.left.dump()} ${this.operator} ${this.right.dump()})`;
  }

  override isImmediate(): boolean {
    return true;
  }
}

export class UnaryImmediate extends Node {
  readonly operator: "-" | "~";
  readonly child: Node;

  constructor(codeOrigin: CodeOrigin, operator: "-" | "~", child: Node) {
    super(codeOrigin, FOLD | child.needs);
    this.operator = operator;
    this.child = child;
  }

  override mapChildren(transform: (child: Node) => Node): Node {
    return new UnaryImmediate(this.codeOrigin, this.operator, transform(this.child));
  }

  dump(): string {
    return `(${this.operator}${this.child.dump()})`;
  }

  override isImmediate(): boolean {
    return true;
  }
}

export class StringLiteral extends Node {
  readonly value: string;

  constructor(codeOrigin: CodeOrigin, value: string) {
    super(codeOrigin);
    this.value = value;
  }

  dump(): string {
    return this.value;
  }
}

export abstract class Register extends Node {
  readonly name: string;

  constructor(codeOrigin: CodeOrigin, name: string) {
    super(codeOrigin);
    this.name = name;
  }

  dump(): string {
    return this.name;
  }

  override isRegister(): boolean {
    return true;
  }
}

function interned<T>(type: new (codeOrigin: CodeOrigin, name: string) => T): (codeOrigin: CodeOrigin, name: string) => T {
  const mapping = new Map<string, T>();
  return (codeOrigin, name) => {
    let node = mapping.get(name);
    if (node === undefined) mapping.set(name, (node = new type(codeOrigin, name)));
    return node;
  };
}

// The `brand`s only keep the type checker from taking classes with the same fields for one another.

export class RegisterID extends Register {
  declare private brand: never;
  static readonly forName = interned(RegisterID);
}

export class FPRegisterID extends Register {
  declare private brand: never;
  static readonly forName = interned(FPRegisterID);
}

export class VecRegisterID extends Register {
  declare private brand: never;
  static readonly forName = interned(VecRegisterID);
}

export class SpecialRegister extends Register {
  declare private brand: never;

  constructor(name: string) {
    super(noOrigin, name);
  }
}

/** A value that the C++ compiler computes and LLIntOffsetsExtractor holds. */
export abstract class ExtractedConstant extends Node {
  readonly name: string;

  constructor(codeOrigin: CodeOrigin, name: string) {
    super(codeOrigin, name.includes("%") ? BIND | FOLD : FOLD);
    this.name = name;
  }

  abstract withName(name: string): ExtractedConstant;

  override isImmediate(): boolean {
    return true;
  }
}

export class StructOffset extends ExtractedConstant {
  static readonly forName = interned(StructOffset);
  readonly struct = this.name.slice(0, this.name.lastIndexOf("::"));
  readonly field = this.name.slice(this.struct.length + "::".length);

  withName(name: string): StructOffset {
    return StructOffset.forName(this.codeOrigin, name);
  }

  dump(): string {
    return this.name;
  }
}

export class Sizeof extends ExtractedConstant {
  declare private brand: never;
  static readonly forName = interned(Sizeof);

  withName(name: string): Sizeof {
    return Sizeof.forName(this.codeOrigin, name);
  }

  dump(): string {
    return `sizeof ${this.name}`;
  }
}

export class ConstExpr extends ExtractedConstant {
  declare private brand: never;
  static readonly forName = interned(ConstExpr);

  withName(name: string): ConstExpr {
    return ConstExpr.forName(this.codeOrigin, name);
  }

  dump(): string {
    return `constexpr (${this.name})`;
  }
}

/** Stands for an operand that is not known yet, so it passes for a register and for an immediate. */
export abstract class Placeholder extends Node {
  readonly name: string;

  constructor(codeOrigin: CodeOrigin, name: string, needs: number) {
    super(codeOrigin, needs);
    this.name = name;
  }

  dump(): string {
    return this.name;
  }

  override isImmediate(): boolean {
    return true;
  }

  override isRegister(): boolean {
    return true;
  }
}

export class Variable extends Placeholder {
  static readonly forName = interned(Variable);

  constructor(codeOrigin: CodeOrigin, name: string) {
    super(codeOrigin, name, BIND | FOLD);
  }

  withName(name: string): Variable {
    return Variable.forName(this.codeOrigin, name);
  }
}

export class Address extends Node {
  declare private brand: never;
  readonly base: Node;
  readonly offset: Node;

  constructor(codeOrigin: CodeOrigin, base: Node, offset: Node) {
    super(codeOrigin, base.needs | offset.needs);
    this.base = base;
    this.offset = offset;
    if (!base.isRegister()) throw new Error(`Bad base for address '${base.dump()}' at ${codeOrigin}`);
    if (!offset.isImmediate()) throw new Error(`Bad offset for address '${offset.dump()}' at ${codeOrigin}`);
  }

  override mapChildren(transform: (child: Node) => Node): Node {
    return new Address(this.codeOrigin, transform(this.base), transform(this.offset));
  }

  dump(): string {
    return `${this.offset.dump()}[${this.base.dump()}]`;
  }

  override isAddress(): boolean {
    return true;
  }
}

export class BaseIndex extends Node {
  readonly base: Node;
  readonly index: Node;
  readonly scale: Node;
  readonly offset: Node;

  constructor(codeOrigin: CodeOrigin, base: Node, index: Node, scale: Node, offset: Node) {
    super(codeOrigin, base.needs | index.needs | scale.needs | offset.needs);
    this.base = base;
    this.index = index;
    this.scale = scale;
    this.offset = offset;
  }

  override mapChildren(transform: (child: Node) => Node): Node {
    return new BaseIndex(this.codeOrigin, transform(this.base), transform(this.index), transform(this.scale), transform(this.offset));
  }

  scaleValue(): number {
    const scale = Number(immediateValue(this.scale));
    if (scale !== 1 && scale !== 2 && scale !== 4 && scale !== 8) throw new Error(`Bad scale: ${scale} at ${this.codeOrigin}`);
    return scale;
  }

  scaleShift(): number {
    return 31 - Math.clz32(this.scaleValue());
  }

  dump(): string {
    return `${this.offset.dump()}[${this.base.dump()}, ${this.index.dump()}, ${this.scale.dump()}]`;
  }

  override isAddress(): boolean {
    return true;
  }
}

export class AbsoluteAddress extends Node {
  readonly address: Node;

  constructor(codeOrigin: CodeOrigin, address: Node) {
    super(codeOrigin);
    this.address = address;
  }

  dump(): string {
    return `${this.address.dump()}[]`;
  }

  override isAddress(): boolean {
    return true;
  }
}

export class Instruction extends Node {
  readonly opcode: string;
  readonly operands: readonly Node[];
  readonly annotation: string | undefined;

  constructor(codeOrigin: CodeOrigin, opcode: string, operands: readonly Node[], annotation?: string) {
    super(codeOrigin);
    this.opcode = opcode;
    this.operands = operands;
    this.annotation = annotation;
  }

  cloneWithNewOperands(newOperands: readonly Node[]): Instruction {
    return new Instruction(this.codeOrigin, this.opcode, newOperands, this.annotation);
  }

  dump(): string {
    return `\t${this.opcode} ${this.operands.map(operand => operand.dump()).join(", ")}`;
  }
}

const labelMapping = new Map<string, Label>();
const labelNames = new Set<string>();

function claimLabelName(name: string): boolean {
  const size = labelNames.size;
  return labelNames.add(name).size > size;
}

export class Label extends Node {
  readonly name: string;
  extern: boolean;
  global: boolean;
  export: boolean;
  aligned: boolean;
  /** The operand of `aligned` as it is written, and what it comes to in this configuration. */
  alignment: Node | undefined;
  alignTo: Node | undefined;
  section: string | undefined;

  constructor(codeOrigin: CodeOrigin, name: string) {
    super(codeOrigin);
    this.name = name;
    this.extern = true;
    this.global = false;
    this.export = false;
    this.aligned = true;
    this.alignment = undefined;
    this.alignTo = undefined;
    this.section = undefined;
  }

  static forName(codeOrigin: CodeOrigin, name: string, definedInFile = false): Label {
    let label = labelMapping.get(name);
    if (label === undefined) {
      if (!claimLabelName(name)) throw new Error(`Label name collision: ${name} at ${codeOrigin}`);
      labelMapping.set(name, (label = new Label(codeOrigin, name)));
    }
    if (definedInFile) label.extern = false;
    return label;
  }

  static exists(name: string): boolean {
    return labelMapping.has(name);
  }

  setAligned(alignment: Node): void {
    this.aligned = true;
    this.alignment = alignment;
    this.alignTo = alignment;
    // You must use this from cpp for the alignment to work on all linkers
    this.global = true;
  }

  dump(): string {
    return `${this.name}:`;
  }
}

let uniqueNameCounter = 0;

export class LocalLabel extends Node {
  // renameLabels() changes both, once for each macro call around the label.
  declare codeOrigin: CodeOrigin;
  name: string;
  private text: string | undefined;
  static readonly forName = interned(LocalLabel);

  constructor(codeOrigin: CodeOrigin, name: string) {
    super(codeOrigin);
    this.name = name;
    this.text = undefined;
  }

  static uniqueName(comment: string): string {
    let name = `_${comment}`;
    if (!claimLabelName(name)) {
      while (!claimLabelName((name = `_${uniqueNameCounter}_${comment}`))) ++uniqueNameCounter;
    }
    return name;
  }

  static unique(codeOrigin: CodeOrigin, comment: string): LocalLabel {
    return new LocalLabel(codeOrigin, LocalLabel.uniqueName(comment));
  }

  labelString(): string {
    return (this.text ??= `jsc_llint_${this.name.slice(1)}_${this.codeOrigin.labelStringExtension()}`);
  }

  dump(): string {
    return `${this.name}:`;
  }
}

export class LabelReference extends Node {
  readonly label: Label;
  readonly offset: bigint;

  constructor(codeOrigin: CodeOrigin, label: Label, offset = 0n) {
    super(codeOrigin, BIND);
    this.label = label;
    this.offset = offset;
  }

  isExternOrGlobal(): boolean {
    return this.label.extern || this.label.global;
  }

  asmLabel(): string {
    // For historical reasons a LabelReference may reference a label which is neither
    // extern nor global, in which case it should act as a LocalLabelReference.
    // See https://bugs.webkit.org/show_bug.cgi?id=131205.
    const name = this.label.name.slice(1);
    return this.isExternOrGlobal() ? `" LABEL_REFERENCE(${name}) "` : `" LOCAL_LABEL_STRING(${name}) "`;
  }

  cLabel(): string {
    const name = this.label.name;
    return name.slice(name.startsWith("_llint_op_") ? "_llint_".length : 1);
  }

  dump(): string {
    return this.label.name;
  }

  override isLabel(): boolean {
    return true;
  }
}

export class LocalLabelReference extends Node {
  readonly label: LocalLabel;

  constructor(codeOrigin: CodeOrigin, label: LocalLabel) {
    super(codeOrigin, BIND);
    this.label = label;
  }

  asmLabel(): string {
    return `" LOCAL_LABEL_STRING(${this.label.labelString()}) "`;
  }

  cLabel(): string {
    return this.label.labelString();
  }

  dump(): string {
    return this.label.name;
  }

  override isLabel(): boolean {
    return true;
  }
}

export function asLabelReference(node: Node): LabelReference | LocalLabelReference {
  if (node instanceof LocalLabelReference || node instanceof LabelReference) return node;
  throw new Error(`Expected a label but got '${node.dump()}' at ${node.codeOrigin}`);
}

/** Ruby's `node.value` inside a string: a number, a label, or the difference of two of them, which is left to the system's assembler. */
export function valueString(node: Node): string {
  if (node instanceof Immediate || node instanceof StringLiteral) return node.dump();
  if (node instanceof BinaryImmediate && (node.operator === "+" || node.operator === "-"))
    return `${valueString(node.left)} ${node.operator} ${valueString(node.right)}`;
  if (node.isLabel()) return asLabelReference(node).asmLabel();
  throw new Error(`Expected a value but got '${node.dump()}' at ${node.codeOrigin}`);
}

export class Sequence extends Node {
  readonly list: readonly Node[];

  constructor(codeOrigin: CodeOrigin, list: readonly Node[]) {
    super(codeOrigin);
    this.list = list;
  }

  dump(): string {
    return this.list.map(node => node.dump()).join("\n");
  }
}

export class Skip extends Node {
  declare private brand: never;

  dump(): string {
    return "\tskip";
  }
}

// What the parser makes of a file, and transform.ts turns into a Sequence.

export type Predicate = (settings: Settings) => boolean;

export interface Block {
  readonly codeOrigin: CodeOrigin;
  readonly list: readonly Statement[];
}

export interface Macro {
  readonly codeOrigin: CodeOrigin;
  readonly variables: readonly Variable[];
  readonly body: Block;
}

export type Statement =
  | { type: "instruction"; node: Instruction }
  | { type: "label"; node: Label }
  | { type: "localLabel"; node: LocalLabel }
  | { type: "skip"; node: Skip }
  | { type: "error"; codeOrigin: CodeOrigin }
  | { type: "const"; variable: Variable; value: Node }
  | { type: "if"; predicate: Predicate; thenCase: readonly Statement[]; elseCase: readonly Statement[] }
  | { type: "macro"; name: Variable; macro: Macro }
  | { type: "call"; codeOrigin: CodeOrigin; name: Variable; operands: readonly (Node | Macro)[]; annotation: string | undefined };
