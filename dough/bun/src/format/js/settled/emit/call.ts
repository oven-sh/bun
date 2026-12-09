"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, isAsciiLetter, isText } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { anyFrom } from "../../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { contains, immutableCountChar } from "../../../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../../../bun-core/util.ts";
import type { OfU32AndFunctionPart } from "../../../../common/manuals.ts";
import { Fallback, LineMode } from "../../../ir/element.ts";
import { type FormatElement, type IrFormatterFormatter, formatElementWillBreak } from "../../../ir/formatter.ts";
import { commentsAfterItem, commentsBetween, hasCommentsAroundItems, hasLineBreakAfter, items } from "./comments.ts";
import { expr, exprWith, exprWithoutShortcut } from "./expression.ts";
import {
  type Follow,
  findFirstLine,
  makeGroupFlat,
  mayBreakInExpandedVariant,
  mustFit,
  mustNotFit,
  position,
  startExpandedVariant,
  startFlatVariant,
} from "./follow.ts";
import {
  ArrowOptions,
  type ExprOptions,
  ExprOptionsKind,
  FunctionOptions,
  Grouped,
  Part,
  hasOnlySimpleParameters,
  signatureWithoutLines,
  typeArguments,
} from "./function.ts";
import {
  type Hole,
  args as emitArgs,
  emitterKind,
  emitterNode,
  emitterTextOf,
  exactly,
  giveUp,
  hasNewline,
  isChainRoot,
  isName,
  isNextLineEmpty,
  list,
  params,
  parentKind,
  shortcut,
  slice,
  sourceText,
  trailingComma,
} from "./index.ts";
import { computedMember, isSimpleArgument, memberChain } from "./member-chain.ts";
import { canConciselyPrintArray, hasEmptyLineBefore } from "./object.ts";
import { needsParentheses } from "./parentheses.ts";
import {
  type Flat,
  bestFitting,
  boundary,
  capture,
  emitterElement,
  emitterToken,
  endGroup,
  expandParent,
  group,
  groupFrom,
  groupIf,
  groupWith,
  indent,
  intern,
  isFlat,
  keyword,
  line,
  lineOf,
  mayBreak,
  notFlat,
  softBlockIndent,
  softBlockIndentWithSpace,
  softLine,
  source,
  tokenIf,
  variant,
} from "./sink.ts";
import { type Comment, T } from "../lexer.ts";
import { CHAIN, COMMENT, K, MULTILINE, NONE, type Node, OPTIONAL, PARENS, TARGET, type Tree } from "../tree.ts";
import { sourceTextHasLineTerminatorBefore } from "../../source-text.ts";
import { FormatTrailingCommas } from "../../../options.ts";
import "../../../../model/rustc-hash.ts";
import type { HashMap } from "../../../../model/std/collections/hash/map.ts";

export class Emitter implements Value {
  constructor(
    readonly f: Pinned<IrFormatterFormatter>,
    readonly tree: Pinned<Tree>,
    readonly src: Bytes,
    readonly comments: Lasting<Comment[]>,
    /** The lines of the current statement that may be too long. */
    public longLines: Lasting<[u32, u32][]>,
    readonly holes: Pinned<Vec<Hole>>,
    public hasGivenUp: boolean,
    public hasStandIns: boolean,
    public hasGroup: boolean,
    /** No stand-ins are written unless it's 0. */
    public exact: u32,
    readonly flat: Inline<Pinned<Flat>>,
    readonly follow: Pinned<Follow>,
    readonly isAscii: boolean,
    readonly isOxfmt: boolean,
    readonly isJavascript: boolean,
    readonly quote: u8,
    readonly hasSemicolons: boolean,
    /** `<T,>() => {}` */
    readonly needsCommaAfterTypeParameter: boolean,
    readonly cache: Pinned<HashMap<[u32, Part], FormatElement, typeof OfU32AndFunctionPart>>,
    readonly stack: StackCheck,
  ) {}

  boundaryAfterObject(this: Pinned<Emitter>): void {
    "use inline";
    if (!this.isOxfmt) boundary(this);
  }

  isCallExpression(this: Pinned<Emitter>, id: u32): boolean {
    return emitterKind(this, id) === K.Call && (this.isJavascript || !isChainRoot(this, id));
  }

  isMemberExpression(this: Pinned<Emitter>, id: u32): boolean {
    const idKind = emitterKind(this, id);
    return (idKind === K.Dot || idKind === K.Index) && (this.isJavascript || !isChainRoot(this, id));
  }

  stripNonNull(this: Pinned<Emitter>, id: u32): u32 {
    while (emitterKind(this, id) === K.NonNull) id = emitterNode(this, id).a;
    return id;
  }

  isFunctionLike(this: Pinned<Emitter>, id: u32): boolean {
    const idKind = emitterKind(this, id);
    if (idKind === K.Fn || idKind === K.Arrow) return true;
    return false;
  }

  callHead(this: Pinned<Emitter>, node: Node): void {
    if (emitterKind(this, node.a) === K.Call) exprWithoutShortcut(this, node.a);
    else expr(this, node.a);
    this.boundaryAfterObject();
    tokenIf(this, node.has(OPTIONAL), "?.");
    if (node.b !== NONE) {
      typeArguments(this, node.b);
      this.boundaryAfterObject();
    }
  }

  callExpression(this: Pinned<Emitter>, id: u32): void {
    const node = emitterNode(this, id);
    if (this.keepsArgumentsOnOneLine(id)) {
      this.callHead(node);
      this.argumentsOnOneLine(id);
      return;
    }
    const kind2 = emitterKind(this, node.a);
    if ((kind2 === K.Dot || kind2 === K.Index) && (!isChainRoot(this, node.a) || (this.isJavascript && !needsParentheses(this, node.a)))) {
      memberChain(this, id);
      return;
    }
    groupIf(this, this.isCallExpression(node.a), e => {
      e.callHead(node);
      e.withArguments(id);
    });
  }

