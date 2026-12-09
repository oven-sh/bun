"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8FirstCodepoint } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { isTypeScriptIdentifierPart } from "../../../bun-core/string/index.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { enclosingStatementList, mayHaveSideEffects } from "../unicorn.ts";
import { lastCodePoint } from "../../utils/text.ts";
import { isGlobal, isVisiblyArray } from "../../utils/visible.ts";
import { Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce combining multiple `Array#push()`, `Element#classList.{add,remove}()`, and `importScripts()` into one call. */
export class PreferSingleCall implements Value {
  constructor(readonly ignore: Pinned<Vec<string>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-single-call", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["push", "unshift", "add", "remove"]).functionCalls(["importScripts"]);
  }

  static new(options: Lasting<Json[]>): PreferSingleCall {
    return new PreferSingleCall(mappedList<string, string>(objectStrings(optionsObject(options, 0), "ignore").all(), item => item));
  }

  start(file: File): [Name, Name, Name, Name, Name] | null {
    const all: Lasting<string[]> = ["push", "unshift", "classList", "importScripts"];
    return all.some(x => findName(file, x) !== null)
      ? [
          fileNameOf(file, "push"),
          fileNameOf(file, "unshift"),
          fileNameOf(file, "add"),
          fileNameOf(file, "remove"),
          fileNameOf(file, "importScripts"),
        ]
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferSingleCall, [Name, Name, Name, Name, Name]>>): void {
    const it = e.callee();
    let name: Name | null;
    if (it !== null) {
      const memberName = it.memberName();
      name = memberName !== null ? memberName.name : it.asIdent();
    } else {
      name = null;
    }
    if (!(
      name !== null &&
      (name.eq2(cx.state[0]) || name.eq2(cx.state[1]) || name.eq2(cx.state[2]) || name.eq2(cx.state[3]) || name.eq2(cx.state[4]))
    ))
      return;
    const parent = e.parent();
    if (parent.kind !== NodeKind.Stmt) return;
    const currEs = parent.value;
    const classifyStatement = this.classifyStatement(currEs);
    if (classifyStatement === null) return;
    const [currCall, currInfo] = classifyStatement;
    const statementList = enclosingStatementList(currEs);
    const prevEs = statementList !== null ? statementList.before(currEs.span().start) : null;
    if (prevEs === null) return;
    const classifyStatement2 = this.classifyStatement(prevEs);
    if (classifyStatement2 === null) return;
    const [prevCall, prevInfo] = classifyStatement2;
    if (prevInfo.description !== currInfo.description || !isSame(prevInfo.receiverText, currInfo.receiverText)) return;
    // oxlint treats every `.push` as `Array#push`, but `Readable#push(chunk, encoding)` is a different method.
    // Merging also evaluates the second call's arguments before the first call runs, so they must not depend on it:
    // `rows.push(nextId()); rows.push(nextId())`.
    const isSafe = (): boolean => {
      const description = currInfo.description;
      if (description === "Array#push()") {
        return isVisiblyArray(currInfo.receiver) && !currCall[1].args().some(Expr, arg => mayHaveSideEffects(arg));
      }
      if (description === "Array#unshift()") {
        const holds = isVisiblyArray(currInfo.receiver) && !currCall[1].args().some(Expr, arg => mayHaveSideEffects(arg));
        return holds && !prevCall[1].args().some(Expr, arg => mayHaveSideEffects(arg));
      }
      if (description === "importScripts()") {
        // The first script can define a variable that the second call's argument reads, so only string literals are
        // safe.
        return isGlobal(currInfo.receiver, "importScripts") && currCall[1].args().every(Expr, arg => arg.tag() === ExprTag.String);
      }
      return false;
    };
    const report = pinned(cx.report(currInfo.diagnosticSpan, PREFER_SINGLE_CALL).data("description", currInfo.description));
    const gone = pinned(
      report.fixWhereSafe(isSafe, (fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
        const first = prevEs.span();
        const second = currEs.span();
        const keepSecondCall = currInfo.keepSecondCall;
        const removalSpan = keepSecondCall ? Span.new(first.start, second.start) : Span.new(first.end, second.end);
        // Give up if the first call changes something that an argument of the second reads, or if a comment would
        // be lost.
        const found = currCall[1].args().some(Expr, arg => argReferencesReceiver(slice(fixer, arg.outerSpan()), prevInfo.receiverText));
        if (found || commentsIn(fixer, removalSpan).next() !== null) return null;
        let target: [Expr, Call];
        let source: [Expr, Call];
        if (keepSecondCall) {
          target = currCall;
          source = prevCall;
        } else {
          target = prevCall;
          source = currCall;
        }
        const fix = pinned(roomy<Pinned<Fix>>(2));
        if (!source[1].args().isEmpty(Expr)) {
          const targetSrc = target[0].text();
          const to = Math.max(targetSrc.length - 1, 0);
          const beforeParen = trimJsWhitespaceEnd(to <= targetSrc.length ? cut(targetSrc, 0, to) : NOTHING);
          const arguments_ = target[1].args().isEmpty(Expr)
            ? pinned(new Buf())
            : endsWithText(beforeParen, ",")
              ? pinned(Buf.ofText(" "))
              : pinned(Buf.ofText(", "));
          let count = 0;
          for (const argument of source[1].args().each(Expr)) {
            const i = count++;
            arguments_.addText(i === 0 ? "" : ", ");
            arguments_.add(slice(fixer, argument.outerSpan()));
          }
          arguments_.push(ch(")"));
          const end = target[0].span().end;
          fix.push(fixerReplace(fixer, Span.new(Math.max(end - 1, 0), end), arguments_));
        }
        // Keep the second statement's `;` if the first has none.
        const needsSemi =
          !keepSecondCall &&
          !endsWithText(trimJsWhitespaceEnd(prevEs.text()), ";") &&
          endsWithText(trimJsWhitespaceEnd(currEs.text()), ";");
        fix.push(pinned(fixerReplace(fixer, removalSpan, needsSemi ? ";" : "")));
        return fix;
      }),
    );
    gone.drop();
  }

  /** The call that makes up the whole `statement`, if the rule checks that kind of call. */
  classifyStatement(statement: Stmt): [[Expr, Call], CallInfo] | null {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Expr) return null;
    const e = kind.value;
    // oxlint doesn't treat a parenthesized call or an optional chain as a call.
    const call = e.asCall();
    if (!(call !== null && call.chain() === Chain.No && !e.isParenthesized())) return null;
    const classifyCall = this.classifyCall(call);
    if (classifyCall === null) return null;
    return [[e, call], classifyCall];
  }

  classifyCall(call: Call): CallInfo | null {
    const callee = call.callee();
    const kind = callee.kind();
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (name.is("importScripts"))
        return new CallInfo(
          /* description */ "importScripts()",
          /* receiver */ callee,
          /* receiverText */ letters("importScripts"),
          callee.span(),
          /* keepSecondCall */ false,
        );
    }
    if (!(kind.kind === ExprKindTag.Dot && kind.chain === Chain.No && !callee.isPrivateMember())) return null;
    const { obj, name } = kind;
    const method = name.bytes();
    let description: string;
    let receiver: Expr;
    let keepSecondCall: boolean;
    if (isText(method, "push") || isText(method, "unshift")) {
      const calleeText = slice(callee.file, callee.outerSpan());
      if (DEFAULT_ARRAY_MUTATION_IGNORE.some(x => isText(calleeText, x)) || this.ignore.all().some(x => isText(calleeText, x))) return null;
      const isPush = isText(method, "push");
      description = isPush ? "Array#push()" : "Array#unshift()";
      receiver = obj;
      keepSecondCall = !isPush;
    } else if (isText(method, "add") || isText(method, "remove")) {
      // `<element>.classList.add/remove`
      const kind = obj.kind();
      if (!(kind.kind === ExprKindTag.Dot && kind.chain === Chain.No)) return null;
      const element = kind.obj;
      if (!kind.name.name.is("classList")) return null;
      description = isText(method, "add") ? "Element#classList.add()" : "Element#classList.remove()";
      receiver = element;
      keepSecondCall = false;
    } else {
      return null;
    }
    return isStableReceiver(receiver) ? new CallInfo(description, receiver, receiver.text(), name.span(), keepSecondCall) : null;
  }
}

