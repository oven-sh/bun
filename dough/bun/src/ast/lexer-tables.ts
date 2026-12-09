"use on demand";
import { listed } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText } from "../../rust/bytes.ts";
import { filled } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { sortedKeyIndex } from "../bun-core/comptime-string-map.ts";
import { isIdentifierPart } from "../bun-core/string/identifier.ts";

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

const KEY_LENS_KEYWORDS_TABLE: Bytes = listed([
  5, 4, 5, 5, 5, 8, 8, 7, 6, 2, 4, 4, 6, 7, 5, 7, 3, 8, 2, 6, 2, 10, 3, 4, 6, 5, 6, 4, 5, 4, 3, 6, 3, 4, 5, 4,
]);

export const KEY_BLOB_KEYWORDS: Bytes = bytesOf(
  "breakcasecatchclassconstcontinuedebuggerdefaultdeletedoelseenumexportextendsfalsefinallyforfunctionifimportininstanceofnewnullreturnsuperswitchthisthrowtruetrytypeofvarvoidwhilewith",
);

export const KEY_LENS_KEYWORDS: Bytes = KEY_LENS_KEYWORDS_TABLE;

const SORTED_BUCKETS_JSX_ENTITY: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [30, 15],
  [135, 50],
  [379, 111],
  [739, 183],
  [1111, 245],
  [1160, 252],
  [1168, 253],
];

const SORTED_KEYS_JSX_ENTITY: Bytes = bytesOf(
  "MuNuPiXigegtleltmuneninuorpixiChiETHEtaPhiPsiRhoTauampandangcapchicupdegetaethintlozlrmnotphipivpsiregrhorlmshysimsubsumsuptauumlyenzwjAumlBetaEumlIotaIumlOumlUumlYumlZetaaposaumlbetabullcentcirccongcopydArrdarremspenspeumleurofnofhArrharriotaisiniumllArrlanglarrmacrnbspnsubordfordmoumlparapartperpprodpropquotrArrrangrarrrealsdotsectsubesup1sup2sup3supeuArruarruumlyumlzetazwnjAEligAcircAlphaAringDeltaEcircGammaIcircKappaOEligOcircOmegaPrimeSigmaTHORNThetaUcircacircacuteaeligalphaaringasympbdquocedilclubscrarrdeltadiamsecircemptyequivexistfraslgammaicirciexclimageinfinkappalaquolceilldquolsquomdashmicrominusnablandashnotinocircoeligolineomegaopluspoundprimeradicraquorceilrdquorsquosbquosigmaszligthetathorntildetimestradeucircupsihAacuteAgraveAtildeCcedilDaggerEacuteEgraveIacuteIgraveLambdaNtildeOacuteOgraveOslashOtildeScaronUacuteUgraveYacuteaacuteagraveatildebrvbarccedilcurrendaggerdivideeacuteegraveforallfrac12frac14frac34heartshellipiacuteigraveiquestlambdalfloorlowastlsaquomiddotntildeoacuteograveoslashotildeotimespermilplusmnrfloorrsaquoscaronsigmafspadesthere4thinspuacuteugraveweierpyacuteEpsilonOmicronUpsilonalefsymepsilonomicronupsilonthetasym",
);

