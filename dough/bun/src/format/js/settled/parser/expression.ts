"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, isSame, isText } from "../../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../../rust/core.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { containsChar } from "../../../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../../../bun-core/util.ts";
import { operandNeedsParentheses } from "../emit/parentheses.ts";
import { Gap, type Lexer, T, isPlainNameAt, tEndsExpression, tIsAssignment, tIsIdentifier, tIsWord } from "../lexer.ts";
import { parserClass, parserDecorators, parserModifiers } from "./class.ts";
import {
  AMBIENT,
  AWAIT,
  BEFORE_COLON,
  type Buffers,
  FOR_INIT,
  LEXICAL,
  type Language,
  NEW_TARGET,
  NO_ARGUMENTS,
  NO_IN,
  RETURN,
  SUPER_CALL,
  SUPER_MEMBER,
  type Style,
  UNTIL_BRACKET,
  YIELD,
  parserAdd,
  parserAdd1,
  parserAdd2,
  parserAddLink,
  parserAddList,
  parserAdopt,
  parserBindingName,
  parserCommaList,
  parserEat,
  parserEatBetween,
  parserEatInfix,
  parserEatSeparator,
  parserEatSuffix,
  parserEnter,
  parserExpect,
  parserFlag,
  parserHas,
  parserHasEscape,
  parserInBrackets,
  parserKind,
  parserLeaf,
  parserLeafWithoutNext,
  parserLeave,
  parserListBase,
  parserLookAhead,
  parserNewlineBefore,
  parserNext,
  parserNode,
  parserOdd,
  parserOddIf,
  parserPass,
  parserPassInfix,
  parserPassKeyword,
  parserPassOpenBrace,
  parserPassPrefix,
  parserPeek,
  parserPush,
  parserRequireTypescript,
  parserRewind,
  parserSemicolon,
  parserSlice,
  parserSnapshot,
  parserString,
  parserTakeList,
  parserText,
  parserUnsureIf,
  parserWith,
  parserWord,
  require,
} from "./index.ts";
import { parserJsxExpression } from "./jsx.ts";
import { parserBlockWithoutLabels } from "./statement.ts";
import { parserCheckClassesInCall, parserMayBeClassFunction } from "./tailwind.ts";
import {
  parserOptionalTypeAnnotation,
  parserOptionalTypeParameters,
  parserReturnType,
  parserTypeArguments,
  parserTypeInExpression,
} from "./types.ts";
import {
  ACCESSIBILITY,
  ASYNC,
  CHAIN,
  COMPUTED,
  CONST,
  DECLARATION,
  K,
  NONE,
  ODD,
  OPTIONAL,
  OVERRIDE,
  PARENS,
  PREFIX,
  READONLY,
  REST,
  STAR,
  TARGET,
  TRAILING_COMMA,
  type Tree,
} from "../tree.ts";
import type { Tailwind } from "../../../tailwind.ts";

const PRECEDENCE_TABLE_2: Inline<Bytes, 155> = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 7, 7,
  7, 8, 8, 8, 8, 9, 9, 9, 10, 10, 11, 11, 11, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 8, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);

const COMPARE: u8 = 8;

function precedence(token: T): u8 {
  return PRECEDENCE_TABLE_2[token];
}

/** Whose parameters are being parsed. */
export const enum Owner {
  Function,
  /** Of a class */
  Method,
  Arrow,
  Constructor,
  Signature,
}

export function parserExpression(self: Pinned<Parser>): u32 | null {
  const start = self.lx.at.start;
  const token = self.lx.at.token;
  const first = parserAssignment(self);
  if (first === null) return null;
  if (self.lx.at.token !== T.Comma) return first;
  parserUnsureIf(self, token === T.OpenBrace || token === T.Function || token === T.Class || token === T.Async);
  const base = parserListBase(self);
  parserPush(self, first);
  while (parserEat(self, T.Comma)) {
    const next = parserAssignment(self);
    if (next === null) return null;
    parserPush(self, next);
  }
  return parserAddList(self, K.Seq, 0, start, base);
}

export function parserAssignment(self: Pinned<Parser>): u32 | null {
  const { start, token: x } = self.lx.at;
  let head: u32;
  switch (x) {
    case T.Ident:
      head = parserLeaf(self, K.Ident);
      break;
    case T.Str: {
      const string2 = parserString(self);
      if (string2 === null) return null;
      head = string2;
      break;
    }
    case T.Num:
      head = self.number();
      break;
    case T.Null:
      head = parserLeaf(self, K.Null);
      break;
    case T.True:
    case T.False:
      head = parserLeaf(self, K.Bool);
      break;
    case T.This:
      head = parserLeaf(self, K.This);
      break;
    case T.OpenBrace: {
      const object2 = self.object();
      if (object2 === null) return null;
      head = object2;
      break;
    }
    case T.OpenBracket: {
      const array = self.array();
      if (array === null) return null;
      head = array;
      break;
    }
    default:
      return self.otherAssignment(start);
  }
  if (tEndsExpression(self.lx.at.token)) return head;
  const membersAndCalls = self.membersAndCalls(start, head, true);
  if (membersAndCalls === null) return null;
  if (tEndsExpression(self.lx.at.token)) return membersAndCalls;
  if (parserEnter(self) === null) return null;
  const postfix = self.postfix(start, membersAndCalls);
  if (postfix === null) return null;
  const binaryRest = self.binaryRest(start, postfix, 0);
  if (binaryRest === null) return null;
  const assignmentRest = self.assignmentRest(start, binaryRest);
  if (assignmentRest === null) return null;
  parserLeave(self);
  return assignmentRest;
}

export class Parser implements Value {
  constructor(
    readonly lx: Inline<Pinned<Lexer>>,
    readonly tree: Inline<Pinned<Tree>>,
    readonly buffers: Inline<Pinned<Buffers>>,
    readonly language: Language,
    readonly style: Style,
    public ctx: u32,
    public depth: u32,
    public isUnsure: boolean,
    /** Number of `{ a = 1 }` that aren't known to be patterns. */
    public shorthandDefaults: u32,
    /** How many more bytes may be parsed twice. */
    public budget: u32,
    public classDepth: u32,
    /** The labels before this index are outside the current function. */
    public firstLabel: usize,
    /** The number of links in the long chains of the top-level statement */
    public links: u32,
    public mayBeTooHigh: boolean,
    readonly stack: StackCheck,
    readonly tailwind: Pinned<Tailwind> | null,
    public hasDefaultExport: boolean,
    /** A statement was skipped. See `Parser.skipStatement`. */
    public hasSkipped: boolean,
    public isAfterSkipped: boolean,
    public hasModuleSyntax: boolean,
    public hasSkippedExport: boolean,
    /** An `await` or `import.meta` is the first sign that the file is a module. */
    public isModuleWithoutModuleSyntax: boolean,
  ) {}

  expressionInBrackets(this: Pinned<Parser>): u32 | null {
    return parserInBrackets(this, parserExpression);
  }

  assignmentInBrackets(this: Pinned<Parser>): u32 | null {
    return parserInBrackets(this, parserAssignment);
  }

  otherAssignment(this: Pinned<Parser>, start: u32): u32 | null {
    if (parserEnter(this) === null) return null;
    const token = this.lx.at.token;
    let arrow: u32 | null;
    if (token === T.OpenParen || token === T.Lt || token === T.Async) {
      const arrow2 = this.tryArrow(start);
      if (arrow2 === undefined) return null;
      arrow = arrow2;
    } else if (token === T.Yield) {
      const yieldExpression = this.yieldExpression(start);
      if (yieldExpression === null) return null;
      arrow = yieldExpression;
    } else {
      arrow = null;
    }
    let e: u32;
    if (arrow !== null) {
      e = arrow;
    } else {
      const left = this.binary(0);
      if (left === null) return null;
      const assignmentRest = this.assignmentRest(start, left);
      if (assignmentRest === null) return null;
      e = assignmentRest;
    }
    parserLeave(this);
    return e;
  }