  newExpression(this: Pinned<Emitter>, id: u32): void {
    const node = emitterNode(this, id);
    if (this.isTemplateOnItsOwnLineOnlyArgument(id)) {
      keyword(this, "new");
      this.callHead(node);
      this.argumentsOnOneLine(id);
      return;
    }
    groupIf(this, this.isCallExpression(node.a), e => {
      keyword(e, "new");
      e.callHead(node);
      e.withArguments(id);
    });
  }

  importExpression(this: Pinned<Emitter>, id: u32): void {
    if (this.isTemplateOnItsOwnLineOnlyArgument(id) || (this.isLoneString(id) && !emitterNode(this, id).has(COMMENT))) {
      emitterToken(this, "import");
      this.argumentsOnOneLine(id);
      return;
    }
    group(this, e => {
      emitterToken(e, "import");
      e.withArguments(id);
    });
  }

  argumentsOnOneLine(this: Pinned<Emitter>, call: u32): void {
    emitterToken(this, "(");
    const all = emitArgs(this, call);
    for (let i = 0; i < all.length; i++) {
      const argument = all[i];
      if (i > 0) keyword(this, ",");
      expr(this, argument);
    }
    emitterToken(this, ")");
  }

  isMultilineTemplateStartingOnSameLine(this: Pinned<Emitter>, id: u32): boolean {
    const node = emitterNode(this, id);
    const kind = node.kind;
    let template: u32;
    if (kind === K.Template) template = id;
    else if (kind === K.Tagged) template = node.c;
    else return false;
    let has = node.has(MULTILINE);
    if (has) {
      const all = list(this, template);
      let found: boolean = false;
      for (let i = 0; i < all.length; i += 2) {
        const id = all[i];
        if (hasNewline(this, emitterNode(this, id).start, emitterNode(this, id).end)) {
          found = true;
          break;
        }
      }
      has = found;
    }
    return has && !sourceTextHasLineTerminatorBefore(sourceText(this), node.start);
  }

  isTemplateOnItsOwnLineOnlyArgument(this: Pinned<Emitter>, call: u32): boolean {
    const callArgs = emitArgs(this, call);
    if (callArgs.length === 1) {
      const only = callArgs[0];
      if (this.isMultilineTemplateStartingOnSameLine(only)) return true;
    }
    return false;
  }

  isLoneString(this: Pinned<Emitter>, call: u32): boolean {
    const callArgs = emitArgs(this, call);
    if (callArgs.length === 1) {
      const id = callArgs[0];
      if (emitterKind(this, id) === K.Str) return true;
    }
    return false;
  }

  keepsArgumentsOnOneLine(this: Pinned<Emitter>, id: u32): boolean {
    const node = emitterNode(this, id);
    const args = emitArgs(this, id);
    if (args.length === 0) return false;
    const first = args[0];
    const callee = emitterNode(this, node.a);
    const k = emitterKind(this, first);
    if (callee.kind === K.Ident) {
      const text = emitterTextOf(this, node.a);
      if (isText(text, "require") && node.has(CHAIN)) {
        giveUp(this);
      } else {
        if (isText(text, "require") && (k === K.Str || args.length > 1)) return true;
        if (isText(text, "define") && emitterKind(this, node.parent) === K.ExprStmt) {
          giveUp(this);
        } else if (
          (isText(text, "async") || isText(text, "inject") || isText(text, "fakeAsync") || isText(text, "waitForAsync")) &&
          parentKind(this, id) === K.Call
        ) {
          giveUp(this);
        }
      }
    }
    const x = args.length;
    if ((k === K.Template || k === K.Tagged) && x === 1) return this.isTemplateOnItsOwnLineOnlyArgument(id);
    if (k === K.Str && x === 1) return this.isSimpleModuleImport(node);
    if ((k === K.Str || k === K.Template) && (x === 2 || x === 3)) return this.isTestCall(id);
    return false;
  }

  isSimpleModuleImport(this: Pinned<Emitter>, call: Node): boolean {
    const callee = emitterNode(this, call.a);
    const object = emitterNode(this, callee.a);
    let holds: boolean = callee.kind === K.Dot && !call.has(CHAIN);
    if (holds) {
      switch (object.kind) {
        case K.Meta:
          holds = (object.end - object.start) >>> 0 === 11 && isName(this, callee.b, letters("resolve"));
          break;
        case K.Ident:
          holds = (object.kind as K) === K.Ident && object.op === T.Require && isName(this, callee.b, letters("resolve"));
          break;
        case K.Dot: {
          const node = emitterNode(this, object.a);
          holds =
            node.kind === K.Ident &&
            node.op === T.Require &&
            isName(this, object.b, letters("resolve")) &&
            isName(this, callee.b, letters("paths"));
          break;
        }
        default:
          holds = false;
      }
    }
    return holds;
  }

  /** Angular's wrappers aren't handled: a call of one gives up. */
  isTestCall(this: Pinned<Emitter>, id: u32): boolean {
    const node = emitterNode(this, id);
    const args = emitArgs(this, id);
    let first: u32;
    let second: u32;
    let third: u32;
    if (args.length === 2) {
      const argsFirst = args[0];
      const argsSecond = args[1];
      first = argsFirst;
      second = argsSecond;
      third = NONE;
    } else if (args.length === 3) {
      const argsFirst = args[0];
      const argsSecond = args[1];
      const argsThird = args[2];
      first = argsFirst;
      second = argsSecond;
      third = argsThird;
    } else {
      return false;
    }
    const holds = !node.has(OPTIONAL) && holdsFor(emitterKind(this, first), kind2 => kind2 === K.Str || kind2 === K.Template);
    return (
      holds &&
      this.isFunctionLike(second) &&
      (third === NONE ||
        (emitterKind(this, third) === K.Num &&
          params(this, second).length <= 1 &&
          emitterKind(this, emitterNode(this, second).d) === K.Body)) &&
      this.isTestCallee(node.a) &&
      !(this.isOxfmt && hasCommentsAroundItems(this, node.c))
    );
  }