const SORTED_ORDER_JSX_ENTITY: Lasting<u16[]> = [
  124, 136, 168, 242, 79, 80, 111, 118, 125, 129, 130, 137, 152, 169, 243, 33, 65, 63, 166, 177, 190, 215, 12, 13, 14, 28, 34, 40, 46, 64,
  66, 94, 114, 115, 131, 167, 170, 178, 188, 191, 192, 200, 204, 206, 208, 209, 216, 235, 246, 251, 21, 24, 67, 95, 99, 160, 239, 248, 249,
  15, 22, 25, 27, 32, 35, 37, 38, 45, 44, 58, 59, 68, 69, 71, 82, 81, 96, 98, 100, 108, 105, 107, 119, 127, 133, 153, 154, 161, 162, 163,
  165, 175, 176, 179, 184, 181, 183, 187, 198, 199, 207, 210, 211, 212, 213, 230, 229, 240, 247, 250, 252, 5, 2, 10, 16, 47, 53, 77, 87,
  101, 142, 140, 147, 174, 201, 222, 218, 231, 3, 4, 6, 11, 17, 18, 23, 31, 36, 39, 48, 49, 54, 57, 62, 70, 76, 78, 88, 89, 92, 93, 102,
  106, 109, 110, 117, 120, 121, 123, 126, 128, 132, 141, 143, 146, 148, 151, 172, 173, 180, 182, 185, 186, 194, 195, 202, 214, 219, 223,
  224, 225, 226, 232, 236, 0, 7, 19, 29, 43, 51, 55, 85, 90, 103, 134, 138, 144, 155, 157, 196, 227, 233, 244, 1, 8, 20, 26, 30, 41, 42, 50,
  52, 56, 72, 73, 74, 75, 83, 84, 86, 91, 97, 104, 112, 113, 116, 122, 135, 139, 145, 156, 158, 159, 164, 171, 189, 193, 197, 203, 205, 217,
  221, 228, 234, 241, 245, 60, 149, 237, 9, 61, 150, 238, 220,
];

const VALUES_JSX_ENTITY: Lasting<i32[]> = [
  193, 225, 194, 226, 180, 198, 230, 192, 224, 8501, 913, 945, 38, 8743, 8736, 39, 197, 229, 8776, 195, 227, 196, 228, 8222, 914, 946, 166,
  8226, 8745, 199, 231, 184, 162, 935, 967, 710, 9827, 8773, 169, 8629, 8746, 164, 0x2020, 8225, 8595, 8659, 176, 916, 948, 9830, 247, 201,
  233, 202, 234, 200, 232, 8709, 8195, 0x2002, 917, 949, 8801, 919, 951, 208, 240, 203, 235, 8364, 8707, 402, 0x2200, 189, 188, 190, 8260,
  915, 947, 8805, 62, 8596, 8660, 9829, 8230, 205, 237, 206, 238, 161, 204, 236, 8465, 8734, 8747, 921, 953, 191, 8712, 207, 239, 922, 954,
  923, 955, 9001, 171, 8592, 8656, 8968, 8220, 8804, 8970, 8727, 9674, 8206, 8249, 8216, 60, 175, 8212, 181, 183, 8722, 924, 956, 8711, 160,
  8211, 8800, 8715, 172, 8713, 8836, 209, 241, 925, 957, 211, 243, 212, 244, 338, 339, 210, 242, 8254, 937, 969, 927, 959, 8853, 8744, 170,
  186, 216, 248, 213, 245, 8855, 214, 246, 182, 8706, 8240, 8869, 934, 966, 928, 960, 982, 177, 163, 8242, 8243, 8719, 8733, 936, 968, 34,
  8730, 9002, 187, 8594, 8658, 8969, 8221, 8476, 174, 8971, 929, 961, 8207, 8250, 8217, 8218, 352, 353, 8901, 167, 173, 931, 963, 962, 8764,
  9824, 8834, 8838, 8721, 8835, 185, 178, 179, 8839, 223, 932, 964, 8756, 920, 952, 977, 8201, 222, 254, 732, 215, 8482, 218, 250, 8593,
  8657, 219, 251, 217, 249, 168, 978, 933, 965, 220, 252, 8472, 926, 958, 221, 253, 165, 255, 376, 918, 950, 8205, 8204,
];

export function jsxentityGet(key: Bytes): i32 | null {
  "use inline";
  const at = jsxentityKeyIndex(key);
  return at < 253 ? VALUES_JSX_ENTITY[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function jsxentityKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_JSX_ENTITY, SORTED_BUCKETS_JSX_ENTITY, SORTED_ORDER_JSX_ENTITY);
}

