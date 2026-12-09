"use on demand";
"use among threads";
import { Buf, concat, oneByte, twoBytes, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { numberFract, numberIsFinite, usizeOfFloat } from "../../../../rust/formatting.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { getConstVariableInitializer, getInnerExpression, staticString } from "../../oxlint/ast-util.ts";
import { isRegexpCallee } from "../../oxlint/regex-flags.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { REG_EXP_BIT } from "../../tables.ts";
import { type TokensToken, tokensIn } from "../../tokens/index.ts";
import { getStringIfConstant } from "../../utils/eslint-utils/get-string-if-constant.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { isCommaToken } from "../../utils/eslint-utils/token-predicate.ts";
import { UnicodeFlag, isValidWithUnicodeFlag } from "../../utils/regular-expressions.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp, Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce the use of `u` or `v` flag on regular expressions. */
export class RequireUnicodeRegexp implements Value {
  constructor(readonly requireFlag: UnicodeFlag | null) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("require-unicode-regexp", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex, ExprTag.New]).callsNamed(["RegExp"]).finish();
  }

  /** ESLint's `checkFlags` */
  isMissingFlag(flags: Bytes): boolean {
    const requireFlag = this.requireFlag;
    if (requireFlag !== null && requireFlag === UnicodeFlag.V) return !containsChar(flags, ch("v"));
    if (requireFlag !== null && requireFlag === UnicodeFlag.U) return !containsChar(flags, ch("u"));
    return !containsChar(flags, ch("u")) && !containsChar(flags, ch("v"));
  }

  requiresV(): boolean {
    return this.requireFlag === UnicodeFlag.V;
  }

  requireMessage(): Message {
    "use inline";
    if (this.requiresV()) return REQUIRE_V_FLAG;
    return REQUIRE_U_FLAG;
  }

  addMessage(): Message {
    "use inline";
    if (this.requiresV()) return ADD_V_FLAG;
    return ADD_U_FLAG;
  }

  /** The flag to add. */
  replaceFlag(): u8 {
    "use inline";
    if (this.requiresV()) return ch("v");
    return ch("u");
  }

  /** The flag that it replaces. */
  otherFlag(): u8 {
    "use inline";
    if (this.requireFlag === UnicodeFlag.U) return ch("v");
    return ch("u");
  }

  isValidWithFlag(file: File, pattern: Bytes): boolean {
    "use inline";
    const flag = this.requireFlag ?? UnicodeFlag.U;
    return isValidWithUnicodeFlag(file.language.ecmaVersion, pattern, flag);
  }

  static new(options: Lasting<Json[]>): RequireUnicodeRegexp {
    "use inline";
    const str2 = objectStr(optionsObject(options, 0), "requireFlag");
    return new RequireUnicodeRegexp(str2 !== null && str2 === "u" ? UnicodeFlag.U : str2 !== null && str2 === "v" ? UnicodeFlag.V : null);
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Regex]));
    if (file.language.isOxlint && mentionsBit(file, REG_EXP_BIT)) return on.withExprs([ExprTag.New]).callsNamed(["RegExp"]);
    if (file.language.isOxlint) return on.copy();
    return on.finish();
  }

  onExpr(e: Expr, cx: Pinned<Cx<RequireUnicodeRegexp>>): void {
    // oxlint goes by the callee's name without resolving the variable.
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
      const call = kind.value;
      const args = call.args();
      if (!isRegexpCallee(call.callee()) || args.some(Expr, arg => arg.tag() === ExprTag.Spread)) return;
      const argsFlags = args.get(1, Expr);
      const flags: Pinned<Buf> | null = argsFlags !== null ? resolveFlags(argsFlags, pinned(new Vec<Expr>(64))) : new Buf();
      if (flags !== null && this.isMissingFlag(flags.bytes())) cx.report(e, this.requireMessage()).drop();
      return;
    }
    const regex = e.asRegex();
    if (regex === null) return;
    if (!this.isMissingFlag(regex.flags())) return;
    const gone = pinned(
      cx.report(e, this.requireMessage()).suggest(this.addMessage(), (fixer): Pinned<Fix> | null => {
        if (!this.isValidWithFlag(fixer, regex.pattern())) return null;
        const text = e.text();
        const flagsStart = text.length - regex.flags().length;
        if (this.requireFlag !== null) {
          const replaced = replaceFirst(text, flagsStart, this.otherFlag(), this.replaceFlag());
          if (replaced !== null) return fixerReplace<Expr, Pinned<Buf>>(fixer, e, replaced);
        }
        return fixerInsertAfter<Expr, Bytes>(fixer, e, oneByte(this.replaceFlag()));
      }),
    );
    gone.drop();
  }

  finish(cx: Pinned<Cx<RequireUnicodeRegexp>>): void {
    const file = cx.base.file;
    const references = pinned(ReferenceTracker.new(file).iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP))));
    const scope = references.length !== 0 ? fileScope(file) : null;
    for (const reference of references.all()) {
      const node = reference.expr();
      const call = reference.getCall();
      if (!(node !== null && call !== null)) continue;
      const patternNode = call.args().first(Expr);
      const flagsNode = call.args().get(1, Expr);
      if (patternNode !== null && patternNode.tag() === ExprTag.Spread) continue;
      const flags = flagsNode !== null ? getStringIfConstant(flagsNode, scope) : null;
      const isMissingFlag = flags !== null ? this.isMissingFlag(cowDeref_U8s(flags)) : flagsNode === null;
      if (!isMissingFlag) continue;
      const gone = pinned(
        cx.report(node, this.requireMessage()).suggest(this.addMessage(), (fixer): Pinned<Fix> | null => {
          if (patternNode === null) return null;
          const pattern = getStringIfConstant(patternNode, scope);
          if (pattern === null) return null;
          if (!this.isValidWithFlag(file, cowDeref_U8s(pattern))) return null;
          const replaceFlag = this.replaceFlag();
          if (flagsNode === null) {
            // The last token is the closing parenthesis.
            const iterator = pinned(tokensIn(file, node));
            let penultimateToken: TokensToken | null = null;
            let count = 0;
            for (let next = iterator.nextBack(); next !== null; next = iterator.nextBack()) {
              if (!(count++ >= 1)) continue;
              penultimateToken = next;
              break;
            }
            if (penultimateToken === null) return null;
            const argument = isCommaToken(penultimateToken) ? ` "${utf8Of(replaceFlag)}",` : `, "${utf8Of(replaceFlag)}"`;
            return pinned(fixerInsertAfter(fixer, penultimateToken, argument));
          }
          const text = flagsNode.text();
          // A `u` in the text can be part of an escape such as `\u0067`, and a flag can come from a substitution.
          const kind = flagsNode.kind();
          let isPlainText: boolean;
          if (kind.kind === ExprKindTag.String) {
            isPlainText = !containsChar(text, ch("\\"));
          } else if (kind.kind === ExprKindTag.Template) {
            const template = kind.value;
            isPlainText = template.getExprs().isEmpty(Expr) && !containsChar(text, ch("\\"));
          } else {
            return null;
          }
          if (flags === null) return null;
          if (containsChar(cowDeref_U8s(flags), this.otherFlag())) {
            if (!isPlainText) return null;
            const replaced = replaceFirst(text, 0, this.otherFlag(), replaceFlag);
            if (replaced === null) return null;
            return fixerReplace<Expr, Pinned<Buf>>(fixer, flagsNode, replaced);
          }
          if (text.length === 0) return null;
          const body = cut(text, 0, text.length - 1);
          const quote = text[text.length - 1];
          return fixerReplace<Expr, Pinned<Buf>>(fixer, flagsNode, concat(body, twoBytes(replaceFlag, quote)));
        }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ADD_U_FLAG: Message = Message.new("addUFlag", "Add the 'u' flag.");
const ADD_V_FLAG: Message = Message.new("addVFlag", "Add the 'v' flag.");
const REQUIRE_U_FLAG: Message = Message.new("requireUFlag", "Use the 'u' flag.");
const REQUIRE_V_FLAG: Message = Message.new("requireVFlag", "Use the 'v' flag.");
const TRACE_MAP: TraceMap = TraceMap.new([["RegExp", TRACE_MAP_EMPTY_Unit.withCall(true).withConstruct(true)]]);

/** Returns `text` with the first `from` at or after `start` replaced with `to`. */
function replaceFirst(text: Bytes, start: usize, from: u8, to: u8): Pinned<Buf> | null {
  if (start > text.length) return null;
  const index = indexOfCharUsize(cut(text, start), from);
  if (index === null) return null;
  const at = start + index;
  const replaced = pinned(Buf.of(text));
  if (at >= replaced.length) return null;
  replaced.room[at] = to;
  return replaced;
}

/**
 * oxlint's `resolveFlags`: returns which of `u` and `v` are in the flags that `e` evaluates to, or `null` if it can't
 * tell. `seen` has the identifiers followed so far.
 */
function resolveFlags(e: Expr, seen: Pinned<Vec<Expr>>): Pinned<Buf> | null {
  if (!isSafeToRecurse(init())) return null;
  const e2 = getInnerExpression(e);
  const kind = e2.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      if (seen.all().some(other => other.eq2(e2))) return null;
      seen.push(e2);
      const constVariableInitializer = getConstVariableInitializer(e2);
      if (constVariableInitializer === null) return null;
      return resolveFlags(constVariableInitializer, seen);
    }
    case ExprKindTag.String: {
      const text = kind.value.bytes();
      const all = "uv";
      const buf = pinned(new Buf());
      for (let i = 0; i < 2; i++) {
        const char = all.charCodeAt(i);
        if (!containsChar(text, char)) continue;
        buf.push(char);
      }
      return buf;
    }
    case ExprKindTag.Template: {
      const template = kind.value;
      const flags = pinned(new Buf());
      const end = template.quasiCount();
      for (let i = 0; i < end; i++) {
        const cooked = template.cooked(i);
        if (cooked === null) return null;
        const text = cooked.bytes();
        const all = "uv";
        const buf = pinned(new Buf());
        for (let i2 = 0; i2 < 2; i2++) {
          const char = all.charCodeAt(i2);
          if (!containsChar(text, char)) continue;
          buf.push(char);
        }
        flags.add(buf.bytes());
        const substitution = template.getExprs().get(i, Expr);
        if (substitution !== null) {
          const buf = resolveFlags(substitution, seen);
          if (buf === null) return null;
          flags.add(buf.bytes());
        }
      }
      return flags;
    }
    case ExprKindTag.True:
    case ExprKindTag.Null: {
      const all = "uv";
      const buf = pinned(new Buf());
      for (let i = 0; i < 2; i++) {
        const char = all.charCodeAt(i);
        if (!containsChar(letters("u"), char)) continue;
        buf.push(char);
      }
      return buf;
    }
    case ExprKindTag.False:
    case ExprKindTag.Number:
      return new Buf();
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Add) {
        const { left, right } = kind;
        const flags = resolveFlags(left, seen);
        if (flags === null) return null;
        const buf = resolveFlags(right, seen);
        if (buf === null) return null;
        flags.add(buf.bytes());
        return flags;
      }
      if (kind.op === BinOp.Comma) return resolveFlags(kind.right, seen);
      break;
    case ExprKindTag.Index:
      if (kind.chain === Chain.No) {
        const { obj, index } = kind;
        const object = getInnerExpression(obj);
        const tag = object.tag();
        let object2: Expr;
        if (tag === ExprTag.Ident) {
          const constVariableInitializer = getConstVariableInitializer(object);
          if (constVariableInitializer === null) return null;
          object2 = getInnerExpression(constVariableInitializer);
        } else {
          object2 = object;
        }
        const kind2 = getInnerExpression(index).kind();
        if (kind2.kind !== ExprKindTag.Number) return null;
        const index2 = kind2.value;
        const isIndex = numberIsFinite(+index2) && index2 >= 0 && numberFract(+index2) === 0;
        const name = staticString(object2);
        if (name === null) return null;
        const ref: Gc<Ref<Wtf8Codepoints>> = new Ref<Wtf8Codepoints>(wtf8Codepoints(name.bytes()));
        let found: [usize, u32] | null = null;
        let count = 0;
        for (let next = wtf8CodepointsNext(ref); next !== null; next = wtf8CodepointsNext(ref)) {
          if (!(count++ >= usizeOfFloat(index2))) continue;
          found = next;
          break;
        }
        if (found === null) return null;
        const character = found[1];
        if (isIndex) {
          const text = oneByte(character <= 255 ? character : 0);
          const all = "uv";
          const buf = pinned(new Buf());
          for (let i = 0; i < 2; i++) {
            const char = all.charCodeAt(i);
            if (!containsChar(text, char)) continue;
            buf.push(char);
          }
          return buf;
        }
        return null;
      }
      break;
    case ExprKindTag.Assign:
      if (kind.op === 255) return resolveFlags(kind.value, seen);
      break;
  }
  return null;
}
