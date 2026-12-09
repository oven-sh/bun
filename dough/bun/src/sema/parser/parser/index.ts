"use on demand";
"use among threads";
import { Buf, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWith } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { parseU64 } from "../../../../rust/integers.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { Pulled, Vec, filled, partitionPoint, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, latin1, subarray } from "dough";
import { FormatDouble } from "../../../bun-core/fmt.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { isSafeToRecurse } from "../../../model/core/util.ts";
import { ATOM_NONE, type Intern, KNOWN_await, KNOWN_yield, type SemaAtom, atomIsKeywordIdentifier, atomIsNone, empty } from "../../atom.ts";
import { reportTypescriptOnlySyntax } from "../../ecmascript.ts";
import {
  type Case,
  DECLARATION_AS_BODY,
  DELETES_A_NAME,
  DIRECTIVE_IN_FUNCTION,
  Diagnostic,
  DiagnosticKind,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type EnumMember,
  type ExportSpec,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_OPTIONAL,
  FLAGS_PARAMETER_PROPERTY,
  FileKind,
  type Flags,
  FnBodyKind,
  IdList,
  ImportEqualsTargetKind,
  type ImportSpec,
  LEFT_OUT,
  LEGACY_OCTAL,
  type Member,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  NESTED_MODULE_SYNTAX,
  NEW_TARGET,
  NameKind,
  ODD_JUMP,
  ODD_PRIVATE_NAME,
  ODD_TARGET,
  PAT_ID_NONE,
  type Param,
  PatElem,
  type PatElemId,
  type PatId,
  PatKindTag,
  PatProp,
  type PatPropId,
  type Prop,
  type PropKey,
  PropKeyKind,
  Span,
  SpecifierKind,
  Stmt,
  type StmtId,
  StmtKindTag,
  TOP_LEVEL_AWAIT,
  TYPE_NODE_ID_NONE,
  TextRange,
  type TupleElem,
  type TypeParam,
  UnOp,
  type VarDecl,
  fileInClear,
  fileInDefault,
  fileInModifiersToFlags_Growable,
  fileInStmtModifiers_Growable,
  paramIdIsNone,
} from "../../hir.ts";
import type { TemplatePart } from "../../hir/expr-flags.ts";
import { bigintTokenValue } from "../../json.ts";
import type { FileInGrowable } from "../../node.ts";
import { Options, Parsed, Rejected, Rejection, type Scratch, ThrownSemaParserRejected } from "../index.ts";
import { Lexer, type Mark as ParserLexerMark } from "../lexer.ts";
import { NoInternerAsIntern, Text } from "../names.ts";
import { Ahead, mayBeParsedAhead, takeParsedAhead } from "./ahead.ts";
import {
  type CommentCheckpoint,
  CommentTracker,
  addPat,
  commentCheckpoint,
  finishListElements,
  finishName,
  patElemAsNode,
  patPropAsNode,
  resolveTopLevelComments,
  rollbackComments,
} from "./comments.ts";
import { Declared, DeclaredNames, type Mark as ParserDeclaredMark, noteOddExports } from "./declared.ts";
import { Parser } from "./expr.ts";
import { type Lens, State, endOfFileJsdoc, finishJsdoc, jsdocLens, listReparsed, rollbackJsdoc, statementJsdoc } from "./jsdoc.ts";
import { dropSpecifierErrorsInMisplacedDeclarations } from "./module.ts";
import { statementsInAmbientContext } from "./oxc.ts";
import { markPureCalls } from "./pure-calls.ts";
import {
  ListKind,
  continuesWithoutComma,
  discardEscapedKeywordError,
  dropErrorsOfBothParses,
  endParseOfFile,
  enterList,
  errorAtToken,
  expected,
  isAtElement,
  leaveList,
  missingIdentifier,
  takeScannerErrors,
  topLevelStatement,
  unmatched,
} from "./recover.ts";
import {
  flagEarlyError,
  isModuleDeclaration,
  pragmaErrorKind,
  setFileStrictness,
  sortRuntimeSideTables,
  takeDirective,
} from "./runtime-syntax.ts";
import { mayExportFromAFile, mayReachBeyondTheModule } from "./skipped-blocks.ts";
import { DeclarationScan, optionalInitializer, parserStatement, part, pushStatement } from "./stmt.ts";
import { processPragmasIntoFields } from "../pragmas.ts";
import { TokenT, tCmp, tIsIdentifierOrKeyword } from "../token.ts";
import { Dialect } from "../../resolve.ts";
import { sharedSortByKey, sharedSortByKey3, sharedSortUnstableByKey } from "../../util.ts";
import { Records, recordsMade, recordsOver } from "../../../../rust/records.ts";

/** `parseIdentifierOrPattern` */
export function identifierOrPattern<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): PatId {
  "use inline";
  const token = self.lx.token;
  if (token === TokenT.OpenBracket) return arrayBindingPattern(self);
  if (token === TokenT.OpenBrace) return objectBindingPattern(self);
  return bindingIdentifier(self);
}

/**
 * `parseJSONText`. Called at the first token. Parses the file's value and returns it as an `export =` statement,
 * which is how `bindSourceFileIfExternalModule` treats a JSON file. Reporting invalid JSON is left to
 * `validateJson`.
 */
function jsonText<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = self.lx.start;
  const base = self.s.ids.length;
  // No statement list is open.
  self.lists = 0;
  while (self.lx.token !== TokenT.Eof) {
    const isNotPropertyName = (p: Parser<GENERAL, COMMENTS>): boolean => {
      next(p);
      return p.lx.token !== TokenT.Colon;
    };
    const token = self.lx.token as TokenT;
    let isValue: boolean;
    switch (token) {
      case TokenT.OpenBracket:
      case TokenT.True:
      case TokenT.False:
      case TokenT.Null:
        isValue = true;
        break;
      case TokenT.Minus:
        isValue = lookAhead(self, p => {
          next(p);
          return p.lx.token === TokenT.Number && isNotPropertyName(p);
        });
        break;
      case TokenT.Number:
      case TokenT.String:
        isValue = lookAhead(self, isNotPropertyName);
        break;
      default:
        isValue = false;
    }
    const token2 = self.lx.token as TokenT;
    let expression: ExprId;
    if (token2 === TokenT.Minus && isValue) {
      const minus = self.lx.start;
      next(self);
      const operand = self.leftHandSideExpression();
      expression = self.finishExpr({ kind: ExprKindTag.Unary, op: UnOp.Minus, operand }, minus);
    } else if (isValue) {
      expression = self.primaryExpression();
    } else {
      expression = self.objectLiteral();
    }
    if (hasFailed(self)) break;
    self.s.ids.push(expression);
    // "Error recovery: collect multiple top-level expressions"
    if (self.s.ids.length === base + 1 && (self.lx.token as TokenT) !== TokenT.Eof) errorAtToken(self, 1012, []);
  }
  const only = base < self.s.ids.length ? self.s.ids.room[base] : null;
  const x = self.s.ids.length - base;
  let value: ExprId;
  if (x === 1 && only !== null) {
    self.s.ids.truncate(base);
    value = only;
  } else if (x === 0) {
    value = self.addExpr({ kind: ExprKindTag.Object, value: EMPTY_SPAN }, start, start);
  } else {
    const elements = takeIds<GENERAL, COMMENTS, ExprId>(self, base);
    value = self.finishExpr({ kind: ExprKindTag.Array, value: elements }, start);
  }
  // The statement is synthetic, so it has no range in the text.
  const id = self.f.stmts.length;
  self.f.stmts.push(new Stmt({ kind: StmtKindTag.ExportAssign, value }, 0, TextRange.default()));
  return id;
}

/** `parseBindingIdentifier` */
function bindingIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): PatId {
  if (!isBindingIdentifier(self)) return missingBindingIdentifier(self, 0);
  const name = self.lx.atom;
  noteIdentifier(self, name, self.lx.start);
  const pat = addPat(self, { kind: PatKindTag.Ident, value: name }, self.lx.start, self.lx.end);
  nextAfterName(self);
  return pat;
}

/** `parseBindingIdentifierWithDiagnostic`, at a token that isn't a binding identifier. */
export function missingBindingIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  codeOfPrivateName: u32,
): PatId {
  "use cold";
  const { fullStart: full, end } = self.lx;
  const [name, pos]: [SemaAtom, u32] = missingIdentifier(self, 0, codeOfPrivateName);
  if (atomIsNone(name)) return PAT_ID_NONE;
  if (name === empty) return addPat(self, { kind: PatKindTag.Ident, value: name }, full, full);
  return addPat(self, { kind: PatKindTag.Ident, value: name }, pos, end);
}

/** `NodeFlagsYieldContext` */
export const YIELD: u32 = 1 << 0;

/** `NodeFlagsAwaitContext` */
export const AWAIT: u32 = 1 << 1;

/** `NodeFlagsDisallowInContext` */
export const DISALLOW_IN: u32 = 1 << 2;

/** `NodeFlagsDecoratorContext` */
export const DECORATOR: u32 = 1 << 3;

/** `NodeFlagsDisallowConditionalTypesContext` */
export const DISALLOW_CONDITIONAL_TYPES: u32 = 1 << 4;

/** `NodeFlagsAmbient` */
export const AMBIENT: u32 = 1 << 5;

/** `parseArrayBindingPattern` */
function arrayBindingPattern<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): PatId {
  if (isTooDeep(self)) return PAT_ID_NONE;
  const start = self.lx.start;
  next(self);
  const saved = enterContext(self, 0, disallowInIfClearedByBrackets(self));
  const base = self.s.patElems.length;
  const lists = enterList(self, ListKind.ArrayBindingElements);
  while (isInList(self, TokenT.CloseBracket) && isAtElement(self, ListKind.ArrayBindingElements)) {
    const element = self.lx.fullStart;
    // `parseArrayBindingElement`
    if (self.lx.token === TokenT.Comma) {
      // `finishNode(NewOmittedExpression(), nodePos())`
      const { start: comma, fullStart: full } = self.lx;
      const pat = addPat(self, { kind: PatKindTag.Missing }, comma, full);
      self.s.patElems.push(new PatElem(pat, /* default_ */ EXPR_ID_NONE, /* isRest */ false, /* start */ comma, /* end */ full));
    } else {
      const start = self.lx.start;
      const isRest = eat(self, TokenT.DotDotDot);
      const pat = identifierOrPattern(self);
      const default_ = optionalInitializer(self);
      self.s.patElems.push(new PatElem(pat, default_, isRest, start, /* end */ self.lx.fullStart));
      // `checkGrammarBindingElement`
      if (isRest && (self.lx.token as TokenT) === TokenT.Comma && peek(self) === TokenT.CloseBracket)
        flagEarlyError(self, 1013, [self.lx.start, self.lx.end], []);
    }
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.ArrayBindingElements, element)) break;
  }
  leaveList(self, lists);
  self.context = saved;
  expect(self, TokenT.CloseBracket);
  const start2 = self.f.patElems.length;
  const items: Lasting<PatElem[]> = base <= self.s.patElems.length ? subarray(self.s.patElems.room, base, self.s.patElems.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.patElems.length < self.f.patElems.capacity()) {
          self.f.patElems.push(only);
          if (self.s.patElems.length > 0) self.s.patElems.pop();
          break done2;
        }
      }
      self.f.patElems.add(items);
      self.s.patElems.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.patElems.length ? patElemAsNode(self.f.patElems.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.patElems.length ? patElemAsNode(file.patElems.room[index], index, file) : null,
      );
  }
  const elements = Span.new<PatElemId>(start2, len);
  const end = self.lx.fullStart;
  return addPat(self, { kind: PatKindTag.Array, value: elements }, start, end);
}