  assignmentRest(this: Pinned<Parser>, start: u32, left: u32): u32 | null {
    const token = this.lx.at.token;
    if (token === T.Question) return this.conditional(start, left);
    if (token === T.Arrow) return this.arrowAfterName(start, left, 0);
    if (tIsAssignment(token)) {
      if ((token as T) === T.Eq) {
        if (this.toTarget(left) === null) return null;
      } else if (require(this.isSimpleTarget(left)) === null) return null;
      parserPassInfix(this);
      const right = parserAssignment(this);
      if (right === null) return null;
      parserOddIf(this, parserNode(this, left).has(TARGET));
      const id = parserAdd(this, K.Assign, token, 0, start, [left, right, NONE, NONE]);
      parserOdd(this);
      return id;
    }
    return left;
  }

  conditional(this: Pinned<Parser>, start: u32, test: u32): u32 | null {
    parserPassInfix(this);
    const ctx = ((this.ctx & ~NO_IN) | BEFORE_COLON) >>> 0;
    const yes = parserWith<u32>(this, ctx, parserAssignment);
    if (yes === null) return null;
    if (require(parserEatInfix(this, T.Colon)) === null) return null;
    const no = parserAssignment(this);
    if (no === null) return null;
    const all: Lasting<u32[]> = [test, yes, no];
    parserOddIf(
      this,
      all.some(x => {
        const node = parserNode(this, x);
        const nodeKind = node.kind;
        return nodeKind === K.As || nodeKind === K.Satisfies || node.op === T.QuestionQuestion;
      }) ||
        parserKind(this, test) === K.Await ||
        parserKind(this, yes) === K.Cond,
    );
    return parserAdd(this, K.Cond, T.Unknown, 0, start, [test, yes, no, NONE]);
  }

  yieldExpression(this: Pinned<Parser>, start: u32): u32 | null {
    if (require(parserHas(this, YIELD)) === null) return null;
    parserNext(this);
    let flags: u32 = 0;
    let argument: u32 = NONE;
    if (!parserNewlineBefore(this)) {
      if (parserEat(this, T.Star)) flags = STAR;
      const token = this.lx.at.token;
      let ends: boolean;
      switch (token) {
        case T.CloseParen:
        case T.CloseBracket:
        case T.CloseBrace:
        case T.Comma:
        case T.Semicolon:
        case T.Colon:
        case T.Eof:
          ends = true;
          break;
        default:
          ends = false;
      }
      if (flags !== 0 || !ends) {
        const assignment2 = parserAssignment(this);
        if (assignment2 === null) return null;
        argument = assignment2;
      }
    }
    return parserAdd(this, K.Yield, T.Unknown, flags, start, [argument, NONE, NONE, NONE]);
  }

  isSimpleTarget(this: Pinned<Parser>, id: u32): boolean {
    for (;;) {
      const node = parserNode(this, id);
      const kind = node.kind;
      switch (kind) {
        case K.Ident: {
          const op = node.op;
          return !(op === T.Eval || op === T.Arguments);
        }
        case K.Dot:
        case K.Index:
          return !node.has(CHAIN);
        case K.NonNull:
          id = node.a;
          continue;
        case K.As:
        case K.Satisfies:
          if (node.has(PARENS)) {
            id = node.a;
            continue;
          }
          break;
      }
      return false;
    }
  }

  /** `id` turns out to be the left side of an assignment. */
  toTarget(this: Pinned<Parser>, id: u32): true | null {
    const node = parserNode(this, id);
    const nodeKind = node.kind;
    if (!(nodeKind === K.Array || nodeKind === K.Object)) return require(this.isSimpleTarget(id));
    if (require(!node.has(PARENS)) === null) return null;
    parserFlag(this, id, (TARGET | ODD) >>> 0);
    const end = node.len;
    for (let i = 0; i < end; i++) {
      const all = this.tree.listOf(node);
      if (i >= all.length) return null;
      const id = all[i];
      const child = parserNode(this, id);
      switch (child.kind) {
        case K.Hole:
          break;
        case K.Spread: {
          const isLast = i + 1 === node.len && !node.has(TRAILING_COMMA);
          const kind2 = parserKind(this, child.a);
          const isNested = kind2 === K.Array || kind2 === K.Object;
          if (require(isLast && !(isNested && node.kind === K.Object)) === null) return null;
          parserFlag(this, id, (TARGET | ODD) >>> 0);
          if (this.toTarget(child.a) === null) return null;
          break;
        }
        case K.Prop:
          parserFlag(this, id, (TARGET | ODD) >>> 0);
          switch (child.op) {
            case T.Colon:
              if (this.toTargetWithDefault(child.b) === null) return null;
              break;
            case T.Ident:
              if (child.b !== NONE) {
                this.shorthandDefaults = (this.shorthandDefaults - 1) >>> 0;
                break;
              }
              if (require(this.isSimpleTarget(child.a)) === null) return null;
              break;
            default:
              return null;
          }
          break;
        default:
          if (this.toTargetWithDefault(id) === null) return null;
      }
    }
    return true;
  }

  toTargetWithDefault(this: Pinned<Parser>, id: u32): true | null {
    const node = parserNode(this, id);
    if (node.kind === K.Assign) {
      parserFlag(this, id, (TARGET | ODD) >>> 0);
      return require(node.op === T.Eq && !node.has(PARENS));
    }
    return this.toTarget(id);
  }

  binary(this: Pinned<Parser>, min: u8): u32 | null {
    const { start, token: x } = this.lx.at;
    let left: u32;
    if (x === T.PrivateName) {
      const name = this.privateNameUse();
      if (name === null) return null;
      if (require(this.lx.at.token === T.In && min < COMPARE && !parserHas(this, NO_IN)) === null) return null;
      left = name;
    } else {
      const unary = this.unary();
      if (unary === null) return null;
      left = unary;
    }
    return this.binaryRest(start, left, min);
  }

  binaryRest(this: Pinned<Parser>, start: u32, left: u32, min: u8): u32 | null {
    let count: u32 = 0;
    for (;;) {
      if (this.lx.at.token === T.Gt) this.lx.rescanGreaterThan();
      const op = this.lx.at.token;
      const level = precedence(op);
      if (level <= min && (level === 0 || op !== T.StarStar)) return left;
      const ref = new Ref<u32>(count);
      const result = parserAddLink(this, ref);
      count = ref.value;
      if (result === null) return null;
      switch (op) {
        case T.As:
        case T.Satisfies: {
          if (parserNewlineBefore(this)) return left;
          if (parserRequireTypescript(this) === null) return null;
          parserPassInfix(this);
          const leftKind = parserKind(this, left);
          parserOddIf(this, leftKind === K.Binary || leftKind === K.Await);
          const token = this.lx.at.token;
          let kind: K;
          let ty: u32;
          if (op === T.As && token === T.Const) {
            kind = K.As;
            ty = parserLeaf(this, K.TypeKeyword);
          } else if (op === T.As) {
            const typeInExpression2 = parserTypeInExpression(this);
            if (typeInExpression2 === null) return null;
            kind = K.As;
            ty = typeInExpression2;
          } else {
            const typeInExpression2 = parserTypeInExpression(this);
            if (typeInExpression2 === null) return null;
            kind = K.Satisfies;
            ty = typeInExpression2;
          }
          left = parserAdd2(this, kind, start, left, ty);
          continue;
        }
        case T.In:
          if (parserHas(this, NO_IN)) return left;
          parserUnsureIf(this, parserHas(this, FOR_INIT));
          break;
        case T.StarStar: {
          const base = parserNode(this, left);
          const baseKind = base.kind;
          const isUnary = baseKind === K.Unary || baseKind === K.Await;
          if (require(!isUnary || base.has(PARENS)) === null) return null;
          break;
        }
      }
      parserPassInfix(this);
      if (parserEnter(this) === null) return null;
      const right = this.binary(level);
      if (right === null) return null;
      parserLeave(this);
      const node = parserNode(this, left);
      const nodeKind = node.kind;
      let holds: boolean;
      switch (nodeKind) {
        case K.Binary:
        case K.Logical:
          holds = operandNeedsParentheses(op, node.op, false);
          break;
        case K.As:
        case K.Satisfies:
        case K.Await:
          holds = true;
          break;
        case K.Unary:
          holds = op === T.In || op === T.Instanceof;
          break;
        default:
          holds = false;
      }
      let holds2 = holds;
      if (!holds2) {
        const rightNode = parserNode(this, right);
        switch (rightNode.kind) {
          case K.Binary:
          case K.Logical:
            holds2 = operandNeedsParentheses(op, rightNode.op, true);
            break;
          case K.As:
          case K.Satisfies:
          case K.Await:
            holds2 = true;
            break;
          case K.Unary:
            holds2 = false;
            break;
          default:
            holds2 = false;
        }
      }
      parserOddIf(this, holds2 || op === T.StarStar);
      const kind = level <= 3 ? K.Logical : K.Binary;
      if (op === T.QuestionQuestion) {
        const leftNode = parserNode(this, left);
        const condition =
          !(leftNode.kind === K.Logical && leftNode.op !== op && !leftNode.has(PARENS)) &&
          holdsFor(parserNode(this, right), node2 => !(node2.kind === K.Logical && node2.op !== op && !node2.has(PARENS)));
        if (require(condition) === null) return null;
      }
      left = parserAdd(this, kind, op, 0, start, [left, right, NONE, NONE]);
    }
  }