const PREFER_SINGLE_CALL: Message = Message.new("", "Do not call `{{description}}` multiple times.");

const DEFAULT_ARRAY_MUTATION_IGNORE: Lasting<string[]> = [
  "stream.push",
  "this.push",
  "this.stream.push",
  "process.stdin.push",
  "process.stdout.push",
  "process.stderr.push",
  "stream.unshift",
  "this.unshift",
  "this.stream.unshift",
  "process.stdin.unshift",
  "process.stdout.unshift",
  "process.stderr.unshift",
];

class CallInfo implements Value {
  constructor(
    readonly description: string,
    /** The array, the element, or `importScripts`. */
    readonly receiver: Expr,
    readonly receiverText: Bytes,
    readonly diagnosticSpan: Span,
    readonly keepSecondCall: boolean,
  ) {}
}

/** `a`, `this`, `a.b.c` */
function isStableReceiver(expr: Expr): boolean {
  let at = expr;
  for (;;) {
    const kind = at.kind();
    if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.This) return true;
    if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No && !at.isPrivateMember()) at = kind.obj;
    else return false;
  }
}

/** True if `argSrc` contains the text `receiver`, other than as part of a longer name. */
function argReferencesReceiver(argSrc: Bytes, receiver: Bytes): boolean {
  if (receiver.length === 0) return false;
  let from: usize = 0;
  while (from <= argSrc.length) {
    const rest = cut(argSrc, from);
    const index = indexOf(rest, receiver);
    if (index === null) break;
    const start = from + index;
    const end = from + index + receiver.length;
    const before = start <= argSrc.length ? lastCodePoint(cut(argSrc, 0, start)) : null;
    const after = end <= argSrc.length ? wtf8FirstCodepoint(cut(argSrc, end)) : null;
    if (!(before !== null && isTypeScriptIdentifierPart(before | 0)) && !(after !== null && isTypeScriptIdentifierPart(after | 0)))
      return true;
    from = start + 1;
  }
  return false;
}