/** The node isn't inside a function. */
export const TOP_LEVEL: u32 = 1 << 6;

/** The node is in a type, an interface or a type alias. */
export const TYPE: u32 = 1 << 7;

/** In Flow: `A => B` isn't a type here. The `=>` belongs to the arrow function whose return type is `A`. */
export const NO_ANONYMOUS_FUNCTION_TYPE: u32 = 1 << 8;

/** In Flow: `A { }` isn't a record expression here. The `{` opens the body of the class that extends `A`. */
export const NO_RECORD: u32 = 1 << 9;

/** The node is in the `extends` clause of a conditional type. */
export const CONDITIONAL_EXTENDS: u32 = 1 << 10;

/** The node is in the signature of a class method, accessor or constructor. */
export const CLASS_MEMBER: u32 = 1 << 11;

/** The node is in a loop body within the enclosing function. */
export const IN_LOOP: u32 = 1 << 12;

/** The node is in a `switch` within the enclosing function. */
export const IN_SWITCH: u32 = 1 << 13;

/** The node is in a namespace body. */
export const IN_NAMESPACE: u32 = 1 << 14;

/** The node isn't inside a function body. It can still be in a function's parameters or return type, or in a class. */
export const OUTSIDE_BODIES: u32 = 1 << 15;

/** The node is strict mode code as far as the parser has read: an enclosing class, or a `"use strict"` directive of the file or of an enclosing function. */
export const STRICT: u32 = 1 << 16;

/**
 * The lists being parsed, innermost last. Nodes that must be contiguous are collected here and
 * appended to the file together.
 */
export class Stacks implements Value {
  constructor(
    readonly ids: Inline<Pinned<Vec<u32>>>,
    readonly varDecls: Inline<Pinned<Vec<VarDecl>>>,
    readonly params: Inline<Pinned<Vec<Param>>>,
    readonly typeParams: Inline<Pinned<Vec<TypeParam>>>,
    readonly props: Inline<Pinned<Vec<Prop>>>,
    readonly members: Inline<Pinned<Vec<Member>>>,
    readonly cases: Inline<Pinned<Vec<Case>>>,
    readonly patProps: Inline<Pinned<Vec<PatProp>>>,
    readonly patElems: Inline<Pinned<Vec<PatElem>>>,
    readonly enumMembers: Inline<Pinned<Vec<EnumMember>>>,
    readonly importSpecs: Inline<Pinned<Vec<ImportSpec>>>,
    readonly exportSpecs: Inline<Pinned<Vec<ExportSpec>>>,
    readonly tupleElems: Inline<Pinned<Vec<TupleElem>>>,
    readonly modifiers: Inline<Pinned<Vec<Modifier>>>,
    readonly names: Inline<Pinned<Vec<[SemaAtom, u32]>>>,
    /** The modifiers of each parameter that has any, keyed by its index in `params`. */
    readonly paramModifiers: Inline<Pinned<Vec<[u32, Span<ModifierId>]>>>,
    /** The same for properties, keyed by index in `props`. */
    readonly propModifiers: Inline<Pinned<Vec<[u32, Span<ModifierId>]>>>,
    /** A decorator, keyed by the index in `params` or `members` of what it decorates. */
    readonly decorators: Inline<Pinned<Vec<[u32, ExprId]>>>,
    /**
     * See `noteStrayDecorators`. The start and expression of each stray decorator that no statement list has
     * picked up yet.
     */
    readonly strayDecorators: Inline<Pinned<Vec<[u32, ExprId]>>>,
    /** The parts of the templates that are open, innermost last. */
    readonly templateParts: Inline<Pinned<Vec<TemplatePart>>>,
  ) {}

  moved(): Stacks {
    return new Stacks(
      this.ids.moved(),
      this.varDecls.moved(),
      this.params.moved(),
      this.typeParams.moved(),
      this.props.moved(),
      this.members.moved(),
      this.cases.moved(),
      this.patProps.moved(),
      this.patElems.moved(),
      this.enumMembers.moved(),
      this.importSpecs.moved(),
      this.exportSpecs.moved(),
      this.tupleElems.moved(),
      this.modifiers.moved(),
      this.names.moved(),
      this.paramModifiers.moved(),
      this.propModifiers.moved(),
      this.decorators.moved(),
      this.strayDecorators.moved(),
      this.templateParts.moved(),
    );
  }

  become(this: Pinned<Stacks>, other: Stacks): void {
    this.ids.become(other.ids);
    this.varDecls.become(other.varDecls);
    this.params.become(other.params);
    this.typeParams.become(other.typeParams);
    this.props.become(other.props);
    this.members.become(other.members);
    this.cases.become(other.cases);
    this.patProps.become(other.patProps);
    this.patElems.become(other.patElems);
    this.enumMembers.become(other.enumMembers);
    this.importSpecs.become(other.importSpecs);
    this.exportSpecs.become(other.exportSpecs);
    this.tupleElems.become(other.tupleElems);
    this.modifiers.become(other.modifiers);
    this.names.become(other.names);
    this.paramModifiers.become(other.paramModifiers);
    this.propModifiers.become(other.propModifiers);
    this.decorators.become(other.decorators);
    this.strayDecorators.become(other.strayDecorators);
    this.templateParts.become(other.templateParts);
  }

  static default(): Stacks {
    "use inline";
    return new Stacks(
      /* ids */ new Vec<u32>(),
      new Vec<VarDecl>(),
      /* params */ new Vec<Param>(),
      new Vec<TypeParam>(),
      /* props */ new Vec<Prop>(),
      /* members */ new Vec<Member>(),
      /* cases */ new Vec<Case>(),
      new Vec<PatProp>(),
      new Vec<PatElem>(),
      new Vec<EnumMember>(),
      new Vec<ImportSpec>(),
      new Vec<ExportSpec>(),
      new Vec<TupleElem>(),
      /* modifiers */ new Vec<Modifier>(),
      /* names */ new Vec<[u32, u32]>(),
      /* paramModifiers */ new Vec<[u32, Span<ModifierId>]>(),
      /* propModifiers */ new Vec<[u32, Span<ModifierId>]>(),
      /* decorators */ new Vec<[u32, u32]>(),
      /* strayDecorators */ new Vec<[u32, u32]>(),
      /* templateParts */ new Vec<TemplatePart>(),
    );
  }

  lens(this: Pinned<Stacks>): Pinned<StackLens> {
    return new StackLens(
      this.ids.length,
      this.varDecls.length,
      this.params.length,
      this.typeParams.length,
      this.props.length,
      this.members.length,
      this.cases.length,
      this.patProps.length,
      this.patElems.length,
      this.enumMembers.length,
      this.importSpecs.length,
      this.exportSpecs.length,
      this.tupleElems.length,
      this.modifiers.length,
      this.names.length,
      this.paramModifiers.length,
      this.propModifiers.length,
      this.decorators.length,
      this.strayDecorators.length,
      this.templateParts.length,
    );
  }

  truncate(this: Pinned<Stacks>, lens: Pinned<StackLens>): void {
    if (this.ids.length > lens.ids) this.ids.truncate(lens.ids);
    if (this.varDecls.length > lens.varDecls) this.varDecls.truncate(lens.varDecls);
    if (this.params.length > lens.params) this.params.truncate(lens.params);
    if (this.typeParams.length > lens.typeParams) this.typeParams.truncate(lens.typeParams);
    if (this.props.length > lens.props) this.props.truncate(lens.props);
    if (this.members.length > lens.members) this.members.truncate(lens.members);
    if (this.cases.length > lens.cases) this.cases.truncate(lens.cases);
    if (this.patProps.length > lens.patProps) this.patProps.truncate(lens.patProps);
    if (this.patElems.length > lens.patElems) this.patElems.truncate(lens.patElems);
    if (this.enumMembers.length > lens.enumMembers) this.enumMembers.truncate(lens.enumMembers);
    if (this.importSpecs.length > lens.importSpecs) this.importSpecs.truncate(lens.importSpecs);
    if (this.exportSpecs.length > lens.exportSpecs) this.exportSpecs.truncate(lens.exportSpecs);
    if (this.tupleElems.length > lens.tupleElems) this.tupleElems.truncate(lens.tupleElems);
    if (this.modifiers.length > lens.modifiers) this.modifiers.truncate(lens.modifiers);
    if (this.names.length > lens.names) this.names.truncate(lens.names);
    if (this.paramModifiers.length > lens.paramModifiers) this.paramModifiers.truncate(lens.paramModifiers);
    if (this.propModifiers.length > lens.propModifiers) this.propModifiers.truncate(lens.propModifiers);
    if (this.decorators.length > lens.decorators) this.decorators.truncate(lens.decorators);
    if (this.strayDecorators.length > lens.strayDecorators) this.strayDecorators.truncate(lens.strayDecorators);
    if (this.templateParts.length > lens.templateParts) this.templateParts.truncate(lens.templateParts);
  }

  clear(this: Pinned<Stacks>): void {
    this.ids.length = 0;
    this.varDecls.length = 0;
    this.params.length = 0;
    this.typeParams.length = 0;
    this.props.length = 0;
    this.members.length = 0;
    this.cases.length = 0;
    this.patProps.length = 0;
    this.patElems.length = 0;
    this.enumMembers.length = 0;
    this.importSpecs.length = 0;
    this.exportSpecs.length = 0;
    this.tupleElems.length = 0;
    this.modifiers.length = 0;
    this.names.length = 0;
    this.paramModifiers.length = 0;
    this.propModifiers.length = 0;
    this.decorators.length = 0;
    this.strayDecorators.length = 0;
    this.templateParts.length = 0;
  }
}

/** The length of each stack. */
class StackLens implements Value {
  constructor(
    public ids: u32,
    readonly varDecls: u32,
    readonly params: u32,
    readonly typeParams: u32,
    readonly props: u32,
    readonly members: u32,
    readonly cases: u32,
    readonly patProps: u32,
    readonly patElems: u32,
    readonly enumMembers: u32,
    readonly importSpecs: u32,
    readonly exportSpecs: u32,
    readonly tupleElems: u32,
    readonly modifiers: u32,
    readonly names: u32,
    readonly paramModifiers: u32,
    readonly propModifiers: u32,
    readonly decorators: u32,
    readonly strayDecorators: u32,
    readonly templateParts: u32,
  ) {}
}