function propertymodifierkeywordsGet(key: Bytes): PropertyModifierKeyword | null {
  switch (key.length) {
    case 3:
      if (isText(key, "get")) return PropertyModifierKeyword.PGet;
      if (isText(key, "set")) return PropertyModifierKeyword.PSet;
      return null;
    case 5:
      if (isText(key, "async")) return PropertyModifierKeyword.PAsync;
      return null;
    case 6:
      if (isText(key, "public")) return PropertyModifierKeyword.PPublic;
      if (isText(key, "static")) return PropertyModifierKeyword.PStatic;
      return null;
    case 7:
      if (isText(key, "declare")) return PropertyModifierKeyword.PDeclare;
      if (isText(key, "private")) return PropertyModifierKeyword.PPrivate;
      return null;
    case 8:
      if (isText(key, "abstract")) return PropertyModifierKeyword.PAbstract;
      if (isText(key, "accessor")) return PropertyModifierKeyword.PAccessor;
      if (isText(key, "override")) return PropertyModifierKeyword.POverride;
      if (isText(key, "readonly")) return PropertyModifierKeyword.PReadonly;
      return null;
    case 9:
      if (isText(key, "protected")) return PropertyModifierKeyword.PProtected;
      return null;
    default:
      return null;
  }
}

function typescriptstmtkeywordsGet(key: Bytes): TypescriptStmtKeyword | null {
  switch (key.length) {
    case 4:
      if (isText(key, "type")) return TypescriptStmtKeyword.TsStmtType;
      return null;
    case 6:
      if (isText(key, "global")) return TypescriptStmtKeyword.TsStmtGlobal;
      if (isText(key, "module")) return TypescriptStmtKeyword.TsStmtModule;
      return null;
    case 7:
      if (isText(key, "declare")) return TypescriptStmtKeyword.TsStmtDeclare;
      return null;
    case 8:
      if (isText(key, "abstract")) return TypescriptStmtKeyword.TsStmtAbstract;
      return null;
    case 9:
      if (isText(key, "interface")) return TypescriptStmtKeyword.TsStmtInterface;
      if (isText(key, "namespace")) return TypescriptStmtKeyword.TsStmtNamespace;
      return null;
    default:
      return null;
  }
}

function keywordsGet(key: Bytes): T | null {
  switch (key.length) {
    case 2:
      if (isText(key, "do")) return T.TDo;
      if (isText(key, "if")) return T.TIf;
      if (isText(key, "in")) return T.TIn;
      break;
    case 3:
      if (isText(key, "for")) return T.TFor;
      if (isText(key, "new")) return T.TNew;
      if (isText(key, "try")) return T.TTry;
      if (isText(key, "var")) return T.TVar;
      break;
    case 4:
      if (isText(key, "case")) return T.TCase;
      if (isText(key, "else")) return T.TElse;
      if (isText(key, "enum")) return T.TEnum;
      if (isText(key, "null")) return T.TNull;
      if (isText(key, "this")) return T.TThis;
      if (isText(key, "true")) return T.TTrue;
      if (isText(key, "void")) return T.TVoid;
      if (isText(key, "with")) return T.TWith;
      break;
    case 5:
      if (isText(key, "break")) return T.TBreak;
      if (isText(key, "catch")) return T.TCatch;
      if (isText(key, "class")) return T.TClass;
      if (isText(key, "const")) return T.TConst;
      if (isText(key, "false")) return T.TFalse;
      if (isText(key, "super")) return T.TSuper;
      if (isText(key, "throw")) return T.TThrow;
      if (isText(key, "while")) return T.TWhile;
      break;
    case 6:
      if (isText(key, "delete")) return T.TDelete;
      if (isText(key, "export")) return T.TExport;
      if (isText(key, "import")) return T.TImport;
      if (isText(key, "return")) return T.TReturn;
      if (isText(key, "switch")) return T.TSwitch;
      if (isText(key, "typeof")) return T.TTypeof;
      break;
    case 7:
      if (isText(key, "default")) return T.TDefault;
      if (isText(key, "extends")) return T.TExtends;
      if (isText(key, "finally")) return T.TFinally;
      break;
    case 8:
      if (isText(key, "continue")) return T.TContinue;
      if (isText(key, "debugger")) return T.TDebugger;
      if (isText(key, "function")) return T.TFunction;
      break;
    case 10:
      if (isText(key, "instanceof")) return T.TInstanceof;
      break;
  }
  return null;
}

export function keywordsLen(lexerTablesComptimeStringMapKEYWORDS: true): usize {
  return 36;
}

export function tIsAssign(self: T): boolean {
  "use inline";
  return self >= 52 && self <= 67;
}