  unary(this: Pinned<Parser>): u32 | null {
    const { start, token: op } = this.lx.at;
    switch (op) {
      case T.Bang:
      case T.Tilde:
      case T.Plus:
      case T.Minus:
      case T.Typeof:
      case T.Void:
      case T.Delete: {
        const operand = this.operand();
        if (operand === null) return null;
        parserOddIf(this, parserKind(this, operand) === K.Await);
        if ((op as T) === T.Delete) {
          const node = parserNode(this, operand);
          const isMember = node.kind === K.Index || ((node.kind as K) === K.Dot && parserKind(this, node.b) !== K.PrivateName);
          parserUnsureIf(this, !isMember);
        }
        return parserAdd(this, K.Unary, op, 0, start, [operand, NONE, NONE, NONE]);
      }
      case T.PlusPlus:
      case T.MinusMinus: {
        const operand = this.operand();
        if (operand === null) return null;
        if (require(this.isSimpleTarget(operand)) === null) return null;
        return parserAdd(this, K.Update, op, PREFIX, start, [operand, NONE, NONE, NONE]);
      }
      case T.Await: {
        if (require(parserHas(this, AWAIT)) === null) return null;
        if (!parserHas(this, RETURN)) {
          this.isModuleWithoutModuleSyntax ||= !this.hasModuleSyntax;
          const [next, isOnNextLine]: [T, boolean] = parserPeek(this);
          const isClear = tIsIdentifier(next) || next === T.New || next === T.Import || next === T.This;
          const isOperator = next === T.As || next === T.Satisfies || next === T.Of || next === T.Using;
          if (require(isClear && !isOperator && !isOnNextLine) === null) return null;
        }
        const operand = this.operand();
        if (operand === null) return null;
        return parserAdd1(this, K.Await, start, operand);
      }
      default: {
        const operand = this.leftHandSide();
        if (operand === null) return null;
        return this.postfix(start, operand);
      }
    }
  }

  postfix(this: Pinned<Parser>, start: u32, operand: u32): u32 | null {
    const op = this.lx.at.token;
    if (!(op === T.PlusPlus || op === T.MinusMinus) || parserNewlineBefore(this)) return operand;
    if (require(this.isSimpleTarget(operand)) === null) return null;
    parserPass(this, Gap.None, Gap.Open);
    return parserAdd(this, K.Update, op, 0, start, [operand, NONE, NONE, NONE]);
  }

  operand(this: Pinned<Parser>): u32 | null {
    if (tIsWord(this.lx.at.token)) parserPassKeyword(this);
    else parserPassPrefix(this);
    if (parserEnter(this) === null) return null;
    const operand2 = this.unary();
    if (operand2 === null) return null;
    parserLeave(this);
    return operand2;
  }

  leftHandSide(this: Pinned<Parser>): u32 | null {
    "use inline";
    const start = this.lx.at.start;
    const head = this.primary();
    if (head === null) return null;
    return this.membersAndCalls(start, head, true);
  }

  membersAndCalls(this: Pinned<Parser>, start: u32, e: u32, allowsCalls: boolean): u32 | null {
    let chain: u32 = 0;
    let count: u32 = 0;
    let calls: u32 = 0;
    for (;;) {
      const token = this.lx.at.token;
      let x: u32;
      matched: {
        switch (token) {
          case T.Dot: {
            parserPass(this, Gap.None, Gap.None);
            const name = this.memberName(chain);
            if (name === null) return null;
            x = parserAdd(this, K.Dot, T.Unknown, chain, start, [e, name, NONE, NONE]);
            break matched;
          }
          case T.OpenParen:
            if (allowsCalls) {
              const ref = new Ref<u32>(calls);
              const result = this.withCall(start, e, NONE, chain, ref);
              calls = ref.value;
              if (result === null) return null;
              x = result;
              break matched;
            }
            return e;
          case T.OpenBracket: {
            const index = this.index(start, e, chain);
            if (index === null) return null;
            x = index;
            break matched;
          }
          case T.Bang:
            if (!parserNewlineBefore(this)) {
              if (parserRequireTypescript(this) === null) return null;
              parserUnsureIf(this, parserKind(this, e) === K.NonNull);
              parserPass(this, Gap.None, Gap.Open);
              x = parserAdd1(this, K.NonNull, start, e);
              break matched;
            }
            return e;
          case T.QuestionDot: {
            if (require(allowsCalls) === null) return null;
            parserPass(this, Gap.None, Gap.None);
            chain = CHAIN;
            const flags = CHAIN | OPTIONAL;
            const token = this.lx.at.token;
            if (token === T.OpenParen) {
              const ref = new Ref<u32>(calls);
              const result = this.withCall(start, e, NONE, flags, ref);
              calls = ref.value;
              if (result === null) return null;
              x = result;
            } else if (token === T.OpenBracket) {
              const index = this.index(start, e, flags);
              if (index === null) return null;
              x = index;
            } else {
              const name = this.memberName(chain);
              if (name === null) return null;
              x = parserAdd(this, K.Dot, T.Unknown, flags, start, [e, name, NONE, NONE]);
            }
            break matched;
          }
          case T.Template:
          case T.TemplateHead: {
            if (require(chain === 0) === null) return null;
            if (require(!parserMayBeClassFunction(this, e)) === null) return null;
            const template = this.template(true);
            if (template === null) return null;
            x = parserAdd(this, K.Tagged, T.Unknown, 0, start, [e, NONE, template, NONE]);
            break matched;
          }
          case T.Lt: {
            if (this.lx.at.start > this.lx.at.prevEnd) break;
            if (!allowsCalls) return e;
            const typeArgs = this.typeArgumentsInExpression();
            if (typeArgs === null) return null;
            const token = this.lx.at.token;
            if (token === T.OpenParen) {
              const ref = new Ref<u32>(calls);
              const result = this.withCall(start, e, typeArgs, chain, ref);
              calls = ref.value;
              if (result === null) return null;
              x = result;
            } else if ((token === T.Template || token === T.TemplateHead) && chain === 0) {
              if (require(!parserMayBeClassFunction(this, e)) === null) return null;
              const template = this.template(true);
              if (template === null) return null;
              x = parserAdd(this, K.Tagged, T.Unknown, 0, start, [e, typeArgs, template, NONE]);
            } else {
              return null;
            }
            break matched;
          }
          case T.Shl:
            if (this.lx.at.start > this.lx.at.prevEnd) break;
            return null;
          default:
            return e;
        }
        if (require(!this.mayBeTypeArguments()) === null) return null;
        return e;
      }
      e = x;
      const ref = new Ref<u32>(count);
      const result = parserAddLink(this, ref);
      count = ref.value;
      if (result === null) return null;
    }
  }

  /** `calls` is the number of calls that `callee` starts with. */
  withCall(this: Pinned<Parser>, start: u32, callee: u32, typeArgs: u32, flags: u32, calls: Ref<u32>): u32 | null {
    const args = this.getArguments();
    if (args === null) return null;
    calls.value = (calls.value + 1) >>> 0;
    const node = parserNode(this, callee);
    switch (node.kind) {
      case K.Ident: {
        const op = node.op;
        if (op === T.Require || op === T.Async) {
          parserOdd(this);
          break;
        }
        const bytes = parserSlice(this, [node.start, node.end]);
        if (isText(bytes, "define") || isText(bytes, "inject") || isText(bytes, "fakeAsync") || isText(bytes, "waitForAsync")) {
          parserOdd(this);
        } else if (isText(bytes, "graphql")) {
          this.mayHaveGraphql(args);
        }
        break;
      }
      case K.Call:
        parserFlag(this, callee, ODD);
        parserFlag(this, node.c, ODD);
        parserOdd(this);
        break;
      default:
        parserOddIf(this, calls.value > 2);
    }
    const id = parserAdd(this, K.Call, T.Unknown, flags, start, [callee, typeArgs, args, NONE]);
    if (this.tailwind !== null && parserCheckClassesInCall(this, id) === null) return null;
    return id;
  }