/** `parseObjectBindingPattern` */
function objectBindingPattern<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): PatId {
  if (isTooDeep(self)) return PAT_ID_NONE;
  const start = self.lx.start;
  next(self);
  const saved = enterContext(self, 0, disallowInIfClearedByBrackets(self));
  const base = self.s.patProps.length;
  const lists = enterList(self, ListKind.ObjectBindingElements);
  while (isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.ObjectBindingElements)) {
    const element = self.lx.fullStart;
    // `parseObjectBindingElement`
    const pos = self.lx.start;
    let property: PatProp;
    if (!eat(self, TokenT.DotDotDot)) {
      property = objectBindingElement(self, pos);
    } else if (recovers(self)) {
      property = restBindingElement(self, pos);
    } else {
      const keyPos = self.lx.start;
      property = new PatProp(
        { kind: PropKeyKind.None },
        NameKind.Identifier,
        /* value */ bindingIdentifier(self),
        /* default_ */ EXPR_ID_NONE,
        /* isRest */ true,
        pos,
        keyPos,
        /* end */ self.lx.fullStart,
      );
    }
    self.s.patProps.push(property);
    if (!eat(self, TokenT.Comma)) {
      if (continuesWithoutComma(self, ListKind.ObjectBindingElements, element)) continue;
      break;
    }
    if (property.isRest && self.lx.token === TokenT.CloseBrace) {
      flagEarlyError(self, 1013, [(self.lx.fullStart - 1) >>> 0, self.lx.fullStart], []);
    }
  }
  leaveList(self, lists);
  self.context = saved;
  expect(self, TokenT.CloseBrace);
  const start2 = self.f.patProps.length;
  const items: Lasting<PatProp[]> = base <= self.s.patProps.length ? subarray(self.s.patProps.room, base, self.s.patProps.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.patProps.length < self.f.patProps.capacity()) {
          self.f.patProps.push(only);
          if (self.s.patProps.length > 0) self.s.patProps.pop();
          break done2;
        }
      }
      self.f.patProps.add(items);
      self.s.patProps.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.patProps.length ? patPropAsNode(self.f.patProps.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.patProps.length ? patPropAsNode(file.patProps.room[index], index, file) : null,
      );
  }
  const properties = Span.new<PatPropId>(start2, len);
  const end = self.lx.fullStart;
  return addPat(self, { kind: PatKindTag.Object, value: properties }, start, end);
}

/** The length of each of the file's lists. */
class FileLens implements Value {
  constructor(
    public ids: u32,
    readonly numbers: u32,
    readonly exprs: u32,
    readonly stmts: u32,
    readonly types: u32,
    readonly pats: u32,
    readonly patProps: u32,
    readonly patElems: u32,
    readonly fns: u32,
    readonly params: u32,
    readonly typeParams: u32,
    readonly classes: u32,
    readonly interfaces: u32,
    readonly aliases: u32,
    readonly enums: u32,
    readonly enumMembers: u32,
    readonly modules: u32,
    readonly members: u32,
    readonly props: u32,
    readonly varDecls: u32,
    readonly calls: u32,
    readonly cases: u32,
    readonly jsx: u32,
    readonly imports: u32,
    readonly importSpecs: u32,
    readonly importEquals: u32,
    readonly exports: u32,
    readonly exportSpecs: u32,
    readonly tupleElems: u32,
    readonly mapped: u32,
    readonly modifiers: u32,
    readonly names: u32,
    readonly parens: u32,
    readonly nonNullEnds: u32,
    readonly farNames: u32,
    readonly taggedTemplates: u32,
    readonly jsxExpressions: u32,
    readonly bodyStarts: u32,
    readonly specifierUses: u32,
    readonly decorators: u32,
    readonly modifiersOfParams: u32,
    readonly modifiersOfStmts: u32,
    readonly modifiersOfProps: u32,
    readonly withBodies: u32,
    readonly detachedSemicolons: u32,
    readonly importAttributes: u32,
    readonly deferredImportCalls: u32,
    readonly importCallTypeArgs: u32,
    readonly keywordIdentifierPositions: u32,
    readonly comments: u32,
    readonly mentioned: u32,
    readonly diagnostics: u32,
    readonly afterSkipped: u32,
    readonly strayDecorators: u32,
    readonly specifierExpressions: u32,
    readonly exportsFromExpressions: u32,
    readonly exprFlags: u32,
    readonly templateParts: u32,
    readonly templatePartStarts: u32,
    readonly jsxAttributeTexts: u32,
    readonly exportStarAttributes: u32,
    readonly bigintNames: u32,
  ) {}
}

function fileLens(file: FileInGrowable): Pinned<FileLens> {
  return new FileLens(
    file.ids.length,
    file.numbers.length,
    file.exprs.length,
    file.stmts.length,
    file.types.length,
    file.pats.length,
    file.patProps.length,
    file.patElems.length,
    file.fns.length,
    file.params.length,
    file.typeParams.length,
    file.classes.length,
    file.interfaces.length,
    file.aliases.length,
    file.enums.length,
    file.enumMembers.length,
    file.modules.length,
    file.members.length,
    file.props.length,
    file.varDecls.length,
    file.calls.length,
    file.cases.length,
    file.jsx.length,
    file.imports.length,
    file.importSpecs.length,
    file.importEquals.length,
    file.exports.length,
    file.exportSpecs.length,
    file.tupleElems.length,
    file.mapped.length,
    file.modifiers.length,
    file.names.length,
    file.parens.length,
    file.nonNullEnds.length,
    file.farNames.length,
    file.taggedTemplates.length,
    file.jsxExpressions.length,
    file.bodyStarts.length,
    file.specifierUses.length,
    file.decorators.length,
    file.modifiersOfParams.length,
    file.modifiersOfStmts.length,
    file.modifiersOfProps.length,
    file.withBodies.length,
    file.detachedSemicolons.length,
    file.importAttributes.length,
    file.deferredImportCalls.length,
    file.importCallTypeArgs.length,
    file.keywordIdentifierPositions.length,
    file.comments.length,
    file.mentioned.length,
    file.diagnostics.length,
    file.afterSkipped.length,
    file.strayDecorators.length,
    file.specifierExpressions.length,
    file.exportsFromExpressions.length,
    file.exprFlags.length >>> 0,
    file.templateParts.length,
    file.templatePartStarts.length,
    file.jsxAttributeTexts.length,
    file.exportStarAttributes.length,
    file.bigintNames.length,
  );
}

function truncateFile(file: FileInGrowable, lens: Pinned<FileLens>): void {
  if (file.ids.length > lens.ids) file.ids.truncate(lens.ids);
  if (file.numbers.length > lens.numbers) file.numbers.truncate(lens.numbers);
  if (file.exprs.length > lens.exprs) file.exprs.truncate(lens.exprs);
  if (file.stmts.length > lens.stmts) file.stmts.truncate(lens.stmts);
  if (file.types.length > lens.types) file.types.truncate(lens.types);
  if (file.pats.length > lens.pats) file.pats.truncate(lens.pats);
  if (file.patProps.length > lens.patProps) file.patProps.truncate(lens.patProps);
  if (file.patElems.length > lens.patElems) file.patElems.truncate(lens.patElems);
  if (file.fns.length > lens.fns) file.fns.truncate(lens.fns);
  if (file.params.length > lens.params) file.params.truncate(lens.params);
  if (file.typeParams.length > lens.typeParams) file.typeParams.truncate(lens.typeParams);
  if (file.classes.length > lens.classes) file.classes.truncate(lens.classes);
  if (file.interfaces.length > lens.interfaces) file.interfaces.truncate(lens.interfaces);
  if (file.aliases.length > lens.aliases) file.aliases.truncate(lens.aliases);
  if (file.enums.length > lens.enums) file.enums.truncate(lens.enums);
  if (file.enumMembers.length > lens.enumMembers) file.enumMembers.truncate(lens.enumMembers);
  if (file.modules.length > lens.modules) file.modules.truncate(lens.modules);
  if (file.members.length > lens.members) file.members.truncate(lens.members);
  if (file.props.length > lens.props) file.props.truncate(lens.props);
  if (file.varDecls.length > lens.varDecls) file.varDecls.truncate(lens.varDecls);
  if (file.calls.length > lens.calls) file.calls.truncate(lens.calls);
  if (file.cases.length > lens.cases) file.cases.truncate(lens.cases);
  if (file.jsx.length > lens.jsx) file.jsx.truncate(lens.jsx);
  if (file.imports.length > lens.imports) file.imports.truncate(lens.imports);
  if (file.importSpecs.length > lens.importSpecs) file.importSpecs.truncate(lens.importSpecs);
  if (file.importEquals.length > lens.importEquals) file.importEquals.truncate(lens.importEquals);
  if (file.exports.length > lens.exports) file.exports.truncate(lens.exports);
  if (file.exportSpecs.length > lens.exportSpecs) file.exportSpecs.truncate(lens.exportSpecs);
  if (file.tupleElems.length > lens.tupleElems) file.tupleElems.truncate(lens.tupleElems);
  if (file.mapped.length > lens.mapped) file.mapped.truncate(lens.mapped);
  if (file.modifiers.length > lens.modifiers) file.modifiers.truncate(lens.modifiers);
  if (file.names.length > lens.names) file.names.truncate(lens.names);
  if (file.parens.length > lens.parens) file.parens.truncate(lens.parens);
  if (file.nonNullEnds.length > lens.nonNullEnds) file.nonNullEnds.truncate(lens.nonNullEnds);
  if (file.farNames.length > lens.farNames) file.farNames.truncate(lens.farNames);
  if (file.taggedTemplates.length > lens.taggedTemplates) file.taggedTemplates.truncate(lens.taggedTemplates);
  if (file.jsxExpressions.length > lens.jsxExpressions) file.jsxExpressions.truncate(lens.jsxExpressions);
  if (file.bodyStarts.length > lens.bodyStarts) file.bodyStarts.truncate(lens.bodyStarts);
  if (file.specifierUses.length > lens.specifierUses) file.specifierUses.truncate(lens.specifierUses);
  if (file.decorators.length > lens.decorators) file.decorators.truncate(lens.decorators);
  if (file.modifiersOfParams.length > lens.modifiersOfParams) file.modifiersOfParams.truncate(lens.modifiersOfParams);
  if (file.modifiersOfStmts.length > lens.modifiersOfStmts) file.modifiersOfStmts.truncate(lens.modifiersOfStmts);
  if (file.modifiersOfProps.length > lens.modifiersOfProps) file.modifiersOfProps.truncate(lens.modifiersOfProps);
  if (file.withBodies.length > lens.withBodies) file.withBodies.truncate(lens.withBodies);
  if (file.detachedSemicolons.length > lens.detachedSemicolons) file.detachedSemicolons.truncate(lens.detachedSemicolons);
  if (file.importAttributes.length > lens.importAttributes) file.importAttributes.truncate(lens.importAttributes);
  if (file.deferredImportCalls.length > lens.deferredImportCalls) file.deferredImportCalls.truncate(lens.deferredImportCalls);
  if (file.importCallTypeArgs.length > lens.importCallTypeArgs) file.importCallTypeArgs.truncate(lens.importCallTypeArgs);
  if (file.keywordIdentifierPositions.length > lens.keywordIdentifierPositions)
    file.keywordIdentifierPositions.truncate(lens.keywordIdentifierPositions);
  if (file.comments.length > lens.comments) file.comments.truncate(lens.comments);
  if (file.mentioned.length > lens.mentioned) file.mentioned.truncate(lens.mentioned);
  if (file.diagnostics.length > lens.diagnostics) file.diagnostics.truncate(lens.diagnostics);
  if (file.afterSkipped.length > lens.afterSkipped) file.afterSkipped.truncate(lens.afterSkipped);
  if (file.strayDecorators.length > lens.strayDecorators) file.strayDecorators.truncate(lens.strayDecorators);
  if (file.specifierExpressions.length > lens.specifierExpressions) file.specifierExpressions.truncate(lens.specifierExpressions);
  if (file.exportsFromExpressions.length > lens.exportsFromExpressions) file.exportsFromExpressions.truncate(lens.exportsFromExpressions);
  if (file.exprFlags.length > lens.exprFlags) file.exprFlags.truncate(lens.exprFlags);
  if (file.templateParts.length > lens.templateParts) file.templateParts.truncate(lens.templateParts);
  if (file.templatePartStarts.length > lens.templatePartStarts) file.templatePartStarts.truncate(lens.templatePartStarts);
  if (file.jsxAttributeTexts.length > lens.jsxAttributeTexts) file.jsxAttributeTexts.truncate(lens.jsxAttributeTexts);
  if (file.exportStarAttributes.length > lens.exportStarAttributes) file.exportStarAttributes.truncate(lens.exportStarAttributes);
  if (file.bigintNames.length > lens.bigintNames) file.bigintNames.truncate(lens.bigintNames);
}