  isTestCallee(this: Pinned<Emitter>, callee: u32): boolean {
    const names = pinned(new Vec<Bytes>(80));
    let current: u32 = callee;
    while (emitterKind(this, current) === K.Dot && !isChainRoot(this, current) && names.length < 3) {
      names.insert(0, emitterTextOf(this, emitterNode(this, current).b));
      current = emitterNode(this, current).a;
    }
    if (emitterKind(this, current) !== K.Ident) return false;
    const text = emitterTextOf(this, current);
    if (
      ((isText(text, "it") || isText(text, "describe")) &&
        (names.length === 0 || (names.length === 1 && (isText(names.room[0], "only") || isText(names.room[0], "skip"))))) ||
      (isText(text, "test") &&
        (names.length === 0 ||
          (names.length === 1 &&
            (isText(names.room[0], "only") ||
              isText(names.room[0], "skip") ||
              isText(names.room[0], "fixme") ||
              isText(names.room[0], "step") ||
              isText(names.room[0], "describe"))))) ||
      (isText(text, "test") &&
        names.length === 2 &&
        isText(names.room[0], "describe") &&
        (isText(names.room[1], "only") ||
          isText(names.room[1], "skip") ||
          isText(names.room[1], "fixme") ||
          isText(names.room[1], "parallel") ||
          isText(names.room[1], "serial"))) ||
      (isText(text, "test") &&
        names.length === 3 &&
        isText(names.room[0], "describe") &&
        (isText(names.room[1], "parallel") || isText(names.room[1], "serial")) &&
        isText(names.room[2], "only")) ||
      ((isText(text, "skip") ||
        isText(text, "xit") ||
        isText(text, "xdescribe") ||
        isText(text, "xtest") ||
        isText(text, "fit") ||
        isText(text, "fdescribe") ||
        isText(text, "ftest")) &&
        names.length === 0)
    )
      return true;
    if (
      ((isText(text, "it") || isText(text, "describe") || isText(text, "test")) &&
        names.length === 1 &&
        (isText(names.room[0], "skipIf") ||
          isText(names.room[0], "runIf") ||
          isText(names.room[0], "concurrent") ||
          isText(names.room[0], "sequential") ||
          isText(names.room[0], "todo"))) ||
      ((isText(text, "it") || isText(text, "test")) && names.length === 1 && isText(names.room[0], "fails")) ||
      (isText(text, "describe") && names.length === 1 && isText(names.room[0], "shuffle")) ||
      (isText(text, "test") && names.length === 1 && isText(names.room[0], "extend")) ||
      (isText(text, "bench") &&
        (names.length === 0 ||
          (names.length === 1 && (isText(names.room[0], "only") || isText(names.room[0], "skip") || isText(names.room[0], "todo"))))) ||
      (isText(text, "Deno") && names.length === 1 && isText(names.room[0], "test"))
    )
      return this.isOxfmt;
    return false;
  }

  isLongCurriedCall(this: Pinned<Emitter>, id: u32): boolean {
    const node = emitterNode(this, id);
    const count = emitArgs(this, id).length;
    const parent = emitterNode(this, node.parent);
    if (!(count > 1 && parent.kind === K.Call && parent.a === id && (this.isJavascript || !isChainRoot(this, id)))) return false;
    const x = list(this, parent.c).length;
    return x >= 1 && x < count;
  }

  withArguments(this: Pinned<Emitter>, call: u32): void {
    const id = emitterNode(this, call).c;
    if (emitterNode(this, id).len === 0) {
      emitterToken(this, "()");
      return;
    }
    shortcut(this, id, e => {
      e.nonemptyArguments(call);
    });
  }

  trailingCommaAfterArguments(this: Pinned<Emitter>, call: u32): void {
    if (emitterKind(this, call) !== K.ImportCall) trailingComma(this, FormatTrailingCommas.Arguments);
  }

  nonemptyArguments(this: Pinned<Emitter>, call: u32): void {
    const args = emitArgs(this, call);
    if (hasCommentsAroundItems(this, emitterNode(this, call).c)) {
      this.argumentsWithComments(call);
      return;
    }
    if (args.length > 1 && this.isReactHookWithDepsArray(args)) {
      this.argumentsOnOneLine(call);
      return;
    }
    if (isFlat(this)) {
      if (this.isFunctionComposition(call)) {
        notFlat(this);
        return;
      }
      const isLoose = emitterKind(this, call) === K.Call && this.isLongCurriedCall(call) && this.groupedLayout(args) === null;
      groupIf(this, !isLoose, e => {
        e.plainArguments(call);
      });
      return;
    }
    if (this.isOxfmt && this.isTemplateOnItsOwnLineOnlyArgument(call)) {
      this.argumentsOnOneLine(call);
      return;
    }
    const count = Math.max(args.length + 1 - 2, 0);
    const hasEmptyLine = anyFrom(0, count, i => {
      const to = i + 2;
      return this.isEmptyLineBetween(args[i], args[i + 1]);
    });
    if (hasEmptyLine || this.isFunctionComposition(call)) {
      this.allArgsBrokenOut(call);
      return;
    }
    const layout = this.groupedLayout(args);
    if (layout !== null) {
      this.groupedArguments(call, layout);
      return;
    }
    if (emitterKind(this, call) === K.Call && this.isLongCurriedCall(call)) {
      this.plainArguments(call);
      return;
    }
    if (this.flat.isOn) {
      group(this, e => {
        e.plainArguments(call);
      });
      return;
    }
    const start = this.f.reserveTag();
    this.plainArguments(call);
    const shouldExpand = this.f.elementsFrom(start + 1).getWillBreak();
    groupFrom(this, start, shouldExpand);
  }

