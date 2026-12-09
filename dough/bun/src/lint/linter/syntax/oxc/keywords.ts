"use on demand";
"use among threads";
import { Buf, chars, concat, textOf } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLetter, isText, startsWithText } from "../../../../../rust/bytes.ts";
import { orderOf } from "../../../../../rust/core.ts";
import { ThrownUsize } from "../../../../../rust/lists.ts";
import { Records } from "../../../../../rust/records.ts";
import { Vec, pinned, searchBy, sortPart, vecOf } from "../../../../../rust/vec.ts";
import { ch, latin1, letters, subarray } from "dough";
import { containsChar } from "../../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../../bun-core/string/immutable/whitespace.ts";
import { Class, Func as AstDeclFunc, Param, TypeParam as AstDeclTypeParam } from "../../../ast/decl.ts";
import { Expr as AstExprExpr, ExprKindTag as ExprExprKindTag } from "../../../ast/expr.ts";
import { type Iter, body as astBody, isDeclarationFile, isInJsdoc, name as astName, slice } from "../../../ast/index.ts";
import { nodeAncestors, nodeEnclosingFunction, nodeEq, nodeParent } from "../../../ast/node.ts";
import { Pat as AstPatPat, PatElem, PatKindTag as PatPatKindTag, PatProp } from "../../../ast/pat.ts";
import { exprInTree, patInTree } from "../../../ast/reach.ts";
import { Stmt as StmtStmt, StmtKindTag as StmtStmtKindTag, StmtTag, type VarDecl } from "../../../ast/stmt.ts";
import { TypeKindTag, TypeNode as AstTyTypeNode } from "../../../ast/ty.ts";
import { type Node, NodeKind } from "../../../ast/walk.ts";
import { SourceType } from "../../../language.ts";
import { Stage, SyntaxError } from "../index.ts";
import { reparsedStatements } from "../oxc.ts";
import type { File } from "../../../runner.ts";
import { Span } from "../../../span.ts";
import { skipTrivia, tokenLen } from "../../../tokens/index.ts";
import { canBeScriptOrModule, sourceType } from "../../../utils/oxlint.ts";
import {
  KNOWN_arguments,
  KNOWN_await,
  KNOWN_eval,
  KNOWN_yield,
  type SemaAtom,
  atomIsKeywordIdentifier,
  atomIsSome,
  let_,
} from "../../../../sema/atom.ts";
import {
  DiagnosticKind,
  type ExportSpec,
  ExprKindTag as HirExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FnKind,
  ImportEqualsTargetKind,
  type ImportSpec,
  MemberKind,
  ModuleNameKind,
  type PatKind as HirPatKind,
  PatKindTag as HirPatKindTag,
  type StmtId,
  StmtKindTag as HirStmtKindTag,
  type TypeNodeKind,
  TypeNodeKindTag,
  UnOp,
  VarKind,
} from "../../../../sema/hir.ts";

/** oxc's `BindingIdentifier`, `IdentifierReference` and `LabelIdentifier` */
const enum Role {
  Binding,
  Reference,
  Label,
}

class Checks implements Value {
  constructor(
    readonly file: File,
    readonly isModule: boolean,
    /** In a declaration file, only oxc's parser reports errors about these names. */
    readonly isDeclarationFile: boolean,
    /** The offsets the parser recorded, sorted, each with a flag that's set once the name there has been checked. */
    readonly recorded: Inline<Pinned<Vec<[u32, boolean]>>>,
    /** How many of `recorded` haven't been checked yet. */
    public unchecked: usize,
    /** The offsets of names that already have an error from oxc's parser. It reports at most one per name. */
    readonly reportedByParser: Inline<Pinned<Vec<u32>>>,
    public reparsed: Pinned<Vec<Span>> | null,
    readonly errors: Inline<Pinned<Records<SyntaxError>>>,
  ) {}

  error(this: Pinned<Checks>, at: u32, message: Pinned<Buf>): SyntaxError {
    const rest = at <= this.file.hir.text.length ? cut(this.file.hir.text, at) : NOTHING;
    return SyntaxError.oxcErrorBuf(Span.new(at, (at + (tokenLen(rest) >>> 0)) >>> 0), message);
  }

  /** Marks the name at `at` as checked. */
  markChecked(this: Pinned<Checks>, at: u32): void {
    const index = searchBy(this.recorded.all(), x => {
      return orderOf(x[0], at);
    });
    if (!(index instanceof ThrownUsize) && index < this.recorded.length && !this.recorded.room[index][1]) {
      this.recorded.room[index] = [this.recorded.room[index][0], true];
      this.unchecked--;
    }
  }

  /**
   * The token after `at`: its start, its text (empty at the end of the file), and whether it's on the same line as
   * `at`.
   */
  tokenAfter(this: Pinned<Checks>, at: u32): [u32, Bytes, boolean] {
    const file = this.file;
    const next = skipTrivia(file.hir.text, at);
    const rest = next <= file.hir.text.length ? cut(file.hir.text, next) : NOTHING;
    const between = slice(file, Span.new(at, next));
    const to = tokenLen(rest);
    return [next, to <= rest.length ? cut(rest, 0, to) : NOTHING, !containsJsLineBreak(between)];
  }

  /**
   * oxc's `Kind.is_after_await_or_yield` for the token after `end`, if it's on the same line. True for an
   * identifier, a keyword or a literal, but not for an operator.
   */
  hasOperandAfter(this: Pinned<Checks>, end: u32): boolean {
    const [, token, isOnLine] = this.tokenAfter(end);
    let holds = isOnLine;
    if (holds) {
      if (isText(token, "in") || isText(token, "instanceof")) {
        holds = false;
      } else if (
        token.length >= 1 &&
        (token[0] === ch('"') || token[0] === ch("'") || token[0] === ch(".") || (token[0] >= ch("0") && token[0] <= ch("9")))
      ) {
        holds = !isText(token, ".") && !isText(token, "...");
      } else if (token.length >= 1) {
        const first = token[0];
        holds = isAsciiLetter(first) || first === 95 || first === 36 || first === 92 || first >= 128;
      } else {
        holds = false;
      }
    }
    return holds;
  }