  mayHaveGraphql(this: Pinned<Parser>, args: u32): void {
    "use cold";
    const end = parserNode(this, args).len;
    for (let i = 0; i < end; i++) {
      const all = this.tree.list(args);
      parserFlag(this, i < all.length ? all[i] : NONE, ODD);
    }
    parserFlag(this, args, ODD);
    parserOdd(this);
  }

  typeArgumentsInExpression(this: Pinned<Parser>): u32 | null {
    const typeArgs = parserTypeArguments(this);
    if (typeArgs === null) return null;
    // `>=` and `>>` don't end the list.
    const at = this.lx.at.prevEnd;
    const next = at < this.lx.src.length ? this.lx.src[at] : null;
    if (require(!(next !== null && (next === 61 || next === 62))) === null) return null;
    return typeArgs;
  }

  /** At a `<` or `<<` after a space. False if it's certain to be an operator. */
  mayBeTypeArguments(this: Pinned<Parser>): boolean {
    const lessThan = this.lx.at.start;
    const endsEarly =
      this.lx.at.token === T.Lt &&
      parserLookAhead(this, (p): boolean => {
        for (let i = 0; i < 8; i++) {
          const answer = p.endsTypeArgumentsEarly();
          if (answer !== null) return answer;
        }
        return false;
      });
    return !endsEarly && mayHaveEndOfTypeArguments(this.lx.src, lessThan);
  }

  /** At the `<` or a `,`. `null` if a type and another comma follow. */
  endsTypeArgumentsEarly(this: Pinned<Parser>): boolean | null {
    const isFirst = this.lx.at.token === T.Lt;
    parserNext(this);
    const token2 = this.lx.at.token;
    switch (token2) {
      case T.CloseParen:
      case T.CloseBracket:
      case T.CloseBrace:
        return !isFirst;
      case T.Num:
      case T.Str:
      case T.This:
        parserNext(this);
        break;
      case T.Minus:
        if (parserPeek(this)[0] === T.Num) {
          parserNext(this);
          parserNext(this);
          break;
        }
        return false;
      case T.Ident:
        parserNext(this);
        while (parserEat(this, T.Dot)) {
          if (!tIsWord(this.lx.at.token)) return false;
          parserNext(this);
        }
        break;
      default:
        return false;
    }
    const token = this.lx.at.token;
    if (token === T.Comma) return null;
    if (token === T.Question) {
      parserNext(this);
      let identifier = tIsIdentifier(this.lx.at.token);
      if (!identifier) {
        switch (this.lx.at.token) {
          case T.Str:
          case T.Num:
          case T.OpenBrace:
          case T.OpenBracket:
          case T.OpenParen:
          case T.Lt:
          case T.This:
          case T.Null:
          case T.True:
          case T.False:
          case T.Minus:
          case T.New:
          case T.Await:
          case T.Template:
          case T.TemplateHead:
            identifier = true;
            break;
          default:
            identifier = false;
        }
      }
      return identifier;
    }
    switch (token as T) {
      case T.AmpAmp:
      case T.BarBar:
      case T.CloseParen:
      case T.CloseBracket:
      case T.CloseBrace:
      case T.Semicolon:
      case T.Colon:
      case T.Eq:
      case T.OpenParen:
      case T.Dot:
      case T.QuestionDot:
      case T.Plus:
      case T.Minus:
      case T.Star:
      case T.Slash:
      case T.Percent:
        return true;
      default:
        return false;
    }
  }

  memberName(this: Pinned<Parser>, chain: u32): u32 | null {
    "use inline";
    // The parser takes a word on the next line for the start of a statement if another word follows it.
    if (this.lx.at.token === T.PrivateName && chain === 0) return this.privateNameUse();
    if (parserNewlineBefore(this)) return null;
    return parserWord(this);
  }

  privateNameUse(this: Pinned<Parser>): u32 | null {
    if (require(this.classDepth > 0) === null) return null;
    const { start: name, end: name2 } = this.lx.at;
    this.buffers.privateUses.push([name, name2]);
    return parserLeaf(this, K.PrivateName);
  }

  index(this: Pinned<Parser>, start: u32, object: u32, flags: u32): u32 | null {
    parserPass(this, Gap.None, Gap.None);
    const index2 = this.expressionInBrackets();
    if (index2 === null) return null;
    if (require(parserEatSuffix(this, T.CloseBracket)) === null) return null;
    return parserAdd(this, K.Index, T.Unknown, flags, start, [object, index2, NONE, NONE]);
  }

  getArguments(this: Pinned<Parser>): u32 | null {
    const base = parserListBase(this);
    const start = this.lx.at.start;
    parserPass(this, Gap.None, Gap.None);
    if (parserEatSuffix(this, T.CloseParen)) return parserAdd1(this, K.Args, start, NONE);
    const flags = parserInBrackets(this, p => parserCommaList(p, T.CloseParen, parserElement));
    if (flags === null) return null;
    if (base > this.buffers.stack.length) return null;
    parserOddIf(this, this.tree.isFunctionComposition(subarray(this.buffers.stack.room, base, this.buffers.stack.length)));
    return parserAddList(this, K.Args, flags, start, base);
  }

  spreadArgument(this: Pinned<Parser>): u32 | null {
    const argument = parserAssignment(this);
    if (argument === null) return null;
    const argumentKind = parserKind(this, argument);
    let condition: boolean;
    switch (argumentKind) {
      case K.Binary:
      case K.Logical:
      case K.As:
      case K.Satisfies:
      case K.Await:
      case K.Yield:
      case K.Cond:
        condition = true;
        break;
      default:
        condition = false;
    }
    parserOddIf(this, condition);
    return argument;
  }

  primary(this: Pinned<Parser>): u32 | null {
    const token = this.lx.at.token;
    switch (token) {
      case T.Ident:
        return parserLeaf(this, K.Ident);
      case T.Str:
        return parserString(this);
      case T.Num:
        return this.number();
      case T.This:
        return parserLeaf(this, K.This);
      case T.Null:
        return parserLeaf(this, K.Null);
      case T.True:
      case T.False:
        return parserLeaf(this, K.Bool);
      case T.OpenBrace:
        return this.object();
      case T.OpenBracket:
        return this.array();
      case T.OpenParen:
        return this.parenthesized();
      default:
        return this.lessCommonPrimary(token);
    }
  }

  number(this: Pinned<Parser>): u32 {
    const id = parserLeaf(this, K.Num);
    const token = this.lx.at.token;
    parserOddIf(this, token === T.Dot || token === T.QuestionDot || token === T.OpenBracket);
    return id;
  }

  lessCommonPrimary(this: Pinned<Parser>, token: T): u32 | null {
    const start = this.lx.at.start;
    switch (token) {
      case T.BigInt:
        return parserLeaf(this, K.BigInt);
      case T.Template:
      case T.TemplateHead:
        return this.template(false);
      case T.Slash:
      case T.SlashEq:
        this.lx.rescanRegex();
        if (require(this.lx.at.token === T.Regex && this.lx.wasted < this.budget) === null) return null;
        return parserLeaf(this, K.Regex);
      case T.Function:
        return this.function(start, 0);
      case T.Async: {
        const peek2 = parserPeek(this);
        if (peek2[0] === T.Function && peek2[1] === false) {
          parserNext(this);
          return this.function(start, ASYNC);
        }
        break;
      }
      case T.Class:
        return parserClass(this, start, 0);
      case T.New:
        return this.newExpression(start);
      case T.Lt:
        if (this.language.hasJsx) return parserJsxExpression(this);
        break;
      case T.Super: {
        const id = parserLeaf(this, K.Super);
        const token = this.lx.at.token;
        let isAllowed: boolean;
        switch (token) {
          case T.OpenParen:
            isAllowed = parserHas(this, SUPER_CALL);
            break;
          case T.Dot:
            isAllowed = parserHas(this, SUPER_MEMBER) && tIsWord(parserPeek(this)[0]);
            break;
          case T.OpenBracket:
            isAllowed = parserHas(this, SUPER_MEMBER);
            break;
          default:
            isAllowed = false;
        }
        return isAllowed ? id : null;
      }
      case T.Import:
        return this.importExpression(start);
      case T.Arguments:
        if (!parserHas(this, NO_ARGUMENTS)) return parserLeaf(this, K.Ident);
        break;
    }
    if (tIsIdentifier(token)) return parserLeaf(this, K.Ident);
    return null;
  }