  isFunctionComposition(this: Pinned<Emitter>, call: u32): boolean {
    return this.tree.isFunctionComposition(emitArgs(this, call)) && emitterKind(this, emitterNode(this, call).parent) !== K.Decorators;
  }

  argumentsWithComments(this: Pinned<Emitter>, call: u32): void {
    const args = emitArgs(this, call);
    const owner = emitterNode(this, call).c;
    if (this.isOxfmt && this.isTemplateOnItsOwnLineOnlyArgument(call)) {
      giveUp(this);
      return;
    }
    const count = Math.max(args.length + 1 - 2, 0);
    const hasEmptyLine = anyFrom(0, count, i => {
      const to = i + 2;
      return this.isEmptyLineBetween(args[i], args[i + 1]);
    });
    if (hasEmptyLine || this.isFunctionComposition(call)) {
      groupWith(this, true, null, e => {
        emitterToken(e, "(");
        softBlockIndentWithSpace(e, !e.isOxfmt, e2 => {
          items(
            e2,
            owner,
            emitterNode(e2, owner).start,
            (e, previous, next, comment) => {
              const keepsEmptyLine = e.isOxfmt ? hasEmptyLineBefore(e, next, comment) : isNextLineEmpty(e, emitterNode(e, previous).end);
              if (keepsEmptyLine) {
                lineOf(e, LineMode.Empty);
                return;
              }
              line(e);
            },
            expr,
            (e, given, isLast) => {
              if (isLast) {
                e.trailingCommaAfterArguments(call);
                return;
              }
              emitterToken(e, ",");
            },
          );
        });
        emitterToken(e, ")");
      });
      return;
    }
    const grouped = this.groupedArgumentAmongComments(owner);
    if (grouped !== null) {
      const node = emitterNode(this, grouped);
      const list = emitterNode(this, owner);
      const lastEnd = args.length > 0 ? emitterNode(this, args[args.length - 1]).end : node.end;
      const beforeLastEnd = commentsBetween(this, list.start, node.start);
      const all = commentsBetween(this, node.end, lastEnd);
      const atEnd = commentsBetween(this, lastEnd, list.end);
      const comments: Lasting<Lasting<Comment[]>[]> = [beforeLastEnd, all];
      const isBroken = comments.some(x => hasLineBreakAfter(this, x)) || atEnd.some(x => x.isLine);
      if (isBroken) {
        groupWith(this, true, null, e => {
          emitterToken(e, "(");
          softBlockIndentWithSpace(e, !e.isOxfmt, e2 => {
            items(
              e2,
              owner,
              emitterNode(e2, owner).start,
              (e, previous, next, comment) => {
                const keepsEmptyLine = e.isOxfmt ? hasEmptyLineBefore(e, next, comment) : isNextLineEmpty(e, emitterNode(e, previous).end);
                if (keepsEmptyLine) {
                  lineOf(e, LineMode.Empty);
                  return;
                }
                line(e);
              },
              expr,
              (e, given, isLast) => {
                if (isLast) {
                  e.trailingCommaAfterArguments(call);
                  return;
                }
                emitterToken(e, ",");
              },
            );
          });
          emitterToken(e, ")");
        });
        return;
      }
      giveUp(this);
      return;
    }
    if (emitterKind(this, call) === K.Call && this.isLongCurriedCall(call)) {
      emitterToken(this, "(");
      softBlockIndentWithSpace(this, false, e => {
        items(
          e,
          owner,
          emitterNode(e, owner).start,
          (e2, previous, next, comment) => {
            const keepsEmptyLine = e2.isOxfmt ? hasEmptyLineBefore(e2, next, comment) : isNextLineEmpty(e2, emitterNode(e2, previous).end);
            if (keepsEmptyLine) {
              lineOf(e2, LineMode.Empty);
              return;
            }
            line(e2);
          },
          expr,
          (e, given, isLast) => {
            if (isLast) {
              e.trailingCommaAfterArguments(call);
              return;
            }
            emitterToken(e, ",");
          },
        );
      });
      emitterToken(this, ")");
      return;
    }
    if (this.flat.isOn) {
      group(this, e => {
        emitterToken(e, "(");
        softBlockIndentWithSpace(e, false, e2 => {
          items(
            e2,
            owner,
            emitterNode(e2, owner).start,
            (e, previous, next, comment) => {
              const keepsEmptyLine = e.isOxfmt ? hasEmptyLineBefore(e, next, comment) : isNextLineEmpty(e, emitterNode(e, previous).end);
              if (keepsEmptyLine) {
                lineOf(e, LineMode.Empty);
                return;
              }
              line(e);
            },
            expr,
            (e, given, isLast) => {
              if (isLast) {
                e.trailingCommaAfterArguments(call);
                return;
              }
              emitterToken(e, ",");
            },
          );
        });
        emitterToken(e, ")");
      });
      return;
    }
    const start = this.f.reserveTag();
    emitterToken(this, "(");
    softBlockIndentWithSpace(this, false, e => {
      items(
        e,
        owner,
        emitterNode(e, owner).start,
        (e2, previous, next, comment) => {
          const keepsEmptyLine = e2.isOxfmt ? hasEmptyLineBefore(e2, next, comment) : isNextLineEmpty(e2, emitterNode(e2, previous).end);
          if (keepsEmptyLine) {
            lineOf(e2, LineMode.Empty);
            return;
          }
          line(e2);
        },
        expr,
        (e, given, isLast) => {
          if (isLast) {
            e.trailingCommaAfterArguments(call);
            return;
          }
          emitterToken(e, ",");
        },
      );
    });
    emitterToken(this, ")");
    const shouldExpand = this.f.elementsFrom(start + 1).getWillBreak();
    groupFrom(this, start, shouldExpand);
  }

