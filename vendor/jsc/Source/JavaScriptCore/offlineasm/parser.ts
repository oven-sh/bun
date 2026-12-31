// Copyright (C) 2011-2023 Apple Inc. All rights reserved.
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

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import {
  AbsoluteAddress,
  Address,
  BaseIndex,
  BinaryImmediate,
  CodeOrigin,
  ConstExpr,
  FPRegisterID,
  Immediate,
  Instruction,
  Label,
  LabelReference,
  LocalLabel,
  LocalLabelReference,
  RegisterID,
  Sizeof,
  Skip,
  StringLiteral,
  StructOffset,
  UnaryImmediate,
  Variable,
  VecRegisterID,
  type Block,
  type Macro,
  type Node,
  type Predicate,
  type SourceFile,
  type Statement,
} from "./ast.ts";
import { INSTRUCTIONS } from "./instructions.ts";
import { FPRS, GPRS, VECS } from "./registers.ts";

export interface IncludeOptions {
  readonly includeDirs: readonly string[];
  readonly webkitAdditionsPath: string | undefined;
}

export interface Program {
  readonly body: Block;
  /** Every setting that an `if` names, in the order of their first mention. */
  readonly settings: ReadonlySet<string>;
  /** The files that were read, as they were named. */
  readonly sources: ReadonlySet<string>;
  /** Their real paths, by file number less one. */
  readonly sourceFilePaths: readonly string[];
  /** SHA-1 of their contents. */
  readonly hash: string;
}

//
// The lexer.
//

// prettier-ignore
const KEYWORDS_AND_PUNCTUATION = [
  "true", "false", "if", "then", "else", "elsif", "end", "and", "or", "not", "global", "macro", "const", "constexpr", "sizeof", "error", "include",
  "\n", "::", ":", ",", "(", ")", "[", "]", "=", "+", "-", "~", "|", "&", "^", "*", "?",
] as const;

type TokenKind =
  | (typeof KEYWORDS_AND_PUNCTUATION)[number]
  | "identifier"
  | "register"
  | "instruction"
  | "label"
  | "localLabel"
  | "integer"
  | "string"
  | "localAnnotation"
  | "globalAnnotation"
  | "endOfFile";

/** There is one for each spelling. */
interface Token {
  readonly kind: TokenKind;
  readonly string: string;
  /** The register or variable of that name, once it has been parsed as one. */
  node: Node | undefined;
}

function newToken(kind: TokenKind, string: string): Token {
  return { kind, string, node: undefined };
}

const endOfFile = newToken("endOfFile", "");
const tokens = new Map<string, Token>();
for (const string of KEYWORDS_AND_PUNCTUATION) tokens.set(string, newToken(string, string));
for (const string of INSTRUCTIONS) tokens.set(string, newToken("instruction", string));
for (const string of [...GPRS, ...FPRS, ...VECS]) tokens.set(string, newToken("register", string));

// Matches everything but blanks, so that a stray character comes out as a lexeme of its own.
const LEXEME = /[a-zA-Z%][\w.%]*|#.*|\.\w*|_[\w%]*|0x[0-9a-fA-F]+|0[0-7]+|\d+|::|".*"|\/\*[^]*?\*\/|[ \t]?\/\/.*|[^ \t]/g;