  parenthesized(this: Pinned<Parser>): u32 | null {
    parserNext(this);
    const { start, token } = this.lx.at;
    const id = this.expressionInBrackets();
    if (id === null) return null;
    if (parserExpect(this, T.CloseParen) === null) return null;
    parserFlag(this, id, (PARENS | ODD) >>> 0);
    // What it starts with may need parentheses of its own.
    if (token === T.OpenBrace || token === T.Function || token === T.Class || token === T.Async) {
      let left: u32 = parserNode(this, id).a;
      while (left !== NONE && parserNode(this, left).start === start) {
        parserFlag(this, left, ODD);
        left = parserNode(this, left).a;
      }
    }
    return id;
  }

  metaProperty(this: Pinned<Parser>, start: u32, name: Bytes): u32 | null {
    if (require(parserEatBetween(this, Gap.None, T.Dot, Gap.None)) === null) return null;
    if (require(isSame(parserSlice(this, [this.lx.at.start, this.lx.at.end]), name)) === null) return null;
    parserNext(this);
    this.isModuleWithoutModuleSyntax ||= !this.hasModuleSyntax && isText(name, "meta");
    const id = parserAdd1(this, K.Meta, start, NONE);
    const len = (parserNode(this, id).end - start) >>> 0;
    if (require((isText(name, "meta") && len === 11) || (isText(name, "target") && len === 10)) === null) return null;
    return id;
  }

  importExpression(this: Pinned<Parser>, start: u32): u32 | null {
    parserNext(this);
    if (this.lx.at.token !== T.OpenParen) {
      if (require(this.language.allowsModuleSyntax) === null) return null;
      return this.metaProperty(start, letters("meta"));
    }
    const args = this.getArguments();
    if (args === null) return null;
    const list = this.tree.list(args);
    const x = require(
      (list.length === 1 || list.length === 2) &&
        list.every(x2 => {
          const kind2 = parserKind(this, x2);
          return !(kind2 === K.Spread || kind2 === K.Jsx);
        }),
    );
    if (x === null) return null;
    return parserAdd(this, K.ImportCall, T.Unknown, 0, start, [NONE, NONE, args, NONE]);
  }

  newExpression(this: Pinned<Parser>, start: u32): u32 | null {
    parserPassKeyword(this);
    if (this.lx.at.token === T.Dot) {
      if (require(parserHas(this, NEW_TARGET)) === null) return null;
      return this.metaProperty(start, letters("target"));
    }
    const token = this.lx.at.token as T;
    if (require(!(token === T.Import || token === T.Super || token === T.Lt)) === null) return null;
    if (parserEnter(this) === null) return null;
    const calleeStart = this.lx.at.start;
    const head = this.primary();
    if (head === null) return null;
    const callee = this.membersAndCalls(calleeStart, head, false);
    if (callee === null) return null;
    parserLeave(this);
    const x = (this.lx.at.token as T) === T.Lt && this.lx.at.start === this.lx.at.prevEnd;
    let typeArgs: u32;
    if (x) {
      const typeArgumentsInExpression = this.typeArgumentsInExpression();
      if (typeArgumentsInExpression === null) return null;
      typeArgs = typeArgumentsInExpression;
    } else {
      typeArgs = NONE;
    }
    if (require((this.lx.at.token as T) === T.OpenParen) === null) return null;
    const args = this.getArguments();
    if (args === null) return null;
    if (isText(parserText(this, callee), "graphql")) this.mayHaveGraphql(args);
    return parserAdd(this, K.New, T.Unknown, 0, start, [callee, typeArgs, args, NONE]);
  }

  template(this: Pinned<Parser>, isTagged: boolean): u32 | null {
    const id = this.templateOf(K.Template, isTagged, parserExpression);
    if (id === null) return null;
    if (isTagged) {
      parserFlag(this, id, ODD);
      parserOdd(this);
    }
    return id;
  }

  templateOf(this: Pinned<Parser>, kind: K, isTagged: boolean, substitution: (a: Pinned<Parser>) => u32 | null): u32 | null {
    const base = parserListBase(this);
    const start = this.lx.at.start;
    const markupDepth = this.lx.markupDepth;
    let before = Gap.Open;
    for (;;) {
      if (require(this.lx.wasted < this.budget) === null) return null;
      if (require(isTagged || !parserHasEscape(this)) === null) return null;
      const token = this.lx.at.token;
      if (require(token === T.Template || token === T.TemplateHead) === null) return null;
      const quasi = parserLeafWithoutNext(this, K.Quasi);
      parserPush(this, quasi);
      if (token === T.Template) {
        this.lx.markupDepth = markupDepth;
        parserPass(this, before, Gap.Open);
        return parserAddList(this, kind, 0, start, base);
      }
      this.lx.markupDepth = (markupDepth + 1) >>> 0;
      parserPass(this, before, Gap.None);
      before = Gap.None;
      const id = parserInBrackets(this, substitution);
      if (id === null) return null;
      parserPush(this, id);
      if (require(this.lx.at.token === T.CloseBrace) === null) return null;
      this.lx.rescanTemplate();
    }
  }

  array(this: Pinned<Parser>): u32 | null {
    "use noinline";
    const base = parserListBase(this);
    const start = this.lx.at.start;
    parserPassPrefix(this);
    const flags = parserInBrackets(this, p =>
      parserCommaList(p, T.CloseBracket, p2 => {
        if (p2.lx.at.token === T.Comma) return p2.hole();
        return parserElement(p2);
      }),
    );
    if (flags === null) return null;
    if (base > this.buffers.stack.length) return null;
    parserOddIf(this, this.tree.shouldBreakArray(subarray(this.buffers.stack.room, base, this.buffers.stack.length)));
    return parserAddList(this, K.Array, flags, start, base);
  }

  hole(this: Pinned<Parser>): u32 {
    parserOdd(this);
    const id = parserLeafWithoutNext(this, K.Hole);
    if (id < this.tree.nodes.length) this.tree.nodes.room[id] = this.tree.nodes.room[id].withEnd(this.tree.nodes.room[id].start);
    return id;
  }

  object(this: Pinned<Parser>): u32 | null {
    "use noinline";
    const base = parserListBase(this);
    const start = this.lx.at.start;
    parserPassOpenBrace(this);
    let hasProto: boolean = false;
    const flags = parserInBrackets(this, p =>
      parserCommaList(p, T.CloseBrace, p2 => {
        const property = p2.property();
        if (property === null) return null;
        const key = parserNode(p2, property).a;
        if (
          endsWithText(parserText(p2, key), "__proto__") ||
          holdsFor(parserText(p2, key), all => 1 <= 4 && 4 <= all.length && isText(cut(all, 1, 4), "__p"))
        ) {
          if (require(!hasProto) === null) return null;
          hasProto = true;
        }
        return property;
      }),
    );
    if (flags === null) return null;
    return parserAddList(this, K.Object, flags, start, base);
  }

  /** Returns the key and `flag::COMPUTED` or 0. */
  propertyKey(this: Pinned<Parser>): [u32, u32] | null {
    const token = this.lx.at.token;
    let key: u32;
    switch (token) {
      case T.Str: {
        const key2 = parserString(this);
        if (key2 === null) return null;
        const text = parserText(this, key2);
        parserOddIf(this, this.style.hasConsistentKeys || (!containsChar(text, ch("-")) && !containsChar(text, ch("/"))));
        key = key2;
        break;
      }
      case T.Num:
        key = parserLeaf(this, K.Num);
        break;
      case T.OpenBracket: {
        parserPassPrefix(this);
        const key = this.assignmentInBrackets();
        if (key === null) return null;
        if (require(parserEatSuffix(this, T.CloseBracket)) === null) return null;
        return [key, COMPUTED];
      }
      default: {
        const word2 = parserWord(this);
        if (word2 === null) return null;
        key = word2;
      }
    }
    return [key, 0];
  }