  /** The argument that's grouped. It has no comments. */
  groupedArgumentAmongComments(this: Pinned<Emitter>, list2: u32): u32 | null {
    const node = emitterNode(this, list2);
    const args = list(this, list2);
    if (args.length === 0) return null;
    const to = args.length - 1;
    const last = args[args.length - 1];
    const rest = subarray(args, 0, to);
    const beforeLast =
      rest.length > 0
        ? commentsAfterItem(this, node, rest[rest.length - 1], last).leadingNext
        : commentsBetween(this, node.start, emitterNode(this, last).start);
    const hasComments = beforeLast.length !== 0 || commentsBetween(this, emitterNode(this, last).end, node.end).length !== 0;
    const lastKind = emitterKind(this, last);
    const isLiteral = lastKind === K.Object || lastKind === K.Array;
    if (hasComments && (this.canGroupExpressionArgument(last) || (isLiteral && !this.isOxfmt))) return null;
    const groupedLayout = this.groupedLayout(args);
    if (groupedLayout === null) return null;
    if (groupedLayout === Grouped.Last) return last;
    if (args.length === 0) return null;
    const first = args[0];
    const after = commentsAfterItem(this, node, first, last);
    const hasComments2 =
      commentsBetween(this, node.start, emitterNode(this, first).start).length !== 0 ||
      !(after.beforeSeparator.length === 0 && after.atEndOfLine.length === 0) ||
      (this.isOxfmt && hasLineBreakAfter(this, after.leadingNext));
    return !hasComments2 ? first : null;
  }

  plainArguments(this: Pinned<Emitter>, call: u32): void {
    "use inline";
    emitterToken(this, "(");
    softBlockIndent(this, e => {
      const all = emitArgs(e, call);
      for (let i = 0; i < all.length; i++) {
        const argument = all[i];
        if (i > 0) {
          emitterToken(e, ",");
          line(e);
        }
        expr(e, argument);
      }
      e.trailingCommaAfterArguments(call);
    });
    emitterToken(this, ")");
  }

  isEmptyLineBetween(this: Pinned<Emitter>, argument: u32, next: u32): boolean {
    const end = emitterNode(this, argument).end;
    if (this.isOxfmt) {
      const between = slice(this, end, emitterNode(this, next).start);
      return between.length > 2 && immutableCountChar(between, 10) >= 2;
    }
    return isNextLineEmpty(this, end);
  }

  allArgsBrokenOut(this: Pinned<Emitter>, call: u32): void {
    const args = emitArgs(this, call);
    groupWith(this, true, null, e => {
      emitterToken(e, "(");
      softBlockIndentWithSpace(e, !e.isOxfmt, e2 => {
        for (let i = 0; i < args.length; i++) {
          const argument = args[i];
          expr(e2, argument);
          const at = i + 1;
          if (at >= args.length) break;
          const next = args[at];
          emitterToken(e2, ",");
          const keepsEmptyLine = e2.isOxfmt ? hasEmptyLineBefore(e2, next, null) : isNextLineEmpty(e2, emitterNode(e2, argument).end);
          if (keepsEmptyLine) lineOf(e2, LineMode.Empty);
          else line(e2);
        }
        e2.trailingCommaAfterArguments(call);
      });
      emitterToken(e, ")");
    });
  }

  allElementsBrokenOut(this: Pinned<Emitter>, call: u32, elements: Pinned<Vec<FormatElement | null>>): void {
    "use inline";
    groupWith(this, true, null, e => {
      emitterToken(e, "(");
      softBlockIndentWithSpace(e, !e.isOxfmt, e2 => {
        const all = elements.all();
        for (let i = 0; i < all.length; i++) {
          const element = all[i];
          if (i > 0) line(e2);
          emitterElement(e2, element);
        }
        e2.trailingCommaAfterArguments(call);
      });
      emitterToken(e, ")");
    });
  }

  groupedLayout(this: Pinned<Emitter>, args: Lasting<u32[]>): Grouped | null {
    if (args.length === 0) return null;
    const to = args.length - 1;
    const last = args[args.length - 1];
    const rest = subarray(args, 0, to);
    const penultimate = rest.length > 0 ? rest[rest.length - 1] : NONE;
    if (this.canGroupExpressionArgument(last)) return this.shouldGroupLast(args.length, penultimate, last) ? Grouped.Last : null;
    return args.length === 2 && this.shouldGroupFirst(penultimate, last) ? Grouped.First : null;
  }

  shouldGroupFirst(this: Pinned<Emitter>, first: u32, second: u32): boolean {
    const node = emitterNode(this, first);
    const holds =
      this.isFunctionLike(first) &&
      emitterKind(this, node.d) === K.Body &&
      holdsFor(emitterKind(this, second), kind2 => !(kind2 === K.Fn || kind2 === K.Arrow || kind2 === K.Cond || kind2 === K.Spread));
    return holds && !(node.has(PARENS) && this.isOxfmt) && this.isHopefullyShortCallArgument(second);
  }

  shouldGroupLast(this: Pinned<Emitter>, count: usize, penultimate: u32, last: u32): boolean {
    const kind = emitterKind(this, last);
    if (kind === emitterKind(this, penultimate)) return false;
    return (
      kind !== K.Array ||
      count === 1 ||
      !((count === 2 && emitterKind(this, penultimate) === K.Arrow) || canConciselyPrintArray(this, last))
    );
  }