/** `parseObjectBindingElement`, after its `...` if it has one. `pos`: the start of its first token. */
function objectBindingElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, pos: u32): PatProp {
  "use inline";
  const isIdentifier = isBindingIdentifier(self);
  const bigint_ = self.lx.token === TokenT.BigInt ? self.lx.text() : null;
  const nameEnd = self.lx.end;
  const propertyName = self.propertyName();
  let propKey = propertyName[0];
  let nameKind = propertyName[1];
  const keyPos = propertyName[2];
  if (propKey.kind === PropKeyKind.Private) self.f.rareSyntax = (self.f.rareSyntax | ODD_PRIVATE_NAME) >>> 0;
  // In a type, nothing needs to know whether the name was quoted.
  if (nameKind === NameKind.StringLiteral && hasContext(self, TYPE)) nameKind = NameKind.Identifier as NameKind;
  // `name.Text()` keeps the `n` suffix.
  if (bigint_ !== null) propKey = { kind: PropKeyKind.Name, value: atom(self, bigintTokenValue(bigint_).bytes()) } as PropKey;
  let value: PatId;
  if (isIdentifier && self.lx.token !== TokenT.Colon) {
    if (propKey.kind === PropKeyKind.Name) {
      const name = propKey.value;
      noteIdentifier(self, name, keyPos);
      value = addPat(self, { kind: PatKindTag.Ident, value: name }, keyPos, nameEnd);
    } else {
      value = PAT_ID_NONE;
    }
  } else {
    expect(self, TokenT.Colon);
    value = identifierOrPattern(self);
  }
  const default_ = optionalInitializer(self);
  return new PatProp(propKey, nameKind, value, default_, /* isRest */ false, pos, keyPos, /* end */ self.lx.fullStart);
}

/** The state a speculative parse rolls back to. */
export class Checkpoint implements Value {
  constructor(
    readonly mark: ParserLexerMark,
    public file: Pinned<FileLens>,
    readonly stacks: Pinned<StackLens>,
    readonly context: u32,
    readonly lists: u32,
    readonly classDepth: u32,
    readonly hasTopLevelAwait: boolean,
    readonly namesAwaitAtTopLevel: boolean,
    readonly hasAwaitIdentifier: boolean,
    readonly declared: ParserDeclaredMark,
    readonly jsdoc: Pinned<Lens>,
    readonly comments: CommentCheckpoint,
  ) {}
}

/**
 * `objectBindingElement` after `...`, where `checkGrammarBindingElement` reports a property
 * name or an initializer.
 */
function restBindingElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, pos: u32): PatProp {
  "use cold";
  const isIdentifier = isBindingIdentifier(self);
  let property = objectBindingElement(self, pos);
  property = property.withIsRest(true);
  // `...a`: the identifier is the binding, and there's no property name.
  const at = property.value;
  const value = at < self.f.pats.length ? self.f.pats.room[at] : null;
  if (isIdentifier && value !== null && value.pos === property.keyPos) property = property.withKey({ kind: PropKeyKind.None });
  return property;
}

/** `isAnExternalModuleIndicatorNode` */
export function isAnExternalModuleIndicator(f: FileInGrowable, id: StmtId): boolean {
  if (id >= f.stmts.length) return false;
  const statement = f.stmts.room[id];
  const kind = statement.kind;
  let flags: Flags;
  switch (kind.kind) {
    case StmtKindTag.Var:
      flags = fileInModifiersToFlags_Growable(f, fileInStmtModifiers_Growable(f, id));
      break;
    case StmtKindTag.Fn: {
      const x = kind.value;
      flags = f.fns.room[x].flags;
      break;
    }
    case StmtKindTag.Class: {
      const x = kind.value;
      flags = f.classes.room[x].flags;
      break;
    }
    case StmtKindTag.Interface: {
      const x = kind.value;
      flags = f.interfaces.room[x].flags;
      break;
    }
    case StmtKindTag.TypeAlias: {
      const x = kind.value;
      flags = f.aliases.room[x].flags;
      break;
    }
    case StmtKindTag.Enum: {
      const x = kind.value;
      flags = f.enums.room[x].flags;
      break;
    }
    case StmtKindTag.Module: {
      const x = kind.value;
      flags = f.modules.room[x].flags;
      break;
    }
    case StmtKindTag.ImportEquals: {
      const x = kind.value;
      if (f.importEquals.room[x].target.kind !== ImportEqualsTargetKind.Require) {
        // `import a = b.c` aliases an existing entity. It doesn't make the file a module.
        flags = f.importEquals.room[x].flags;
        break;
      }
      return true;
    }
    case StmtKindTag.Import:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
      return true;
    default:
      flags = 0;
  }
  return (flags & FLAGS_EXPORT) !== 0;
}

/** What a finished parser hands back. */
export const enum FirstParseStage {
  Off,
  /** This is the first parse. */
  Recorded,
  /** This parse follows the first one. */
  Reparsed,
}

/** What TypeScript's first parse of a file, outside the await context, found for `reparseTopLevelAwait`. */
export class FirstParse implements Value {
  constructor(
    public stage: FirstParseStage,
    /** `Pos` and `End` of the statements. */
    readonly statements: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `possibleAwaitSpans`, as indices of `statements`. */
    readonly spans: Inline<Pinned<Vec<[usize, usize]>>>,
    /** `savedParseDiagnostics` */
    readonly errors: Inline<Pinned<Records<Diagnostic>>>,
    /** For each of `errors`, the largest start of the ones up to it. */
    readonly largestStarts: Inline<Pinned<Vec<u32>>>,
    readonly notArrows: Inline<Pinned<Vec<u32>>>,
    /** The index of the next span, or of the one that's parsed. */
    public next: usize,
    /** The index of the next statement. While a span is parsed: of the one after the span. */
    public after: usize,
    /** The index of the first statement whose errors aren't copied yet. */
    public copied: usize,
    public isInSpan: boolean,
  ) {}

  become(this: Pinned<FirstParse>, other: FirstParse): void {
    this.stage = other.stage;
    this.statements.become(other.statements);
    this.spans.become(other.spans);
    this.errors.become(other.errors);
    this.largestStarts.become(other.largestStarts);
    this.notArrows.become(other.notArrows);
    this.next = other.next;
    this.after = other.after;
    this.copied = other.copied;
    this.isInSpan = other.isInSpan;
  }

  moved(): FirstParse {
    return new FirstParse(
      this.stage,
      this.statements.moved(),
      this.spans.moved(),
      this.errors.moved(),
      this.largestStarts.moved(),
      this.notArrows.moved(),
      this.next,
      this.after,
      this.copied,
      this.isInSpan,
    );
  }

  clone(this: Pinned<FirstParse>): FirstParse {
    return new FirstParse(
      this.stage,
      this.statements.clone(),
      this.spans.clone(),
      recordsOver(recordsMade<Diagnostic>(this.errors.length, i => pinned(this.errors.room[i].clone()))),
      this.largestStarts.clone(),
      this.notArrows.clone(),
      this.next,
      this.after,
      this.copied,
      this.isInSpan,
    );
  }

  static default(): FirstParse {
    "use inline";
    return new FirstParse(
      FirstParseStage.Off,
      /* statements */ new Vec<[u32, u32]>(),
      /* spans */ new Vec<[usize, usize]>(),
      /* errors */ new Records<Diagnostic>(),
      /* largestStarts */ new Vec<u32>(),
      /* notArrows */ new Vec<u32>(),
      /* next */ 0,
      /* after */ 0,
      /* copied */ 0,
      /* isInSpan */ false,
    );
  }

  isOff(this: Pinned<FirstParse>): boolean {
    return this.stage === FirstParseStage.Off;
  }

  /** The errors that were reported after the first one at `start` or behind it, with that one. */
  errorsFrom(this: Pinned<FirstParse>, start: u32 | null): Lasting<Diagnostic[]> {
    const first =
      start !== null ? partitionPoint(this.largestStarts.room, 0, this.largestStarts.length, (given): boolean => given < start) : null;
    const diagnostics: Lasting<Diagnostic[]> | null =
      first !== null ? (first <= this.errors.length ? subarray(this.errors.room, first, this.errors.length) : null) : null;
    return diagnostics !== null ? diagnostics : [];
  }
}

export function run(
  text: Bytes,
  options: Pinned<Options>,
  atoms: Intern | null,
  scratch: Pinned<Scratch>,
): Parsed | ThrownSemaParserRejected {
  if (text.length >= 0x40000000) return new ThrownSemaParserRejected(Rejected.new(Rejection.TooLarge));
  const part = options.part;
  if (atoms !== null) {
    scratch.names.useInterner(atoms, text.length);
  } else if (atoms === null && part === null) {
    scratch.names.beginOwn(text.length);
  } else {
    if (!(atoms === null && part !== null)) unreachable();
    // Size the table for the part, not for the whole text.
    const len = Math.max(part.until - part.from, 0);
    scratch.names.beginOwn(Math.min(len, 0x1000));
  }
  const jsdoc = pinned(State.new(options, atoms !== null, scratch.jsdocWanted));
  const atoms2 = atoms ?? new NoInternerAsIntern();
  const old = scratch.recycled;
  scratch.recycled = null as FileInGrowable | null;
  const file = old ?? fileInDefault();
  fileInClear(file);
  scratch.stacks.clear();
  scratch.declared.begin(text.length, declaredNames(options));
  const stops = scratch.stops.findAgain(text);
  const lx = pinned(Lexer.new(text, stops, atoms2, scratch.names));
  const optionsPart = options.part;
  if (optionsPart !== null) {
    lx.startAt(optionsPart.from);
    lx.setSrc(optionsPart.until <= text.length ? cut(text, 0, optionsPart.until) : text);
  }
  setUpLexer(lx, options);
  const x = pinned(file.comments.taken());
  lx.comments.become(x);
  const isFlow = options.dialect.flow && options.isJavascript && !options.isJson;
  const isGeneral = options.recovers || jsdoc.wanted !== 0 || isFlow;
  if (isGeneral) return parseWith(text, options, atoms2, scratch, lx, file, jsdoc, true, true);
  if (options.attachComments) return parseWith(text, options, atoms2, scratch, lx, file, jsdoc, true, false);
  return parseWith(text, options, atoms2, scratch, lx, file, jsdoc, false, false);
}