  /**
   * True if oxc's parser already treats the file as a module when it reaches `at`, which is outside any function. It
   * does so because of the file extension, or from the first module-only statement on. It only knows after that
   * statement, except for an `export`, where it knows from the keyword on.
   */
  isModuleAt(this: Pinned<Checks>, at: u32): boolean {
    if (!this.isModule || !canBeScriptOrModule(this.file)) return this.isModule;
    const file = this.file;
    let start: u32 = at;
    for (const it of astBody(file).each(StmtStmt)) {
      const span = it.span();
      if (span.end <= at) {
        let tag = it.tag() === StmtTag.Import;
        if (!tag) {
          switch (it.tag()) {
            case StmtTag.ExportNamed:
            case StmtTag.ExportStar:
            case StmtTag.ExportDefault:
            case StmtTag.ExportAssign:
            case StmtTag.ExportAsNamespace:
              tag = true;
              break;
            default:
              tag = false;
          }
        }
        if (tag || it.isExported()) return true;
        continue;
      }
      const export_ = it.exportSpan();
      if (export_ !== null) {
        if (export_.start <= at) return true;
      } else {
        switch (it.tag()) {
          case StmtTag.ExportNamed:
          case StmtTag.ExportStar:
          case StmtTag.ExportDefault:
          case StmtTag.ExportAssign:
          case StmtTag.ExportAsNamespace:
            return true;
        }
      }
      if (this.isInReparsedStatement(at)) return true;
      start = Math.min(span.start, at);
      break;
    }
    // `import.meta`, or an `await` that can only be the operator.
    const all = file.hir.exprs;
    let found: boolean = false;
    for (let item = 0; item < all.length; item++) {
      const raw = all[item];
      let holds: boolean = raw.pos < start;
      if (holds) {
        const kind = raw.kind;
        if (kind.kind === HirExprKindTag.ImportMeta) {
          holds = true;
        } else if (kind.kind === HirExprKindTag.Await) {
          let holds2 = this.hasOperandAfter((raw.pos + 5) >>> 0);
          if (holds2) {
            const bytes = this.tokenAfter((raw.pos + 5) >>> 0)[1];
            holds2 = !(isText(bytes, "of") || isText(bytes, "using"));
          }
          holds = holds2 && nodeEnclosingFunction({ kind: NodeKind.Expr, value: AstExprExpr.fromRaw(file, item >>> 0) }) === null;
        } else {
          holds = false;
        }
      }
      if (holds && exprInTree(file, item) !== null) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * True if `at` is in one of the [statements that oxc reparses](super::reparsed_statements) with `await` as the
   * operator. oxc doesn't reparse after a fatal error.
   */
  isInReparsedStatement(this: Pinned<Checks>, at: u32): boolean {
    if (this.file.hasParseErrors) return false;
    this.reparsed ??= reparsedStatements(this.file);
    return this.reparsed.all().some(x => x.containsOffset(at));
  }

  /** True if oxc's parser is in the await context at `node`, which is at `at`. */
  isInAsync(this: Pinned<Checks>, node: Node, at: u32): boolean {
    "use inline";
    return Checks.isInAsyncFunction(node) ?? this.isModuleAt(at);
  }

  /**
   * Like `Checks.isInAsync`. Returns `null` if `node` is outside any function, where the answer depends on the
   * source type.
   */
  static isInAsyncFunction(node: Node): boolean | null {
    let below = node;
    const iterator = pinned(nodeAncestors(node));
    for (let above = iterator.next(); above !== null; above = iterator.next()) {
      switch (above.kind) {
        case NodeKind.Func: {
          const func = above.value;
          if (func.kind() === FnKind.Arrow) {
            // An arrow function's head is also in the enclosing context.
            const isHead = below.kind === NodeKind.Param || below.kind === NodeKind.Type || below.kind === NodeKind.TypeParam;
            if (func.isAsync() || !isHead) return func.isAsync();
            break;
          }
          const aboveFunc = above.value;
          if (hasOwnContext(aboveFunc)) return aboveFunc.isAsync() || aboveFunc.kind() === FnKind.StaticBlock;
          break;
        }
        case NodeKind.Member: {
          const member = above.value;
          const init = member.init();
          if (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, below)) return false;
          break;
        }
        case NodeKind.Stmt:
          if (leavesAwaitContext(above.value)) return false;
          break;
      }
      below = above;
    }
    return null;
  }

  /**
   * `async await => 1`, where `at` is the `await`. oxc parses what follows `async` as an expression, so in the await
   * context it looks for an operand and finds the `=>`. A statement outside any function is reparsed that way once
   * the file turns out to be a module. Returns true if oxc gives up there.
   */
  awaitBeforeArrow(this: Pinned<Checks>, func: AstDeclFunc, at: u32): boolean {
    const [arrow, token] = this.tokenAfter((at + 5) >>> 0);
    if (!isText(token, "=>") || !(Checks.isInAsyncFunction({ kind: NodeKind.Func, value: func }) ?? this.isModule)) return false;
    this.reportedByParser.push(at);
    const error = pinned(SyntaxError.oxcError(Span.new(arrow, (arrow + 2) >>> 0), "Unexpected token"));
    this.errors.push(error.stage(Stage.Fatal));
    return true;
  }

  /**
   * oxc's error for `pattern` when it parses it as a type: an object pattern as a type literal, an array pattern as
   * a tuple.
   */
  patternAsType(this: Pinned<Checks>, pattern: AstPatPat): Pinned<SyntaxError> | null {
    const kind = pattern.kind();
    if (kind.kind === PatPatKindTag.Object) {
      const properties = kind.value;
      let found: Pinned<SyntaxError> | null = null;
      for (const property of properties.each(PatProp)) {
        const f = (it: PatProp): Pinned<SyntaxError> | null => {
          if (it.isRest()) return this.error(it.span().start, Buf.ofText("Unexpected token"));
          const value = it.value();
          const patternAsType2 = this.patternAsType(value);
          if (patternAsType2 !== null) return patternAsType2;
          if (it.default() !== null) {
            const after = value.span().end;
            const message = "Expected a semicolon or an implicit semicolon after a statement, but found none";
            return SyntaxError.oxcError(Span.empty(after), message).help_2("Try inserting a semicolon here");
          }
          return null;
        };
        const syntaxError = f(property);
        if (syntaxError !== null) {
          found = syntaxError;
          break;
        }
      }
      return found;
    }
    if (kind.kind === PatPatKindTag.Array) {
      const elements = kind.value;
      let found: Pinned<SyntaxError> | null = null;
      for (const element of elements.each(PatElem)) {
        const f = (it: PatElem): Pinned<SyntaxError> | null => {
          const element = it.pat();
          if (element === null) return this.error(skipTrivia(this.file.hir.text, it.span().start), Buf.ofText("Unexpected token"));
          const patternAsType2 = this.patternAsType(element);
          if (patternAsType2 !== null) return patternAsType2;
          const f2 = (): Pinned<SyntaxError> | null => {
            if (it.default() === null) return null;
            const equals = this.tokenAfter(element.span().end)[0];
            const error = pinned(this.error(equals, Buf.ofText("Expected `,` or `]` but found `=`")));
            const opening = Span.new(pattern.span().start, (pattern.span().start + 1) >>> 0);
            return error.labelText_2("`,` or `]` expected").andString(opening, "Opened here");
          };
          return f2();
        };
        const syntaxError = f(element);
        if (syntaxError !== null) {
          found = syntaxError;
          break;
        }
      }
      return found;
    }
    return null;
  }

  /**
   * `({ await }: T) => void` where `await` is a keyword and `at` is its offset, and the same for `yield`. oxc tells
   * a function type from a parenthesized type by what follows the `(`. A pattern with an error doesn't count as a
   * pattern, so oxc parses a type instead. Returns true if oxc gives up on that.
   */
  functionTypeAsType(this: Pinned<Checks>, func: AstDeclFunc, at: u32): boolean {
    const it = func.params().first(Param);
    if (!(
      it !== null &&
      it.pat().span().containsOffset(at) &&
      !it.isRest() &&
      func.kind() === FnKind.FunctionType &&
      func.typeParams().isEmpty(AstDeclTypeParam) &&
      func.thisParam() === null
    ))
      return false;
    const pattern = it.pat();
    this.reportedByParser.push(at);
    // Another name in the same pattern has already reported this.
    const start = pattern.span().start;
    if (this.reportedByParser.all().includes(start)) return true;
    const patternAsType = this.patternAsType(pattern);
    let syntaxError: Pinned<SyntaxError> | null;
    if (patternAsType !== null) {
      syntaxError = patternAsType;
    } else {
      const tokenAfter = this.tokenAfter(pattern.span().end);
      let next: u32 = tokenAfter[0];
      let token: Bytes = tokenAfter[1];
      if (isText(token, "?")) {
        const [lhs, bytesLhs] = this.tokenAfter((next + 1) >>> 0);
        next = lhs;
        token = bytesLhs;
      }
      const message = pinned(concat(letters("Expected `)` but found `"), token, letters("`")));
      syntaxError = !isText(token, ")") ? this.error(next, message).labelText_2("`)` expected") : null;
    }
    if (syntaxError === null) {
      if (this.reportedByParser.length > 0) this.reportedByParser.pop();
      return false;
    }
    this.reportedByParser.push(pattern.span().start);
    this.errors.push(syntaxError.stage(Stage.Fatal));
    return true;
  }

  /**
   * `checkIdentifier` in oxc's parser: `await` or `yield` is used as an identifier where it's a keyword. The parser
   * continues.
   */
  keywordAsIdentifier(this: Pinned<Checks>, name: SemaAtom, at: u32): void {
    if (this.reportedByParser.all().includes(at)) return;
    this.reportedByParser.push(at);
    const x = name === KNOWN_yield;
    let error: Pinned<SyntaxError>;
    if (x) {
      const rest = at <= this.file.hir.text.length ? cut(this.file.hir.text, at) : NOTHING;
      const atError = pinned(this.error(at, Buf.ofText("Cannot use `yield` as an identifier in a generator context")));
      if (this.hasOperandAfter((at + (tokenLen(rest) >>> 0)) >>> 0)) {
        error = atError.help_2("Wrap this in parentheses if you want to use a `yield` expression here");
      } else {
        error = atError;
      }
    } else {
      error = this.error(at, Buf.ofText("Cannot use `await` as an identifier in an async context"));
    }
    this.errors.push(error.stage(Stage.Parser));
  }

  /** oxc's parser accepts any word as an import specifier's local name and checks it afterwards. */
  reservedWordInImport(this: Pinned<Checks>, name: SemaAtom, at: u32): void {
    this.markChecked(at);
    this.reportedByParser.push(at);
    const word = name === KNOWN_yield ? "yield" : "await";
    const message = `Identifier expected. '${word}' is a reserved word that cannot be used here.`;
    const error = pinned(this.error(at, Buf.ofText(message)));
    this.errors.push(error.stage(Stage.Parser));
  }

  /**
   * oxc's `parse_let`, for the statements that start at one of `lets`, where our parser parsed `let` as an
   * identifier.
   */
  letStatements(this: Pinned<Checks>, lets: Lasting<u32[]>): void {
    const file = this.file;
    for (const tag of [StmtTag.Expr, StmtTag.Labeled] as const) {
      for (const item of file.stmtsOf(tag)) {
        const it = StmtStmt.fromRaw(file, item);
        const start = it.span().start;
        if (lets.includes(start)) this.letStatement(it, (start + 3) >>> 0);
      }
    }
  }

  /**
   * At the start of a statement `let` begins a declaration, unless the next token is a binary operator, a `.`, a `(`
   * or a `;`. `after` is the end of the `let`.
   */
  letStatement(this: Pinned<Checks>, statement: StmtStmt, after: u32): void {
    const [next, token, isOnLine] = this.tokenAfter(after);
    if (
      isText(token, "=>") ||
      isText(token, "++") ||
      isText(token, "--") ||
      isText(token, "||") ||
      isText(token, "&&") ||
      isText(token, "??") ||
      (token.length === 1 && token[0] === ch("?")) ||
      (token.length === 1 && token[0] === ch("!")) ||
      isText(token, "...")
    ) {
    } else if (
      isText(token, "in") ||
      isText(token, "instanceof") ||
      (token.length === 1 && token[0] === ch(".")) ||
      (token.length === 1 && token[0] === ch("(")) ||
      (token.length === 1 && token[0] === ch(";"))
    ) {
      return;
    } else if (token.length >= 1) {
      const first = token[0];
      if (containsChar(letters("=+-*/%<>|&^!?"), first)) return;
    }
    const parent = statement.parent();
    let isSingleStatementPosition: boolean;
    done: {
      if (parent.kind === NodeKind.Stmt) {
        switch (parent.value.kind().kind) {
          case StmtStmtKindTag.If:
          case StmtStmtKindTag.For:
          case StmtStmtKindTag.ForIn:
          case StmtStmtKindTag.ForOf:
          case StmtStmtKindTag.While:
          case StmtStmtKindTag.DoWhile:
          case StmtStmtKindTag.With:
          case StmtStmtKindTag.Labeled:
            isSingleStatementPosition = true;
            break done;
        }
      }
      isSingleStatementPosition = false;
    }
    // In a single-statement position, which doesn't allow a declaration, `let` is an identifier and the statement
    // ends after it.
    if (isSingleStatementPosition && (!isOnLine || token.length === 0 || (token.length === 1 && token[0] === ch("}")))) return;
    let error: Pinned<SyntaxError>;
    if (isSingleStatementPosition) {
      const message = "Expected a semicolon or an implicit semicolon after a statement, but found none";
      // oxc's lexer treats any escape, even a malformed one, as part of an identifier, and has already reported
      // it.
      error = SyntaxError.oxcError(Span.empty(after), message).help_2("Try inserting a semicolon here");
    } else {
      if (!isSingleStatementPosition && startsWithText(token, "\\")) return;
      const label = Span.new(next, (next + (token.length >>> 0)) >>> 0);
      error = SyntaxError.oxcError(label, "Unexpected token");
    }
    this.errors.push(error.stage(Stage.Fatal));
  }

  /**
   * `ScopeFlags::isStrictMode` for the name at `at`, which is `node` or inside it. A class's decorators are
   * outside its scope, and a function's name and parameters are inside the function's scope. To pick the note, oxc
   * walks up the tree, where decorators are inside the class.
   */
  strictness(this: Pinned<Checks>, node: Node, at: u32): Strict {
    let isInClass: boolean = false;
    let isInScopeOfClass: boolean = false;
    let hasDirective: boolean = false;
    const all: Lasting<Node[]> = [node];
    const iterator = pinned(nodeAncestors(node));
    for (const it of all) {
      switch (it.kind) {
        case NodeKind.Class: {
          const class_ = it.value;
          isInClass = true;
          const more = class_.keywordSpan().start <= at;
          isInScopeOfClass ||= more;
          break;
        }
        case NodeKind.Func: {
          const func = it.value;
          const body = func.bodyStatements();
          const more = body !== null && hasUseStrict(body.iter());
          hasDirective ||= more;
          break;
        }
        case NodeKind.File: {
          const file = it.value;
          const more = hasUseStrict(astBody(file).iter());
          hasDirective ||= more;
          break;
        }
      }
    }
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      switch (it.kind) {
        case NodeKind.Class: {
          const class_ = it.value;
          isInClass = true;
          const more = class_.keywordSpan().start <= at;
          isInScopeOfClass ||= more;
          break;
        }
        case NodeKind.Func: {
          const func = it.value;
          const body = func.bodyStatements();
          const more = body !== null && hasUseStrict(body.iter());
          hasDirective ||= more;
          break;
        }
        case NodeKind.File: {
          const file = it.value;
          const more = hasUseStrict(astBody(file).iter());
          hasDirective ||= more;
          break;
        }
      }
    }
    if (!isInScopeOfClass && !this.isModule && !hasDirective) return Strict.No;
    if (isInClass) return Strict.Class;
    if (!isInClass && this.isModule) return Strict.Module;
    return Strict.Directive;
  }