  isSimpleTsType(this: Pinned<Emitter>, ty: u32): boolean {
    let node = emitterNode(this, ty);
    for (let i = 0; i < 2; i++) if (node.kind === K.ArrayType) node = emitterNode(this, node.a);
    const nodeKind = node.kind;
    const list2 = list(this, node.b);
    if (nodeKind === K.TypeRef && list2.length === 1) {
      const id = list2[0];
      node = emitterNode(this, id);
    }
    const kind = node.kind;
    if (kind === K.TypeRef) return node.b === NONE;
    const k = kind as K;
    if (k === K.TypeKeyword || k === K.LiteralType || k === K.TemplateType) return true;
    return false;
  }

  isHopefullyShortCallArgument(this: Pinned<Emitter>, id: u32): boolean {
    const node = emitterNode(this, id);
    switch (node.kind) {
      case K.As:
      case K.Satisfies:
        return this.isSimpleTsType(node.b) && isSimpleArgument(this, node.a, 1);
      case K.Call:
        if (emitArgs(this, id).length > 1 && this.isCallExpression(id)) return false;
        break;
      case K.New:
      case K.ImportCall:
        if (emitArgs(this, id).length > 1) return false;
        break;
      case K.Binary:
      case K.Logical:
        return isSimpleArgument(this, node.a, 1) && isSimpleArgument(this, node.b, 1);
      case K.Regex:
        return true;
    }
    return isSimpleArgument(this, id, 0);
  }

  canGroupExpressionArgument(this: Pinned<Emitter>, id: u32): boolean {
    outer: for (;;) {
      const node = emitterNode(this, id);
      const kind = node.kind;
      switch (kind) {
        case K.Object:
        case K.Array:
          return node.len > 0 || node.has(COMMENT);
        case K.As:
        case K.Satisfies:
          id = node.a;
          break;
        case K.Arrow:
          break outer;
        default:
          return (kind as K) === K.Fn;
      }
    }
    let isRecursion: boolean = false;
    for (;;) {
      const body = emitterNode(this, id).d;
      switch (emitterKind(this, body)) {
        case K.Body:
        case K.Object:
        case K.Array:
        case K.Jsx:
          return true;
        case K.Arrow:
          id = body;
          isRecursion = true;
          break;
        case K.Cond:
          return !isRecursion;
        default:
          return !isRecursion && emitterKind(this, this.stripNonNull(body)) === K.Call;
      }
    }
  }

  groupedArguments(this: Pinned<Emitter>, call: u32, layout: Grouped): void {
    const args = emitArgs(this, call);
    const lastIndex = args.length - 1;
    const groupedIndex = layout === Grouped.First ? 0 : lastIndex;
    const argument = groupedIndex < args.length ? args[groupedIndex] : NONE;
    const node = emitterNode(this, argument);
    const kind = emitterKind(this, call);
    const isCall = kind === K.New ? this.isOxfmt : (kind as K) === K.Call;
    const nodeKind = node.kind;
    const caches =
      nodeKind === K.Fn
        ? layout === Grouped.Last && isCall && (lastIndex !== 0 || hasOnlySimpleParameters(this, argument, false))
        : nodeKind === K.Arrow &&
          (emitterKind(this, node.d) !== K.Body || params(this, argument).length !== 0 || !(node.b === NONE && node.c === NONE));
    if (this.flat.isOn) {
      const nodeKind = node.kind;
      const options: ExprOptions = !caches
        ? { kind: ExprOptionsKind.None }
        : nodeKind === K.Arrow
          ? { kind: ExprOptionsKind.Arrow, value: new ArrowOptions(null, layout, false) }
          : { kind: ExprOptionsKind.Function, value: new FunctionOptions(false, true) };
      if (caches && mayBeDecoratedFunction(this.tree, call, argument)) {
        giveUp(this);
        return;
      }
      this.followGroupedArguments(call, argument, options);
      return;
    }
    const elements = pinned(new Vec<FormatElement | null>(96));
    let groupedBreaks: boolean = false;
    let nonGroupedBreaks: boolean = false;
    for (let i = 0; i < args.length; i++) {
      const id = args[i];
      const element = intern(this, e => {
        if (i === groupedIndex && caches) {
          const grouped: Grouped | null = null as Grouped | null;
          const nodeKind = node.kind;
          exprWith(
            e,
            id,
            nodeKind === K.Arrow
              ? { kind: ExprOptionsKind.Arrow, value: new ArrowOptions(null, grouped, true) }
              : { kind: ExprOptionsKind.Function, value: new FunctionOptions(true, false) },
          );
        } else {
          expr(e, id);
        }
        tokenIf(e, i !== lastIndex, ",");
      });
      const breaks = element !== null && formatElementWillBreak(element, this.f);
      if (i === groupedIndex) groupedBreaks = breaks;
      else nonGroupedBreaks ||= breaks;
      elements.push(element);
    }
    if (nonGroupedBreaks) {
      this.allElementsBrokenOut(call, elements);
      return;
    }
    const mostExpanded = variant(this, e => {
      e.allElementsBrokenOut(call, elements);
    });
    if (caches) {
      if (mayBeDecoratedFunction(this.tree, call, argument)) {
        giveUp(this);
        return;
      }
      let function_: u32 = argument;
      for (;;) {
        const hasParameters = params(this, function_).length !== 0;
        if (
          (hasParameters || emitterKind(this, function_) === K.Arrow) &&
          (!this.removeSoftLinesOfCached([function_, Part.Parameters]) ||
            (!hasParameters && this.isOxfmt && !this.removeSoftLinesOfCached([function_, Part.EmptyParameters])))
        ) {
          this.allElementsBrokenOut(call, elements);
          return;
        }
        function_ = emitterNode(this, function_).d;
        if (layout === Grouped.First || emitterKind(this, function_) !== K.Arrow) break;
      }
      const element = intern(this, e => {
        const grouped = layout as Grouped | null;
        const nodeKind = node.kind;
        exprWith(
          e,
          argument,
          nodeKind === K.Arrow
            ? { kind: ExprOptionsKind.Arrow, value: new ArrowOptions(null, grouped, true) }
            : { kind: ExprOptionsKind.Function, value: new FunctionOptions(true, false) },
        );
        tokenIf(e, groupedIndex !== lastIndex, ",");
      });
      groupedBreaks = element !== null && formatElementWillBreak(element, this.f);
      if (groupedIndex < elements.length) elements.room[groupedIndex] = element;
    }
    const middle = variant(this, e => {
      emitterToken(e, "(");
      const all = elements.all();
      for (let i = 0; i < all.length; i++) {
        const element = all[i];
        if (i > 0) line(e);
        if (i === groupedIndex) {
          groupWith(e, true, null, e2 => {
            emitterElement(e2, element);
          });
        } else {
          emitterElement(e, element);
        }
      }
      emitterToken(e, ")");
    });
    if (groupedBreaks) {
      expandParent(this);
      bestFitting(this, [middle, mostExpanded], Fallback.MostExpanded);
      return;
    }
    const mostFlat = variant(this, e => {
      emitterToken(e, "(");
      const all = elements.all();
      for (let i = 0; i < all.length; i++) {
        const element = all[i];
        if (i > 0) line(e);
        emitterElement(e, element);
      }
      emitterToken(e, ")");
    });
    bestFitting(this, [mostFlat, middle, mostExpanded], Fallback.MostExpanded);
  }