function parseWith<GENERAL extends Exact<boolean>, COMMENTS extends Exact<boolean>>(
  text: Bytes,
  options: Pinned<Options>,
  atoms: Intern,
  scratch: Pinned<Scratch>,
  lx: Pinned<Lexer>,
  file: FileInGrowable,
  jsdoc: Pinned<State>,
  comments: COMMENTS,
  general: GENERAL,
): Parsed | ThrownSemaParserRejected {
  "use noinline";
  const isCompiledJavascript = options.compiles && lx.isEcmascript;
  const parser = newParser(lx, file, scratch.stacks, scratch.declared, options, jsdoc, comments, general);
  if (comments) parser.comments.takeRoomOf(scratch.comments);
  if (!comments && !general) {
    parser.ahead.become(scratch.ahead);
    scratch.ahead.become(Ahead.default());
  }
  if (general) {
    parser.firstParse.become(scratch.firstParse.clone());
    parser.notArrows.become(scratch.firstParse.notArrows.clone());
  }
  parseSource(parser);
  if (scratch.firstParse.stage === FirstParseStage.Recorded) {
    parser.firstParse.notArrows.become(parser.notArrows);
    scratch.recordedFirstParse.become(parser.firstParse);
  }
  scratch.stacks.become(parser.s);
  scratch.declared.become(parser.declared);
  if (comments) scratch.comments.takeRoomOf(parser.comments);
  const { f, ahead, end, hasTopLevelAwait, hasPlainTopLevelAwait, namesAwaitAtTopLevel } = parser;
  const lexer = parser.lx;
  const { rejection, rejectedAt } = lexer;
  const commentDirectives = pinned(lexer.commentDirectives.moved());
  const leadingComments = pinned(lexer.leadingComments.moved());
  const ignoreComments = pinned(lexer.ignoreComments.moved());
  f.comments.become(lexer.comments.moved());
  scratch.htmlOpens.become(lexer.htmlOpens);
  scratch.hasOnlyAmbiguousAwaits = hasTopLevelAwait && !hasPlainTopLevelAwait;
  if (rejection !== null) {
    scratch.recycled = f;
    return new ThrownSemaParserRejected(new Rejected(rejection, rejectedAt[0], lexer.rejectedAfter));
  }
  if (!f.hasRoomForHandles()) {
    scratch.recycled = f;
    return new ThrownSemaParserRejected(Rejected.new(Rejection.TooLarge));
  }
  f.commentDirectives.become(commentDirectives);
  f.ignoreComments.become(ignoreComments);
  if (!options.ignoresPureComments) markPureCalls(f, text);
  const names = scratch.names;
  const intern = (it: Bytes): SemaAtom => names.atom(Text.notInSource(text, it), atoms);
  const errorKind = pragmaErrorKind(options, isCompiledJavascript);
  const errors = f.diagnostics.length;
  if (!processPragmasIntoFields(text, leadingComments.all(), errorKind, options.compiles, intern, f)) {
    scratch.recycled = f;
    return new ThrownSemaParserRejected(Rejected.new(Rejection.Reported));
  }
  if (f.diagnostics.length > errors) {
    if (options.dialect.equals(Dialect.default()))
      sharedSortByKey3(f.diagnostics.all(), (it: Pinned<Diagnostic>): [u32, u32] => [it.start, it.code], u32Cmp, u32Cmp);
    f.hasParseDiagnostics ||= errorKind === DiagnosticKind.Parse;
  }
  f.mentioned.add(scratch.names.getMentioned());
  return new Parsed(/* file */ f, hasTopLevelAwait, namesAwaitAtTopLevel, end, [ahead.tags, ahead.commentsRead]);
}

function declaredNames(options: Pinned<Options>): DeclaredNames {
  "use inline";
  return new DeclaredNames(options.dialect.oxcNames, options.dialect.oxc && options.isJavascript, options.isJavascript);
}

function setUpLexer(lx: Pinned<Lexer>, options: Pinned<Options>): void {
  setLanguage(lx, options);
  lx.recovers = options.recovers;
  lx.attachComments = options.attachComments;
  lx.isTypescript5 = options.dialect.typescript5;
  lx.isBabel = options.dialect.babel;
  lx.isOxc = options.dialect.oxc;
  lx.recordsHtmlOpens = options.dialect.oxc || (lx.isEcmascript && options.dialect.moduleOrScript);
  lx.acceptsLegacyOctal = options.acceptsLegacyOctal;
}

function setLanguage(lx: Pinned<Lexer>, options: Pinned<Options>): void {
  "use inline";
  lx.isJsx = options.isJsx;
  lx.isEcmascript = options.dialect.ecmascript && options.isJavascript && !options.isJson;
  lx.isScript = (lx.isEcmascript || options.dialect.oxc) && options.dialect.script;
  lx.decodesIllFormedText = options.compiles || options.readsAsBunRun;
}

/** An expression of a script, at the end of the text of a file that is parsed already. */
export class AppendedExpression implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly isStrict: boolean,
    /** `require` is a name of the global scope. */
    readonly isInGlobalScope: boolean,
  ) {}
}

/**
 * Parses `expressions`, which are in `text`, and adds the nodes of those that `accepts` takes to `file`. An expression
 * that isn't JavaScript adds none. Returns the first node of each and the expression.
 */
export function runAppended(
  text: Bytes,
  file: FileInGrowable,
  expressions: Lasting<AppendedExpression[]>,
  atoms: Intern,
  scratch: Pinned<Scratch>,
  accepts: (a: FileInGrowable, b: usize, c: ExprId) => boolean,
): [FileInGrowable, Pinned<Vec<[ExprId, ExprId] | null>>] {
  const options = pinned(
    new Options(
      /* isDeclarationFile */ false,
      /* isJsx */ true,
      /* isJavascript */ true,
      /* isJson */ false,
      /* awaitIsAName */ true,
      /* isModuleOrScript */ false,
      /* recovers */ false,
      /* readsJsdoc */ false,
      new Dialect(
        /* typescript5 */ false,
        /* ecmascript */ true,
        /* babel */ false,
        /* script */ true,
        /* flow */ false,
        /* oxc */ false,
        /* oxcNames */ false,
        /* moduleOrScript */ false,
      ),
      /* part */ null,
      /* attachComments */ false,
      /* compiles */ true,
      /* readsAsBunRun */ true,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ true,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
    ),
  );
  if (text.length >= 0x40000000) return [file, vecOf(filled(expressions.length, null))];
  scratch.names.useInterner(atoms, text.length);
  scratch.stops.forget();
  const stops = scratch.stops.findAgain(text);
  const found = pinned(roomy<[u32, u32] | null>(expressions.length));
  for (const expression of expressions) {
    const before = fileLens(file);
    const flags = file.rareSyntax;
    const fileFlags = file.syntaxErrors;
    const stacks = pinned(scratch.stacks.moved());
    scratch.stacks.become(Stacks.default());
    stacks.clear();
    const declared = pinned(scratch.declared.moved());
    scratch.declared.become(Declared.default());
    const names: DeclaredNames = new DeclaredNames(false, false, true);
    declared.begin(text.length, names);
    const lx = pinned(Lexer.new(text, stops, atoms, scratch.names));
    lx.startAt(expression.start);
    lx.setSrc(expression.end <= text.length ? cut(text, 0, expression.end) : text);
    setLanguage(lx, options);
    const jsdoc = pinned(State.new(options, true, 0));
    const parser = newParser(lx, file, stacks, declared, options, jsdoc, false, false);
    if (expression.isStrict) parser.context = (parser.context | STRICT) >>> 0;
    const parsed = appendedExpression(parser);
    scratch.stacks.become(parser.s.moved());
    scratch.declared.become(parser.declared.moved());
    file = parser.f;
    if (expression.isInGlobalScope) {
      let index: u32 = 0;
      file.specifierUses.retain(it => {
        index = (index + 1) >>> 0;
        return index <= before.specifierUses || it.kind !== SpecifierKind.RequireCall;
      });
    }
    const allowedSyntax = expression.isInGlobalScope ? RARE_SYNTAX_IN_APPENDED_TEXT | DECLARATION_AS_BODY : RARE_SYNTAX_IN_APPENDED_TEXT;
    const accepted =
      parsed !== null &&
      (file.rareSyntax & ~flags & ~allowedSyntax) === 0 &&
      file.syntaxErrors === fileFlags &&
      file.hasRoomForHandles() &&
      isPlainJavascriptSince(file, before) &&
      accepts(file, before.exprs, parsed)
        ? parsed
        : null;
    if (accepted === null) {
      truncateFile(file, before);
      file.rareSyntax = flags;
      file.syntaxErrors = fileFlags;
    }
    found.push(accepted !== null ? [before.exprs, accepted] : null);
  }
  scratch.stops.forget();
  return [file, found];
}

/** What an appended text may add to [`rare`](bun_sema::hir::rare): the checks for early errors read the whole file. */
const RARE_SYNTAX_IN_APPENDED_TEXT: u32 = DELETES_A_NAME | DIRECTIVE_IN_FUNCTION | NEW_TARGET | ODD_JUMP | ODD_TARGET;

/**
 * Whether the nodes that follow `before` are JavaScript without classes, modules and tagged templates, which are one
 * object for each time that the text is evaluated.
 */
