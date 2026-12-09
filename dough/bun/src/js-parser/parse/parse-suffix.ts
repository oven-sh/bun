"use on demand";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import {
  Binary,
  Call,
  CallUnwrap,
  Dot,
  If,
  Index,
  Template,
  TemplateContentsKind,
  TemplateTag,
  Unary,
  callKindOf,
  internalBitFlagsDefault,
} from "../../ast/e.ts";
import { DataKind, EFlags, EXPR_EMPTY, type Expr, privateIdentifierIntoDataStore } from "../../ast/expr.ts";
import { T, tIsAssign } from "../../ast/lexer-tables.ts";
import { OptionalChain, storeRefAsPtr } from "../../ast/nodes.ts";
import { Code, Level, levelAddF, levelEql, levelGte, levelLt, levelSub } from "../../ast/op.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ErrorKind, ThrownJsParserErrorError, viaJsParserLexerError } from "../error.ts";
import { didParseImportMetaProperty } from "../lower/import-meta-glob.ts";
import { newExpr, pLog, storeNameInRef } from "../p.ts";
import type { P } from "./index.ts";
import type { DeferredErrors } from "../parser.ts";
import { sideEffectsToNullOrUndefined } from "../scan/scan-side-effects.ts";

const enum Continuation {
  Next,
  Done,
}

function sfxHandleTypescriptAs<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
): Continuation {
  if (
    p.typescript &&
    levelLt(level, Level.Compare) &&
    !p.lexer.hasNewlineBefore &&
    (p.lexer.isContextualKeyword(letters("as")) || p.lexer.isContextualKeyword(letters("satisfies")))
  ) {
    viaJsParserLexerError(() => p.lexer.next());
    p.skipTypeScriptType(Level.Lowest);
    // These tokens are not allowed to follow a cast expression. This isn't
    // an outright error because it may be on a new line, in which case it's
    // the start of a new expression when it's after a cast:
    //
    //   x = y as z
    //   (something);
    //
    switch (p.lexer.token) {
      case T.TPlusPlus:
      case T.TMinusMinus:
      case T.TNoSubstitutionTemplateLiteral:
      case T.TTemplateHead:
      case T.TOpenParen:
      case T.TOpenBracket:
      case T.TQuestionDot:
        p.forbidSuffixAfterAsLoc = p.lexer.loc();
        return Continuation.Done;
    }
    if (tIsAssign(p.lexer.token)) {
      p.forbidSuffixAfterAsLoc = p.lexer.loc();
      return Continuation.Done;
    }
    return Continuation.Next;
  }
  return Continuation.Done;
}