  followGroupedArguments(this: Pinned<Emitter>, call: u32, grouped: u32, options: ExprOptions): void {
    const list = emitterNode(this, emitterNode(this, call).c);
    const args = emitArgs(this, call);
    if (!list.has(MULTILINE)) {
      group(this, e => {
        emitterToken(e, "(");
        mayBreak(e);
        makeGroupFlat(e);
        for (let i = 0; i < args.length; i++) {
          const argument = args[i];
          if (i > 0) keyword(e, ",");
          expr(e, argument);
        }
        emitterToken(e, ")");
      });
      return;
    }
    const start = position(this);
    const isInFlatVariant = this.follow.isInFlatVariant();
    const before = this.follow.forcedBreaks;
    let breaksInGrouped: u32 = 0;
    const at = list.start + 1;
    if (at < this.src.length && this.src[at] === 10) {
      const isChain = emitterKind(this, grouped) === K.Arrow && emitterKind(this, emitterNode(this, grouped).d) === K.Arrow;
      let firstLine: i32 | null = null as i32 | null;
      startExpandedVariant(this);
      emitterToken(this, "(");
      softBlockIndent(this, e => {
        for (let i = 0; i < args.length; i++) {
          const argument = args[i];
          if (i > 0) {
            emitterToken(e, ",");
            line(e);
          }
          if (argument !== grouped) {
            expr(e, argument);
            continue;
          }
          const before = e.follow.forcedBreaks;
          firstLine = findFirstLine(e, grouped, false, e2 => {
            expr(e2, argument);
          });
          breaksInGrouped = (e.follow.forcedBreaks - before) >>> 0;
        }
        e.trailingCommaAfterArguments(call);
      });
      emitterToken(this, ")");
      endGroup(this);
      if ((this.follow.forcedBreaks - before) >>> 0 === breaksInGrouped) {
        this.flat.matches &&= !isChain && !isInFlatVariant;
        mustNotFit(this, start, firstLine);
      }
      return;
    }
    emitterToken(this, "(");
    mayBreakInExpandedVariant(this);
    startFlatVariant(this);
    for (let i = 0; i < args.length; i++) {
      const argument = args[i];
      if (i > 0) keyword(this, ",");
      if (argument !== grouped) {
        expr(this, argument);
        continue;
      }
      const before = this.follow.forcedBreaks;
      startExpandedVariant(this);
      if (!isInFlatVariant) mustFit(this);
      exprWith(this, argument, options);
      endGroup(this);
      breaksInGrouped = (this.follow.forcedBreaks - before) >>> 0;
    }
    emitterToken(this, ")");
    endGroup(this);
    this.flat.matches &&= (this.follow.forcedBreaks - before) >>> 0 === breaksInGrouped;
    if (breaksInGrouped === 0) {
      this.flat.matches &&= !isInFlatVariant;
      mustNotFit(this, start, null);
    }
  }

  removeSoftLinesOfCached(this: Pinned<Emitter>, key: [u32, Part]): boolean {
    const cached = this.cache.lookUp(key);
    if (cached === undefined) return true;
    const cached2 = capture(this, e => {
      emitterElement(e, cached);
    });
    const cleaned = intern(this, e => {
      signatureWithoutLines(e, cached2);
    });
    if (cleaned === null) return true;
    if (formatElementWillBreak(cleaned, this.f)) return false;
    this.cache.insert(key, cleaned);
    return true;
  }

  isReactHookWithDepsArray(this: Pinned<Emitter>, args: Lasting<u32[]>): boolean {
    let callback: u32;
    let deps: u32;
    if (args.length === 2) {
      const argsCallback = args[0];
      const argsDeps = args[1];
      callback = argsCallback;
      deps = argsDeps;
    } else {
      if (args.length !== 3) return false;
      const first = args[0];
      const argsCallback = args[1];
      const argsDeps = args[2];
      if (emitterKind(this, first) !== K.Ident) return false;
      callback = argsCallback;
      deps = argsDeps;
    }
    return (
      emitterKind(this, deps) === K.Array &&
      emitterKind(this, callback) === K.Arrow &&
      params(this, callback).length === 0 &&
      emitterKind(this, emitterNode(this, callback).d) === K.Body &&
      !(emitterNode(this, deps).len === 0 && emitterNode(this, deps).has(COMMENT))
    );
  }