function isPlainJavascriptSince(file: FileInGrowable, before: Pinned<FileLens>): boolean {
  const lens = fileLens(file);
  const grown: Lasting<[u32, u32][]> = [
    [lens.types, before.types],
    [lens.typeParams, before.typeParams],
    [lens.classes, before.classes],
    [lens.interfaces, before.interfaces],
    [lens.aliases, before.aliases],
    [lens.enums, before.enums],
    [lens.modules, before.modules],
    [lens.members, before.members],
    [lens.jsx, before.jsx],
    [lens.imports, before.imports],
    [lens.importEquals, before.importEquals],
    [lens.exports, before.exports],
    [lens.tupleElems, before.tupleElems],
    [lens.mapped, before.mapped],
    [lens.nonNullEnds, before.nonNullEnds],
    [lens.specifierUses, before.specifierUses],
    [lens.decorators, before.decorators],
    [lens.strayDecorators, before.strayDecorators],
    [lens.modifiersOfParams, before.modifiersOfParams],
    [lens.modifiersOfStmts, before.modifiersOfStmts],
    [lens.withBodies, before.withBodies],
    [lens.importAttributes, before.importAttributes],
    [lens.diagnostics, before.diagnostics],
    [lens.specifierExpressions, before.specifierExpressions],
    [lens.exportsFromExpressions, before.exportsFromExpressions],
  ];
  const ofTypescript = FLAGS_OPTIONAL | FLAGS_DEFINITE | FLAGS_PARAMETER_PROPERTY;
  let every = grown.every(x => x[0] === x[1]);
  if (every) {
    const from = before.exprs;
    let found: boolean = true;
    for (let i = from; i < file.exprs.length; i++) {
      const kind = file.exprs.room[i].kind;
      let holds: boolean;
      switch (kind.kind) {
        case ExprKindTag.Missing:
        case ExprKindTag.PrivateIdentifier:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Class:
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.AsConst:
        case ExprKindTag.NonNull:
        case ExprKindTag.Instantiation:
        case ExprKindTag.Jsx:
        case ExprKindTag.JsxText:
        case ExprKindTag.ImportCall:
        case ExprKindTag.ImportMeta:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (holds) {
        found = false;
        break;
      }
    }
    every = found;
  }
  let holds = every;
  if (holds) {
    const from = before.fns;
    holds = allFrom(from, file.fns.length, i => {
      const it = file.fns.room[i];
      return it.body.kind !== FnBodyKind.None && paramIdIsNone(it.thisParam);
    });
  }
  const holds2 = holds && allFrom(before.params, file.params.length, i => (file.params.room[i].flags & ofTypescript) === 0);
  const holds3 = holds2 && allFrom(before.varDecls, file.varDecls.length, i => (file.varDecls.room[i].flags & ofTypescript) === 0);
  return holds3 && allFrom(before.props, file.props.length, i => file.props.room[i].postfixToken === 0);
}

/** An expression that is the whole text. `null` if it has an error. */
function appendedExpression(self: Parser<false, false>): ExprId | null {
  next(self);
  const expression = self.expressionAllowingIn();
  while (eat(self, TokenT.Semicolon)) {}
  const isWhole =
    self.lx.token === TokenT.Eof &&
    !hasFailed(self) &&
    self.lx.flagged.length === 0 &&
    self.lx.errors.length === 0 &&
    self.lx.privateNames.length === 0 &&
    !self.lx.hasLegacyOctal &&
    !self.lx.hasEscapedKeyword &&
    !self.hasTopLevelAwait;
  sortSideTables(self);
  return isWhole ? expression : null;
}

function newParser<GENERAL extends Exact<boolean>, COMMENTS extends Exact<boolean>>(
  lx: Pinned<Lexer>,
  file: FileInGrowable,
  stacks: Pinned<Stacks>,
  declared: Pinned<Declared>,
  options: Pinned<Options>,
  jsdoc: Pinned<State>,
  comments: COMMENTS,
  general: GENERAL,
): Parser<GENERAL, COMMENTS> {
  "use inline";
  const isScript = options.isJavascript && !options.isJson;
  const isEcmascript = options.dialect.ecmascript && isScript;
  const isFlow = options.dialect.flow && isScript;
  let context: u32 = TOP_LEVEL | OUTSIDE_BODIES;
  if (options.isDeclarationFile) context = (context | AMBIENT) >>> 0;
  // oxc parses a declaration file like any other file.
  if (!options.awaitIsAName && (!options.isDeclarationFile || options.dialect.oxc)) context = (context | AWAIT) >>> 0;
  // An empty range, so it contains no token.
  return new Parser<GENERAL, COMMENTS>(
    context,
    options.recovers,
    isEcmascript,
    options.copy(),
    lx.moved(),
    /* comments */ CommentTracker.default(),
    file,
    stacks.moved(),
    jsdoc.moved(),
    /* declaredPrivateNames */ new Vec<u32>(),
    declared.moved(),
    Ahead.default(),
    /* notArrows */ new Vec<u32>(),
    /* functionTypeStarts */ new Vec<[u32, u32, boolean]>(),
    /* notTypeArguments */ new Vec<[u32, u32]>(),
    new DeclarationScan(/* from */ 1, /* to */ 0, /* context */ 0, /* answer */ false),
    /* failedAt */ [TokenT.Eof, 0],
    /* wasAbandonedAt */ null,
    /* errorsAt */ [0xffffffff, 0],
    /* moduleStatements */ [0, 0],
    /* end */ [0, 0],
    /* lastNullableType */ [TYPE_NODE_ID_NONE, 0],
    /* classDepth */ 0,
    /* lists */ 0,
    /* flowStatementStart */ 0xffffffff,
    /* clearedInTypes */ options.dialect.oxc ? 0 : YIELD | AWAIT,
    /* suspensions */ 0,
    /* oddParameters */ 0,
    /* reparsedAt */ 0xffffffff,
    /* jsxChildWithStaleToken */ 0xffffffff,
    /* parameterQuestionPos */ 0,
    /* privateNameBeforeIn */ 0xffffffff,
    /* speculations */ 0,
    jsdoc.wanted !== 0,
    isFlow,
    /* hasTypeArgumentsInExpressions */ isFlow || !options.isJavascript,
    options.dialect.oxc && !options.isJavascript,
    /* isInImplementsForOxc */ false,
    /* isInInterfaceExtendsForOxc */ false,
    /* hasOddMembers */ false,
    /* hasTopLevelAwait */ false,
    /* hasPlainTopLevelAwait */ false,
    /* namesAwaitAtTopLevel */ false,
    /* hasAwaitInStatement */ false,
    /* hasAwaitInName */ false,
    /* hasAwaitIdentifier */ false,
    /* isReparsePossible */ false,
    /* usedListOfFile */ false,
    /* isInReparse */ false,
    /* namesAreInAwaitContext */ false,
    /* recoveryHitAwait */ false,
    /* reparsesRestOfFile */ false,
    FirstParse.default(),
    /* hasReported */ false,
    comments,
    general,
  );
}

/** Parses the source. */
function parseSource<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  sourceFile(self);
  resolveTopLevelComments(self);
  reportScannerFlaggedErrors(self);
  if (self.lx.privateNames.length !== 0) self.f.rareSyntax = (self.f.rareSyntax | ODD_PRIVATE_NAME) >>> 0;
  if (self.hasTopLevelAwait) self.f.rareSyntax = (self.f.rareSyntax | TOP_LEVEL_AWAIT) >>> 0;
  if (self.lx.hasLegacyOctal) self.f.rareSyntax = (self.f.rareSyntax | LEGACY_OCTAL) >>> 0;
  noteOddExports(self);
}

export function firstParseIsOff<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return !self.general || self.firstParse.isOff();
}

/** `Options.recovers` */
export function recovers<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return self.general && self.recovers;
}

/** `Dialect.flow`, in a JavaScript file. Only the general parser reads Flow. */
export function isFlow<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return self.general && self.flow;
}

/** `Options.readsJsdoc`, in a file whose comments are read. */
export function readsJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return self.general && self.readsJsdoc;
}

/**
 * `Options.readsModuleStatementsAlone`, at the start of a statement. True if the statement is to be parsed. Otherwise
 * the text ends here. Where the rest cannot be left out, it is parsed from here on.
 */
function isAtModuleStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use noinline";
  const { src, token: x } = self.lx;
  if (x === TokenT.Import) return true;
  let rest: Bytes;
  if (x === TokenT.Export) {
    const rest2 = self.lx.end <= src.length ? cut(src, self.lx.end) : NOTHING;
    if (mayExportFromAFile(rest2)) return true;
    self.f.hasModuleSyntax = true;
    rest = rest2;
  } else {
    rest = self.lx.start <= src.length ? cut(src, self.lx.start) : NOTHING;
  }
  if (self.f.hasModuleSyntax && !mayReachBeyondTheModule(rest)) {
    self.f.rareSyntax = (self.f.rareSyntax | LEFT_OUT) >>> 0;
    self.lx.stop();
    return false;
  }
  self.options.readsModuleStatementsAlone = false;
  return true;
}

/** `parseSourceFileWorker` */
function sourceFile<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  self.f.sourceLen = self.lx.src.length >>> 0;
  self.end = [self.f.sourceLen, self.f.sourceLen];
  self.f.kind = self.options.isJson
    ? FileKind.Json
    : self.options.isDeclarationFile
      ? FileKind.Declaration
      : self.options.isJsx
        ? FileKind.Tsx
        : FileKind.Ts;
  self.f.isJs = self.options.isJavascript && !self.options.isJson;
  self.f.isFlow = isFlow(self);
  next(self);
  const base = self.s.ids.length;
  self.lists = 1;
  if (self.options.isJson) {
    const value = jsonText(self);
    self.f.hasModuleSyntax = true;
    self.s.ids.push(value);
  }
  const part2 = self.options.part;
  if (part2 !== null) {
    const part3 = part(self, part2.goal);
    self.s.ids.push(part3);
  }
  const reparsed = self.jsdoc.reparsed.length;
  let isInPrologue: boolean = !self.options.isJson && self.options.part === null;
  let hasModuleDeclaration: boolean = false;
  const parsedAhead = new Pulled<u32>(vecOf(new Vec<u32>().all()).all());
  while (parsedAhead.left() > 0 || (self.lx.token !== TokenT.Eof && isAtElement(self, ListKind.SourceElements))) {
    if (!self.general && !self.comments2 && self.options.readsModuleStatementsAlone && !isAtModuleStatement(self)) break;
    if (parsedAhead.left() === 0 && mayBeParsedAhead(self)) parsedAhead.become(new Pulled<u32>(vecOf(takeParsedAhead(self).all()).all()));
    const parsedAheadStatement = parsedAhead.has() ? parsedAhead.take() : null;
    const statement =
      parsedAheadStatement ?? (parsedAheadStatement === null && recovers(self) ? topLevelStatement(self) : parserStatement(self));
    if (isInPrologue) isInPrologue = takeDirective(self, statement);
    hasModuleDeclaration = hasModuleDeclaration || isModuleDeclaration(self, statement);
    takeStrayDecorators(self, 0);
    if (isAnExternalModuleIndicator(self.f, statement)) {
      self.f.hasModuleSyntax = true;
      self.moduleStatements = [self.moduleStatements[0], (self.moduleStatements[1] + 1) >>> 0];
    }
    if (readsJsdoc(self)) {
      statementJsdoc(self, statement);
      listReparsed(self, reparsed);
    }
    pushStatement(self, statement);
  }
  if (!self.firstParse.isOff()) endParseOfFile(self);
  if (readsJsdoc(self)) endOfFileJsdoc(self, reparsed);
  self.f.body = takeIds<GENERAL, COMMENTS, StmtId>(self, base);
  setFileStrictness(self, hasModuleDeclaration);
  // A statement that was parsed twice is counted twice, so the flag only means "maybe".
  if (self.moduleStatements[0] > self.moduleStatements[1]) self.f.rareSyntax = (self.f.rareSyntax | NESTED_MODULE_SYNTAX) >>> 0;
  if (self.options.isDeclarationFile && self.isTypescriptForOxc) {
    const body = self.f.body;
    statementsInAmbientContext(self.f, self.lx.src, body);
  }
  takeScannerErrors(self);
  if (readsJsdoc(self)) finishJsdoc(self);
  if (self.f.diagnostics.all().some(x => x.code === 1141)) dropSpecifierErrorsInMisplacedDeclarations(self);
  if (self.isEcmascript && !isFlow(self) && !hasFailed(self)) reportTypescriptOnlySyntax(self.f, self.lx.src);
  // typescript-estree, acorn and Babel throw the first error reported, which isn't always the first in the text.
  // The scanner reports a malformed token before the parser reports that it expected a different one.
  if (self.f.diagnostics.length > 1 && self.options.dialect.equals(Dialect.default()))
    sharedSortByKey3(self.f.diagnostics.all(), (it: Pinned<Diagnostic>): [u32, u32] => [it.start, it.code], u32Cmp, u32Cmp);
  if (self.firstParse.stage === FirstParseStage.Reparsed) dropErrorsOfBothParses(self);
  const hasParseDiagnostics = recovers(self) && self.f.diagnostics.all().some(x => x.kind === DiagnosticKind.Parse);
  self.f.hasParseDiagnostics = hasParseDiagnostics;
  sortSideTables(self);
}

function sortSideTables<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  if (
    !allFrom(1, self.f.bodyStarts.length, i => {
      return orderOf(self.f.bodyStarts.room[i - 1][0], self.f.bodyStarts.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.bodyStarts.all(), body => body[0], u32Cmp);
  }
  if (
    !allFrom(1, self.f.parens.length, i => {
      return orderOf(self.f.parens.room[i - 1][0], self.f.parens.room[i][0]) <= 0;
    })
  ) {
    sharedSortByKey(self.f.parens.all(), it => it[0], u32Cmp);
  }
  if (
    !allFrom(1, self.f.jsxExpressions.length, i => {
      return orderOf(self.f.jsxExpressions.room[i - 1][0], self.f.jsxExpressions.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.jsxExpressions.all(), it => it[0], u32Cmp);
  }
  if (
    !allFrom(1, self.f.modifiersOfProps.length, i => {
      return orderOf(self.f.modifiersOfProps.room[i - 1][0], self.f.modifiersOfProps.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.modifiersOfProps.all(), it => it[0], u32Cmp);
  }
  // A `with` clause nested in an import type's options is pushed before the outer one.
  if (
    !allFrom(1, self.f.importAttributes.length, i => {
      return orderOf(self.f.importAttributes.room[i - 1][0], self.f.importAttributes.room[i][0]) <= 0;
    })
  ) {
    sharedSortUnstableByKey(self.f.importAttributes.all(), it => it[0], u32Cmp);
  }
  sortRuntimeSideTables(self);
}

export function next<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  self.lx.next();
}

/** `nextTokenWithoutCheck`: advances past a word that's used as a name. */
export function nextAfterName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  takeAsName(self);
  const { start: pos, end } = self.lx;
  self.lx.next();
  finishName(self, pos, end);
}

/** Advances past a string literal that's a field of its node here but a `Literal` node in ESTree: `module "a" {}`. */
export function nextAfterString<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  const { start: pos, end } = self.lx;
  next(self);
  finishName(self, pos, end);
}

/** Marks the current token, a word, as used as a name. */
export function takeAsName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (self.general && self.lx.hasEscape) discardEscapedKeywordError(self);
}

/** Called at a token the grammar doesn't allow here. */
export function fail<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  // Recovery isn't implemented here yet. TypeScript continues even in a speculative parse, so give up on the
  // file.
  if (recovers(self)) {
    reject(self, Rejection.Unsupported);
    return;
  }
  if (!hasFailed(self)) self.failedAt = [self.lx.token, self.lx.start];
  self.lx.reject(Rejection.Syntax);
}