function typescriptaccessibilitymodifiersContains(key: Bytes): boolean {
  "use inline";
  switch (key.length) {
    case 6:
      if (isText(key, "public")) return true;
      return false;
    case 7:
      if (isText(key, "private")) return true;
      return false;
    case 8:
      if (isText(key, "override")) return true;
      if (isText(key, "readonly")) return true;
      return false;
    case 9:
      if (isText(key, "protected")) return true;
      return false;
    default:
      return false;
  }
}

export function tIsReservedWord(self: T): boolean {
  "use inline";
  return self >= 71 && self <= 106;
}

export function tIsCloseBraceOrEof(self: T): boolean {
  return self <= 1;
}

/** Hot-path keyword classifier — called once per identifier in the lexer. */
export function keyword(s: Bytes): T | null {
  return keywordsGet(s);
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
 * Hot path: queried in `parseProperty` once per identifier-keyed
 * property (every method/field name in a class body). Class-heavy inputs
 * like three.js have property names that are overwhelmingly *not* in this
 * set, so the generated length dispatch rejects most lookups in one
 * branch.
 */
export function propertyModifierKeywordFind(s: Bytes): PropertyModifierKeyword | null {
  return propertymodifierkeywordsGet(s);
}

export function isTypeScriptAccessibilityModifier(s: Bytes): boolean {
  "use inline";
  return typescriptaccessibilitymodifiersContains(s);
}

export const TOKEN_TO_STRING: Lasting<Bytes[]> = ((): Lasting<Bytes[]> => {
  const tokenEnums = filled(107, NOTHING);
  tokenEnums[0] = letters("end of file");
  tokenEnums[2] = letters("syntax error");
  tokenEnums[3] = letters("hashbang comment");
  tokenEnums[4] = letters("template literal");
  tokenEnums[5] = letters("number");
  tokenEnums[6] = letters("string");
  tokenEnums[7] = letters("bigint");
  tokenEnums[8] = letters("template literal");
  tokenEnums[9] = letters("template literal");
  tokenEnums[10] = letters("template literal");
  tokenEnums[11] = letters('"&"');
  tokenEnums[12] = letters('"&&"');
  tokenEnums[13] = letters('"*"');
  tokenEnums[14] = letters('"**"');
  tokenEnums[15] = letters('"@"');
  tokenEnums[16] = letters('"|"');
  tokenEnums[17] = letters('"||"');
  tokenEnums[18] = letters('"^"');
  tokenEnums[1] = letters('"}"');
  tokenEnums[19] = letters('"]"');
  tokenEnums[20] = letters('")"');
  tokenEnums[21] = letters('":"');
  tokenEnums[22] = letters('","');
  tokenEnums[23] = letters('"."');
  tokenEnums[24] = letters('"..."');
  tokenEnums[25] = letters('"=="');
  tokenEnums[26] = letters('"==="');
  tokenEnums[27] = letters('"=>"');
  tokenEnums[28] = letters('"!"');
  tokenEnums[29] = letters('"!="');
  tokenEnums[30] = letters('"!=="');
  tokenEnums[31] = letters('">"');
  tokenEnums[32] = letters('">="');
  tokenEnums[33] = letters('">>"');
  tokenEnums[34] = letters('">>>"');
  tokenEnums[35] = letters('"<"');
  tokenEnums[36] = letters('"<="');
  tokenEnums[37] = letters('"<<"');
  tokenEnums[38] = letters('"-"');
  tokenEnums[39] = letters('"--"');
  tokenEnums[40] = letters('"{"');
  tokenEnums[41] = letters('"["');
  tokenEnums[42] = letters('"("');
  tokenEnums[43] = letters('"%"');
  tokenEnums[44] = letters('"+"');
  tokenEnums[45] = letters('"++"');
  tokenEnums[46] = letters('"?"');
  tokenEnums[47] = letters('"?."');
  tokenEnums[48] = letters('"??"');
  tokenEnums[49] = letters('";"');
  tokenEnums[50] = letters('"/"');
  tokenEnums[51] = letters('"~"');
  tokenEnums[52] = letters('"&&="');
  tokenEnums[53] = letters('"&="');
  tokenEnums[54] = letters('"**="');
  tokenEnums[55] = letters('"*="');
  tokenEnums[56] = letters('"||="');
  tokenEnums[57] = letters('"|="');
  tokenEnums[58] = letters('"^="');
  tokenEnums[59] = letters('"="');
  tokenEnums[60] = letters('">>="');
  tokenEnums[61] = letters('">>>="');
  tokenEnums[62] = letters('"<<="');
  tokenEnums[63] = letters('"-="');
  tokenEnums[64] = letters('"%="');
  tokenEnums[65] = letters('"+="');
  tokenEnums[66] = letters('"??="');
  tokenEnums[67] = letters('"/="');
  tokenEnums[68] = letters("private identifier");
  tokenEnums[69] = letters("identifier");
  tokenEnums[70] = letters("escaped keyword");
  tokenEnums[71] = letters('"break"');
  tokenEnums[72] = letters('"case"');
  tokenEnums[73] = letters('"catch"');
  tokenEnums[74] = letters('"class"');
  tokenEnums[75] = letters('"const"');
  tokenEnums[76] = letters('"continue"');
  tokenEnums[77] = letters('"debugger"');
  tokenEnums[78] = letters('"default"');
  tokenEnums[79] = letters('"delete"');
  tokenEnums[80] = letters('"do"');
  tokenEnums[81] = letters('"else"');
  tokenEnums[82] = letters('"enum"');
  tokenEnums[83] = letters('"export"');
  tokenEnums[84] = letters('"extends"');
  tokenEnums[85] = letters('"false"');
  tokenEnums[86] = letters('"finally"');
  tokenEnums[87] = letters('"for"');
  tokenEnums[88] = letters('"function"');
  tokenEnums[89] = letters('"if"');
  tokenEnums[90] = letters('"import"');
  tokenEnums[91] = letters('"in"');
  tokenEnums[92] = letters('"instanceof"');
  tokenEnums[93] = letters('"new"');
  tokenEnums[94] = letters('"null"');
  tokenEnums[95] = letters('"return"');
  tokenEnums[96] = letters('"super"');
  tokenEnums[97] = letters('"switch"');
  tokenEnums[98] = letters('"this"');
  tokenEnums[99] = letters('"throw"');
  tokenEnums[100] = letters('"true"');
  tokenEnums[101] = letters('"try"');
  tokenEnums[102] = letters('"typeof"');
  tokenEnums[103] = letters('"var"');
  tokenEnums[104] = letters('"void"');
  tokenEnums[105] = letters('"while"');
  tokenEnums[106] = letters('"with"');
  return tokenEnums.slice();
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

export function typescriptStmtKeywordFromBytes(s: Bytes): TypescriptStmtKeyword | null {
  return typescriptstmtkeywordsGet(s);
}

export function isIdentifierContinue(codepoint: i32): boolean {
  return isIdentifierPart(codepoint);
}

export function isLatin1Identifier(name: Bytes): boolean {
  // The UTF-16 counterpart is `isLatin1IdentifierU16`.
  if (name.length === 0) return false;
  switch (name[0]) {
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
    case ch("$"):
    case ch("_"):
      break;
    default:
      return false;
  }
  if (name.length > 1) {
    for (let i = 1; i < name.length; i++) {
      const c = name[i];
      switch (c) {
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
        case ch("$"):
        case ch("_"):
          break;
        default:
          return false;
      }
    }
  }
  return true;
}

/**
 * UTF-16 overload of `isLatin1Identifier`. Walks code units directly
 * (no narrowing/alloc): any unit `> 0xFF` fails the predicate, otherwise
 * the byte rules apply.
 */
export function isLatin1IdentifierU16(name: Lasting<u16[]>): boolean {
  if (name.length === 0) return false;
  const c = name[0];
  if (c <= 255) {
    switch (c & 255) {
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
      case ch("$"):
      case ch("_"):
        break;
      default:
        return false;
    }
  } else {
    return false;
  }
  for (let i = 1; i < name.length; i++) {
    const c = name[i];
    if (c <= 255) {
      switch (c & 255) {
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
        case ch("$"):
        case ch("_"):
          break;
        default:
          return false;
      }
    } else {
      return false;
    }
  }
  return true;
}
