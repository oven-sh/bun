import { Failure, ThrownFailure } from "./base/failure.ts";
import { T } from "./ast-lexer-tables.ts";
import { Level } from "./ast-op.ts";
import {
  pfxTAt,
  pfxTBigIntegerLiteral,
  pfxTClass,
  pfxTDelete,
  pfxTExclamation,
  pfxTFalse,
  pfxTFunction,
  pfxTIdentifier,
  pfxTImport,
  pfxTLessThan,
  pfxTMinus,
  pfxTMinusMinus,
  pfxTNew,
  pfxTNull,
  pfxTNumericLiteral,
  pfxTOpenBrace,
  pfxTOpenBracket,
  pfxTOpenParen,
  pfxTPlus,
  pfxTPlusPlus,
  pfxTPrivateIdentifier,
  pfxTSlash,
  pfxTSuper,
  pfxTTemplateHead,
  pfxTThis,
  pfxTTilde,
  pfxTTrue,
  pfxTTypeof,
  pfxTVoid,
} from "./parse-prefix.ts";
import { EFlags, Expr } from "./ast-expr.ts";
import { unexpected } from "./parser-lexer-3.ts";
import { DeferredErrors } from "./parser-parser-2.ts";
import { parseStringLiteral } from "./parser-parse.ts";
import { P } from "./parser-p.ts";

export function parsePrefix(p: P, level: Level, errors: DeferredErrors | null, flags: EFlags): Expr {
  const p2 = p;
  switch (p2.lexer.token as T) {
    case T.TOpenBracket:
      return pfxTOpenBracket(p2, errors);
    case T.TOpenBrace:
      return pfxTOpenBrace(p2, errors);
    case T.TLessThan:
      return pfxTLessThan(p2, level, errors, flags);
    case T.TImport:
      return pfxTImport(p2, level);
    case T.TOpenParen:
      return pfxTOpenParen(p2, level, flags);
    case T.TPrivateIdentifier:
      return pfxTPrivateIdentifier(p2, level);
    case T.TIdentifier:
      return pfxTIdentifier(p2, level, flags);
    case T.TFalse:
      return pfxTFalse(p2);
    case T.TTrue:
      return pfxTTrue(p2);
    case T.TNull:
      return pfxTNull(p2);
    case T.TThis:
      return pfxTThis(p2);
    case T.TTemplateHead:
      return pfxTTemplateHead(p2);
    case T.TNumericLiteral:
      return pfxTNumericLiteral(p2);
    case T.TBigIntegerLiteral:
      return pfxTBigIntegerLiteral(p2);
    case T.TStringLiteral:
    case T.TNoSubstitutionTemplateLiteral:
      return parseStringLiteral(p2);
    case T.TSlashEquals:
    case T.TSlash:
      return pfxTSlash(p2);
    case T.TVoid:
      return pfxTVoid(p2);
    case T.TTypeof:
      return pfxTTypeof(p2);
    case T.TDelete:
      return pfxTDelete(p2);
    case T.TPlus:
      return pfxTPlus(p2);
    case T.TMinus:
      return pfxTMinus(p2);
    case T.TTilde:
      return pfxTTilde(p2);
    case T.TExclamation:
      return pfxTExclamation(p2);
    case T.TMinusMinus:
      return pfxTMinusMinus(p2);
    case T.TPlusPlus:
      return pfxTPlusPlus(p2);
    case T.TFunction:
      return pfxTFunction(p2);
    case T.TClass:
      return pfxTClass(p2);
    case T.TAt:
      return pfxTAt(p2);
    case T.TNew:
      return pfxTNew(p2, flags);
    case T.TSuper:
      return pfxTSuper(p2, level);
    default:
      unexpected(p2.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
  }
}