  /** At `get`, `set` or `async`. True if the name of a method follows. */
  isFollowedByKey(this: Pinned<Parser>): boolean | null {
    const [next, isOnNextLine]: [T, boolean] = parserPeek(this);
    let isKey2 = tIsWord(next);
    if (!isKey2) {
      switch (next) {
        case T.Str:
        case T.Num:
        case T.BigInt:
        case T.OpenBracket:
        case T.PrivateName:
        case T.Star:
          isKey2 = true;
          break;
        default:
          isKey2 = false;
      }
    }
    if (require(!isKey2 || !isOnNextLine) === null) return null;
    return isKey2;
  }

  /** `async`, `*`, `get` and `set` before a key. Returns the `op` of the member and the flags of the function. */
  methodPrefix(this: Pinned<Parser>): [T, u32] | null {
    let op = T.Unknown;
    let flags: u32 = 0;
    const token = this.lx.at.token;
    if (token === T.Async || token === T.Get || token === T.Set) {
      const isFollowedByKey = this.isFollowedByKey();
      if (isFollowedByKey === null) return null;
      if (isFollowedByKey) {
        parserNext(this);
        if ((token as T) !== T.Async) return [token, 0];
        op = T.OpenParen;
        flags = ASYNC;
      }
    }
    if (parserEat(this, T.Star)) {
      op = T.OpenParen;
      flags = (flags | STAR) >>> 0;
    }
    return [op, flags];
  }

  property(this: Pinned<Parser>): u32 | null {
    const { start, token } = this.lx.at;
    if (token === T.DotDotDot) return parserElement(this);
    const t = token as T;
    let op: T;
    let fnFlags: u32;
    if (t === T.Async || t === T.Get || t === T.Set || t === T.Star) {
      const methodPrefix = this.methodPrefix();
      if (methodPrefix === null) return null;
      op = methodPrefix[0];
      fnFlags = methodPrefix[1];
    } else {
      op = T.Unknown;
      fnFlags = 0;
    }
    const token2 = this.lx.at.token;
    const propertyKey = this.propertyKey();
    if (propertyKey === null) return null;
    const [key, flags] = propertyKey;
    const token3 = this.lx.at.token;
    if (token3 === T.Colon && op === T.Unknown) {
      parserPass(this, Gap.None, Gap.Space);
      const value = parserAssignment(this);
      if (value === null) return null;
      return parserAdd(this, K.Prop, T.Colon, flags, start, [key, value, NONE, NONE]);
    }
    if (token3 === T.OpenParen || token3 === T.Lt) {
      const op2 = op === T.Unknown ? T.OpenParen : op;
      const value = this.methodValue(op2, fnFlags, SUPER_MEMBER, Owner.Function);
      if (value === null) return null;
      if (require(parserNode(this, value).d !== NONE) === null) return null;
      return parserAdd(this, K.Prop, op2, flags, start, [key, value, NONE, NONE]);
    }
    if (require(op === T.Unknown && flags === 0 && tIsIdentifier(token2)) === null) return null;
    let default_: u32 = NONE;
    if (parserEat(this, T.Eq)) {
      if (require(token2 !== T.Eval) === null) return null;
      const assignment2 = parserAssignment(this);
      if (assignment2 === null) return null;
      default_ = assignment2;
      this.shorthandDefaults = (this.shorthandDefaults + 1) >>> 0;
    }
    return parserAdd(this, K.Prop, T.Ident, 0, start, [key, default_, NONE, NONE]);
  }

  /** At the `function`. */
  function(this: Pinned<Parser>, start: u32, flags: u32): u32 | null {
    parserNext(this);
    if (parserEat(this, T.Star)) flags = (flags | STAR) >>> 0;
    const token = this.lx.at.token;
    let name: u32;
    if (token === T.OpenParen || token === T.Lt) {
      name = NONE;
    } else {
      const bindingName2 = parserBindingName(this);
      if (bindingName2 === null) return null;
      name = bindingName2;
    }
    const id = this.functionRest(start, name, flags, 0, Owner.Function);
    if (id === null) return null;
    if (parserNode(this, id).d === NONE) {
      const isPlain2 = (flags & (ASYNC | STAR)) === 0;
      if (require((flags & DECLARATION) !== 0 && isPlain2) === null) return null;
    }
    return id;
  }

  /** At the type parameters or the parameters of a method. */
  methodValue(this: Pinned<Parser>, op: T, flags: u32, ctx: u32, owner: Owner): u32 | null {
    const id = this.functionRest(this.lx.at.start, NONE, flags, ctx, owner);
    if (id === null) return null;
    if (this.checkAccessor(op, id) === null) return null;
    return id;
  }

  checkAccessor(this: Pinned<Parser>, op: T, function_: u32): true | null {
    const node = parserNode(this, function_);
    const params = this.tree.list(node.list);
    let condition: boolean;
    if (op === T.Get) {
      condition = params.length === 0 && node.b === NONE;
    } else if (op === T.Set && params.length === 1) {
      const id = params[0];
      const param = parserNode(this, id);
      condition =
        !param.has(REST | OPTIONAL) &&
        parserKind(this, param.a) !== K.This &&
        (param.c === NONE || !this.language.isTypescript) &&
        node.b === NONE &&
        node.c === NONE;
    } else if (op === T.Set) {
      condition = false;
    } else {
      condition = true;
    }
    return require(condition);
  }

  functionRest(this: Pinned<Parser>, start: u32, name: u32, flags: u32, ctx: u32, owner: Owner): u32 | null {
    const ctx2 = (ctx | NEW_TARGET | (this.ctx & (FOR_INIT | AMBIENT))) >>> 0;
    const x = parserWith(this, ctx2, p => p.signature(Gap.None, owner));
    if (x === null) return null;
    const [typeParams, params, returnType] = x;
    parserOdd(this);
    const token = this.lx.at.token;
    let body: u32;
    if (token === T.OpenBrace) {
      if (require(!parserHas(this, AMBIENT)) === null) return null;
      const functionBody = this.functionBody(ctx2, flags, params);
      if (functionBody === null) return null;
      body = functionBody;
    } else {
      if (parserRequireTypescript(this) === null) return null;
      const x = require(
        !this.tree.list(params).some(x2 => {
          const param = parserNode(this, x2);
          return param.c !== NONE || param.has(ACCESSIBILITY | READONLY | OVERRIDE);
        }),
      );
      if (x === null) return null;
      if ((flags & DECLARATION) !== 0 && parserSemicolon(this) === null) return null;
      body = NONE;
    }
    return this.addFunction(K.Fn, T.Unknown, flags, start, [name, typeParams, returnType, body], params);
  }

  addFunction(this: Pinned<Parser>, kind: K, op: T, flags: u32, start: u32, children: [u32, u32, u32, u32], params: u32): u32 {
    const id = parserAdd(this, kind, op, flags, start, children);
    parserAdopt(this, params, id);
    if (id < this.tree.nodes.length) this.tree.nodes.room[id] = this.tree.nodes.room[id].withList(params);
    return id;
  }

  /** Type parameters, parameters and return type */
  signature(this: Pinned<Parser>, before: Gap, owner: Owner): [u32, u32, u32] | null {
    const typeParams = parserOptionalTypeParameters(this, CONST);
    if (typeParams === null) return null;
    const params = this.parameters(before, owner);
    if (params === null) return null;
    const separator = parserEatSeparator(this, T.Colon);
    let returnType2: u32;
    if (separator) {
      const returnType3 = parserReturnType(this);
      if (returnType3 === null) return null;
      returnType2 = returnType3;
    } else {
      returnType2 = NONE;
    }
    return [typeParams, params, returnType2];
  }

  functionBody(this: Pinned<Parser>, ctx: u32, flags: u32, params: u32): u32 | null {
    ctx = (ctx | RETURN) >>> 0;
    if ((flags & ASYNC) !== 0) ctx = (ctx | AWAIT) >>> 0;
    if ((flags & STAR) !== 0) ctx = (ctx | YIELD) >>> 0;
    const body = parserWith<u32>(this, ctx, p => parserBlockWithoutLabels(p, K.Body));
    if (body === null) return null;
    const all = this.tree.list(body);
    const first = all.length > 0 ? all[0] : null;
    if (first !== null && parserKind(this, first) === K.Directive) {
      const x = require(
        this.tree.list(params).every(x2 => {
          const param = parserNode(this, x2);
          return parserKind(this, param.a) === K.Ident && param.c === NONE && !param.has(REST);
        }),
      );
      if (x === null) return null;
    }
    return body;
  }