/** Gives up on the file, even during a speculative parse. */
export function reject<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, why: Rejection): void {
  "use cold";
  // `Syntax` only ends a speculation, so `why` replaces it.
  if (self.lx.rejection === Rejection.Syntax) self.lx.rejection = null as Rejection | null;
  self.lx.reject(why);
}

/**
 * Called where TypeScript reports an error and continues. A speculative parse continues too, and its errors are
 * dropped if it's rolled back.
 */
export function report<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (self.speculations === 0) {
    reject(self, Rejection.Reported);
    return;
  }
  self.hasReported = true;
}

/**
 * Returns `ctx::DISALLOW_IN` if brackets, braces, and function parameters and bodies clear it, otherwise 0.
 * TypeScript's parser doesn't clear it there.
 */
export function disallowInIfClearedByBrackets<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): u32 {
  "use inline";
  if (self.isEcmascript) return DISALLOW_IN;
  return 0;
}

/** Turns `Lexer.flagged` into diagnostics. */
function reportScannerFlaggedErrors<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const all = self.lx.flagged.taken().all();
  for (const [code, start, end] of all) {
    const raw = start <= end && end <= self.lx.src.length ? cut(self.lx.src, start, end) : NOTHING;
    let argument: Pinned<Buf>;
    switch (code) {
      case 1487: {
        // `\1`
        const from = 1 as usize;
        const bytes = from <= raw.length ? cut(raw, from) : NOTHING;
        const x = isUtf8(bytes) ? parseU64(latin1(bytes), 8) : null;
        const how = Formatter.with(1761607712, 2, null);
        argument = Buf.ofText(`\\x${how.number((x ?? 0n).toString(16), "0x")}`);
        break;
      }
      case 1488:
        // `\8`
        argument = Buf.of(raw);
        break;
      case 1121:
        // `010`, `-010`
        if (raw.length > 0 && raw[0] === ch("-")) {
          const from = 1 as usize;
          const bytes = from <= raw.length ? cut(raw, from) : NOTHING;
          const x = isUtf8(bytes) ? parseU64(latin1(bytes), 8) : null;
          argument = Buf.ofText(`-0o${(x ?? 0n).toString(8)}`);
        } else {
          const from = 0 as usize;
          const bytes = from <= raw.length ? cut(raw, from) : NOTHING;
          const x = isUtf8(bytes) ? parseU64(latin1(bytes), 8) : null;
          argument = Buf.ofText(`0o${(x ?? 0n).toString(8)}`);
        }
        break;
      default:
        argument = new Buf();
    }
    const arguments_ = subarray([argument.bytes()], 0, bitOf(argument.length !== 0));
    if (self.lx.compiles() || self.lx.acceptsLegacyOctal) flagEarlyError(self, code, [start, end], arguments_);
    else flag(self, DiagnosticKind.Grammar, code, [start, end], arguments_);
  }
}

/** Records an error that isn't a parse error. TypeScript builds the same tree with or without it. */
export function flag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: DiagnosticKind,
  code: u32,
  at: [u32, u32],
  args: Lasting<Bytes[]>,
): void {
  "use cold";
  self.f.diagnostics.push(Diagnostic.new(kind, at, code, args));
}

export function hasFailed<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return self.lx.rejection !== null;
}

/** `parseOptional` */
export function eat<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, token: TokenT): boolean {
  "use inline";
  if (self.lx.token === token) {
    self.lx.next();
    return true;
  }
  return false;
}

/** `parseExpected` */
export function expect<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, token: TokenT): boolean {
  "use inline";
  if (self.lx.token === token) {
    self.lx.next();
    return true;
  }
  expected(self, token);
  return false;
}

/** `parseExpectedMatchingBrackets`. `openAt` is the position of `open`, if it was present. */
export function expectMatching<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  given: [TokenT, TokenT],
  openAt: u32 | null,
): void {
  "use inline";
  const [open, close] = given;
  if (self.lx.token === close) {
    self.lx.next();
    return;
  }
  unmatched(self, [open, close], openAt);
}

/** `canParseSemicolon` */
export function canParseSemicolon<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  const token = self.lx.token;
  return token === TokenT.Semicolon || token === TokenT.CloseBrace || token === TokenT.Eof || self.lx.newlineBefore;
}

/** Consumes a `;` that terminates a statement or a class member, if the current token is one. */
export function eatSemicolon<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  if (self.lx.token !== TokenT.Semicolon) return false;
  if (self.comments2 && self.lx.fullStart !== self.lx.start) recordDetachedSemicolon(self);
  self.lx.next();
  return true;
}

function recordDetachedSemicolon<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (self.options.attachComments) self.f.detachedSemicolons.push([self.lx.start, self.lx.fullStart]);
}

/** `parseSemicolon` */
export function semicolon<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (!eatSemicolon(self) && !(self.lx.token === TokenT.CloseBrace || self.lx.token === TokenT.Eof || self.lx.newlineBefore)) {
    expected(self, TokenT.Semicolon);
  }
}

/** True if the list that `close` terminates continues. */
export function isInList<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, close: TokenT): boolean {
  "use inline";
  return self.lx.token !== close && self.lx.token !== TokenT.Eof;
}

/**
 * Every recursive path in the parser goes through a function that calls this before anything else on that path.
 * `test/internal/source-lints/sema-parser-recursion.test.ts` looks for paths that don't.
 */
export function isTooDeep<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  if (isSafeToRecurse(self.lx.stackCheck)) return false;
  reject(self, Rejection.TooDeep);
  return true;
}

export function hasContext<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, flag: u32): boolean {
  return (self.context & flag) !== 0;
}

/** Sets the bits `set` and clears the bits `clear`. Returns the context to restore. */
export function enterContext<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  set: u32,
  clear: u32,
): u32 {
  "use inline";
  const saved = self.context;
  self.context = ((saved & ~clear) | set) >>> 0;
  return saved;
}

/** `NodeFlagsAmbient`, as a declaration flag. */
export function ambient<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Flags {
  "use inline";
  if ((self.context & AMBIENT) !== 0) return FLAGS_AMBIENT;
  return 0;
}

/** `lookAhead` for a test that only reads tokens. */
export function lookAhead<GENERAL extends boolean, COMMENTS extends boolean, R>(
  self: Parser<GENERAL, COMMENTS>,
  test: (a: Parser<GENERAL, COMMENTS>) => R,
): R {
  const mark = self.lx.mark();
  const hadFailed = self.lx.rejection;
  const result = test(self);
  // Whatever the scanner rejects during lookahead, it rejects again when the parser gets there.
  self.lx.rejection = hadFailed;
  self.lx.reset(mark);
  return result;
}

/** `lookAhead` for a test that only reads tokens. */
export function lookAhead2<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  test: (a: Parser<GENERAL, COMMENTS>) => void,
): void {
  const mark = self.lx.mark();
  const hadFailed = self.lx.rejection;
  test(self);
  // Whatever the scanner rejects during lookahead, it rejects again when the parser gets there.
  self.lx.rejection = hadFailed;
  self.lx.reset(mark);
}

/** True if `text` immediately follows the current token. */
export function isFollowedBy<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, text: Bytes): boolean {
  "use inline";
  const rest = self.lx.end <= self.lx.src.length ? cut(self.lx.src, self.lx.end) : null;
  return rest !== null && startsWith(rest, text);
}

export function isFollowedByBytes<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  text: Bytes,
): boolean {
  "use inline";
  const rest = self.lx.end <= self.lx.src.length ? cut(self.lx.src, self.lx.end) : null;
  const bytes = rest !== null ? (rest.length >= 10 ? cut(rest, 0, 10) : null) : null;
  return bytes !== null && isSame(bytes, text);
}

export function isFollowedByBytes2<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  text: Bytes,
): boolean {
  "use inline";
  const rest = self.lx.end <= self.lx.src.length ? cut(self.lx.src, self.lx.end) : null;
  const bytes = rest !== null ? (rest.length >= 2 ? cut(rest, 0, 2) : null) : null;
  return bytes !== null && isSame(bytes, text);
}

export function isFollowedByBytes3<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  text: Bytes,
): boolean {
  "use inline";
  const rest = self.lx.end <= self.lx.src.length ? cut(self.lx.src, self.lx.end) : null;
  const bytes = rest !== null ? (rest.length >= 7 ? cut(rest, 0, 7) : null) : null;
  return bytes !== null && isSame(bytes, text);
}

export function isFollowedByBytes4<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  text: Bytes,
): boolean {
  "use inline";
  const rest = self.lx.end <= self.lx.src.length ? cut(self.lx.src, self.lx.end) : null;
  const bytes = rest !== null ? (rest.length >= 9 ? cut(rest, 0, 9) : null) : null;
  return bytes !== null && isSame(bytes, text);
}

/** Returns the next token's kind. */
export function peek<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TokenT {
  "use inline";
  return lookAhead<GENERAL, COMMENTS, TokenT>(self, p => {
    next(p);
    return p.lx.token;
  });
}

export function parserCheckpoint<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Checkpoint {
  // `rollback` would drop scanner errors taken after this point, and their tokens aren't scanned again.
  takeScannerErrors(self);
  // Call this first. After the others, it would keep all their results on the stack during the call.
  const jsdoc = jsdocLens(self);
  return new Checkpoint(
    self.lx.mark(),
    fileLens(self.f),
    /* stacks */ self.s.lens(),
    self.context,
    self.lists,
    self.classDepth,
    self.hasTopLevelAwait,
    self.namesAwaitAtTopLevel,
    self.hasAwaitIdentifier,
    self.declared.mark(),
    jsdoc,
    /* comments */ commentCheckpoint(self),
  );
}

export function rollback<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, to: Pinned<Checkpoint>): void {
  self.lx.reset(to.mark);
  truncateFile(self.f, to.file);
  self.s.truncate(to.stacks);
  self.context = to.context;
  self.lists = to.lists;
  self.classDepth = to.classDepth;
  self.hasTopLevelAwait = to.hasTopLevelAwait;
  self.namesAwaitAtTopLevel = to.namesAwaitAtTopLevel;
  if (!self.options.dialect.oxc) self.hasAwaitIdentifier = to.hasAwaitIdentifier;
  self.declared.rollback(to.declared);
  if (readsJsdoc(self)) rollbackJsdoc(self, to);
  rollbackComments(self, to);
}