function sfxTDot<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
  left: Ref<Expr>,
): Continuation {
  viaJsParserLexerError(() => p.lexer.next());
  const target = left.value;
  if (p.lexer.token === T.TPrivateIdentifier && p.allowPrivateIdentifiers) {
    // "a.#b"
    // "a?.b.#c"
    if (left.value.data.kind === DataKind.ESuper) viaJsParserLexerError(() => p.lexer.expected(T.TIdentifier));
    const name = p.lexer.identifier;
    const nameLoc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const ref_ = storeNameInRef(p, name);
    const loc = left.value.loc;
    const index = newExpr(p, ref_, nameLoc, privateIdentifierIntoDataStore);
    left.value = newExpr(p, pinned(new Index(index, target, oldOptionalChain, /* isImportPropertyUse */ false)), loc, ownIntoDataStore);
  } else {
    // "a.b"
    // "a?.b.c"
    if (!p.lexer.isIdentifierOrKeyword()) viaJsParserLexerError(() => p.lexer.expect(T.TIdentifier));
    // `E.Dot.name` is spelled `&'static [u8]` but actually holds an
    // arena-owned slice; the lexer hands back `&'a [u8]`.
    const name = p.lexer.identifier;
    const nameLoc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    if (target.data.kind === DataKind.EImportMeta) didParseImportMetaProperty(p, name);
    const loc = left.value.loc;
    left.value = newExpr(
      p,
      pinned(
        new Dot(
          target,
          name,
          nameLoc,
          oldOptionalChain,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
  }
  optionalChain2.value = oldOptionalChain;
  return Continuation.Next;
}

function sfxTQuestionDot<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  optionalChain2: Ref<OptionalChain | null>,
  left: Ref<Expr>,
): Continuation {
  viaJsParserLexerError(() => p.lexer.next());
  let optionalStart: OptionalChain | null = OptionalChain.Start;
  // Remove unnecessary optional chains
  if (p.options.features.minifySyntax) {
    const result = sideEffectsToNullOrUndefined(p, left.value.data);
    if (result !== null && !result.value) optionalStart = null as OptionalChain | null;
  }
  switch (p.lexer.token) {
    case T.TOpenBracket: {
      // "a?.[b]"
      viaJsParserLexerError(() => p.lexer.next());
      // allow "in" inside the brackets;
      const oldAllowIn = p.allowIn;
      p.allowIn = true;
      const index = p.parseExpr(Level.Lowest);
      p.allowIn = oldAllowIn;
      viaJsParserLexerError(() => p.lexer.expect(T.TCloseBracket));
      const loc = left.value.loc;
      const target = left.value;
      left.value = newExpr(
        p,
        pinned(new Index(index, target, /* optionalChain */ optionalStart, /* isImportPropertyUse */ false)),
        loc,
        ownIntoDataStore,
      );
      break;
    }
    case T.TOpenParen: {
      // "a?.()"
      if (levelGte(level, Level.Call)) return Continuation.Done;
      const listLoc = p.parseCallArgs();
      const loc = left.value.loc;
      const target = left.value;
      left.value = newExpr(
        p,
        pinned(
          new Call(
            target,
            /* args */ listLoc.list.moved(),
            /* optionalChain */ optionalStart,
            callKindOf(target),
            listLoc.loc,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      break;
    }
    case T.TLessThan:
    case T.TLessThanLessThan: {
      // "a?.<T>()"
      if (!p.typescript) {
        viaJsParserLexerError(() => p.lexer.expected(T.TIdentifier));
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      p.skipTypeScriptTypeArguments(false, false);
      if ((p.lexer.token as T) !== T.TOpenParen) viaJsParserLexerError(() => p.lexer.expected(T.TOpenParen));
      if (levelGte(level, Level.Call)) return Continuation.Done;
      const listLoc = p.parseCallArgs();
      const loc = left.value.loc;
      const target = left.value;
      left.value = newExpr(
        p,
        pinned(
          new Call(
            target,
            /* args */ listLoc.list.moved(),
            /* optionalChain */ optionalStart,
            callKindOf(target),
            listLoc.loc,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      break;
    }
    default:
      if ((p.lexer.token as T) === T.TPrivateIdentifier && p.allowPrivateIdentifiers) {
        // "a?.#b"
        const name = p.lexer.identifier;
        const nameLoc = p.lexer.loc();
        viaJsParserLexerError(() => p.lexer.next());
        const ref_ = storeNameInRef(p, name);
        const loc = left.value.loc;
        const target = left.value;
        const index = newExpr(p, ref_, nameLoc, privateIdentifierIntoDataStore);
        left.value = newExpr(
          p,
          pinned(new Index(index, target, /* optionalChain */ optionalStart, /* isImportPropertyUse */ false)),
          loc,
          ownIntoDataStore,
        );
      } else {
        // "a?.b"
        if (!p.lexer.isIdentifierOrKeyword()) viaJsParserLexerError(() => p.lexer.expect(T.TIdentifier));
        const name = p.lexer.identifier;
        const nameLoc = p.lexer.loc();
        viaJsParserLexerError(() => p.lexer.next());
        const loc = left.value.loc;
        const target = left.value;
        left.value = newExpr(
          p,
          pinned(
            new Dot(
              target,
              name,
              nameLoc,
              /* optionalChain */ optionalStart,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
      }
  }
  // Only continue if we have started
  if (optionalStart === OptionalChain.Start) optionalChain2.value = OptionalChain.Continuation as OptionalChain | null;
  return Continuation.Next;
}

function sfxTNoSubstitutionTemplateLiteral<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
  left: Ref<Expr>,
): Continuation {
  if (oldOptionalChain !== null)
    pLog(p).addRangeError(p.source, p.lexer.range(), letters("Template literals cannot have an optional chain as a tag"));
  // p.markSyntaxFeature(compat.TemplateLiteral, p.lexer.Range());
  const head = p.lexer.rawTemplateContents();
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const tag = left.value;
  left.value = newExpr(
    p,
    pinned(new Template(TemplateTag.new(tag), Template.emptyParts(), { kind: TemplateContentsKind.Raw, value: head })),
    loc,
    ownIntoDataStore,
  );
  return Continuation.Next;
}

function sfxTTemplateHead<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
  left: Ref<Expr>,
): Continuation {
  if (oldOptionalChain !== null)
    pLog(p).addRangeError(p.source, p.lexer.range(), letters("Template literals cannot have an optional chain as a tag"));
  // p.markSyntaxFeature(compat.TemplateLiteral, p.lexer.Range());
  const head = p.lexer.rawTemplateContents();
  const parts = p.parseTemplateParts(true)[0];
  const tag = left.value;
  const loc = left.value.loc;
  left.value = newExpr(
    p,
    pinned(new Template(TemplateTag.new(tag), parts, { kind: TemplateContentsKind.Raw, value: head })),
    loc,
    ownIntoDataStore,
  );
  return Continuation.Next;
}

function sfxTOpenBracket<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
  left: Ref<Expr>,
  flags: EFlags,
): Continuation {
  // When parsing a decorator, ignore EIndex expressions since they may be
  // part of a computed property:
  //
  //   class Foo {
  //     @foo ['computed']() {}
  //   }
  //
  // This matches the behavior of the TypeScript compiler.
  if (flags === EFlags.TsDecorator) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  // Allow "in" inside the brackets
  const oldAllowIn = p.allowIn;
  p.allowIn = true;
  const index = p.parseExpr(Level.Lowest);
  p.allowIn = oldAllowIn;
  viaJsParserLexerError(() => p.lexer.expect(T.TCloseBracket));
  const loc = left.value.loc;
  const target = left.value;
  left.value = newExpr(p, pinned(new Index(index, target, oldOptionalChain, /* isImportPropertyUse */ false)), loc, ownIntoDataStore);
  optionalChain2.value = oldOptionalChain;
  return Continuation.Next;
}

function sfxTOpenParen<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Call)) return Continuation.Done;
  const listLoc = p.parseCallArgs();
  const loc = left.value.loc;
  const target = left.value;
  left.value = newExpr(
    p,
    pinned(
      new Call(
        target,
        /* args */ listLoc.list.moved(),
        oldOptionalChain,
        callKindOf(target),
        listLoc.loc,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
  optionalChain2.value = oldOptionalChain;
  return Continuation.Next;
}

function sfxTQuestion<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  errors: Pinned<DeferredErrors> | null,
  left: Ref<Expr>,
  flags: EFlags,
): Continuation {
  if (levelGte(level, Level.Conditional)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  // Stop now if we're parsing one of these:
  // "(a?) => {}"
  // "(a?: b) => {}"
  // "(a?, b?) => {}"
  if (
    p.typescript &&
    left.value.loc === p.latestArrowArgLoc &&
    (p.lexer.token === T.TColon || (p.lexer.token as T) === T.TCloseParen || (p.lexer.token as T) === T.TComma)
  ) {
    if (errors === null) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    errors.invalidExprAfterQuestion = p.lexer.range();
    return Continuation.Done;
  }
  const loc = left.value.loc;
  const prev = left.value;
  // The `Data.EIf(StoreRef<E.If>)` payload is a
  // boxed arena slot: allocate first, then fill via DerefMut on StoreRef.
  const ternary = newExpr(p, pinned(new If(prev, EXPR_EMPTY, EXPR_EMPTY)), loc, ownIntoDataStore);
  const data = ternary.data;
  if (data.kind !== DataKind.EIf) unreachable();
  const eIf = data.value;
  // Allow "in" in between "?" and ":"
  const oldAllowIn = p.allowIn;
  p.allowIn = true;
  // condition ? yes : no
  //             ^
  const if_ = storeRefAsPtr<Pinned<If>>(eIf)!;
  const ref = new Ref<Expr>(if_.yes);
  try {
    p.parseExprWithFlags(Level.Comma, EFlags.AfterQuestionAndBeforeColon, ref);
  } finally {
    if_.yes = ref.value;
  }
  p.allowIn = oldAllowIn;
  // condition ? yes : no
  //                 ^
  viaJsParserLexerError(() => p.lexer.expect(T.TColon));
  // condition ? yes : no
  //                   ^
  // Still between the "?" and ":" of an outer conditional when nested in its "yes"
  const noFlags = flags === EFlags.AfterQuestionAndBeforeColon ? flags : EFlags.None;
  const if2 = storeRefAsPtr<Pinned<If>>(eIf)!;
  const ref2 = new Ref<Expr>(if2.no);
  try {
    p.parseExprWithFlags(Level.Comma, noFlags, ref2);
  } finally {
    if2.no = ref2.value;
  }
  // condition ? yes : no
  //                     ^
  left.value = ternary;
  return Continuation.Next;
}

function sfxTExclamation<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
): Continuation {
  // Skip over TypeScript non-null assertions
  if (p.lexer.hasNewlineBefore) return Continuation.Done;
  if (!p.typescript) {
    viaJsParserLexerError(() => p.lexer.unexpected());
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  viaJsParserLexerError(() => p.lexer.next());
  optionalChain2.value = oldOptionalChain;
  return Continuation.Next;
}

function sfxTMinusMinus<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (p.lexer.hasNewlineBefore || levelGte(level, Level.Postfix)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  left.value = newExpr(p, pinned(new Unary(Code.UnPostDec, left.value, internalBitFlagsDefault())), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTPlusPlus<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (p.lexer.hasNewlineBefore || levelGte(level, Level.Postfix)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  left.value = newExpr(p, pinned(new Unary(Code.UnPostInc, left.value, internalBitFlagsDefault())), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTComma<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Comma)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Comma);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinComma)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTPlus<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Add)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Add);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinAdd)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTPlusEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinAddAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTMinus<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Add)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Add);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinSub)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTMinusEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinSubAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTAsterisk<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Multiply)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Multiply);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinMul)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTAsteriskAsterisk<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Exponentiation)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Exponentiation, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinPow)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTAsteriskAsteriskEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinPowAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTAsteriskEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinMulAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTPercent<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Multiply)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Multiply);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinRem)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTPercentEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinRemAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTSlash<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Multiply)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Multiply);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinDiv)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTSlashEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinDivAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTEqualsEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Equals);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLooseEq)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTExclamationEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Equals);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLooseNe)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTEqualsEqualsEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Equals);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinStrictEq)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTExclamationEqualsEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Equals)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Equals);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinStrictNe)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTLessThan<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
  left: Ref<Expr>,
): Continuation {
  // TypeScript allows type arguments to be specified with angle brackets
  // inside an expression. Unlike in other languages, this unfortunately
  // appears to require backtracking to parse.
  if (p.typescript && p.trySkipTypeScriptTypeArgumentsWithBacktracking()) {
    optionalChain2.value = oldOptionalChain;
    return Continuation.Next;
  }
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Compare);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLt)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTLessThanEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Compare);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLe)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTGreaterThan<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Compare);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinGt)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTGreaterThanEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Compare);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinGe)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTLessThanLessThan<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  optionalChain2: Ref<OptionalChain | null>,
  oldOptionalChain: OptionalChain | null,
  left: Ref<Expr>,
): Continuation {
  // TypeScript allows type arguments to be specified with angle brackets
  // inside an expression. Unlike in other languages, this unfortunately
  // appears to require backtracking to parse.
  if (p.typescript && p.trySkipTypeScriptTypeArgumentsWithBacktracking()) {
    optionalChain2.value = oldOptionalChain;
    return Continuation.Next;
  }
  if (levelGte(level, Level.Shift)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Shift);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinShl)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTLessThanLessThanEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinShlAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTGreaterThanGreaterThan<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Shift)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Shift);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinShr)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTGreaterThanGreaterThanEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinShrAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTGreaterThanGreaterThanGreaterThan<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Shift)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Shift);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinUShr)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTGreaterThanGreaterThanGreaterThanEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinUShrAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTQuestionQuestion<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.NullishCoalescing)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const prev = left.value;
  const loc = left.value.loc;
  const right = p.parseExpr(Level.NullishCoalescing);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinNullishCoalescing)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTQuestionQuestionEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinNullishCoalescingAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTBarBar<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
  flags: EFlags,
): Continuation {
  if (levelGte(level, Level.LogicalOr)) return Continuation.Done;
  // Prevent "||" inside "??" from the right
  if (levelEql(level, Level.NullishCoalescing)) {
    viaJsParserLexerError(() => p.lexer.unexpected());
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  viaJsParserLexerError(() => p.lexer.next());
  const right = p.parseExpr(Level.LogicalOr);
  const loc = left.value.loc;
  const prev = left.value;
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLogicalOr)), loc, ownIntoDataStore);
  if (levelLt(level, Level.NullishCoalescing)) {
    parseSuffix(p, left, levelAddF(Level.NullishCoalescing, 1), null, flags);
    if (p.lexer.token === T.TQuestionQuestion) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
  }
  return Continuation.Next;
}

function sfxTBarBarEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLogicalOrAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTAmpersandAmpersand<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
  flags: EFlags,
): Continuation {
  if (levelGte(level, Level.LogicalAnd)) return Continuation.Done;
  // Prevent "&&" inside "??" from the right
  if (levelEql(level, Level.NullishCoalescing)) {
    viaJsParserLexerError(() => p.lexer.unexpected());
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.LogicalAnd);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLogicalAnd)), loc, ownIntoDataStore);
  // Prevent "&&" inside "??" from the left
  if (levelLt(level, Level.NullishCoalescing)) {
    parseSuffix(p, left, levelAddF(Level.NullishCoalescing, 1), null, flags);
    if (p.lexer.token === T.TQuestionQuestion) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
  }
  return Continuation.Next;
}

function sfxTAmpersandAmpersandEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinLogicalAndAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTBar<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.BitwiseOr)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.BitwiseOr);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinBitwiseOr)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTBarEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinBitwiseOrAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTAmpersand<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.BitwiseAnd)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.BitwiseAnd);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinBitwiseAnd)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTAmpersandEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinBitwiseAndAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTCaret<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.BitwiseXor)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.BitwiseXor);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinBitwiseXor)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTCaretEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinBitwiseXorAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTEquals<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Assign)) return Continuation.Done;
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(levelSub(Level.Assign, 1));
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinAssign)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTIn<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Compare) || !p.allowIn) return Continuation.Done;
  // Warn about "!a in b" instead of "!(a in b)"
  const data = left.value.data;
  if (data.kind === DataKind.EUnary) {
    const unary = data.value;
    // TODO:
    // p.log.addRangeWarning(source: ?Source, r: Range, text: string)
    if (storeRefAsPtr<Pinned<Unary>>(unary)!.op === Code.UnNot) {
    }
  }
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Compare);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinIn)), loc, ownIntoDataStore);
  return Continuation.Next;
}