  /** True if `node` is in a statement that starts with `declare`. */
  static isAmbient(node: Node): boolean {
    const all: Lasting<Node[]> = [node];
    const iterator = pinned(nodeAncestors(node));
    let found: boolean = false;
    outer: {
      for (const item of all) {
        if (item.kind === NodeKind.Stmt && (item.value.flags() & FLAGS_AMBIENT) !== 0) {
          found = true;
          break outer;
        }
      }
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        if (it.kind === NodeKind.Stmt && (it.value.flags() & FLAGS_AMBIENT) !== 0) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }

  /** `checkIdentifier` */
  identifier(this: Pinned<Checks>, name: SemaAtom, at: u32, node: Node): void {
    if (name === KNOWN_eval || name === KNOWN_arguments || Checks.isAmbient(node)) return;
    // The decoded name, even if the source has an escape: `yi\u0065ld`
    const text = astName(this.file, name).bytes();
    const reserved = pinned(concat(letters("The keyword '"), text, letters("' is reserved")));
    let error: Pinned<SyntaxError>;
    if (name !== KNOWN_await) {
      const strictness = this.strictness(node, at);
      let note: string;
      switch (strictness) {
        case Strict.No:
          return;
        case Strict.Class:
          note = "Classes are always strict mode code";
          break;
        case Strict.Module:
          note = "Modules are always strict mode code";
          break;
        default:
          note = "This identifier is reserved in strict mode code";
          break;
      }
      error = this.error(at, reserved).note(note);
    } else if (this.isModule) {
      const note = "The identifier `await` is reserved in module code";
      error = this.error(at, reserved).note(note);
    } else if (isDirectlyInStaticBlock(node)) {
      error = this.error(at, Buf.ofText("Cannot use await in class static initialization block"));
    } else {
      return;
    }
    this.errors.push(error);
  }

  cannotAssign(this: Pinned<Checks>, name: SemaAtom, at: u32, why: Strict): void {
    const name2 = name === KNOWN_eval ? letters("eval") : letters("arguments");
    const message = pinned(concat(letters("Cannot assign to '"), name2, letters("' in strict mode")));
    const atError = pinned(this.error(at, message));
    let x: string;
    switch (why) {
      case Strict.Class:
        x = "Classes are always strict mode code";
        break;
      case Strict.Module:
        x = "Modules are always strict mode code";
        break;
      default:
        x = "This is strict mode code";
        break;
    }
    const error = pinned(atError.note(x));
    this.errors.push(error);
  }

  /** `checkBindingIdentifier` */
  binding(this: Pinned<Checks>, name: SemaAtom, at: u32, node: Node): void {
    if (name === KNOWN_eval || name === KNOWN_arguments) {
      // As in tsc's binder, ambient declarations are allowed, except for a variable or a name in a pattern.
      let isVariableOrInPattern: boolean;
      if (node.kind === NodeKind.Pat) {
        const pat = node.value;
        const parent = pat.parent();
        if (parent.kind === NodeKind.VarDecl) isVariableOrInPattern = !isCatchParameter(parent.value);
        else if (parent.kind === NodeKind.Param) isVariableOrInPattern = false;
        else isVariableOrInPattern = true;
      } else {
        isVariableOrInPattern = false;
      }
      const why = this.strictness(node, at);
      if (why !== Strict.No && (isVariableOrInPattern || !Checks.isAmbient(node))) {
        this.cannotAssign(name, at, why);
        return;
      }
      return;
    }
    if (name === let_ && this.strictness(node, at) === Strict.No) {
      const iterator = pinned(nodeAncestors(node));
      let declarator: VarKind | null | undefined = undefined;
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        const varKind =
          it.kind === NodeKind.VarDecl && !isCatchParameter(it.value)
            ? it.value.varKind()
            : it.kind === NodeKind.Func && it.value.kind() !== FnKind.Arrow
              ? null
              : undefined;
        if (varKind !== undefined) {
          declarator = varKind;
          break;
        }
      }
      const varKind = declarator !== undefined ? declarator : null;
      if (varKind === null || (varKind !== null && varKind === VarKind.Var)) return;
      const keyword =
        varKind !== null && varKind === VarKind.Let
          ? "let"
          : varKind !== null && varKind === VarKind.Const
            ? "const"
            : varKind !== null && varKind === VarKind.Using
              ? "using"
              : "await using";
      const message = `\`let\` cannot be declared as a variable name inside of a \`${keyword}\` declaration`;
      const error = pinned(this.error(at, Buf.ofText(message)));
      this.errors.push(error);
    }
  }

