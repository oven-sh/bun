"use on demand";
import { ch } from "dough";
import { NOTHING, bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { filled } from "../rust/core.ts";
import { isIdentifierPart } from "./base/text.ts";
import {
  lookUpKeywords,
  lookUpPropertyModifierKeywords,
  lookUpTypeScriptAccessibilityModifiers,
  lookUpTypescriptStmtKeywords,
} from "./tables.ts";

const BYTES_END_SPACE_OF_SPACE_FILE = bytesOf("end of file");
const BYTES_SYNTAX_SPACE_ERROR = bytesOf("syntax error");
const BYTES_HASHBANG_SPACE_COMMENT = bytesOf("hashbang comment");
const BYTES_TEMPLATE_SPACE_LITERAL = bytesOf("template literal");
const BYTES_NUMBER = bytesOf("number");
const BYTES_STRING = bytesOf("string");
const BYTES_BIGINT = bytesOf("bigint");
const BYTES_22_26_22 = bytesOf('"&"');
const BYTES_22_26_26_22 = bytesOf('"&&"');
const BYTES_22_STAR_22 = bytesOf('"*"');
const BYTES_22_STAR_STAR_22 = bytesOf('"**"');
const BYTES_22_40_22 = bytesOf('"@"');
const BYTES_22_7c_22 = bytesOf('"|"');
const BYTES_22_7c_7c_22 = bytesOf('"||"');
const BYTES_22_5e_22 = bytesOf('"^"');
const BYTES_22_7d_22 = bytesOf('"}"');
const BYTES_22_5d_22 = bytesOf('"]"');
const BYTES_22_29_22 = bytesOf('")"');
const BYTES_22_COLON_22 = bytesOf('":"');
const BYTES_22_2c_22 = bytesOf('","');
const BYTES_22_DOT_22 = bytesOf('"."');
const BYTES_22_DOT_DOT_DOT_22 = bytesOf('"..."');
const BYTES_22_3d_3d_22 = bytesOf('"=="');
const BYTES_22_3d_3d_3d_22 = bytesOf('"==="');
const BYTES_22_3d_3e_22 = bytesOf('"=>"');
const BYTES_22_21_22 = bytesOf('"!"');
const BYTES_22_21_3d_22 = bytesOf('"!="');
const BYTES_22_21_3d_3d_22 = bytesOf('"!=="');
const BYTES_22_3e_22 = bytesOf('">"');
const BYTES_22_3e_3d_22 = bytesOf('">="');
const BYTES_22_3e_3e_22 = bytesOf('">>"');
const BYTES_22_3e_3e_3e_22 = bytesOf('">>>"');
const BYTES_22_3c_22 = bytesOf('"<"');
const BYTES_22_3c_3d_22 = bytesOf('"<="');
const BYTES_22_3c_3c_22 = bytesOf('"<<"');
const BYTES_22_MINUS_22 = bytesOf('"-"');
const BYTES_22_MINUS_MINUS_22 = bytesOf('"--"');
const BYTES_22_7b_22 = bytesOf('"{"');
const BYTES_22_5b_22 = bytesOf('"["');
const BYTES_22_28_22 = bytesOf('"("');
const BYTES_22_25_22 = bytesOf('"%"');
const BYTES_22_2b_22 = bytesOf('"+"');
const BYTES_22_2b_2b_22 = bytesOf('"++"');
const BYTES_22_QUESTION_22 = bytesOf('"?"');
const BYTES_22_QUESTION_DOT_22 = bytesOf('"?."');
const BYTES_22_QUESTION_QUESTION_22 = bytesOf('"??"');
const BYTES_22_3b_22 = bytesOf('";"');
const BYTES_22_SLASH_22 = bytesOf('"/"');
const BYTES_22_7e_22 = bytesOf('"~"');
const BYTES_22_26_26_3d_22 = bytesOf('"&&="');
const BYTES_22_26_3d_22 = bytesOf('"&="');
const BYTES_22_STAR_STAR_3d_22 = bytesOf('"**="');
const BYTES_22_STAR_3d_22 = bytesOf('"*="');
const BYTES_22_7c_7c_3d_22 = bytesOf('"||="');
const BYTES_22_7c_3d_22 = bytesOf('"|="');
const BYTES_22_5e_3d_22 = bytesOf('"^="');
const BYTES_22_3d_22 = bytesOf('"="');
const BYTES_22_3e_3e_3d_22 = bytesOf('">>="');
const BYTES_22_3e_3e_3e_3d_22 = bytesOf('">>>="');
const BYTES_22_3c_3c_3d_22 = bytesOf('"<<="');
const BYTES_22_MINUS_3d_22 = bytesOf('"-="');
const BYTES_22_25_3d_22 = bytesOf('"%="');
const BYTES_22_2b_3d_22 = bytesOf('"+="');
const BYTES_22_QUESTION_QUESTION_3d_22 = bytesOf('"??="');
const BYTES_22_SLASH_3d_22 = bytesOf('"/="');
const BYTES_PRIVATE_SPACE_IDENTIFIER = bytesOf("private identifier");
const BYTES_IDENTIFIER = bytesOf("identifier");
const BYTES_ESCAPED_SPACE_KEYWORD = bytesOf("escaped keyword");
const BYTES_22_BREAK_22 = bytesOf('"break"');
const BYTES_22_CASE_22 = bytesOf('"case"');
const BYTES_22_CATCH_22 = bytesOf('"catch"');
const BYTES_22_CLASS_22 = bytesOf('"class"');
const BYTES_22_CONST_22 = bytesOf('"const"');
const BYTES_22_CONTINUE_22 = bytesOf('"continue"');
const BYTES_22_DEBUGGER_22 = bytesOf('"debugger"');
const BYTES_22_DEFAULT_22 = bytesOf('"default"');
const BYTES_22_DELETE_22 = bytesOf('"delete"');
const BYTES_22_DO_22 = bytesOf('"do"');
const BYTES_22_ELSE_22 = bytesOf('"else"');
const BYTES_22_ENUM_22 = bytesOf('"enum"');
const BYTES_22_EXPORT_22 = bytesOf('"export"');
const BYTES_22_EXTENDS_22 = bytesOf('"extends"');
const BYTES_22_FALSE_22 = bytesOf('"false"');
const BYTES_22_FINALLY_22 = bytesOf('"finally"');
const BYTES_22_FOR_22 = bytesOf('"for"');
const BYTES_22_FUNCTION_22 = bytesOf('"function"');
const BYTES_22_IF_22 = bytesOf('"if"');
const BYTES_22_IMPORT_22 = bytesOf('"import"');
const BYTES_22_IN_22 = bytesOf('"in"');
const BYTES_22_INSTANCEOF_22 = bytesOf('"instanceof"');
const BYTES_22_NEW_22 = bytesOf('"new"');
const BYTES_22_NULL_22 = bytesOf('"null"');
const BYTES_22_RETURN_22 = bytesOf('"return"');
const BYTES_22_SUPER_22 = bytesOf('"super"');
const BYTES_22_SWITCH_22 = bytesOf('"switch"');
const BYTES_22_THIS_22 = bytesOf('"this"');
const BYTES_22_THROW_22 = bytesOf('"throw"');
const BYTES_22_TRUE_22 = bytesOf('"true"');
const BYTES_22_TRY_22 = bytesOf('"try"');
const BYTES_22_TYPEOF_22 = bytesOf('"typeof"');
const BYTES_22_VAR_22 = bytesOf('"var"');
const BYTES_22_VOID_22 = bytesOf('"void"');
const BYTES_22_WHILE_22 = bytesOf('"while"');
const BYTES_22_WITH_22 = bytesOf('"with"');

export const enum T {
  TEndOfFile,
  TCloseBrace,
  TSyntaxError,
  THashbang,
  TNoSubstitutionTemplateLiteral,
  TNumericLiteral,
  TStringLiteral,
  TBigIntegerLiteral,
  TTemplateHead,
  TTemplateMiddle,
  TTemplateTail,
  TAmpersand,
  TAmpersandAmpersand,
  TAsterisk,
  TAsteriskAsterisk,
  TAt,
  TBar,
  TBarBar,
  TCaret,
  TCloseBracket,
  TCloseParen,
  TColon,
  TComma,
  TDot,
  TDotDotDot,
  TEqualsEquals,
  TEqualsEqualsEquals,
  TEqualsGreaterThan,
  TExclamation,
  TExclamationEquals,
  TExclamationEqualsEquals,
  TGreaterThan,
  TGreaterThanEquals,
  TGreaterThanGreaterThan,
  TGreaterThanGreaterThanGreaterThan,
  TLessThan,
  TLessThanEquals,
  TLessThanLessThan,
  TMinus,
  TMinusMinus,
  TOpenBrace,
  TOpenBracket,
  TOpenParen,
  TPercent,
  TPlus,
  TPlusPlus,
  TQuestion,
  TQuestionDot,
  TQuestionQuestion,
  TSemicolon,
  TSlash,
  TTilde,
  TAmpersandAmpersandEquals,
  TAmpersandEquals,
  TAsteriskAsteriskEquals,
  TAsteriskEquals,
  TBarBarEquals,
  TBarEquals,
  TCaretEquals,
  TEquals,
  TGreaterThanGreaterThanEquals,
  TGreaterThanGreaterThanGreaterThanEquals,
  TLessThanLessThanEquals,
  TMinusEquals,
  TPercentEquals,
  TPlusEquals,
  TQuestionQuestionEquals,
  TSlashEquals,
  TPrivateIdentifier,
  TIdentifier,
  TEscapedKeyword,
  TBreak,
  TCase,
  TCatch,
  TClass,
  TConst,
  TContinue,
  TDebugger,
  TDefault,
  TDelete,
  TDo,
  TElse,
  TEnum,
  TExport,
  TExtends,
  TFalse,
  TFinally,
  TFor,
  TFunction,
  TIf,
  TImport,
  TIn,
  TInstanceof,
  TNew,
  TNull,
  TReturn,
  TSuper,
  TSwitch,
  TThis,
  TThrow,
  TTrue,
  TTry,
  TTypeof,
  TVar,
  TVoid,
  TWhile,
  TWith,
}

export const enum NoT {
  None = 107,
}

export function tIsAssign(t: T): boolean {
  return t >= 52 && t <= 67;
}

export function tIsCloseBraceOrEof(t: T): boolean {
  return t <= 1;
}

/** Hot-path keyword classifier — called once per identifier in the lexer. */
export function keyword(s: Uint8Array): T | NoT {
  "use inline";
  return lookUpKeywords(s);
}

export const enum PropertyModifierKeyword {
  PAbstract,
  PAccessor,
  PAsync,
  PDeclare,
  PGet,
  POverride,
  PPrivate,
  PProtected,
  PPublic,
  PReadonly,
  PSet,
  PStatic,
}

/**
 * Hot path: queried in `parse_property` once per identifier-keyed
 * property (every method/field name in a class body). Class-heavy inputs
 * like three.js have property names that are overwhelmingly *not* in this
 * set, so the generated length dispatch rejects most lookups in one
 * branch.
 */
export function propertyModifierKeywordFind(s: Uint8Array): PropertyModifierKeyword | null {
  "use inline";
  return lookUpPropertyModifierKeywords(s);
}

export function isTypeScriptAccessibilityModifier(s: Uint8Array): boolean {
  "use inline";
  return lookUpTypeScriptAccessibilityModifiers(s);
}

/**
 * `.rodata` `[&[u8]; T::COUNT]` indexed by [`T`] discriminant. Replaces an
 * earlier `LazyLock<EnumMap<T, _>>` so lookup is a plain array index with
 * zero init code.
 */
class TokenEnumType implements Value {
  constructor(readonly value: Bytes[]) {}

  index(t: T): Bytes {
    "use inline";
    return this.value[t];
  }
}

export const TOKEN_TO_STRING = ((): TokenEnumType => {
  const tokenEnums: Bytes[] = filled<Bytes>(107, NOTHING);
  tokenEnums[0] = BYTES_END_SPACE_OF_SPACE_FILE;
  tokenEnums[2] = BYTES_SYNTAX_SPACE_ERROR;
  tokenEnums[3] = BYTES_HASHBANG_SPACE_COMMENT;
  // Literals
  tokenEnums[4] = BYTES_TEMPLATE_SPACE_LITERAL;
  tokenEnums[5] = BYTES_NUMBER;
  tokenEnums[6] = BYTES_STRING;
  tokenEnums[7] = BYTES_BIGINT;
  // Pseudo-literals
  tokenEnums[8] = BYTES_TEMPLATE_SPACE_LITERAL;
  tokenEnums[9] = BYTES_TEMPLATE_SPACE_LITERAL;
  tokenEnums[10] = BYTES_TEMPLATE_SPACE_LITERAL;
  // Punctuation
  tokenEnums[11] = BYTES_22_26_22;
  tokenEnums[12] = BYTES_22_26_26_22;
  tokenEnums[13] = BYTES_22_STAR_22;
  tokenEnums[14] = BYTES_22_STAR_STAR_22;
  tokenEnums[15] = BYTES_22_40_22;
  tokenEnums[16] = BYTES_22_7c_22;
  tokenEnums[17] = BYTES_22_7c_7c_22;
  tokenEnums[18] = BYTES_22_5e_22;
  tokenEnums[1] = BYTES_22_7d_22;
  tokenEnums[19] = BYTES_22_5d_22;
  tokenEnums[20] = BYTES_22_29_22;
  tokenEnums[21] = BYTES_22_COLON_22;
  tokenEnums[22] = BYTES_22_2c_22;
  tokenEnums[23] = BYTES_22_DOT_22;
  tokenEnums[24] = BYTES_22_DOT_DOT_DOT_22;
  tokenEnums[25] = BYTES_22_3d_3d_22;
  tokenEnums[26] = BYTES_22_3d_3d_3d_22;
  tokenEnums[27] = BYTES_22_3d_3e_22;
  tokenEnums[28] = BYTES_22_21_22;
  tokenEnums[29] = BYTES_22_21_3d_22;
  tokenEnums[30] = BYTES_22_21_3d_3d_22;
  tokenEnums[31] = BYTES_22_3e_22;
  tokenEnums[32] = BYTES_22_3e_3d_22;
  tokenEnums[33] = BYTES_22_3e_3e_22;
  tokenEnums[34] = BYTES_22_3e_3e_3e_22;
  tokenEnums[35] = BYTES_22_3c_22;
  tokenEnums[36] = BYTES_22_3c_3d_22;
  tokenEnums[37] = BYTES_22_3c_3c_22;
  tokenEnums[38] = BYTES_22_MINUS_22;
  tokenEnums[39] = BYTES_22_MINUS_MINUS_22;
  tokenEnums[40] = BYTES_22_7b_22;
  tokenEnums[41] = BYTES_22_5b_22;
  tokenEnums[42] = BYTES_22_28_22;
  tokenEnums[43] = BYTES_22_25_22;
  tokenEnums[44] = BYTES_22_2b_22;
  tokenEnums[45] = BYTES_22_2b_2b_22;
  tokenEnums[46] = BYTES_22_QUESTION_22;
  tokenEnums[47] = BYTES_22_QUESTION_DOT_22;
  tokenEnums[48] = BYTES_22_QUESTION_QUESTION_22;
  tokenEnums[49] = BYTES_22_3b_22;
  tokenEnums[50] = BYTES_22_SLASH_22;
  tokenEnums[51] = BYTES_22_7e_22;
  // Assignments
  tokenEnums[52] = BYTES_22_26_26_3d_22;
  tokenEnums[53] = BYTES_22_26_3d_22;
  tokenEnums[54] = BYTES_22_STAR_STAR_3d_22;
  tokenEnums[55] = BYTES_22_STAR_3d_22;
  tokenEnums[56] = BYTES_22_7c_7c_3d_22;
  tokenEnums[57] = BYTES_22_7c_3d_22;
  tokenEnums[58] = BYTES_22_5e_3d_22;
  tokenEnums[59] = BYTES_22_3d_22;
  tokenEnums[60] = BYTES_22_3e_3e_3d_22;
  tokenEnums[61] = BYTES_22_3e_3e_3e_3d_22;
  tokenEnums[62] = BYTES_22_3c_3c_3d_22;
  tokenEnums[63] = BYTES_22_MINUS_3d_22;
  tokenEnums[64] = BYTES_22_25_3d_22;
  tokenEnums[65] = BYTES_22_2b_3d_22;
  tokenEnums[66] = BYTES_22_QUESTION_QUESTION_3d_22;
  tokenEnums[67] = BYTES_22_SLASH_3d_22;
  // Class-private fields and methods
  tokenEnums[68] = BYTES_PRIVATE_SPACE_IDENTIFIER;
  // Identifiers
  tokenEnums[69] = BYTES_IDENTIFIER;
  tokenEnums[70] = BYTES_ESCAPED_SPACE_KEYWORD;
  // Reserved words
  tokenEnums[71] = BYTES_22_BREAK_22;
  tokenEnums[72] = BYTES_22_CASE_22;
  tokenEnums[73] = BYTES_22_CATCH_22;
  tokenEnums[74] = BYTES_22_CLASS_22;
  tokenEnums[75] = BYTES_22_CONST_22;
  tokenEnums[76] = BYTES_22_CONTINUE_22;
  tokenEnums[77] = BYTES_22_DEBUGGER_22;
  tokenEnums[78] = BYTES_22_DEFAULT_22;
  tokenEnums[79] = BYTES_22_DELETE_22;
  tokenEnums[80] = BYTES_22_DO_22;
  tokenEnums[81] = BYTES_22_ELSE_22;
  tokenEnums[82] = BYTES_22_ENUM_22;
  tokenEnums[83] = BYTES_22_EXPORT_22;
  tokenEnums[84] = BYTES_22_EXTENDS_22;
  tokenEnums[85] = BYTES_22_FALSE_22;
  tokenEnums[86] = BYTES_22_FINALLY_22;
  tokenEnums[87] = BYTES_22_FOR_22;
  tokenEnums[88] = BYTES_22_FUNCTION_22;
  tokenEnums[89] = BYTES_22_IF_22;
  tokenEnums[90] = BYTES_22_IMPORT_22;
  tokenEnums[91] = BYTES_22_IN_22;
  tokenEnums[92] = BYTES_22_INSTANCEOF_22;
  tokenEnums[93] = BYTES_22_NEW_22;
  tokenEnums[94] = BYTES_22_NULL_22;
  tokenEnums[95] = BYTES_22_RETURN_22;
  tokenEnums[96] = BYTES_22_SUPER_22;
  tokenEnums[97] = BYTES_22_SWITCH_22;
  tokenEnums[98] = BYTES_22_THIS_22;
  tokenEnums[99] = BYTES_22_THROW_22;
  tokenEnums[100] = BYTES_22_TRUE_22;
  tokenEnums[101] = BYTES_22_TRY_22;
  tokenEnums[102] = BYTES_22_TYPEOF_22;
  tokenEnums[103] = BYTES_22_VAR_22;
  tokenEnums[104] = BYTES_22_VOID_22;
  tokenEnums[105] = BYTES_22_WHILE_22;
  tokenEnums[106] = BYTES_22_WITH_22;
  return new TokenEnumType(tokenEnums);
})();

export const enum TypescriptStmtKeyword {
  TsStmtType,
  TsStmtNamespace,
  TsStmtModule,
  TsStmtInterface,
  TsStmtAbstract,
  TsStmtGlobal,
  TsStmtDeclare,
}

export function typescriptStmtKeywordFromBytes(s: Uint8Array): TypescriptStmtKeyword | null {
  "use inline";
  return lookUpTypescriptStmtKeywords(s);
}

export function isIdentifierContinue(codepoint: i32): boolean {
  "use inline";
  return isIdentifierPart(codepoint);
}

/**
 * UTF-16 overload of [`is_latin1_identifier`]. Walks code units directly
 * (no narrowing/alloc): any unit `> 0xFF` fails the predicate, otherwise
 * the byte rules apply.
 */
export function isLatin1IdentifierU16(name: Uint16Array): boolean {
  if (name.length === 0) return false;
  if (name[0] <= 0xff) {
    const c = name[0];
    const it = c & 0xff;
    if ((it < ch("a") || it > ch("z")) && (it < ch("A") || it > ch("Z")) && it !== ch("$") && it !== ch("_")) return false;
  } else {
    return false;
  }
  const items = name.subarray(1);
  for (const c2 of items) {
    if (c2 <= 0xff) {
      const it = c2 & 0xff;
      if (
        (it < ch("0") || it > ch("9")) &&
        (it < ch("a") || it > ch("z")) &&
        (it < ch("A") || it > ch("Z")) &&
        it !== ch("$") &&
        it !== ch("_")
      )
        return false;
    } else {
      return false;
    }
  }
  return true;
}