  parameters(this: Pinned<Parser>, before: Gap, owner: Owner): u32 | null {
    const base = parserListBase(this);
    const start = this.lx.at.start;
    if (require(parserEatBetween(this, before, T.OpenParen, Gap.None)) === null) return null;
    let before2: u32 = 0;
    const flags = parserWith<u32>(this, (this.ctx & ~(NO_IN | BEFORE_COLON)) >>> 0, (p: Pinned<Parser>): u32 | null =>
      parserCommaList(p, T.CloseParen, p2 => {
        const isFirst = parserListBase(p2) === base;
        const id = p2.parameter(owner, isFirst);
        if (id === null) return null;
        const param = parserNode(p2, id);
        const isRequired = !param.has(OPTIONAL | REST) && param.c === NONE;
        if (require((before2 & REST) === 0) === null) return null;
        if (require((before2 & OPTIONAL) === 0 || !isRequired) === null) return null;
        before2 = (before2 | param.flags) >>> 0;
        return id;
      }),
    );
    if (flags === null) return null;
    if (require(flags === 0 || (before2 & REST) === 0) === null) return null;
    return parserAddList(this, K.Params, flags, start, base);
  }

  parameter(this: Pinned<Parser>, owner: Owner, isFirst: boolean): u32 | null {
    const start = this.lx.at.start;
    let flags: u32 = 0;
    let decorators: u32 = NONE;
    if (this.lx.at.token === T.At) {
      if (parserRequireTypescript(this) === null) return null;
      if (require(owner === Owner.Method || owner === Owner.Constructor) === null) return null;
      const decorators2 = parserDecorators(this);
      if (decorators2 === null) return null;
      decorators = decorators2;
      if (require((this.lx.at.token as T) !== T.This) === null) return null;
    }
    if (owner === Owner.Constructor && this.language.isTypescript) {
      const modifiers2 = parserModifiers(this);
      if (modifiers2 === null) return null;
      flags = modifiers2;
      parserOddIf(this, flags !== 0);
      if (require((flags & ~(ACCESSIBILITY | READONLY | OVERRIDE)) === 0) === null) return null;
      const token = this.lx.at.token;
      if (require(flags === 0 || (tIsIdentifier(token) && token !== T.Constructor)) === null) return null;
    }
    if (parserEatBetween(this, Gap.Open, T.DotDotDot, Gap.None)) flags = (flags | REST) >>> 0;
    const token = this.lx.at.token;
    let pattern: u32;
    if (token === T.This) {
      const isAllowed = owner === Owner.Function || owner === Owner.Method || owner === Owner.Signature;
      if (require(isFirst && flags === 0 && isAllowed) === null) return null;
      if (parserRequireTypescript(this) === null) return null;
      const id = parserLeaf(this, K.This);
      if (require(this.lx.at.token === T.Colon) === null) return null;
      pattern = id;
    } else {
      const bindingPattern = this.bindingPattern();
      if (bindingPattern === null) return null;
      pattern = bindingPattern;
    }
    if (parserEatSuffix(this, T.Question)) {
      if (parserRequireTypescript(this) === null) return null;
      if (require((flags & REST) === 0 && parserKind(this, pattern) === K.Ident) === null) return null;
      flags = (flags | OPTIONAL) >>> 0;
    }
    const ty = parserOptionalTypeAnnotation(this);
    if (ty === null) return null;
    let default_: u32 = NONE;
    if (parserEatInfix(this, T.Eq)) {
      if (require((flags & (REST | OPTIONAL)) === 0) === null) return null;
      if (require(owner !== Owner.Signature && parserKind(this, pattern) !== K.This) === null) return null;
      const assignment2 = parserAssignment(this);
      if (assignment2 === null) return null;
      default_ = assignment2;
    }
    return parserAdd(this, K.Param, T.Unknown, flags, start, [pattern, ty, default_, decorators]);
  }

  bindingPattern(this: Pinned<Parser>): u32 | null {
    const token = this.lx.at.token;
    let kind: K;
    let close: T;
    if (token === T.OpenBrace) {
      kind = K.ObjectPattern;
      close = T.CloseBrace;
    } else if (token === T.OpenBracket) {
      kind = K.ArrayPattern;
      close = T.CloseBracket;
    } else {
      return parserBindingName(this);
    }
    const kind2 = kind;
    const close2 = close;
    if (parserEnter(this) === null) return null;
    const base = parserListBase(this);
    const start = this.lx.at.start;
    if (kind2 === K.ObjectPattern) parserPassOpenBrace(this);
    else parserPassPrefix(this);
    let hasRest: boolean = false;
    const flags = parserInBrackets(this, p =>
      parserCommaList(p, close2, p2 => {
        if (require(!hasRest) === null) return null;
        const { start, token: x } = p2.lx.at;
        if (x === T.DotDotDot) {
          hasRest = true;
          parserPassPrefix(p2);
          let argument: u32;
          if (kind2 === K.ObjectPattern) {
            const name = parserBindingName(p2);
            if (name === null) return null;
            argument = name;
          } else {
            const bindingPattern2 = p2.bindingPattern();
            if (bindingPattern2 === null) return null;
            argument = bindingPattern2;
          }
          return parserAdd1(p2, K.Rest, start, argument);
        }
        if (kind2 === K.ObjectPattern) return p2.bindingProperty();
        if (x === T.Comma) return p2.hole();
        return p2.bindingElement();
      }),
    );
    if (flags === null) return null;
    if (require(flags === 0 || !hasRest) === null) return null;
    parserLeave(this);
    return parserAddList(this, kind2, flags, start, base);
  }

  bindingElement(this: Pinned<Parser>): u32 | null {
    "use inline";
    const start = this.lx.at.start;
    const pattern = this.bindingPattern();
    if (pattern === null) return null;
    return this.withDefault(start, pattern);
  }

  withDefault(this: Pinned<Parser>, start: u32, pattern: u32): u32 | null {
    if (!parserEatInfix(this, T.Eq)) return pattern;
    const default_ = parserAssignment(this);
    if (default_ === null) return null;
    return parserAdd2(this, K.AssignPattern, start, pattern, default_);
  }

  bindingProperty(this: Pinned<Parser>): u32 | null {
    const { start, token } = this.lx.at;
    const propertyKey = this.propertyKey();
    if (propertyKey === null) return null;
    const [key, flags] = propertyKey;
    if (parserEatSeparator(this, T.Colon)) {
      const value = this.bindingElement();
      if (value === null) return null;
      const kind2 = parserKind(this, value);
      parserOddIf(this, kind2 === K.ObjectPattern || kind2 === K.ArrayPattern);
      return parserAdd(this, K.PatternProp, T.Colon, flags, start, [key, value, NONE, NONE]);
    }
    if (require(flags === 0 && tIsIdentifier(token) && token !== T.Eval) === null) return null;
    const value = this.withDefault(start, key);
    if (value === null) return null;
    return parserAdd(this, K.PatternProp, T.Ident, 0, start, [NONE, value, NONE, NONE]);
  }

  /** At a `(`, `<` or `async`. `Some(None)` if this isn't an arrow function. */
  tryArrow(this: Pinned<Parser>, start: u32): u32 | null | undefined {
    const snapshot = pinned(parserSnapshot(this));
    let flags: u32 = 0;
    if (parserEatBetween(this, Gap.Open, T.Async, Gap.Space)) {
      flags = ASYNC;
      const token = this.lx.at.token;
      if (parserNewlineBefore(this) || !(token === T.OpenParen || token === T.Lt)) {
        if (tIsIdentifier(token) && !parserNewlineBefore(this) && parserPeek(this)[0] === T.Arrow) {
          const name = parserLeaf(this, K.Ident);
          return this.arrowAfterName(start, name, flags) ?? undefined;
        }
        parserRewind(this, snapshot);
        return null;
      }
    }
    const isGeneric = this.lx.at.token === T.Lt;
    if (isGeneric) {
      const canBeTypeParametersOfArrow = this.canBeTypeParametersOfArrow();
      if (canBeTypeParametersOfArrow === null) return undefined;
      if (!canBeTypeParametersOfArrow) {
        parserRewind(this, snapshot);
        return null;
      }
    }
    if (require(this.budget > 0) === null) return undefined;
    const head = parserWith(this, this.ctx & LEXICAL, p => p.signature(Gap.Open, Owner.Arrow));
    if (head !== null && this.lx.at.token === T.Arrow) {
      if (require(head[2] === NONE || !parserHas(this, BEFORE_COLON) || (head[0] === NONE && this.canOnlyBeParameters(head[1]))) === null)
        return undefined;
      if (this.style.avoidsArrowParentheses && parserNode(this, head[1]).len === 1) parserOddIf(this, this.tree.canAvoidParentheses(head));
      parserOddIf(this, parserKind(this, head[2]) === K.FnType);
      return this.arrowBody(start, flags, head) ?? undefined;
    }
    if (require(!isGeneric || !this.language.hasJsx) === null) return undefined;
    if (require(head === null || this.lx.at.token !== T.OpenBrace) === null) return undefined;
    parserRewind(this, snapshot);
    parserUnsureIf(this, flags !== 0);
    return null;
  }