  /** `check_identifier_reference` */
  reference(this: Pinned<Checks>, name: SemaAtom, at: u32, node: Node): void {
    if (name !== KNOWN_eval && name !== KNOWN_arguments) return;
    if (node.kind === NodeKind.Expr) {
      if (isAssignedTo(node.value, name)) {
        const why = this.strictness(node, at);
        if (why !== Strict.No) {
          this.cannotAssign(name, at, why);
          return;
        }
      }
    }
    if (name !== KNOWN_arguments) return;
    let below = node;
    const iterator = pinned(nodeAncestors(node));
    for (let above = iterator.next(); above !== null; above = iterator.next()) {
      let location: string;
      matched: {
        switch (above.kind) {
          case NodeKind.Func: {
            const func = above.value;
            if (func.kind() === FnKind.StaticBlock) {
              location = "static initialization block";
              break matched;
            }
            const aboveFunc = above.value;
            if (aboveFunc.kind() !== FnKind.Arrow) return;
            break;
          }
          case NodeKind.Member: {
            const member = above.value;
            if (member.kind() === MemberKind.Property && (member.flags() & FLAGS_ACCESSOR) === 0) {
              const init = member.init();
              if (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, below)) {
                location = "class field initializer";
                break matched;
              }
            }
            break;
          }
        }
        below = above;
        continue;
      }
      const message = `'arguments' is not allowed in ${location}`;
      const help = "Assign the 'arguments' variable to a temporary variable outside";
      const error = pinned(this.error(at, Buf.ofText(message)).help_2(help));
      this.errors.push(error);
      return;
    }
  }

  /** `export { static }`, which oxc's parser reports. */
  exportedWithoutFrom(this: Pinned<Checks>, spec: ExportSpec): void {
    this.markChecked(spec.localPos);
    const local = spec.localPos <= this.file.hir.text.length ? cut(this.file.hir.text, spec.localPos) : NOTHING;
    const to = tokenLen(local);
    const local2 = to <= local.length ? cut(local, 0, to) : NOTHING;
    const names =
      spec.localPos === spec.pos
        ? pinned(concat(local2, letters(" as "), local2))
        : pinned(Buf.of(slice(this.file, Span.new(spec.localPos, spec.end))));
    const text = names.bytes();
    const names2 = textOf(vecOf(chars(latin1(text))).all());
    const error = pinned(this.error(spec.localPos, Buf.ofText("A reserved word cannot be used as an exported binding without `from`")));
    const help = `Did you mean \`export { ${names2} } from 'some-module'\`?`;
    this.errors.push(error.help_3(help).stage(Stage.Parser));
  }

  check(this: Pinned<Checks>, role: Role, name: SemaAtom, at: u32, node: Node): void {
    if (isInJsdoc(this.file, at)) return;
    this.markChecked(at);
    if (this.isDeclarationFile) return;
    this.identifier(name, at, node);
    switch (role) {
      case Role.Binding:
        this.binding(name, at, node);
        return;
      case Role.Reference:
        this.reference(name, at, node);
        return;
      default:
        return;
    }
  }
}

