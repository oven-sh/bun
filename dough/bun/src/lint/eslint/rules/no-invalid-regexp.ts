"use on demand";
"use among threads";
import { Buf, concat, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { either } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trim } from "../../../bun-alloc/index.ts";
import { contains, containsChar } from "../../../bun-core/string/immutable.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { ValidatorIgnoreAsHandler } from "../../behind.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Pattern } from "../../oxlint/regex-pattern.ts";
import { Mode, Options, type SyntaxError, ThrownValidatorSyntaxError, validatePattern } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { REG_EXP_BIT } from "../../tables.ts";
import { isGlobalReference } from "../../utils/ast-utils.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow invalid regular expression strings in `RegExp` constructors. */
export class NoInvalidRegexp implements Value {
  constructor(
    /** The characters in `allowConstructorFlags` that aren't ECMAScript flags. */
    readonly allowedFlags: Pinned<Buf>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-invalid-regexp", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return NO_INVALID_REGEXP_ON;
  }

  /** Upstream's `validateRegExpFlags`, for flags that are statically known. */
  validateFlags(flags: Bytes): Pinned<Buf> | null {
    // The flags that remain after removing the first occurrence of each valid flag, and the valid ones among them.
    const flagsToCheck = pinned(new Buf());
    const duplicateFlags = pinned(new Buf());
    // The valid flags seen so far, each once.
    const seen = pinned(new Vec<Bytes>(128));
    let iterator = wtf8Codepoints(flags);
    const all: Lasting<usize[]> = [flags.length];
    let start: usize = 0;
    let count = 0;
    for (;;) {
      const ref = new Ref<Wtf8Codepoints>(iterator);
      const result = wtf8CodepointsNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const end = result[0];
      if (!(count++ >= 1)) continue;
      if (flags.length === 0) continue;
      const flag = cut(flags, start, end);
      start = end;
      const exists = contains(VALID_FLAGS, flag) || contains(this.allowedFlags.bytes(), flag);
      if (exists && !seen.all().some(other => isSame(other, flag))) {
        seen.push(flag);
        continue;
      }
      flagsToCheck.add(flag);
      if (exists) duplicateFlags.add(flag);
    }
    for (const end of all) {
      if (flags.length === 0) continue;
      const flag = cut(flags, start, end);
      start = end;
      const exists = contains(VALID_FLAGS, flag) || contains(this.allowedFlags.bytes(), flag);
      if (exists && !seen.all().some(other => isSame(other, flag))) {
        seen.push(flag);
        continue;
      }
      flagsToCheck.add(flag);
      if (exists) duplicateFlags.add(flag);
    }
    if (containsChar(flags, ch("u")) && containsChar(flags, ch("v"))) return Buf.ofText("Regex 'u' and 'v' flags cannot be used together");
    if (duplicateFlags.length !== 0)
      return concat(letters("Duplicate flags ('"), duplicateFlags.bytes(), letters("') supplied to RegExp constructor"));
    if (flagsToCheck.length === 0) return null;
    return concat(letters("Invalid flags supplied to RegExp constructor '"), flagsToCheck.bytes(), letters("'"));
  }

  check(e: Expr, cx: Pinned<Cx<NoInvalidRegexp>>): void {
    const call = e.asCallLike();
    if (call === null) return;
    if (!call.callee().isIdent("RegExp") || !isGlobalReference(call.callee())) return;
    const args = call.args();
    // `null` if they can't be determined.
    const argsFlags = args.get(1, Expr);
    let flags: Bytes | null;
    if (argsFlags === null) {
      flags = NOTHING;
    } else {
      const argsFlagsString = argsFlags.asString();
      flags = argsFlagsString !== null ? argsFlagsString.bytes() : null;
    }
    const message = flags !== null ? this.validateFlags(flags) : null;
    if (message !== null) {
      cx.report(e, REGEX_MESSAGE).data("message", message).drop();
      return;
    }
    const expr = args.first(Expr);
    const pattern = expr !== null ? expr.asString() : null;
    if (pattern === null) return;
    let error: Pinned<SyntaxError> | null;
    if (flags !== null) {
      const mode = Mode.fromFlags(flags);
      try {
        validatePattern(pattern.bytes(), mode, Options.default(), new ValidatorIgnoreAsHandler());
        error = null;
      } catch (e) {
        if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
        error = e.error;
      }
    } else {
      // Reported only if it's invalid whatever the flags are.
      const mode = new Mode(true, false);
      let result: Pinned<SyntaxError> | null;
      try {
        validatePattern(pattern.bytes(), mode, Options.default(), new ValidatorIgnoreAsHandler());
        result = null;
      } catch (e) {
        if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
        result = e.error;
      }
      let syntaxError: Pinned<SyntaxError> | null;
      if (result !== null) {
        const mode = new Mode(false, true);
        try {
          validatePattern(pattern.bytes(), mode, Options.default(), new ValidatorIgnoreAsHandler());
          syntaxError = null;
        } catch (e) {
          if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
          syntaxError = e.error;
        }
      } else {
        syntaxError = null;
      }
      if (syntaxError !== null) {
        const mode = new Mode(false, false);
        try {
          validatePattern(pattern.bytes(), mode, Options.default(), new ValidatorIgnoreAsHandler());
          error = null;
        } catch (e) {
          if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
          error = e.error;
        }
      } else {
        error = null;
      }
    }
    if (error !== null) cx.report(e, REGEX_MESSAGE).data("message", error.message).drop();
  }