/**
 * Discards the nodes built since `since`, which don't belong anywhere in the tree. The tokens stay consumed, and
 * diagnostics and other records about the text are kept.
 */
export function discardNodes<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  since: Pinned<Checkpoint>,
): void {
  "use cold";
  const now = fileLens(self.f);
  const lens = pinned(
    new FileLens(
      since.file.ids,
      since.file.numbers,
      since.file.exprs,
      since.file.stmts,
      since.file.types,
      since.file.pats,
      since.file.patProps,
      since.file.patElems,
      since.file.fns,
      since.file.params,
      since.file.typeParams,
      since.file.classes,
      since.file.interfaces,
      since.file.aliases,
      since.file.enums,
      since.file.enumMembers,
      since.file.modules,
      since.file.members,
      since.file.props,
      since.file.varDecls,
      since.file.calls,
      since.file.cases,
      since.file.jsx,
      since.file.imports,
      since.file.importSpecs,
      since.file.importEquals,
      since.file.exports,
      since.file.exportSpecs,
      since.file.tupleElems,
      since.file.mapped,
      since.file.modifiers,
      since.file.names,
      since.file.parens,
      since.file.nonNullEnds,
      since.file.farNames,
      since.file.taggedTemplates,
      since.file.jsxExpressions,
      since.file.bodyStarts,
      now.specifierUses,
      since.file.decorators,
      since.file.modifiersOfParams,
      since.file.modifiersOfStmts,
      since.file.modifiersOfProps,
      since.file.withBodies,
      since.file.detachedSemicolons,
      since.file.importAttributes,
      since.file.deferredImportCalls,
      since.file.importCallTypeArgs,
      now.keywordIdentifierPositions,
      since.file.comments,
      since.file.mentioned,
      now.diagnostics,
      now.afterSkipped,
      since.file.strayDecorators,
      since.file.specifierExpressions,
      since.file.exportsFromExpressions,
      since.file.exprFlags,
      since.file.templateParts,
      since.file.templatePartStarts,
      since.file.jsxAttributeTexts,
      since.file.exportStarAttributes,
      since.file.bigintNames,
    ),
  );
  truncateFile(self.f, lens);
  const strays = since.stacks.strayDecorators;
  self.s.strayDecorators.truncate(strays);
  if (readsJsdoc(self)) rollbackJsdoc(self, since);
}

/**
 * `tryParse`: keeps what `parse` built if it returns `Some` and hit no syntax error. Otherwise rolls back.
 * Kept out of line because the checkpoint is about 500 bytes, and a caller that recurses would hold one at every level.
 */
export function tryParse<GENERAL extends boolean, COMMENTS extends boolean, R>(
  self: Parser<GENERAL, COMMENTS>,
  parse: (a: Parser<GENERAL, COMMENTS>) => R | null,
): R | null {
  "use noinline";
  if (hasFailed(self)) return null;
  const checkpoint = pinned(parserCheckpoint(self));
  const hadReported = self.hasReported;
  self.speculations = (self.speculations + 1) >>> 0;
  const result = parse(self);
  self.speculations = (self.speculations - 1) >>> 0;
  const rejection = self.lx.rejection;
  if (rejection === null && result !== null) {
    // The parse is kept, so the errors it reported count.
    if (self.hasReported && self.speculations === 0) {
      self.hasReported = false;
      reject(self, Rejection.Reported);
    }
    return result;
  }
  if (rejection === null) {
    self.wasAbandonedAt = null as [TokenT, u32] | null;
  } else if (rejection !== null && rejection === Rejection.Syntax) {
    self.lx.rejection = null;
    self.wasAbandonedAt = self.failedAt;
  } else {
    // The parser gave up on the file.
    return null;
  }
  self.hasReported = hadReported;
  rollback(self, checkpoint);
  return null;
}

/** `lookAhead` for a test that parses. Everything it built is discarded. Kept out of line like `tryParse`. */
export function lookAheadParsing<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  test: (a: Parser<GENERAL, COMMENTS>) => boolean,
): boolean {
  "use noinline";
  if (hasFailed(self)) return false;
  const checkpoint = pinned(parserCheckpoint(self));
  const hadReported = self.hasReported;
  self.speculations = (self.speculations + 1) >>> 0;
  const result = test(self);
  self.speculations = (self.speculations - 1) >>> 0;
  self.hasReported = hadReported;
  const rejection = self.lx.rejection;
  let result2: boolean;
  if (rejection === null) {
    result2 = result;
  } else if (rejection !== null && rejection === Rejection.Syntax) {
    self.lx.rejection = null;
    result2 = false;
  } else {
    return false;
  }
  rollback(self, checkpoint);
  return result2;
}

/** Records the `Identifier` at `pos`, whose text is `atom`. */
export function noteIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  atom: SemaAtom,
  pos: u32,
): SemaAtom {
  "use inline";
  if (atomIsKeywordIdentifier(atom)) noteKeywordIdentifier(self, atom, pos);
  return atom;
}

/** `Parser.noteIdentifier` for a name referenced in a type. oxc's parser accepts any word there. */
export function noteNameInType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  atom: SemaAtom,
  pos: u32,
): void {
  "use inline";
  if (atomIsKeywordIdentifier(atom)) {
    self.f.keywordIdentifierPositions.push(pos);
    if (atom === KNOWN_await) self.noteAwaitAsAName();
  }
}

/**
 * oxc's parser reports `await` and `yield` used as names in a context where they're keywords. At the top level, a
 * file is in the await context from its first `import` or `export` on, or because of its file name, which isn't
 * known here.
 */
function noteKeywordIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  atom: SemaAtom,
  pos: u32,
): void {
  "use cold";
  self.f.keywordIdentifierPositions.push(pos);
  self.namesAwaitAtTopLevel ||= atom === KNOWN_await && hasContext(self, TOP_LEVEL);
  if (!self.options.dialect.oxc) return;
  // oxc treats `await` in a type as a name.
  const isKeywordHere =
    (atom === KNOWN_await && hasContext(self, AWAIT) && !hasContext(self, TYPE)) || (atom === KNOWN_yield && hasContext(self, YIELD));
  const isAtTopLevel = atom === KNOWN_await && hasContext(self, TOP_LEVEL);
  if (isKeywordHere) {
    const code = !isAtTopLevel ? 1359 : isAtTopLevel && self.f.hasModuleSyntax ? 1262 : 1214;
    flagEarlyError(self, code, [pos, (pos + 5) >>> 0], []);
  }
}

/**
 * `isIdentifier`. Where the grammar requires a name, oxc's parser accepts `await` and `yield` in every context and
 * reports them (see `noteKeywordIdentifier`). It tries an `await` or `yield` expression before it gets there.
 */
export function isIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return isIdentifierInContext(self) || (tCmp(self.lx.token, TokenT.With) > 0 && self.options.dialect.oxc);
}

/** `isIdentifier` */
export function isIdentifierInContext<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  const token = self.lx.token;
  if (token === TokenT.Identifier) return true;
  if (tCmp(token, TokenT.With) <= 0) return false;
  // "If we have a 'yield' keyword, and we're in the [yield] context, then 'yield' is
  // considered a keyword and is not an identifier."
  return !(
    ((token as TokenT) === TokenT.Yield && (self.context & YIELD) !== 0) ||
    ((token as TokenT) === TokenT.Await && (self.context & AWAIT) !== 0)
  );
}

/** `isBindingIdentifier` */
export function isBindingIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return self.lx.token === TokenT.Identifier || tCmp(self.lx.token, TokenT.With) > 0;
}

/** `parseIdentifier`. Returns the name and its position. */
export function identifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] {
  if (!isIdentifier(self)) return missingIdentifier(self, 0, 0);
  const { atom, start: pos } = self.lx;
  noteIdentifier(self, atom, pos);
  if (recovers(self) && self.lx.token === TokenT.Await) self.noteAwaitAsAName();
  nextAfterName(self);
  return [atom, pos];
}

/** `parseIdentifierName`: accepts any word. `tokenIsIdentifierOrKeyword` counts a private name as one. */
export function identifierName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] {
  if (!tIsIdentifierOrKeyword(self.lx.token)) return missingIdentifier(self, 0, 0);
  if (self.lx.token === TokenT.PrivateIdentifier && !recovers(self)) {
    fail(self);
    return [ATOM_NONE, self.lx.start];
  }
  if (!firstParseIsOff(self) && (self.lx.token as TokenT) === TokenT.Await) self.noteAwaitAsAName();
  const { atom, start: pos } = self.lx;
  nextAfterName(self);
  return [atom, pos];
}

export function atom<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, text: Bytes): SemaAtom {
  "use inline";
  const text2 = Text.notInSource(self.lx.src, text);
  return self.lx.names.atom(text2, self.lx.atoms);
}

/** Returns `String(n)` as an atom. */
export function numberName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, n: number): SemaAtom {
  const buffer = zeros(124);
  const text = FormatDouble.dtoa(buffer, n);
  return atom(self, text);
}

/** Pops the id stack's entries from `base` on and returns them as a list. */
export function takeIds<GENERAL extends boolean, COMMENTS extends boolean, I>(self: Parser<GENERAL, COMMENTS>, base: usize): IdList<I> {
  const start = self.f.ids.length;
  const items: Lasting<u32[]> = base <= self.s.ids.length ? subarray(self.s.ids.room, base, self.s.ids.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.ids.length < self.f.ids.capacity()) {
          self.f.ids.push(only);
          if (self.s.ids.length > 0) self.s.ids.pop();
          break done2;
        }
      }
      self.f.ids.add(items);
      self.s.ids.truncate(base);
    }
  }
  return IdList.new(start, len);
}

/**
 * Records the decorators among the modifiers from `base` on, then pops those modifiers. The decorators belong to a
 * `MissingDeclaration` or a `this` parameter, which `checkDecorators` doesn't visit. See `File.strayDecorators`.
 * `end` is the start of whatever follows the decorators.
 */
export function noteStrayDecorators<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
  end: u32,
): void {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return;
  }
  const end2 = self.s.modifiers.length;
  for (let index = base; index < end2; index++) {
    const modifier = index < self.s.modifiers.length ? self.s.modifiers.room[index] : null;
    if (modifier !== null && modifier.kind.kind === ModifierKindTag.Decorator) {
      const decorator = modifier.kind.value;
      const start = self.firstOperandPos(decorator);
      self.f.strayDecorators.push([start, end]);
      self.s.strayDecorators.push([start, decorator]);
    }
  }
  self.s.modifiers.truncate(base);
}

/**
 * Call after parsing a statement of a list and before pushing it on the id stack. Pushes the decorators that
 * `noteStrayDecorators` saved while parsing it, as statements that precede it. `base` is how many were saved
 * when the list began.
 */
export function takeStrayDecorators<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, base: usize): void {
  "use inline";
  if (self.general && self.s.strayDecorators.length > base) takeStrayDecoratorsSlow(self, base);
}

function takeStrayDecoratorsSlow<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, base: usize): void {
  "use cold";
  const end = self.s.strayDecorators.length;
  for (let index = base; index < end; index++) {
    if (index >= self.s.strayDecorators.length) break;
    const start = self.s.strayDecorators.room[index][0];
    const decorator = self.s.strayDecorators.room[index][1];
    self.s.ids.push(self.f.stmts.length);
    self.f.stmts.push(new Stmt({ kind: StmtKindTag.Expr, value: decorator }, start, TextRange.default()));
  }
  self.s.strayDecorators.truncate(base);
}