function hasUseStrict(statements: Pinned<Iter<StmtStmt>>): boolean {
  const statements2 = pinned(statements.copy());
  const next = (): Bytes | null => {
    const stmt = statements2.next(StmtStmt);
    if (stmt === null) return null;
    return stmt.directive();
  };
  let found: boolean = false;
  for (let item = next(); item !== null; item = next()) {
    if (isText(item, "use strict")) {
      found = true;
      break;
    }
  }
  return found;
}

/** Why the code at a name is strict. oxlint prints the reason in a note. */
const enum Strict {
  No,
  Class,
  Module,
  Directive,
}

/** The `e` in `catch (e)` is a variable declaration in our tree but not in oxc's. */
function isCatchParameter(it: VarDecl): boolean {
  const parent = it.parent();
  if (parent.kind === NodeKind.Stmt) {
    if (parent.value.kind().kind === StmtStmtKindTag.Try) return true;
  }
  return false;
}

/**
 * True if oxc's current scope at `node` is a static block's. A function's or class's name is inside its own scope,
 * while the name of an enum, interface, type alias or namespace is outside.
 */
function isDirectlyInStaticBlock(node: Node): boolean {
  const iterator = pinned(nodeAncestors(node));
  let scope: Node | null = null;
  const vec = pinned(new Vec<Node>());
  for (const item of [node] as const) vec.push(item);
  for (let it = iterator.next(); it !== null; it = iterator.next()) vec.push(it);
  for (const item of vec.all()) {
    let holds: boolean;
    switch (item.kind) {
      case NodeKind.Func:
      case NodeKind.Class:
        holds = true;
        break;
      case NodeKind.Stmt: {
        const it = item.value;
        switch (it.kind().kind) {
          case StmtStmtKindTag.Block:
          case StmtStmtKindTag.For:
          case StmtStmtKindTag.ForIn:
          case StmtStmtKindTag.ForOf:
          case StmtStmtKindTag.Switch:
          case StmtStmtKindTag.Try:
            holds = true;
            break;
          case StmtStmtKindTag.Enum:
          case StmtStmtKindTag.Interface:
          case StmtStmtKindTag.TypeAlias:
          case StmtStmtKindTag.Module:
            holds = !nodeEq({ kind: NodeKind.Stmt, value: it }, node);
            break;
          default:
            holds = false;
        }
        break;
      }
      case NodeKind.Type: {
        const kind = item.value.kind();
        if (kind.kind === TypeKindTag.Mapped || kind.kind === TypeKindTag.Cond) holds = true;
        else holds = false;
        break;
      }
      default:
        holds = false;
    }
    if (holds) {
      scope = item;
      break;
    }
  }
  if (scope !== null && scope.kind === NodeKind.Func) {
    const func = scope.value;
    if (func.kind() === FnKind.StaticBlock) return true;
  }
  return false;
}