  /**
   * oxlint doesn't check what `RegExp` refers to, reads the flags from their source text, and only looks at the
   * pattern if it knows the flags. It reports at the flag, or wherever its parser reports.
   */
  checkAsOxlint(e: Expr, cx: Pinned<Cx<NoInvalidRegexp>>): void {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
    const call = kind.value;
    if (!getInnerExpression(call.callee()).isIdent("RegExp")) return;
    const args = call.args();
    const argsPattern = args.first(Expr);
    const argsFlags = args.get(1, Expr);
    let pattern: Expr | null;
    let flags: Expr | null;
    if (argsPattern !== null && argsFlags !== null) {
      pattern = stringLiteral(argsPattern);
      flags = stringLiteral(argsFlags);
    } else if (argsPattern !== null && argsFlags === null) {
      pattern = stringLiteral(argsPattern);
      flags = null;
    } else {
      return;
    }
    if (args.get(1, Expr) !== null && flags === null) return;
    let mode = Mode.default();
    if (flags !== null) {
      const text = trim(trim(flags.text(), letters("'")), letters('"'));
      let iterator = wtf8Codepoints(text);
      const all: Lasting<usize[]> = [text.length];
      const seen = pinned(new Vec<Bytes>(128));
      let start: usize = 0;
      const vec = pinned(new Vec<usize>());
      let count = 0;
      for (;;) {
        const ref = new Ref<Wtf8Codepoints>(iterator);
        const result = wtf8CodepointsNext(ref);
        iterator = ref.value;
        if (result === null) break;
        const end = result[0];
        if (!(count++ >= 1)) continue;
        vec.push(end);
      }
      vec.add(all);
      for (const end of vec.all()) {
        if (text.length === 0) continue;
        const flag = cut(text, start, end);
        const reportSpan = Span.empty((((flags.span().start + 1) >>> 0) + (start >>> 0)) >>> 0);
        start = end;
        if ((isText(flag, "u") && mode.unicodeSets) || (isText(flag, "v") && mode.unicode)) {
          let new_: u32;
          let old: u32;
          if (isText(flag, "u")) {
            new_ = ch("u");
            old = ch("v");
          } else {
            new_ = ch("v");
            old = ch("u");
          }
          const gone = pinned(
            cx
              .report(reportSpan, INVALID)
              .data("message", "`u` and `v` flags should be used alone")
              .helpString("Specify only one of 'u' or 'v' flags")
              .firstLabel_3(`the '${utf8Of(new_)}' flag cannot be used when the '${utf8Of(old)}' flag is specified`),
          );
          gone.drop();
          return;
        }
        mode = mode.withUnicode(either(mode.unicode, isText(flag, "u")));
        mode = mode.withUnicodeSets(either(mode.unicodeSets, isText(flag, "v")));
        if (seen.all().some(other => isSame(other, flag))) {
          const gone = pinned(
            cx
              .report(reportSpan, INVALID)
              .data("message", "Duplicated flag")
              .helpWith(() => `Remove the duplicated '${asUtf8(flag)}' flag from the regular expression flags`)
              .firstLabel_3(`flag '${asUtf8(flag)}' already specified`),
          );
          gone.drop();
          return;
        }
        seen.push(flag);
        if (!contains(VALID_FLAGS, flag) && !contains(this.allowedFlags.bytes(), flag)) {
          const gone = pinned(
            cx
              .report(reportSpan, INVALID)
              .data("message", "Unknown flag")
              .note_2(VALID_FLAGS_NOTE)
              .firstLabel_3(`flag '${asUtf8(flag)}' is not a valid regular expression flag`),
          );
          gone.drop();
          return;
        }
      }
    }
    const pattern2 = pattern !== null ? Pattern.read(pattern, mode) : null;
    if (pattern2 === null) return;
    let result: true | ThrownValidatorSyntaxError;
    try {
      validatePattern(pattern2.getText(), mode, Options.default(), new ValidatorIgnoreAsHandler());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownValidatorSyntaxError && result.error.oxc !== null)) return;
    const found = result.error.oxc;
    const report2 = pinned(cx.report(pattern2.withSpan(found.start, found.end), INVALID));
    const message = found.message;
    const x = message.kind === CowKind.Borrowed ? message.value : message.value;
    const report = pinned(report2.data("message", x).help(found.help));
    let reportLives = true;
    try {
      const also = found.also;
      if (also !== null) {
        const [start, end] = also;
        reportLives = false;
        report.label(pattern2.withSpan(start, end), "").drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): NoInvalidRegexp {
    const allowedFlags = pinned(Buf.ofText(objectStrings(optionsObject(options, 0), "allowConstructorFlags").all().join("")));
    allowedFlags.retain(flag => !containsChar(VALID_FLAGS, flag));
    return new NoInvalidRegexp(allowedFlags);
  }

  narrow(file: File): On {
    if (mentionsBit(file, REG_EXP_BIT)) return NO_INVALID_REGEXP_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoInvalidRegexp>>): void {
    "use inline";
    if (cx.base.file.language.isOxlint) {
      this.checkAsOxlint(e, cx);
      return;
    }
    this.check(e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const REGEX_MESSAGE: Message = Message.new("regexMessage", "{{message}}.");

/** oxlint's message. */
const INVALID: Message = Message.new("regexMessage", "Invalid regular expression: {{message}}");

const VALID_FLAGS_NOTE: string =
  "Valid flags are: d (indices), g (global), i (ignore case), m (multiline),\n             s (dot all), u (unicode), v (unicode sets), y (sticky)";

const VALID_FLAGS: Bytes = bytesOf("dgimsuvy");

/** Returns `argument` if it's a bare string literal. For oxlint a parenthesized one doesn't count. */
function stringLiteral(argument: Expr): Expr | null {
  "use inline";
  return argument.tag() === ExprTag.String && !argument.isParenthesized() ? argument : null;
}

const NO_INVALID_REGEXP_ON: Pinned<On> = On.new().functionCalls(["RegExp"]).withExprs([ExprTag.New]);