  memberExpression(this: Pinned<Emitter>, id: u32): void {
    const node = emitterNode(this, id);
    const start = this.f.elements().length;
    const needsLabel = node.kind === K.Dot && this.mayNeedLabelOfObject(id);
    if (needsLabel && this.flat.isOn) {
      notFlat(this);
      return;
    }
    if (needsLabel) {
      exactly(this, e => {
        expr(e, node.a);
      });
    } else {
      expr(this, node.a);
    }
    this.boundaryAfterObject();
    if (node.kind === K.Index) {
      computedMember(this, id);
      return;
    }
    if (this.shouldInlineMember(id, start, needsLabel)) {
      this.lookup(node);
      return;
    }
    group(this, e => {
      indent(e, e2 => {
        softLine(e2);
        e2.lookup(node);
      });
    });
  }

  lookup(this: Pinned<Emitter>, member: Node): void {
    const name = emitterNode(this, member.b);
    const operator = member.has(OPTIONAL) ? "?." : ".";
    emitterToken(this, operator);
    source(this, name.start, name.end);
  }

  mayNeedLabelOfObject(this: Pinned<Emitter>, id: u32): boolean {
    if (isFlat(this)) return false;
    let outer = emitterNode(this, emitterNode(this, id).parent);
    while (outer.kind === K.NonNull) outer = emitterNode(this, outer.parent);
    const outerKind = outer.kind as K;
    if (!(outerKind === K.Assign || outerKind === K.Declarator)) return false;
    let object = emitterNode(this, emitterNode(this, id).a);
    for (;;) {
      const objectKind = object.kind;
      switch (objectKind) {
        case K.Dot:
        case K.Index:
          object = emitterNode(this, object.a);
          continue;
        case K.NonNull:
          if (this.isOxfmt) {
            object = emitterNode(this, object.a);
            continue;
          }
          break;
        case K.Call: {
          const kind2 = emitterKind(this, object.a);
          if (kind2 === K.Dot || kind2 === K.Index) return true;
          return false;
        }
      }
      return false;
    }
  }

  shouldInlineMember(this: Pinned<Emitter>, id: u32, start: usize, needsLabel: boolean): boolean {
    const node = emitterNode(this, id);
    const isPrivate = emitterKind(this, node.b) === K.PrivateName;
    if (isPrivate && this.isOxfmt) return true;
    let outer = emitterNode(this, node.parent);
    while (outer.kind === K.NonNull) outer = emitterNode(this, outer.parent);
    const outerKind = outer.kind as K;
    const isInMember = outerKind === K.Dot || outerKind === K.Index;
    if (!isInMember && !isPrivate && emitterKind(this, node.a) === K.Ident) return true;
    if ((outer.kind === K.Assign && !outer.has(TARGET)) || (outer.kind as K) === K.Declarator) {
      const object = this.stripNonNull(node.a);
      if (
        (emitterKind(this, object) === K.Call && emitArgs(this, object).length !== 0) ||
        (needsLabel && this.f.elementsFrom(start).hasLabel())
      )
        return true;
    }
    const looksThroughChains = this.isJavascript || this.isOxfmt;
    let child: u32 = id;
    let isOnLeftEdge: boolean = true;
    for (;;) {
      if (!looksThroughChains && isChainRoot(this, child)) return false;
      const parent = emitterNode(this, child).parent;
      const above = emitterNode(this, parent);
      const aboveKind = above.kind;
      if (aboveKind === K.Dot || aboveKind === K.Index || aboveKind === K.NonNull) {
        isOnLeftEdge &&= above.a === child;
        child = parent;
      } else {
        if (aboveKind === K.New) return isOnLeftEdge;
        return above.kind === K.Assign && !above.has(TARGET) && emitterKind(this, above.a) !== K.Ident;
      }
    }
  }

  mayHaveEmbeddedLanguage(this: Pinned<Emitter>, template: u32): boolean {
    const parent = emitterNode(this, emitterNode(this, template).parent);
    switch (parent.kind) {
      case K.Tagged:
        if (parent.c === template) {
          const tag = emitterTextOf(this, parent.a);
          let count = 0;
          for (const item of tag) {
            if (!isAsciiLetter(item)) break;
            count++;
          }
          return (
            (count <= tag.length &&
              (count === 0 ||
                isText(cut(tag, 0, count), "css") ||
                isText(cut(tag, 0, count), "styled") ||
                isText(cut(tag, 0, count), "gql") ||
                isText(cut(tag, 0, count), "graphql") ||
                isText(cut(tag, 0, count), "html") ||
                isText(cut(tag, 0, count), "md") ||
                isText(cut(tag, 0, count), "markdown")) &&
              !isText(tag, "$")) ||
            contains(tag, letters("extend")) ||
            endsWithText(tag, "each")
          );
        }
        break;
      case K.JsxContainer: {
        const above = emitterNode(this, parent.parent);
        if (above.kind === K.JsxAttr) return isText(emitterTextOf(this, above.a), "css");
        return isText(emitterTextOf(this, emitterNode(this, above.a).a), "style");
      }
      case K.Args:
        return isName(this, emitterNode(this, parent.parent).a, letters("graphql"));
    }
    return false;
  }
}

function mayBeDecoratedFunction(tree: Pinned<Tree>, call: u32, argument: u32): boolean {
  const node = tree.node(call);
  if (!(
    node.kind === K.Call &&
    tree.kind(node.a) === K.Call &&
    tree.kind(argument) === K.Arrow &&
    tree.kind(tree.node(argument).d) === K.Body &&
    tree.list(node.c).length === 1
  ))
    return false;
  const kind = tree.kind(node.parent);
  return kind === K.Declarator || kind === K.ExportDefault || kind === K.Assign;
}