function classify(lexeme: string): Token | undefined {
  if (lexeme[0] === "_") return newToken("label", lexeme);
  if (lexeme[0] === ".") return newToken("localLabel", lexeme);
  if (/^[a-zA-Z%]/.test(lexeme)) return newToken("identifier", lexeme);
  if (/^0[x0-7]/.test(lexeme)) return newToken("integer", `${BigInt(lexeme[1] === "x" ? lexeme : "0o" + lexeme)}`);
  if (/^\d/.test(lexeme)) return newToken("integer", lexeme);
  if (/^"./.test(lexeme)) return newToken("string", lexeme);
  return undefined;
}

//
// The parser.
//

/** What ends the sequence that is being parsed. */
type Terminator = "endOfFile" | "end" | "else, elsif or end";

class Parser {
  private readonly loader: Loader;
  private readonly sourceFile: SourceFile;
  private readonly lexemes: readonly string[];
  private index = 0;
  private lineNumber = 1;
  private lastOrigin: CodeOrigin;
  private token = endOfFile;

  constructor(loader: Loader, sourceFile: SourceFile, data: string) {
    this.loader = loader;
    this.sourceFile = sourceFile;
    this.lexemes = data.match(LEXEME) ?? [];
    this.lastOrigin = new CodeOrigin(sourceFile, 1);
    this.advance();
  }

  /** Moves on to the next token, and returns the text of the one it leaves. */
  private advance(): string {
    const { kind, string } = this.token;
    if (kind === "\n") ++this.lineNumber;
    let token: Token | undefined;
    while (token === undefined && this.index < this.lexemes.length) {
      const lexeme = this.lexemes[this.index++];
      if (lexeme[0] !== "#") token = tokens.get(lexeme) ?? this.lexUnknown(lexeme);
    }
    this.token = token ?? endOfFile;
    return string;
  }

  private lexUnknown(lexeme: string): Token | undefined {
    const token = classify(lexeme);
    if (token) {
      tokens.set(lexeme, token);
      return token;
    }
    if (lexeme.startsWith("/*")) {
      this.lineNumber += lexeme.split("\n").length - 1;
      return undefined;
    }
    // Annotations are parsed even if enableInstrAnnotations is off: the operand of cloopDo is one.
    const annotation = /^([ \t]?)\/\/ ?(.*)/.exec(lexeme);
    if (!annotation) throw new Error(`Lexer error at ${this.sourceFile.basename}:${this.lineNumber}, unexpected ${JSON.stringify(lexeme)}`);
    // It takes a newline to end one.
    if (this.index === this.lexemes.length) return undefined;
    const followsWhitespace = annotation[1] || this.lexemes[this.index - 2]?.startsWith("/*");
    return newToken(followsWhitespace ? "localAnnotation" : "globalAnnotation", annotation[2]);
  }

  private origin(): CodeOrigin {
    if (this.token === endOfFile) this.parseError();
    if (this.lastOrigin.lineNumber !== this.lineNumber) this.lastOrigin = new CodeOrigin(this.sourceFile, this.lineNumber);
    return this.lastOrigin;
  }

  /** Moves on to the next token, and returns the origin of the one it leaves. */
  private takeOrigin(): CodeOrigin {
    const codeOrigin = this.origin();
    this.advance();
    return codeOrigin;
  }

  private parseError(comment?: string): never {
    const what = this.token === endOfFile ? "end of file" : JSON.stringify(this.token.string);
    throw new Error(`Parse error: ${what} at ${this.sourceFile.basename}:${this.lineNumber}${comment ? `: ${comment}` : ""}`);
  }

  private at(kind: TokenKind): boolean {
    return this.token.kind === kind;
  }

  private accept(kind: TokenKind): boolean {
    if (this.token.kind !== kind) return false;
    this.advance();
    return true;
  }

  private consume(kind: TokenKind): string {
    if (this.token.kind !== kind) this.parseError(`expected ${JSON.stringify(kind)}`);
    return this.advance();
  }

  private skipNewLine(): void {
    while (this.token.kind === "\n") this.advance();
  }

  private parsePredicateAtom(): Predicate {
    if (this.accept("not")) {
      const child = this.parsePredicateAtom();
      return settings => !child(settings);
    }
    if (this.accept("(")) {
      this.skipNewLine();
      const result = this.parsePredicate();
      this.consume(")");
      return result;
    }
    if (this.accept("true")) return () => true;
    if (this.accept("false")) return () => false;
    const name = this.consume("identifier");
    this.loader.settings.add(name);
    return settings => settings[name];
  }

  private parsePredicateAnd(): Predicate {
    const left = this.parsePredicateAtom();
    if (!this.accept("and")) return left;
    this.skipNewLine();
    const right = this.parsePredicateAnd();
    return settings => left(settings) && right(settings);
  }

  // some examples of precedence:
  // not a and b -> (not a) and b
  // a and b or c -> (a and b) or c
  // a or b and c -> a or (b and c)
  private parsePredicate(): Predicate {
    const left = this.parsePredicateAnd();
    if (!this.accept("or")) return left;
    this.skipNewLine();
    const right = this.parsePredicate();
    return settings => left(settings) || right(settings);
  }

  private parseVariable(): Node {
    const token = this.token;
    if (token.node === undefined) {
      if (token.kind === "identifier") token.node = Variable.forName(this.origin(), token.string);
      else if (token.kind !== "register") this.parseError("expected a register or a variable");
      else if (VECS.includes(token.string)) token.node = VecRegisterID.forName(this.origin(), token.string);
      else if (FPRS.includes(token.string)) token.node = FPRegisterID.forName(this.origin(), token.string);
      else token.node = RegisterID.forName(this.origin(), token.string);
    }
    this.advance();
    return token.node;
  }

  private parseIdentifier(): Variable {
    return Variable.forName(this.origin(), this.consume("identifier"));
  }

  private parseConstExpr(): ConstExpr {
    this.consume("constexpr");
    this.skipNewLine();
    return ConstExpr.forName(this.origin(), this.at("(") ? this.parseTextInParens() : this.parseColonColon(this.consume("identifier")));
  }

  // []       -> AbsoluteAddress
  // [a]      -> Address
  // [a,b]    -> BaseIndex with scale = 1
  // [a,b,c]  -> BaseIndex
  private parseAddress(offset: Node): Node {
    const codeOrigin = this.takeOrigin();
    if (this.accept("]")) return new AbsoluteAddress(codeOrigin, offset);
    const base = this.parseVariable();
    if (this.accept("]")) return new Address(codeOrigin, base, offset);
    this.consume(",");
    const index = this.parseVariable();
    if (this.accept("]")) return new BaseIndex(codeOrigin, base, index, new Immediate(codeOrigin, 1n), offset);
    this.consume(",");
    let scale: Node;
    if (/^[1248]$/.test(this.token.string)) scale = new Immediate(codeOrigin, BigInt(this.advance()));
    else if (this.at("constexpr")) scale = this.parseConstExpr();
    else scale = this.parseVariable();
    this.consume("]");
    return new BaseIndex(codeOrigin, base, index, scale, offset);
  }

  private parseColonColon(firstName: string): string {
    let name = firstName;
    while (this.accept("::")) name += "::" + this.consume("identifier");
    return name;
  }

  private parseTextInParens(): string {
    this.consume("(");
    if (this.at(")")) this.parseError("expected an expression");
    let numEnclosedParens = 0;
    let text = "";
    while (!this.at("endOfFile") && (!this.at(")") || numEnclosedParens > 0)) {
      if (this.at("(")) ++numEnclosedParens;
      else if (this.at(")")) --numEnclosedParens;
      text += this.advance();
    }
    this.consume(")");
    return text;
  }

  private parseExpressionAtom(): Node {
    this.skipNewLine();
    const { kind, string } = this.token;
    const codeOrigin = this.origin();
    switch (kind) {
      case "-":
      case "~":
        this.advance();
        return new UnaryImmediate(codeOrigin, kind, this.parseExpressionAtom());
      case "(": {
        this.advance();
        const result = this.parseExpression();
        if (!this.accept(")")) this.parseError(`expected ')' to match "(" at ${codeOrigin}`);
        return result;
      }
      case "integer":
        return new Immediate(codeOrigin, BigInt(this.advance()));
      case "string":
        return new StringLiteral(codeOrigin, this.advance().slice(1, -1));
      case "identifier": {
        const variable = this.parseVariable();
        return this.at("::") ? StructOffset.forName(codeOrigin, this.parseColonColon(string)) : variable;
      }
      case "register":
        return this.parseVariable();
      case "sizeof":
        this.advance();
        this.skipNewLine();
        return Sizeof.forName(this.origin(), this.parseColonColon(this.consume("identifier")));
      case "constexpr":
        return this.parseConstExpr();
      case "label":
        return new LabelReference(codeOrigin, Label.forName(codeOrigin, this.advance()));
      case "localLabel":
        return new LocalLabelReference(codeOrigin, LocalLabel.forName(codeOrigin, this.advance()));
      default:
        this.parseError("expected an operand");
    }
  }

  /** Stops at an operator that binds no tighter than `outerPrecedence`. */
  private parseExpression(outerPrecedence = 0): Node {
    let result = this.parseExpressionAtom();
    for (;;) {
      const operator = this.token.kind;
      let precedence: number;
      if (operator === "*") precedence = 4;
      else if (operator === "+" || operator === "-") precedence = 3;
      else if (operator === "&") precedence = 2;
      else if (operator === "|" || operator === "^") precedence = 1;
      else return result;
      if (precedence <= outerPrecedence) return result;
      result = new BinaryImmediate(this.takeOrigin(), operator, result, this.parseExpression(precedence));
    }
  }

  private parseOperand(): Node {
    this.skipNewLine();
    if (this.at("[")) return this.parseAddress(new Immediate(this.origin(), 0n));
    if (this.at("localLabel")) return this.parseExpressionAtom();
    const expression = this.parseExpression();
    return this.at("[") ? this.parseAddress(expression) : expression;
  }

  private parseMacro(codeOrigin: CodeOrigin): Macro {
    this.skipNewLine();
    this.consume("(");
    const variables: Variable[] = [];
    do {
      this.skipNewLine();
      if (this.at(")")) break;
      variables.push(this.parseIdentifier());
      this.skipNewLine();
    } while (this.accept(","));
    this.consume(")");
    const body = this.parseSequence("end");
    this.advance();
    return { codeOrigin, variables, body };
  }

  /** From `if` or `elsif` up to and including `end`. */
  private parseIf(): Statement {
    const codeOrigin = this.takeOrigin();
    this.skipNewLine();
    const predicate = this.parsePredicate();
    if (!this.accept("then")) this.consume("\n");
    const thenCase = this.parseSequence("else, elsif or end").list;
    if (this.at("elsif")) return { type: "if", predicate, thenCase, elseCase: [this.parseIf()] };
    const elseCase: readonly Statement[] = this.accept("else")
      ? this.parseSequence("end").list
      : [{ type: "skip", node: new Skip(codeOrigin) }];
    this.advance();
    return { type: "if", predicate, thenCase, elseCase };
  }

  // Takes effect while parsing, so also in the branch of an `if` that is not taken.
  private parseLabelDeclaration(): void {
    const codeOrigin = this.origin();
    const keyword = this.advance();
    this.skipNewLine();
    const name = this.consume("label");
    const existed = Label.exists(name);
    const label = Label.forName(codeOrigin, name);
    if (keyword === "aligned") {
      if (existed && label.aligned) throw new Error(`Label: ${name} declared aligned multiple times at ${codeOrigin}`);
      // A number too: a variable that nothing defines is printed by its name.
      label.setAligned(Variable.forName(this.origin(), this.advance()));
      return;
    }
    if (label.global) throw new Error(`Label: ${name} declared global multiple times at ${codeOrigin}`);
    label.global = true;
    label.aligned = !keyword.startsWith("unaligned");
    label.export = keyword.endsWith("export");
  }

  private atAnnotation(): boolean {
    return this.token.kind === "localAnnotation" || this.token.kind === "globalAnnotation";
  }

  private atTerminator(terminator: Terminator): boolean {
    const kind = this.token.kind;
    return terminator === "else, elsif or end" ? kind === "else" || kind === "elsif" || kind === "end" : kind === terminator;
  }

  private atEndOfInstruction(terminator: Terminator): boolean {
    return this.token.kind === "\n" || this.atAnnotation() || this.atTerminator(terminator);
  }

  private parseInstruction(terminator: Terminator): Instruction {
    const codeOrigin = this.origin();
    const opcode = this.advance();
    const operands: Node[] = [];
    if (!this.atEndOfInstruction(terminator)) {
      do operands.push(this.parseOperand());
      while (this.accept(","));
      if (!this.atEndOfInstruction(terminator)) this.parseError(`expected a comma or a newline after an operand of ${opcode}`);
    }
    return new Instruction(codeOrigin, opcode, operands, this.atAnnotation() ? this.advance() : undefined);
  }

  private parseMacroCall(): Statement {
    const codeOrigin = this.origin();
    const name = this.parseIdentifier();
    if (!this.accept("(")) this.parseError(`expected "(" after ${name.name}`);
    const operands: (Node | Macro)[] = [];
    this.skipNewLine();
    if (!this.at(")")) {
      do {
        this.skipNewLine();
        operands.push(this.at("macro") ? this.parseMacro(this.takeOrigin()) : this.parseOperand());
        this.skipNewLine();
      } while (this.accept(","));
    }
    if (!this.accept(")")) this.parseError(`expected a comma or ")" in the call to ${name.name} at ${codeOrigin}`);
    return { type: "call", codeOrigin, name, operands, annotation: this.atAnnotation() ? this.advance() : undefined };
  }

  private parseInclude(): readonly Statement[] {
    const codeOrigin = this.takeOrigin();
    const isOptional = this.accept("?");
    const name = this.consume("identifier") + ".asm";
    const fileName = this.loader.findInclude(name, this.sourceFile);
    if (fileName !== undefined) return this.loader.parseFile(fileName).list;
    if (isOptional) return [];
    throw new Error(`File not found: ${name} at ${codeOrigin}`);
  }

  /** Leaves the terminator as the current token. */
  parseSequence(terminator: Terminator): Block {
    const codeOrigin = this.origin();
    let list: Statement[] = [];
    for (;;) {
      this.skipNewLine();
      const { kind, string } = this.token;
      switch (kind) {
        case "localAnnotation":
        case "globalAnnotation":
          list.push({ type: "instruction", node: new Instruction(this.takeOrigin(), kind, [], string) });
          break;
        case "const": {
          this.advance();
          const variable = this.at("register") ? Variable.forName(this.origin(), this.advance()) : this.parseIdentifier();
          this.consume("=");
          list.push({ type: "const", variable, value: this.parseOperand() });
          break;
        }
        case "error":
          list.push({ type: "error", codeOrigin: this.takeOrigin() });
          break;
        case "if":
          list.push(this.parseIf());
          break;
        case "macro": {
          const macroOrigin = this.takeOrigin();
          this.skipNewLine();
          list.push({ type: "macro", name: this.parseIdentifier(), macro: this.parseMacro(macroOrigin) });
          break;
        }
        case "global":
          this.parseLabelDeclaration();
          break;
        case "instruction":
          list.push({ type: "instruction", node: this.parseInstruction(terminator) });
          break;
        case "identifier":
          if (/^(?:globalexport|unalignedglobal|aligned|unalignedglobalexport)$/.test(string)) this.parseLabelDeclaration();
          else list.push(this.parseMacroCall());
          break;
        case "label":
          list.push({ type: "label", node: Label.forName(this.takeOrigin(), string, true) });
          this.consume(":");
          break;
        case "localLabel":
          list.push({ type: "localLabel", node: LocalLabel.forName(this.takeOrigin(), string) });
          this.consume(":");
          break;
        case "include":
          list = list.concat(this.parseInclude());
          break;
        default:
          if (this.atTerminator(terminator)) return { codeOrigin, list };
          this.parseError(terminator === "endOfFile" ? "expected a statement" : `expected ${terminator} for the block at ${codeOrigin}`);
      }
    }
  }
}

class Loader {
  readonly settings = new Set<string>();
  readonly sources = new Set<string>();
  readonly sourceFilePaths: string[] = [];
  readonly hasher = new Bun.CryptoHasher("sha1");
  private readonly searchPath: readonly string[];

  constructor({ includeDirs, webkitAdditionsPath }: IncludeOptions) {
    const { BUILT_PRODUCTS_DIR = "", WK_LIBRARY_HEADERS_FOLDER_PATH = "" } = process.env;
    this.searchPath = [
      // The last -I wins.
      ...includeDirs.map(directory => directory + "/").reverse(),
      webkitAdditionsPath ?? `${BUILT_PRODUCTS_DIR}${WK_LIBRARY_HEADERS_FOLDER_PATH}/WebKitAdditions/`,
    ];
  }

  findInclude(name: string, includer: SourceFile): string | undefined {
    return [...this.searchPath, dirname(includer.name)]
      .map(directory => (directory.endsWith("/") ? directory + name : `${directory}/${name}`))
      .find(fileName => existsSync(fileName));
  }

  parseFile(fileName: string): Block {
    const bytes = readFileSync(fileName);
    this.sources.add(fileName);
    this.hasher.update(bytes);

    // On Windows, files may contain CRLF line endings.
    const data = bytes.toString("latin1").replaceAll("\r", "");
    // https://commits.webkit.org/310937@main broke builds because the files contained non-ASCII characters.
    if (Buffer.byteLength(data) !== data.length) {
      const lineNumber = data.split("\n").findIndex(line => /[\x80-\xff]/.test(line)) + 1;
      throw new Error(`${fileName}:${lineNumber} contains non-ASCII characters`);
    }

    const path = realpathSync(fileName);
    if (!this.sourceFilePaths.includes(path)) this.sourceFilePaths.push(path);
    const sourceFile = { name: fileName, basename: basename(fileName), fileNumber: this.sourceFilePaths.indexOf(path) + 1 };
    return new Parser(this, sourceFile, data).parseSequence("endOfFile");
  }
}

export function parse(fileName: string, options: IncludeOptions): Program {
  const loader = new Loader(options);
  const body = loader.parseFile(fileName);
  const { settings, sources, sourceFilePaths, hasher } = loader;
  return { body, settings, sources, sourceFilePaths, hash: hasher.digest("hex") };
}
