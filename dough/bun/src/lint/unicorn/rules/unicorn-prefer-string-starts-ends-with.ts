"use on demand";
"use among threads";
import { concat, textOf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, endsWithText, isAsciiLetter, startsWithText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerKeepsComments, fixerReplace } from "../../fix.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { printString } from "../../oxlint/codegen.ts";
import { AssertionKind, type Ast, type Node as RegexAstNode, type RegexAstKind, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { isVisiblyString } from "../../utils/visible.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const TEST_BIT: u32 = bitOfName("test");

/** Prefer `String#startsWith()` and `String#endsWith()` over `RegExp#test()`. */
export class PreferStringStartsEndsWith implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-string-starts-ends-with", Kind.Problem)
      .withFixable(Fixable.Code)
      .withWithTypes("prefer-string-starts-ends-with");
  }

  static get ON(): Pinned<On> {
    return PREFER_STRING_STARTS_ENDS_WITH_ON;
  }

  static new(given: Lasting<Json[]>): PreferStringStartsEndsWith {
    return new PreferStringStartsEndsWith();
  }

  narrow(file: File): On {
    if (mentionsBit(file, TEST_BIT) && file.hasExprs([ExprTag.Regex])) return PREFER_STRING_STARTS_ENDS_WITH_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferStringStartsEndsWith>>): void {
    const call = e.asCall();
    if (!(call !== null && !call.isOptional())) return;
    const member = getMemberExpr(call.callee());
    if (member === null) return;
    const kind = member.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const { obj, name } = kind;
    const objKind = obj.kind();
    if (objKind.kind !== ExprKindTag.Regex) return;
    const literal = objKind.value;
    if (!name.name.is("test")) return;
    const regex = checkRegex(literal.pattern(), literal.flags());
    if (regex === null) return;
    const [isStart, characters] = regex;
    // `test` converts `undefined`, a number or a `URL` to a string, but those values have no `startsWith` method. A
    // call whose result is unused is only there for its side effect on `RegExp.$_`.
    const isSafe = (): boolean => {
      const target = canReplace(call);
      if (!(target !== null && isVisiblyString(target))) return false;
      const parent = e.parent();
      return !(parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr);
    };
    const gone = pinned(
      cx
        .report(member, isStart ? STARTS_WITH : ENDS_WITH)
        .unlessClaimed(e)
        .fixWhereSafe(isSafe, (fixer): Pinned<Fix> | null => {
          const target = canReplace(call);
          if (target === null) return null;
          const all = characters.all();
          const vec = pinned(new Vec<u32>());
          const found = all.every(item => {
            const fromU322 = fromU32(item);
            if (fromU322 !== null) vec.push(fromU322);
            return fromU322 !== null;
          });
          const list = pinned(vecOf(vec.all()));
          if (!found) return null;
          const argument = textOf(list.all());
          const method = isStart ? letters(".startsWith(") : letters(".endsWith(");
          const content = pinned(concat(target.text(), method));
          printString(content, bytesNear(argument), ch("'"));
          content.push(ch(")"));
          const fix = pinned(fixerReplace(fixer, e, content));
          return fixerKeepsComments(fixer, fix) ? fix : null;
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const STARTS_WITH: Message = Message.new("", "Prefer String#startsWith over a regex with a caret.");
const ENDS_WITH: Message = Message.new("", "Prefer String#endsWith over a regex with a dollar sign.");
const PREFER_STRING_STARTS_ENDS_WITH_ON: Pinned<On> = On.new().methodCalls(["test"]);

/** The call's argument, if a method can be called on it without adding parentheses. */
function canReplace(call: Call): Expr | null {
  const argument = call.args().first(Expr);
  if (!(argument !== null && call.args().getLen(Expr) === 1)) return null;
  const tag = argument.tag();
  let can: boolean;
  switch (tag) {
    case ExprTag.String:
    case ExprTag.Template:
    case ExprTag.Ident:
      can = true;
      break;
    case ExprTag.Dot:
    case ExprTag.Index:
    case ExprTag.Call:
      can = !argument.isChainRoot() && !argument.isPrivateMember();
      break;
    default:
      can = false;
  }
  return can ? argument : null;
}

/** Returns `true` for a `^` followed by characters and `false` for characters followed by a `$`, plus the characters. */
function checkRegex(pattern: Bytes, flags: Bytes): [boolean, Pinned<Vec<u32>>] | null {
  if (
    (!startsWithText(pattern, "^") && !endsWithText(pattern, "$")) ||
    containsChar(flags, ch("m")) ||
    (containsChar(flags, ch("i")) && pattern.some(x => isAsciiLetter(x)))
  )
    return null;
  const ast: Pinned<Ast> | null = orNull(() => parsePattern(pattern, Mode.fromFlags(flags), Options.default()), ThrownValidatorSyntaxError);
  if (ast === null) return null;
  const kind: RegexAstKind = ast.pattern().kind();
  if (kind.kind !== RegexAstKindKind.Pattern) return null;
  const alternatives = kind.alternatives;
  const node: RegexAstNode | null = alternatives.first();
  if (!(node !== null && alternatives.len() === 1)) return null;
  const nodeKind: RegexAstKind = node.kind();
  if (nodeKind.kind !== RegexAstKindKind.Alternative) return null;
  const elements = nodeKind.elements;
  const terms = pinned(elements.iter());
  const elementsNode = elements.first();
  if (elementsNode === null) return null;
  const elementsNodeKind = elementsNode.kind();
  let isStart: boolean;
  if (elementsNodeKind.kind === RegexAstKindKind.Assertion && elementsNodeKind.value.kind === AssertionKind.Start) {
    terms.next();
    isStart = true;
  } else {
    const nextBack: RegexAstNode | null = terms.nextBack();
    if (nextBack === null) return null;
    const kind = nextBack.kind();
    if (kind.kind === RegexAstKindKind.Assertion && kind.value.kind === AssertionKind.End) isStart = false;
    else return null;
  }
  const all = pinned(new Vec<u32>());
  let found: boolean = true;
  for (let it = terms.next(); it !== null; it = terms.next()) {
    const kind = it.kind();
    const x = kind.kind === RegexAstKindKind.Character ? kind.value : null;
    if (x !== null) all.push(x);
    if (x === null) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  return [isStart, all];
}