/**
 * True if oxc's parser resets the await and yield contexts for `func`, which isn't an arrow function. It doesn't for
 * type-only functions: a function type, or a signature in an interface or type literal.
 */
function hasOwnContext(func: AstDeclFunc): boolean {
  switch (func.kind()) {
    case FnKind.CallSignature:
    case FnKind.ConstructSignature:
    case FnKind.FunctionType:
    case FnKind.ConstructorType:
    case FnKind.IndexSignature:
      return false;
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter: {
      const node = nodeParent({ kind: NodeKind.Func, value: func });
      return !(node.kind === NodeKind.Member && nodeParent({ kind: NodeKind.Member, value: node.value }).kind !== NodeKind.Class);
    }
    default:
      return true;
  }
}

/**
 * oxc leaves the await context for a declaration that starts with one of these words. A declaration after `export` or
 * a decorator doesn't start with one. A type stays in the enclosing context.
 */
function leavesAwaitContext(it: StmtStmt): boolean {
  const text = it.text();
  switch (it.tag()) {
    case StmtTag.Class:
    case StmtTag.Enum:
    case StmtTag.Fn:
    case StmtTag.Interface:
    case StmtTag.Module:
    case StmtTag.TypeAlias:
    case StmtTag.Var:
      break;
    default:
      return false;
  }
  const to = tokenLen(text);
  return (
    to <= text.length &&
    (isText(cut(text, 0, to), "abstract") ||
      isText(cut(text, 0, to), "declare") ||
      isText(cut(text, 0, to), "enum") ||
      isText(cut(text, 0, to), "global") ||
      isText(cut(text, 0, to), "interface") ||
      isText(cut(text, 0, to), "module") ||
      isText(cut(text, 0, to), "namespace") ||
      isText(cut(text, 0, to), "type"))
  );
}

/**
 * True if oxc's parser is in the yield context at `node`. Unlike the await context, the yield context extends into
 * types.
 */
function isInGenerator(node: Node): boolean {
  let below = node;
  const iterator = pinned(nodeAncestors(node));
  for (let above = iterator.next(); above !== null; above = iterator.next()) {
    // An arrow function's head is in the enclosing context.
    switch (above.kind) {
      case NodeKind.Func: {
        const func = above.value;
        if (
          func.kind() === FnKind.Arrow &&
          (below.kind === NodeKind.Param || below.kind === NodeKind.Type || below.kind === NodeKind.TypeParam)
        )
          break;
        const aboveFunc = above.value;
        if (hasOwnContext(aboveFunc)) return aboveFunc.isGenerator();
        break;
      }
      case NodeKind.Member: {
        const member = above.value;
        const init = member.init();
        if (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, below)) return false;
        break;
      }
    }
    below = above;
  }
  return false;
}

/** The function that has a parameter binding `name`, and true if the name is that parameter's whole pattern. */
function functionOfParameter(name: Node): [AstDeclFunc, boolean] | null {
  let isAll: boolean = true;
  const iterator = pinned(nodeAncestors(name));
  for (let above = iterator.next(); above !== null; above = iterator.next()) {
    switch (above.kind) {
      case NodeKind.Param:
        break;
      case NodeKind.Pat:
      case NodeKind.PatProp:
      case NodeKind.PatElem:
        isAll = false;
        break;
      case NodeKind.Func: {
        const func = above.value;
        return [func, isAll];
      }
      default:
        return null;
    }
  }
  return null;
}

/**
 * oxc walks up from the name, even past functions, until it reaches a member expression. A destructuring assignment or
 * a `++` anywhere above counts, and so does an assignment to the same name.
 */
function isAssignedTo(it: AstExprExpr, name: SemaAtom): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: it }));
  for (let above = iterator.next(); above !== null; above = iterator.next()) {
    if (above.kind !== NodeKind.Expr) continue;
    const above2 = above.value;
    const kind = above2.kind();
    switch (kind.kind) {
      case ExprExprKindTag.Dot:
      case ExprExprKindTag.Index:
        // oxc doesn't treat a default in a pattern as an assignment.
        return false;
      case ExprExprKindTag.Array:
      case ExprExprKindTag.Object:
        if (above2.isAssignmentTarget()) return true;
        break;
      case ExprExprKindTag.Unary:
        if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return true;
        break;
      case ExprExprKindTag.Assign: {
        const raw = kind.target.tryRaw();
        const exprKind = raw !== null ? raw.kind : null;
        if (exprKind !== null && exprKind.kind === HirExprKindTag.Ident && exprKind.value === name && !above2.isAssignmentTarget())
          return true;
        break;
      }
    }
  }
  return false;
}