  /** `()`, `(a: T` */
  canOnlyBeParameters(this: Pinned<Parser>, params: u32): boolean {
    const all = this.tree.list(params);
    if (all.length === 0) return true;
    const param = parserNode(this, all[0]);
    return parserKind(this, param.a) === K.Ident && param.b !== NONE && !param.has(OPTIONAL | REST);
  }

  canBeTypeParametersOfArrow(this: Pinned<Parser>): boolean | null {
    const language = this.language;
    if (!language.isTypescript) return false;
    if (!language.hasJsx && !language.reservesAngleBrackets) return true;
    return parserLookAhead<boolean | null>(this, p => {
      parserNext(p);
      if (p.lx.at.token === T.Const) return null;
      parserNext(p);
      switch (p.lx.at.token as T) {
        case T.Comma:
          return true;
        case T.Extends: {
          parserNext(p);
          const token = p.lx.at.token as T;
          return !(token === T.Eq || token === T.Gt || token === T.Slash) ? true : null;
        }
        case T.Eq:
          return null;
        default:
          return false;
      }
    });
  }

  arrowAfterName(this: Pinned<Parser>, start: u32, name: u32, flags: u32): u32 | null {
    const node = parserNode(this, name);
    const isName = node.kind === K.Ident && !node.has(PARENS);
    if (require(isName && !(node.op === T.Eval || node.op === T.Arguments || node.op === T.Async)) === null) return null;
    const base = parserListBase(this);
    const param = parserAdd1(this, K.Param, node.start, name);
    parserPush(this, param);
    const params = parserAdd(this, K.Params, T.Ident, 0, node.start, [NONE, NONE, NONE, NONE]);
    if (parserTakeList(this, params, base) === null) return null;
    parserOddIf(this, !this.style.avoidsArrowParentheses);
    return this.arrowBody(start, flags, [NONE, params, NONE]);
  }

  arrowBody(this: Pinned<Parser>, start: u32, flags: u32, head: [u32, u32, u32]): u32 | null {
    const [typeParams, params, returnType] = head;
    if (require(!parserNewlineBefore(this)) === null) return null;
    parserPassInfix(this);
    const ctx = this.ctx & LEXICAL;
    const token = this.lx.at.token;
    let body: u32;
    if (token === T.OpenBrace) {
      const body2 = this.functionBody(ctx, flags, params);
      if (body2 === null) return null;
      // Only a comma or the end of the expression can follow.
      const token2 = this.lx.at.token;
      let holds: boolean;
      switch (token2) {
        case T.Comma:
        case T.CloseParen:
        case T.CloseBracket:
        case T.CloseBrace:
        case T.Semicolon:
        case T.Colon:
        case T.Eof:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (require(holds || (parserNewlineBefore(this) && tIsWord(this.lx.at.token) && precedence(this.lx.at.token) === 0)) === null)
        return null;
      body = body2;
    } else {
      let ctx2: u32 = ctx | RETURN | (this.ctx & UNTIL_BRACKET);
      if ((flags & ASYNC) !== 0) ctx2 = (ctx2 | AWAIT) >>> 0;
      const body2 = parserWith<u32>(this, ctx2, parserAssignment);
      if (body2 === null) return null;
      const kind2 = parserKind(this, body2);
      parserOddIf(this, kind2 === K.Arrow || kind2 === K.Cond);
      body = body2;
    }
    return this.addFunction(K.Arrow, T.Unknown, flags, start, [NONE, typeParams, returnType, body], params);
  }
}

function parserElement(self: Pinned<Parser>): u32 | null {
  "use inline";
  if (self.lx.at.token !== T.DotDotDot) return parserAssignment(self);
  const start = self.lx.at.start;
  parserPassPrefix(self);
  const argument = self.spreadArgument();
  if (argument === null) return null;
  return parserAdd1(self, K.Spread, start, argument);
}

/** True if a `>` after `lessThan` could close it. */
function mayHaveEndOfTypeArguments(src: Bytes, lessThan: usize): boolean {
  let at: usize = lessThan;
  let depth: u32 = 0;
  while (at < lessThan + 600) {
    at++;
    const at2 = at;
    const quote = at2 < src.length ? src[at2] : 0;
    matched: {
      switch (quote) {
        case ch("("):
        case ch("["):
        case ch("{"):
          depth = (depth + 1) >>> 0;
          break matched;
        case ch(")"):
        case ch("]"):
        case ch("}"):
          if (depth === 0) return false;
          depth = (depth - 1) >>> 0;
          break matched;
        case ch(";"):
        case 0:
          if (depth === 0) return false;
          break;
        case ch("`"):
          return true;
        case ch("/"): {
          const at2 = at + 1;
          const c = at2 < src.length ? src[at2] : 0;
          if (c === 47 || c === 42) return true;
          break;
        }
        case ch('"'):
        case ch("'"):
          for (;;) {
            at++;
            const c = at < src.length ? src[at] : 0;
            if (c === quote) break;
            if (
              c === ch("(") ||
              c === ch("[") ||
              c === ch("{") ||
              c === ch(")") ||
              c === ch("]") ||
              c === ch("}") ||
              c === ch(">") ||
              c === ch(";") ||
              c === ch("\\") ||
              c < ch(" ")
            )
              return true;
          }
          break matched;
        case ch(">"): {
          const at2 = at - 1;
          if ((at2 < src.length ? src[at2] : 0) === ch("=")) break matched;
          const at3 = at + 1;
          const c = at3 < src.length ? src[at3] : 0;
          if (c === 62 || c === 61) break matched;
          const at4 = at + 1;
          const next = at + 1 + bitOf((at4 < src.length ? src[at4] : 0) === ch(" "));
          switch (next < src.length ? src[next] : 0) {
            case ch("0"):
            case ch("1"):
            case ch("2"):
            case ch("3"):
            case ch("4"):
            case ch("5"):
            case ch("6"):
            case ch("7"):
            case ch("8"):
            case ch("9"):
            case ch("A"):
            case ch("B"):
            case ch("C"):
            case ch("D"):
            case ch("E"):
            case ch("F"):
            case ch("G"):
            case ch("H"):
            case ch("I"):
            case ch("J"):
            case ch("K"):
            case ch("L"):
            case ch("M"):
            case ch("N"):
            case ch("O"):
            case ch("P"):
            case ch("Q"):
            case ch("R"):
            case ch("S"):
            case ch("T"):
            case ch("U"):
            case ch("V"):
            case ch("W"):
            case ch("X"):
            case ch("Y"):
            case ch("Z"):
            case ch("_"):
            case ch("$"):
            case ch('"'):
            case ch("'"):
            case ch("["):
            case ch("{"):
            case ch("-"):
              break;
            case ch("a"):
            case ch("b"):
            case ch("c"):
            case ch("d"):
            case ch("e"):
            case ch("f"):
            case ch("g"):
            case ch("h"):
            case ch("i"):
            case ch("j"):
            case ch("k"):
            case ch("l"):
            case ch("m"):
            case ch("n"):
            case ch("o"):
            case ch("p"):
            case ch("q"):
            case ch("r"):
            case ch("s"):
            case ch("t"):
            case ch("u"):
            case ch("v"):
            case ch("w"):
            case ch("x"):
            case ch("y"):
            case ch("z"):
              if (!isPlainNameAt(src, next)) return true;
              break;
            default:
              return true;
          }
          break matched;
        }
      }
    }
  }
  return true;
}