function sfxTInstanceof<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  level: Level,
  left: Ref<Expr>,
): Continuation {
  if (levelGte(level, Level.Compare)) return Continuation.Done;
  // Warn about "!a instanceof b" instead of "!(a instanceof b)". Here's an
  // example of code with this problem: https://github.com/mrdoob/three.js/pull/11182.
  if (!p.options.suppressWarningsAboutWeirdCode) {
    const data = left.value.data;
    if (data.kind === DataKind.EUnary) {
      const unary = data.value;
      // TODO:
      // p.log.addRangeWarning(source: ?Source, r: Range, text: string)
      if (storeRefAsPtr<Pinned<Unary>>(unary)!.op === Code.UnNot) {
      }
    }
  }
  viaJsParserLexerError(() => p.lexer.next());
  const loc = left.value.loc;
  const prev = left.value;
  const right = p.parseExpr(Level.Compare);
  left.value = newExpr(p, pinned(new Binary(prev, right, Code.BinInstanceof)), loc, ownIntoDataStore);
  return Continuation.Next;
}

export function parseSuffix<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  left: Ref<Expr>,
  level: Level,
  errors: Pinned<DeferredErrors> | null,
  flags: EFlags,
): void {
  let optionalChain2: OptionalChain | null = null;
  for (;;) {
    if (self.lexer.loc() === self.afterArrowBodyLoc) {
      // Plain loop re-reading `p.lexer.token` each iteration.
      for (;;) {
        if (self.lexer.token === T.TComma) {
          if (levelGte(level, Level.Comma)) return;
          viaJsParserLexerError(() => self.lexer.next());
          const loc = left.value.loc;
          const prev = left.value;
          const right = self.parseExpr(Level.Comma);
          left.value = newExpr(self, pinned(new Binary(prev, right, Code.BinComma)), loc, ownIntoDataStore);
          continue;
        }
        return;
      }
    }
    if (self.typescript) {
      // Stop now if this token is forbidden to follow a TypeScript "as" cast
      if (self.forbidSuffixAfterAsLoc > -1 && self.lexer.loc() === self.forbidSuffixAfterAsLoc) break;
    }
    // Reset the optional chain flag by default. That way we won't accidentally
    // treat "c.d" as OptionalChainContinue in "a?.b + c.d".
    const oldOptionalChain = optionalChain2;
    optionalChain2 = null;
    // Each of these tokens are split into a function to conserve
    // stack space.
    const token = self.lexer.token;
    let continuation: Continuation | ThrownJsParserErrorError;
    switch (token) {
      case T.TAmpersand:
        continuation = caught((): Continuation => sfxTAmpersand(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TAmpersandAmpersandEquals:
        continuation = caught((): Continuation => sfxTAmpersandAmpersandEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TAmpersandEquals:
        continuation = caught((): Continuation => sfxTAmpersandEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TAsterisk:
        continuation = caught((): Continuation => sfxTAsterisk(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TAsteriskAsterisk:
        continuation = caught((): Continuation => sfxTAsteriskAsterisk(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TAsteriskAsteriskEquals:
        continuation = caught((): Continuation => sfxTAsteriskAsteriskEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TAsteriskEquals:
        continuation = caught((): Continuation => sfxTAsteriskEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TBar:
        continuation = caught((): Continuation => sfxTBar(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TBarBarEquals:
        continuation = caught((): Continuation => sfxTBarBarEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TBarEquals:
        continuation = caught((): Continuation => sfxTBarEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TCaret:
        continuation = caught((): Continuation => sfxTCaret(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TCaretEquals:
        continuation = caught((): Continuation => sfxTCaretEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TComma:
        continuation = caught((): Continuation => sfxTComma(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TEquals:
        continuation = caught((): Continuation => sfxTEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TEqualsEquals:
        continuation = caught((): Continuation => sfxTEqualsEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TEqualsEqualsEquals:
        continuation = caught((): Continuation => sfxTEqualsEqualsEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TExclamationEquals:
        continuation = caught((): Continuation => sfxTExclamationEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TExclamationEqualsEquals:
        continuation = caught((): Continuation => sfxTExclamationEqualsEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TGreaterThan:
        continuation = caught((): Continuation => sfxTGreaterThan(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TGreaterThanEquals:
        continuation = caught((): Continuation => sfxTGreaterThanEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TGreaterThanGreaterThan:
        continuation = caught((): Continuation => sfxTGreaterThanGreaterThan(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TGreaterThanGreaterThanEquals:
        continuation = caught((): Continuation => sfxTGreaterThanGreaterThanEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TGreaterThanGreaterThanGreaterThan:
        continuation = caught((): Continuation => sfxTGreaterThanGreaterThanGreaterThan(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TGreaterThanGreaterThanGreaterThanEquals:
        continuation = caught((): Continuation => sfxTGreaterThanGreaterThanGreaterThanEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TIn:
        continuation = caught((): Continuation => sfxTIn(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TInstanceof:
        continuation = caught((): Continuation => sfxTInstanceof(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TLessThanEquals:
        continuation = caught((): Continuation => sfxTLessThanEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TLessThanLessThanEquals:
        continuation = caught((): Continuation => sfxTLessThanLessThanEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TMinus:
        continuation = caught((): Continuation => sfxTMinus(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TMinusEquals:
        continuation = caught((): Continuation => sfxTMinusEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TMinusMinus:
        continuation = caught((): Continuation => sfxTMinusMinus(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TPercent:
        continuation = caught((): Continuation => sfxTPercent(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TPercentEquals:
        continuation = caught((): Continuation => sfxTPercentEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TPlus:
        continuation = caught((): Continuation => sfxTPlus(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TPlusEquals:
        continuation = caught((): Continuation => sfxTPlusEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TPlusPlus:
        continuation = caught((): Continuation => sfxTPlusPlus(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TQuestionQuestion:
        continuation = caught((): Continuation => sfxTQuestionQuestion(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TQuestionQuestionEquals:
        continuation = caught((): Continuation => sfxTQuestionQuestionEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TSlash:
        continuation = caught((): Continuation => sfxTSlash(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TSlashEquals:
        continuation = caught((): Continuation => sfxTSlashEquals(self, level, left), ThrownJsParserErrorError);
        break;
      case T.TExclamation:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTExclamation(self, ref, oldOptionalChain);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TBarBar:
        continuation = caught((): Continuation => sfxTBarBar(self, level, left, flags), ThrownJsParserErrorError);
        break;
      case T.TAmpersandAmpersand:
        continuation = caught((): Continuation => sfxTAmpersandAmpersand(self, level, left, flags), ThrownJsParserErrorError);
        break;
      case T.TQuestion:
        continuation = caught((): Continuation => sfxTQuestion(self, level, errors, left, flags), ThrownJsParserErrorError);
        break;
      case T.TQuestionDot:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTQuestionDot(self, level, ref, left);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TTemplateHead:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTTemplateHead(self, level, ref, oldOptionalChain, left);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TLessThan:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTLessThan(self, level, ref, oldOptionalChain, left);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TOpenParen:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTOpenParen(self, level, ref, oldOptionalChain, left);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TNoSubstitutionTemplateLiteral:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTNoSubstitutionTemplateLiteral(self, level, ref, oldOptionalChain, left);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TOpenBracket:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTOpenBracket(self, ref, oldOptionalChain, left, flags);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TDot:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTDot(self, ref, oldOptionalChain, left);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      case T.TLessThanLessThan:
        try {
          const ref = new Ref<OptionalChain | null>(optionalChain2);
          try {
            continuation = sfxTLessThanLessThan(self, level, ref, oldOptionalChain, left);
          } finally {
            optionalChain2 = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          continuation = e;
        }
        break;
      default:
        continuation = caught((): Continuation => sfxHandleTypescriptAs(self, level), ThrownJsParserErrorError);
    }
    if (continuation instanceof ThrownJsParserErrorError) throw continuation;
    if (continuation !== Continuation.Next) break;
  }
}