export function errors(file: File): Records<SyntaxError> {
  const hir = file.hir;
  if (hir.keywordIdentifierPositions.length === 0) return new Records<SyntaxError>();
  const positions = pinned(vecOf(hir.keywordIdentifierPositions.slice()));
  sortPart(positions.room, 0, positions.length, (x, y) => orderOf(x, y));
  positions.dedup((x, y) => x === y);
  const all = positions.all();
  const recorded = pinned(new Vec<[u32, boolean]>(64));
  recorded.reserve(all.length);
  for (const item of all) recorded.push([item, false]);
  const isModule = sourceType(file) === SourceType.Module;
  const declarationFile = isDeclarationFile(file);
  const unchecked = recorded.length;
  const checks = pinned(
    new Checks(
      file,
      isModule,
      declarationFile,
      recorded.moved(),
      unchecked,
      /* reportedByParser */ new Vec<u32>(64),
      /* reparsed */ null,
      /* errors */ new Records<SyntaxError>(),
    ),
  );
  // Stop as soon as every recorded name has been found.
  block: {
    const exprs = hir.exprs;
    for (let i = 0; i < exprs.length; i++) {
      const raw = exprs[i];
      const kind = raw.kind;
      if (kind.kind === HirExprKindTag.Ident) {
        const name = kind.value;
        if (atomIsKeywordIdentifier(name) && exprInTree(file, i) !== null) {
          const it = AstExprExpr.fromRaw(file, i >>> 0);
          if (!it.isJsxTagName()) {
            checks.check(Role.Reference, name, raw.pos, { kind: NodeKind.Expr, value: it });
            if (checks.unchecked === 0) break block;
          }
        }
      }
    }
    const pats = hir.pats;
    for (let i = 0; i < pats.length; i++) {
      const raw = pats[i];
      const kind = raw.kind as HirPatKind;
      if (kind.kind === HirPatKindTag.Ident) {
        const name = kind.value;
        if (atomIsKeywordIdentifier(name) && patInTree(file, i) !== null) {
          const node: Node = { kind: NodeKind.Pat, value: AstPatPat.fromRaw(file, i >>> 0) };
          // oxc doesn't treat an index signature's key as a binding.
          const iterator = pinned(nodeAncestors(node));
          let owner: Node | null = null;
          let count = 0;
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            if (!(count++ >= 1)) continue;
            owner = next;
            break;
          }
          if (owner !== null && owner.kind === NodeKind.Func && owner.value.kind() === FnKind.IndexSignature) continue;
          // Our parser parses an arrow function's head outside the enclosing context, and learns late that the
          // function is async.
          const func = functionOfParameter(node);
          let isKeywordHere: boolean;
          done2: {
            if (func !== null && !func[1]) {
              const func2 = func[0];
              const holds =
                !hasOwnContext(func2) &&
                (name === KNOWN_await
                  ? checks.isInAsync({ kind: NodeKind.Func, value: func2 }, raw.pos)
                  : name === KNOWN_yield && isInGenerator({ kind: NodeKind.Func, value: func2 }));
              if (holds && checks.functionTypeAsType(func2, raw.pos)) {
                isKeywordHere = false;
                break done2;
              }
            }
            done4: {
              if (func !== null && func[1]) {
                const func2 = func[0];
                if (name === KNOWN_await && func2.kind() === FnKind.Arrow && func2.isAsync() && checks.awaitBeforeArrow(func2, raw.pos)) {
                  isKeywordHere = false;
                  break done4;
                }
              }
              done5: {
                if (func !== null) {
                  const func2 = func[0];
                  if (name === KNOWN_await) {
                    isKeywordHere =
                      func2.isAsync() ||
                      ((func2.kind() === FnKind.Arrow || !hasOwnContext(func2)) &&
                        checks.isInAsync({ kind: NodeKind.Func, value: func2 }, raw.pos));
                    break done5;
                  }
                }
                done6: {
                  if (func !== null) {
                    const [func2, isAll] = func;
                    if (name === KNOWN_yield) {
                      isKeywordHere =
                        (func2.kind() === FnKind.Arrow || (isAll && !hasOwnContext(func2))) &&
                        isInGenerator({ kind: NodeKind.Func, value: func2 });
                      break done6;
                    }
                  }
                  isKeywordHere = false;
                }
              }
            }
          }
          if (isKeywordHere) checks.keywordAsIdentifier(name, raw.pos);
          checks.check(Role.Binding, name, raw.pos, node);
        }
      }
    }
    if ((checks.unchecked as usize) === 0) break block;
    const fns = hir.fns;
    for (let i = 0; i < fns.length; i++) {
      const raw = fns[i];
      const func = AstDeclFunc.fromRaw(file, i >>> 0);
      if (atomIsKeywordIdentifier(raw.name)) {
        const kind = raw.kind as FnKind;
        if ((kind === FnKind.Decl || kind === FnKind.Expr) && func.isInTree()) {
          checks.check(Role.Binding, raw.name, raw.namePos, { kind: NodeKind.Func, value: func });
        }
      }
    }
    for (let i = 0; i < hir.classes.length; i++) {
      const raw = hir.classes[i];
      if (atomIsKeywordIdentifier(raw.name)) {
        const node: Node = { kind: NodeKind.Class, value: Class.fromRaw(file, i >>> 0) };
        checks.check(Role.Binding, raw.name, raw.namePos, node);
      }
    }
    if ((checks.unchecked as usize) === 0) break block;
    const typeParams = hir.typeParams;
    for (let i = 0; i < typeParams.length; i++) {
      const raw = typeParams[i];
      if (atomIsKeywordIdentifier(raw.name)) {
        const node: Node = { kind: NodeKind.TypeParam, value: AstDeclTypeParam.fromRaw(file, i >>> 0) };
        checks.check(Role.Binding, raw.name, raw.pos, node);
      }
    }
    const types = hir.types;
    for (let i = 0; i < types.length; i++) {
      const raw = types[i];
      const kind = raw.kind as TypeNodeKind;
      if (kind.kind === TypeNodeKindTag.Ref) {
        const at = kind.name.start;
        if (at < hir.names.length) {
          const first = hir.names[at];
          if (atomIsKeywordIdentifier(first.text)) {
            const node: Node = { kind: NodeKind.Type, value: AstTyTypeNode.fromRaw(file, i >>> 0) };
            checks.check(Role.Reference, first.text, first.pos(), node);
          }
        }
      }
    }
    if (checks.unchecked === 0) break block;
    for (const raw of hir.imports) {
      const all: Lasting<[u32, u32][]> = [
        [raw.default_, raw.defaultPos],
        [raw.namespace, raw.namespacePos],
      ];
      for (const [name, at] of all) {
        if (atomIsKeywordIdentifier(name)) {
          checks.check(Role.Binding, name, at, { kind: NodeKind.Stmt, value: StmtStmt.new(file, raw.stmt) });
        }
      }
      const [from, to]: [usize, usize] = raw.named.range();
      const importSpecs: Lasting<ImportSpec[]> = from <= to && to <= hir.importSpecs.length ? subarray(hir.importSpecs, from, to) : [];
      for (const spec of importSpecs) {
        const name = spec.local;
        if (name === KNOWN_await || name === KNOWN_yield) {
          checks.reservedWordInImport(spec.local, spec.pos);
        } else if (atomIsKeywordIdentifier(spec.local)) {
          checks.check(Role.Binding, spec.local, spec.pos, { kind: NodeKind.Stmt, value: StmtStmt.new(file, raw.stmt) });
        }
      }
    }
    for (const raw of hir.exports) {
      if (raw.hasModuleSpecifier) continue;
      const [from, to]: [usize, usize] = raw.items.range();
      const exportSpecs: Lasting<ExportSpec[]> = from <= to && to <= hir.exportSpecs.length ? subarray(hir.exportSpecs, from, to) : [];
      for (const spec of exportSpecs) {
        if (spec.local === let_) {
          checks.check(Role.Label, spec.local, spec.localPos, { kind: NodeKind.Stmt, value: StmtStmt.new(file, raw.stmt) });
        } else if (atomIsKeywordIdentifier(spec.local) && spec.local !== KNOWN_eval && spec.local !== KNOWN_arguments) {
          checks.exportedWithoutFrom(spec);
        }
      }
    }
    // Our parser leaves the top-level await context for the whole of `import a = b`.
    for (const raw of hir.importEquals) {
      const holds =
        raw.name === KNOWN_await && nodeParent({ kind: NodeKind.Stmt, value: StmtStmt.new(file, raw.stmt) }).kind === NodeKind.File;
      if (holds && checks.isModuleAt(raw.namePos)) checks.keywordAsIdentifier(raw.name, raw.namePos);
      const target = raw.target;
      if (target.kind === ImportEqualsTargetKind.Entity) {
        const names = target.value;
        const at = names.start;
        if (at < hir.names.length) {
          const first = hir.names[at];
          if (!names.isEmpty() && atomIsKeywordIdentifier(first.text)) {
            checks.check(Role.Reference, first.text, first.pos(), { kind: NodeKind.Stmt, value: StmtStmt.new(file, raw.stmt) });
          }
        }
      }
    }
    const importEquals = hir.importEquals;
    const aliases = hir.aliases;
    const interfaces = hir.interfaces;
    const enums = hir.enums;
    const modules = hir.modules;
    for (const importEqual of importEquals) {
      const { name, namePos: at, stmt: id } = importEqual;
      if (atomIsKeywordIdentifier(name)) checks.check(Role.Binding, name, at, { kind: NodeKind.Stmt, value: StmtStmt.new(file, id) });
    }
    for (const aliase of aliases) {
      const { name, namePos: at, stmt: id } = aliase;
      if (atomIsKeywordIdentifier(name)) checks.check(Role.Binding, name, at, { kind: NodeKind.Stmt, value: StmtStmt.new(file, id) });
    }
    for (const interface2 of interfaces) {
      const { name, namePos: at, stmt: id } = interface2;
      if (atomIsKeywordIdentifier(name)) checks.check(Role.Binding, name, at, { kind: NodeKind.Stmt, value: StmtStmt.new(file, id) });
    }
    for (const enum2 of enums) {
      const { name, namePos: at, stmt: id } = enum2;
      if (atomIsKeywordIdentifier(name)) checks.check(Role.Binding, name, at, { kind: NodeKind.Stmt, value: StmtStmt.new(file, id) });
    }
    for (const module of modules) {
      const moduleName = module.name;
      const atom: [SemaAtom, u32, StmtId] | null =
        moduleName.kind === ModuleNameKind.Ident ? [moduleName.value, module.namePos, module.stmt] : null;
      if (atom === null) continue;
      const [name, at, id] = atom;
      if (atomIsKeywordIdentifier(name)) checks.check(Role.Binding, name, at, { kind: NodeKind.Stmt, value: StmtStmt.new(file, id) });
    }
    if (checks.unchecked === 0) break block;
    const stmts = hir.stmts;
    for (let i = 0; i < stmts.length; i++) {
      const raw = stmts[i];
      const kind = raw.kind;
      let label: u32;
      let at: u32;
      if (kind.kind === HirStmtKindTag.Labeled) {
        label = kind.label;
        at = raw.start;
      } else if (kind.kind === HirStmtKindTag.Break || kind.kind === HirStmtKindTag.Continue) {
        const label2 = kind.value;
        const keyword = raw.start <= file.hir.text.length ? cut(file.hir.text, raw.start) : NOTHING;
        const after = (raw.start + (tokenLen(keyword) >>> 0)) >>> 0;
        label = label2;
        at = skipTrivia(file.hir.text, after);
      } else {
        continue;
      }
      if (atomIsSome(label) && atomIsKeywordIdentifier(label)) {
        checks.check(Role.Label, label, at, { kind: NodeKind.Stmt, value: StmtStmt.new(file, i >>> 0) });
      }
    }
  }
  const keywordIdentifierPositions = hir.keywordIdentifierPositions;
  const lets = pinned(new Vec<u32>(64));
  for (const keywordIdentifierPosition of keywordIdentifierPositions) {
    const rest = keywordIdentifierPosition <= file.hir.text.length ? cut(file.hir.text, keywordIdentifierPosition) : NOTHING;
    if (!(startsWithText(rest, "let") && tokenLen(rest) === 3)) continue;
    lets.push(keywordIdentifierPosition);
  }
  if (lets.length !== 0) checks.letStatements(lets.all());
  // The parser records the `a` in `export * as a from "b"` like a declared name, but oxc accepts any word there.
  for (const item of file.stmtsOf(StmtTag.ExportStar)) {
    const it = StmtStmt.fromRaw(file, item);
    const kind = it.kind();
    if (kind.kind === StmtStmtKindTag.ExportStar && kind.alias !== null) {
      const alias = kind.alias;
      checks.reportedByParser.push(alias.span().start);
    }
  }
  // The diagnostics the parser recorded. See `noteKeywordIdentifier`. 1262 and 1214 are only reported at the top
  // level.
  for (const diagnostic of hir.diagnostics) {
    const isRecorded =
      diagnostic.kind === DiagnosticKind.Grammar && (diagnostic.code === 1359 || diagnostic.code === 1262 || diagnostic.code === 1214);
    if (isRecorded && (diagnostic.code === 1359 || checks.isModuleAt(diagnostic.start))) {
      const at = diagnostic.start;
      const name = at < file.hir.text.length && file.hir.text[at] === ch("y") ? KNOWN_yield : KNOWN_await;
      checks.keywordAsIdentifier(name, diagnostic.start);
    }
  }
  return checks.errors.moved();
}
