"use on demand";
"use among threads";
import { Buf, charIn, fourBytes, listed, oneByte, orderOfBytes, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  bytesOf,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiLetter,
  isSame,
  isText,
  lower,
  storeWtf8,
} from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { isAsciiCode, isSameLetter, numberMin, saturatingAddUsize, usizeOfFloat } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { absDiff, fromU32, saturatingAddU32, saturatingMulU32, toDigit } from "../../../rust/integers.ts";
import { allFrom, both, either, positionFrom } from "../../../rust/lists.ts";
import { saturatingMulUsize } from "../../../rust/rare.ts";
import { toLowercaseChar } from "../../../rust/texts.ts";
import { Vec, filled, isSameList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, int, latin1, letters, popcount64, u64, wrapU64 } from "dough";
import { sortedKeyIndex } from "../../bun-core/comptime-string-map.ts";
import { isIdentifierPart, isIdentifierStart } from "../../bun-core/string/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import { DiagnosticClass } from "./aot/diagnostic-class.ts";
import { languageVersion } from "./errors-operators.ts";
import { hasParseDiagnostics } from "./errors-type-nodes.ts";
import { NOWHERE, NO_LENGTH } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { checkerHir } from "./index.ts";
import { Reported, addDiagnostic, numberText, sinkHeld } from "./sink.ts";
import type { ExprId } from "../hir.ts";
import type { FileId } from "../program.ts";
import { ScriptTarget, scriptTargetCmp } from "../resolve.ts";

const KEY_LENS_NON_BINARY_UNICODE_PROPERTIES_TABLE: Bytes = listed([16, 2, 6, 2, 17, 3]);
const KEY_LENS_BINARY_UNICODE_PROPERTIES_OF_STRINGS_TABLE: Bytes = listed([11, 21, 27, 23, 22, 22, 9]);

const KEY_LENS_BINARY_UNICODE_PROPERTIES_TABLE: Bytes = listed([
  5, 15, 4, 10, 5, 3, 8, 12, 6, 13, 6, 14, 2, 5, 23, 4, 23, 4, 23, 3, 28, 5, 23, 3, 23, 3, 4, 28, 2, 10, 3, 9, 3, 5, 15, 5, 14, 4, 19, 5,
  18, 5, 21, 7, 8, 3, 13, 7, 15, 6, 9, 3, 19, 4, 20, 4, 11, 3, 8, 3, 11, 4, 12, 6, 23, 3, 9, 5, 4, 23, 5, 14, 7, 19, 6, 14, 5, 7, 18, 2, 17,
  5, 11, 2, 20, 4, 17, 5, 9, 5, 18, 2, 11, 5, 12, 4, 9, 4,
]);

const KEY_LENS_GENERAL_CATEGORY_VALUES_TABLE: Bytes = listed([
  1, 5, 2, 7, 5, 2, 6, 2, 10, 2, 11, 2, 9, 1, 6, 2, 12, 2, 16, 2, 15, 2, 12, 2, 16, 2, 16, 1, 4, 14, 2, 12, 2, 14, 2, 15, 1, 6, 2, 14, 5, 2,
  13, 2, 12, 1, 11, 5, 2, 21, 2, 16, 2, 17, 2, 17, 2, 19, 2, 17, 2, 16, 1, 6, 2, 15, 2, 15, 2, 11, 2, 12, 1, 9, 2, 14, 2, 19, 2, 15,
]);

const KEY_LENS_SCRIPT_VALUES_TABLE: Bytes = listed([
  4, 5, 4, 18, 4, 4, 6, 4, 16, 4, 8, 4, 7, 4, 8, 4, 5, 4, 9, 4, 5, 4, 7, 4, 9, 4, 8, 4, 6, 4, 7, 4, 8, 4, 5, 4, 6, 4, 19, 4, 6, 4, 4, 8, 4,
  10, 4, 6, 4, 4, 12, 4, 7, 4, 8, 4, 10, 4, 11, 4, 5, 4, 7, 4, 8, 4, 20, 4, 7, 4, 7, 4, 8, 4, 8, 4, 10, 4, 13, 4, 13, 4, 6, 4, 7, 4, 5, 4,
  8, 4, 8, 4, 6, 4, 3, 4, 7, 4, 6, 4, 6, 4, 8, 4, 21, 4, 12, 4, 22, 4, 20, 4, 13, 4, 10, 4, 8, 4, 8, 4, 8, 4, 4, 10, 4, 5, 4, 6, 4, 19, 4,
  7, 4, 6, 4, 8, 4, 3, 4, 5, 4, 6, 4, 5, 4, 8, 4, 8, 4, 4, 6, 4, 6, 4, 8, 4, 7, 4, 7, 4, 10, 4, 7, 4, 11, 4, 13, 4, 16, 4, 20, 4, 9, 4, 4,
  9, 4, 3, 4, 12, 4, 7, 4, 7, 4, 11, 4, 11, 4, 17, 4, 9, 4, 4, 3, 4, 5, 4, 5, 4, 8, 4, 10, 4, 5, 4, 5, 4, 7, 4, 10, 4, 9, 4, 11, 4, 10, 4,
  8, 4, 21, 4, 15, 4, 10, 4, 4, 4, 22, 4, 6, 4, 15, 4, 5, 4, 9, 4, 17, 4, 10, 4, 11, 4, 7, 4, 7, 4, 7, 4, 9, 4, 7, 4, 7, 4, 11, 4, 12, 4, 7,
  4, 9, 4, 12, 4, 6, 4, 8, 4, 5, 4, 6, 4, 11, 4, 5, 4, 6, 4, 8, 4, 6, 4, 8, 4, 7, 4, 6, 4, 4, 7, 4, 7, 4, 6, 4, 4, 8, 4, 3, 4, 8, 4, 11, 4,
  6, 4, 11, 4, 9, 4, 6, 4, 2, 4, 16, 4, 9, 4, 4, 6, 4, 7,
]);

/** `checkRegularExpressionLiteral`, `checkGrammarRegularExpressionLiteral` */
export function checkGrammarRegularExpressionLiteral(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  if (hasParseDiagnostics(hir)) return;
  const target = languageVersion(self);
  const scanErrors = pinned(new Vec<[u32, u32, u32, Pinned<Vec<Pinned<Buf>>>]>());
  checkRegularExpressionLiteral(cowDeref_U8s(hir.text), hir.exprs[e].pos, target, scanErrors);
  const all = scanErrors.all();
  for (const [start, end, code, args] of all) {
    // `Did_you_mean_0` is attached to the previous error and has no file.
    const last = self.reported.length - 1;
    if (self.reported.length > 0) {
      const last2 = self.reported.room[last];
      if (code === 1369) {
        last2.addRelatedInfo(Reported.new(NOWHERE, code, sinkHeld(args)));
        continue;
      }
    }
    const diagnostic = pinned(Reported.new([file, start, end], code, sinkHeld(args)));
    addDiagnostic(self, diagnostic.withClass(DiagnosticClass.TypeScriptGrammar));
  }
}

const HAS_INDICES: u8 = 1 << 0;
const GLOBAL: u8 = 1 << 1;
const IGNORE_CASE: u8 = 1 << 2;
const MULTILINE: u8 = 1 << 3;
const DOT_ALL: u8 = 1 << 4;
const UNICODE: u8 = 1 << 5;
const UNICODE_SETS: u8 = 1 << 6;
const STICKY: u8 = 1 << 7;
const ANY_UNICODE_MODE: u8 = UNICODE | UNICODE_SETS;
const MODIFIERS: u8 = IGNORE_CASE | MULTILINE | DOT_ALL;

/** `charCodeToRegExpFlag` */
function regexpFlag(ch_: u32): u8 | null {
  if (ch_ > 255) return null;
  switch (ch_) {
    case ch("d"):
      return HAS_INDICES;
    case ch("g"):
      return GLOBAL;
    case ch("i"):
      return IGNORE_CASE;
    case ch("m"):
      return MULTILINE;
    case ch("s"):
      return DOT_ALL;
    case ch("u"):
      return UNICODE;
    case ch("v"):
      return UNICODE_SETS;
    case ch("y"):
      return STICKY;
    default:
      return null;
  }
}

/** `utf8.RuneError` */
const RUNE_ERROR: u32 = 65533;

const BACKSLASH: u32 = 92;

/** The value of a character class member. tsgo uses a string. */
const enum ClassAtomKind {
  /** tsgo's `""`. The member is itself a class, such as `\d`. */
  None,
  /** One character. Half of a surrogate pair counts as one. */
  Char,
  /** More than one character. */
  Text,
}
type ClassAtom =
  | { readonly kind: ClassAtomKind.None }
  | { readonly kind: ClassAtomKind.Char; readonly value: u32 }
  | { readonly kind: ClassAtomKind.Text };

const enum ClassSetExpressionType {
  ClassIntersection,
  ClassSubtraction,
}

/** Which `scanClassSetOperand` call a `scanClassSetExpression` resumes after. */
const enum ClassSetOperandKind {
  /** The first operand. */
  First,
  /** The end of a range that starts at this position. */
  RangeEnd,
  /** Another operand of a union. */
  Union,
  /** An operand of `scanClassSetSubExpression`. */
  SubExpression,
}
type ClassSetOperand =
  | { readonly kind: ClassSetOperandKind.First }
  | { readonly kind: ClassSetOperandKind.RangeEnd; readonly value: usize }
  | { readonly kind: ClassSetOperandKind.Union }
  | { readonly kind: ClassSetOperandKind.SubExpression; readonly value: ClassSetExpressionType };

/** The locals of a `scanClassSetExpression` call and of the `scanClassSetSubExpression` it calls. */
class ClassSetExpression implements Value {
  constructor(
    readonly isCharacterComplement: boolean,
    readonly expressionMayContainStrings: boolean,
    /** `expressionMayContainStrings` of `scanClassSetSubExpression`. */
    readonly subExpressionMayContainStrings: boolean,
    readonly start: usize,
    /** The expression's first character. */
    readonly first: u8,
    readonly operand: ClassAtom,
    readonly continuesAfter: ClassSetOperand,
  ) {}

  withOperand(value: ClassAtom): ClassSetExpression {
    "use inline";
    return new ClassSetExpression(
      this.isCharacterComplement,
      this.expressionMayContainStrings,
      this.subExpressionMayContainStrings,
      this.start,
      this.first,
      /* operand */ value,
      this.continuesAfter,
    );
  }

  withExpressionMayContainStrings(value: boolean): ClassSetExpression {
    "use inline";
    return new ClassSetExpression(
      this.isCharacterComplement,
      /* expressionMayContainStrings */ value,
      this.subExpressionMayContainStrings,
      this.start,
      this.first,
      this.operand,
      this.continuesAfter,
    );
  }

  withSubExpressionMayContainStrings(value: boolean): ClassSetExpression {
    "use inline";
    return new ClassSetExpression(
      this.isCharacterComplement,
      this.expressionMayContainStrings,
      /* subExpressionMayContainStrings */ value,
      this.start,
      this.first,
      this.operand,
      this.continuesAfter,
    );
  }

  withContinuesAfter(value: ClassSetOperand): ClassSetExpression {
    "use inline";
    return new ClassSetExpression(
      this.isCharacterComplement,
      this.expressionMayContainStrings,
      this.subExpressionMayContainStrings,
      this.start,
      this.first,
      this.operand,
      /* continuesAfter */ value,
    );
  }

  withStart(value: usize): ClassSetExpression {
    "use inline";
    return new ClassSetExpression(
      this.isCharacterComplement,
      this.expressionMayContainStrings,
      this.subExpressionMayContainStrings,
      /* start */ value,
      this.first,
      this.operand,
      this.continuesAfter,
    );
  }
}

/** `ReScanSlashToken` in its error-reporting mode. The first `/` is at `tokenStart`. */
function checkRegularExpressionLiteral(
  text: Bytes,
  tokenStart: usize,
  target: ScriptTarget,
  scanErrors: Pinned<Vec<[u32, u32, u32, Pinned<Vec<Pinned<Buf>>>]>>,
): void {
  if (!(tokenStart < text.length && text[tokenStart] === ch("/"))) return;
  // Scan to the end first to read the flags. Here a `` inside a class is ignored and a ``
  // always closes the class, even with `v`.
  const startOfBody = tokenStart + 1;
  let p: usize = startOfBody;
  let inEscape: boolean = false;
  let inCharacterClass: boolean = false;
  let namedCaptureGroups: boolean = false;
  outer: for (;;) {
    // The parser reports an unterminated literal.
    const at = p;
    if (at >= text.length) return;
    const ch_ = text[at];
    matched: {
      switch (ch_) {
        case 10:
        case 13:
          return;
      }
      if (inEscape) {
        inEscape = false;
        break matched;
      }
      switch (ch_) {
        case ch("/"):
          if (!inCharacterClass) break outer;
          break;
        case ch("["):
          inCharacterClass = true;
          break matched;
        case ch("\\"):
          inEscape = true;
          break matched;
        case ch("]"):
          inCharacterClass = false;
          break matched;
        case ch("("):
          if (!inCharacterClass) {
            const at = p + 1;
            if (at < text.length && text[at] === ch("?")) {
              const at2 = p + 2;
              if (at2 < text.length && text[at2] === ch("<")) {
                const at = p + 3;
                if (!(at < text.length && (text[at] === 61 || text[at] === 33))) {
                  namedCaptureGroups = true;
                  break matched;
                }
              }
            }
          }
          break;
      }
    }
    p++;
  }
  const parser = pinned(
    new RegExpParser(
      text,
      /* pos */ startOfBody,
      /* end */ p,
      target,
      /* anyUnicodeMode */ false,
      /* unicodeSetsMode */ false,
      namedCaptureGroups,
      /* mayContainStrings */ false,
      /* numberOfCapturingGroups */ 0,
      /* groupSpecifiers */ new Vec<Cow<Bytes, Pinned<Buf>>>(),
      /* groupNameReferences */ new Vec<[usize, usize, Cow<Bytes, Pinned<Buf>>]>(),
      /* decimalEscapes */ new Vec<[usize, usize, usize]>(),
      /* namedCapturingGroups */ new Vec<usize>(),
      /* pendingLowSurrogate */ 0,
      /* lastError */ null,
      scanErrors,
    ),
  );
  p++;
  let flags: u8 = 0;
  while (p < text.length) {
    const [ch_, size]: [u32, usize] = decodeRune(cut(text, p));
    if (ch_ === RUNE_ERROR || !isIdentifierPart(ch_)) break;
    const flag = regexpFlag(ch_);
    if (flag === null) {
      parser.error(1499, p, size);
    } else if (flag !== null && (flags & flag) !== 0) {
      parser.error(1500, p, size);
    } else if (flag !== null && ((flags | flag) & ANY_UNICODE_MODE) === ANY_UNICODE_MODE) {
      parser.error(1502, p, size);
    } else {
      if (flag === null) unreachable();
      flags |= flag;
      parser.checkFlagAvailability(flag, p, size);
    }
    p += size;
  }
  parser.anyUnicodeMode = (flags & ANY_UNICODE_MODE) !== 0;
  parser.unicodeSetsMode = (flags & UNICODE_SETS) !== 0;
  parser.run();
}

const KEY_BLOB_NON_BINARY_UNICODE_PROPERTIES: Bytes = bytesOf("General_CategorygcScriptscScript_Extensionsscx");
const KEY_LENS_NON_BINARY_UNICODE_PROPERTIES: Bytes = KEY_LENS_NON_BINARY_UNICODE_PROPERTIES_TABLE;

function nonbinaryunicodepropertiesGet(key: Bytes): boolean | null {
  switch (key.length) {
    case 2:
      if (isText(key, "gc")) return true;
      if (isText(key, "sc")) return false;
      return null;
    case 3:
      if (isText(key, "scx")) return false;
      return null;
    case 6:
      if (isText(key, "Script")) return false;
      return null;
    case 16:
      if (isText(key, "General_Category")) return true;
      return null;
    case 17:
      if (isText(key, "Script_Extensions")) return false;
      return null;
    default:
      return null;
  }
}

const SORTED_BUCKETS_BINARY_UNICODE_PROPERTIES: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [10, 5],
  [43, 16],
  [91, 28],
  [166, 43],
  [196, 48],
  [224, 52],
  [248, 55],
  [293, 60],
  [313, 62],
  [357, 66],
  [393, 69],
  [419, 71],
  [475, 75],
  [0x208, 78],
  [0x208, 78],
  [554, 80],
  [608, 83],
  [665, 86],
  [705, 88],
  [726, 89],
  [726, 89],
  [887, 96],
  [887, 96],
  [887, 96],
  [887, 96],
  [887, 96],
  [943, 98],
];

const SORTED_BUCKETS_GENERAL_CATEGORY_VALUES: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [7, 7],
  [69, 38],
  [69, 38],
  [73, 39],
  [93, 43],
  [117, 47],
  [124, 48],
  [124, 48],
  [142, 50],
  [152, 51],
  [185, 54],
  [245, 59],
  [0x102, 60],
  [314, 64],
  [389, 69],
  [469, 74],
  [0x208, 77],
  [0x208, 77],
  [558, 79],
  [558, 79],
  [579, 80],
];

const SORTED_BUCKETS_SCRIPT_VALUES: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [2, 1],
  [17, 6],
  [689, 174],
  [769, 190],
  [913, 214],
  [1095, 240],
  [1303, 266],
  [1402, 277],
  [1512, 0x120],
  [1622, 298],
  [1682, 303],
  [1734, 307],
  [1734, 307],
  [1764, 309],
  [1812, 312],
  [1846, 314],
  [1864, 315],
  [1902, 317],
  [1962, 0x140],
  [2004, 322],
  [0x800, 324],
];

const SORTED_KEYS_BINARY_UNICODE_PROPERTIES: Bytes = bytesOf(
  "CIDIRISDVSAnyCWLCWTCWUDepDiaExtHexIDCIDSLOEAHexCWCFCWCMDashEModIDSBIDSTIdeoMathTermXIDCXIDSASCIIAlphaCWKCFCasedEBaseECompEPresEmojiLowerNCharQMarkSTermUIdeoUpperspaceBidi_CBidi_MGr_ExtJoin_CPat_WSExtPictGr_BasePat_SynRadicalAssignedExtenderID_StartDiacriticHex_DigitLowercaseUppercaseXID_StartAlphabeticDeprecatedID_ContinueIdeographicSoft_DottedWhite_SpaceBidi_ControlJoin_ControlXID_ContinueBidi_MirroredGrapheme_BaseCase_IgnorableEmoji_ModifierPattern_SyntaxQuotation_MarkASCII_Hex_DigitEmoji_ComponentGrapheme_ExtendSentence_TerminalUnified_IdeographEmoji_PresentationRegional_IndicatorVariation_SelectorEmoji_Modifier_BaseIDS_Binary_OperatorPattern_White_SpaceIDS_Trinary_OperatorTerminal_PunctuationExtended_PictographicChanges_When_CasefoldedChanges_When_CasemappedChanges_When_LowercasedChanges_When_TitlecasedChanges_When_UppercasedLogical_Order_ExceptionNoncharacter_Code_PointChanges_When_NFKC_CasefoldedDefault_Ignorable_Code_Point",
);

const SORTED_KEYS_GENERAL_CATEGORY_VALUES: Bytes = bytesOf(
  "CLMNPSZCcCfCnCoCsLCLlLmLoLtLuMcMeMnNdNlNoPcPdPePfPiPoPsScSkSmSoZlZpZsMarkOthercntrldigitpunctFormatLetterNumberSymbolControlSeparatorSurrogateUnassignedMath_SymbolPrivate_UsePunctuationCased_LetterOther_LetterOther_NumberOther_SymbolSpacing_MarkLetter_NumberCombining_MarkDecimal_NumberEnclosing_MarkLine_SeparatorCurrency_SymbolModifier_LetterModifier_SymbolNonspacing_MarkSpace_SeparatorDash_PunctuationLowercase_LetterOpen_PunctuationTitlecase_LetterUppercase_LetterClose_PunctuationFinal_PunctuationOther_PunctuationInitial_PunctuationParagraph_SeparatorConnector_Punctuation",
);

const SORTED_KEYS_SCRIPT_VALUES: Bytes = bytesOf(
  "YiHanLaoMroNkoVaiAdlmAghbAhomArabArmiArmnAvstBaliBamuBassBatkBengBhksBopoBrahBraiBugiBuhdCakmCansCariChamCherChrsCoptCpmnCprtCyrlDevaDiakDogrDsrtDuplEgypElbaElymEthiGeorGlagGongGonmGothGranGrekGujrGuruHangHaniHanoHatrHebrHiraHluwHmngHmnpHrktHungItalJavaKaliKanaKawiKharKhmrKhojKitsKndaKthiLanaLaooLatnLepcLimbLinaLinbLisuLyciLydiMahjMakaMandManiMarcMedfMendMercMeroMiaoMlymModiMongMrooMteiMultMymrNagmNandNarbNbatNewaNkooNshuOgamOlckOrkhOryaOsgeOsmaOugrPalmPaucPermPhagPhliPhlpPhnxPlrdPrtiQaacQaaiRjngRohgRunrSamrSarbSaurSgnwShawShrdSiddSindSinhSogdSogoSoraSoyoSundSyloSyrcTagbTakrTaleTaluTamlTangTavtTeluTfngTglgThaaThaiTibtTirhTnsaTotoUgarVaiiVithWaraWchoXpeoXsuxYeziYiiiZanbZinhZyyyZzzzAdlamBamumBatakBuhidDograGreekKhmerLatinLimbuNushuOghamOriyaOsageRunicTakriTamilArabicBrahmiCarianChakmaCommonCopticGothicHangulHatranHebrewKaithiKhojkiLepchaLycianLydianRejangSyriacTai_LeTangsaTangutTeluguThaanaWanchoYezidiAvestanBengaliBrailleCypriotDeseretElbasanElymaicGranthaHanunooKannadaMakasarMandaicMarchenMultaniMyanmarOsmanyaSharadaShavianSiddhamSinhalaSogdianSoyomboTagalogTibetanTirhutaUnknownArmenianBalineseBopomofoBugineseCherokeeCyrillicDuployanEthiopicGeorgianGujaratiGurmukhiHiraganaJavaneseKatakanaKayah_LiLinear_ALinear_BMahajaniOl_ChikiPhags_PaTagbanwaTai_ThamTai_VietTifinaghUgariticVithkuqiBassa_VahBhaiksukiCuneiformInheritedKhudawadiMalayalamMongolianNabataeanPalmyreneSamaritanSundaneseChorasmianDevanagariGlagoliticKharoshthiManichaeanOld_ItalicOld_PermicOld_TurkicOld_UyghurPhoenicianSaurashtraDives_AkuruMedefaidrinNag_MundariNandinagariNew_Tai_LueOld_PersianOld_SogdianPau_Cin_HauSignWritingWarang_CitiCypro_MinoanMeetei_MayekPahawh_HmongSora_SompengSyloti_NagriGunjala_GondiMasaram_GondiMende_KikakuiOld_HungarianHanifi_RohingyaPsalter_PahlaviImperial_AramaicMeroitic_CursiveZanabazar_SquareOld_North_ArabianOld_South_ArabianCaucasian_AlbanianCanadian_AboriginalKhitan_Small_ScriptEgyptian_HieroglyphsKatakana_Or_HiraganaMeroitic_HieroglyphsAnatolian_HieroglyphsInscriptional_PahlaviInscriptional_ParthianNyiakeng_Puachue_Hmong",
);

const SORTED_ORDER_BINARY_UNICODE_PROPERTIES: Lasting<u16[]> = [
  12, 28, 79, 83, 91, 5, 19, 23, 25, 30, 32, 45, 51, 57, 59, 65, 2, 15, 17, 26, 37, 53, 55, 61, 68, 85, 95, 97, 0, 4, 21, 13, 39, 35, 41,
  33, 67, 70, 76, 81, 87, 89, 93, 8, 10, 49, 63, 74, 43, 47, 72, 77, 6, 44, 58, 31, 50, 66, 88, 96, 3, 29, 56, 60, 82, 92, 7, 62, 94, 9, 46,
  11, 36, 71, 75, 1, 34, 48, 80, 86, 40, 78, 90, 38, 52, 73, 54, 84, 42, 14, 16, 18, 22, 24, 64, 69, 20, 27,
];

const SORTED_ORDER_GENERAL_CATEGORY_VALUES: Lasting<u16[]> = [
  0, 13, 27, 36, 45, 62, 72, 2, 5, 7, 9, 11, 15, 17, 19, 21, 23, 25, 30, 32, 34, 38, 41, 43, 48, 50, 52, 54, 56, 58, 60, 64, 66, 68, 70, 74,
  76, 78, 28, 1, 4, 40, 47, 6, 14, 37, 63, 3, 73, 12, 8, 69, 10, 46, 16, 22, 44, 71, 31, 42, 29, 39, 33, 75, 65, 20, 67, 35, 79, 51, 18, 61,
  24, 26, 53, 55, 59, 57, 77, 49,
];

const SORTED_ORDER_SCRIPT_VALUES: Lasting<u16[]> = [
  314, 94, 137, 177, 194, 300, 0, 2, 4, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 42, 44, 46, 49, 51, 53, 55,
  57, 59, 61, 63, 65, 67, 69, 71, 73, 75, 77, 79, 81, 83, 85, 87, 89, 91, 93, 95, 97, 99, 101, 103, 105, 107, 109, 111, 113, 115, 117, 119,
  121, 122, 124, 126, 128, 130, 132, 134, 136, 138, 140, 142, 144, 146, 148, 149, 151, 153, 155, 157, 159, 161, 163, 165, 167, 169, 226,
  171, 173, 174, 176, 178, 180, 182, 184, 186, 188, 190, 192, 193, 195, 197, 199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 219, 221,
  223, 225, 227, 48, 319, 229, 231, 233, 235, 237, 239, 241, 243, 245, 247, 249, 251, 253, 255, 0x101, 259, 261, 263, 265, 267, 269, 271,
  273, 275, 277, 279, 281, 283, 285, 287, 289, 290, 292, 294, 296, 297, 299, 301, 303, 305, 307, 309, 311, 313, 315, 317, 0x140, 322, 1, 16,
  20, 34, 60, 86, 125, 139, 143, 196, 198, 204, 206, 234, 270, 276, 6, 28, 40, 36, 321, 47, 82, 92, 98, 100, 133, 127, 141, 150, 152, 230,
  266, 0x110, 295, 278, 282, 0x120, 306, 312, 12, 22, 30, 52, 62, 68, 70, 84, 96, 131, 156, 158, 162, 181, 183, 208, 246, 244, 248, 252,
  254, 0x104, 286, 291, 293, 323, 10, 14, 26, 32, 43, 54, 64, 72, 74, 88, 90, 102, 116, 120, 118, 145, 147, 154, 200, 218, 268, 135, 280,
  284, 298, 302, 18, 24, 310, 318, 250, 172, 175, 191, 212, 236, 262, 45, 56, 76, 123, 160, 114, 216, 202, 210, 224, 240, 58, 164, 185, 187,
  274, 308, 0x100, 214, 242, 304, 50, 179, 106, 0x102, 0x108, 78, 80, 166, 112, 232, 222, 8, 168, 316, 189, 238, 3, 38, 129, 66, 110, 170,
  104, 220, 228, 108,
];

const KEY_BLOB_BINARY_UNICODE_PROPERTIES: Bytes = bytesOf(
  "ASCIIASCII_Hex_DigitAHexAlphabeticAlphaAnyAssignedBidi_ControlBidi_CBidi_MirroredBidi_MCase_IgnorableCICasedChanges_When_CasefoldedCWCFChanges_When_CasemappedCWCMChanges_When_LowercasedCWLChanges_When_NFKC_CasefoldedCWKCFChanges_When_TitlecasedCWTChanges_When_UppercasedCWUDashDefault_Ignorable_Code_PointDIDeprecatedDepDiacriticDiaEmojiEmoji_ComponentECompEmoji_ModifierEModEmoji_Modifier_BaseEBaseEmoji_PresentationEPresExtended_PictographicExtPictExtenderExtGrapheme_BaseGr_BaseGrapheme_ExtendGr_ExtHex_DigitHexIDS_Binary_OperatorIDSBIDS_Trinary_OperatorIDSTID_ContinueIDCID_StartIDSIdeographicIdeoJoin_ControlJoin_CLogical_Order_ExceptionLOELowercaseLowerMathNoncharacter_Code_PointNCharPattern_SyntaxPat_SynPattern_White_SpacePat_WSQuotation_MarkQMarkRadicalRegional_IndicatorRISentence_TerminalSTermSoft_DottedSDTerminal_PunctuationTermUnified_IdeographUIdeoUppercaseUpperVariation_SelectorVSWhite_SpacespaceXID_ContinueXIDCXID_StartXIDS",
);

const KEY_BLOB_BINARY_UNICODE_PROPERTIES_OF_STRINGS: Bytes = bytesOf(
  "Basic_EmojiEmoji_Keycap_SequenceRGI_Emoji_Modifier_SequenceRGI_Emoji_Flag_SequenceRGI_Emoji_Tag_SequenceRGI_Emoji_ZWJ_SequenceRGI_Emoji",
);

const KEY_BLOB_GENERAL_CATEGORY_VALUES: Bytes = bytesOf(
  "COtherCcControlcntrlCfFormatCnUnassignedCoPrivate_UseCsSurrogateLLetterLCCased_LetterLlLowercase_LetterLmModifier_LetterLoOther_LetterLtTitlecase_LetterLuUppercase_LetterMMarkCombining_MarkMcSpacing_MarkMeEnclosing_MarkMnNonspacing_MarkNNumberNdDecimal_NumberdigitNlLetter_NumberNoOther_NumberPPunctuationpunctPcConnector_PunctuationPdDash_PunctuationPeClose_PunctuationPfFinal_PunctuationPiInitial_PunctuationPoOther_PunctuationPsOpen_PunctuationSSymbolScCurrency_SymbolSkModifier_SymbolSmMath_SymbolSoOther_SymbolZSeparatorZlLine_SeparatorZpParagraph_SeparatorZsSpace_Separator",
);

const KEY_BLOB_SCRIPT_VALUES: Bytes = bytesOf(
  "AdlmAdlamAghbCaucasian_AlbanianAhomArabArabicArmiImperial_AramaicArmnArmenianAvstAvestanBaliBalineseBamuBamumBassBassa_VahBatkBatakBengBengaliBhksBhaiksukiBopoBopomofoBrahBrahmiBraiBrailleBugiBugineseBuhdBuhidCakmChakmaCansCanadian_AboriginalCariCarianChamCherCherokeeChrsChorasmianCoptCopticQaacCpmnCypro_MinoanCprtCypriotCyrlCyrillicDevaDevanagariDiakDives_AkuruDogrDograDsrtDeseretDuplDuployanEgypEgyptian_HieroglyphsElbaElbasanElymElymaicEthiEthiopicGeorGeorgianGlagGlagoliticGongGunjala_GondiGonmMasaram_GondiGothGothicGranGranthaGrekGreekGujrGujaratiGuruGurmukhiHangHangulHaniHanHanoHanunooHatrHatranHebrHebrewHiraHiraganaHluwAnatolian_HieroglyphsHmngPahawh_HmongHmnpNyiakeng_Puachue_HmongHrktKatakana_Or_HiraganaHungOld_HungarianItalOld_ItalicJavaJavaneseKaliKayah_LiKanaKatakanaKawiKharKharoshthiKhmrKhmerKhojKhojkiKitsKhitan_Small_ScriptKndaKannadaKthiKaithiLanaTai_ThamLaooLaoLatnLatinLepcLepchaLimbLimbuLinaLinear_ALinbLinear_BLisuLyciLycianLydiLydianMahjMahajaniMakaMakasarMandMandaicManiManichaeanMarcMarchenMedfMedefaidrinMendMende_KikakuiMercMeroitic_CursiveMeroMeroitic_HieroglyphsMlymMalayalamModiMongMongolianMrooMroMteiMeetei_MayekMultMultaniMymrMyanmarNagmNag_MundariNandNandinagariNarbOld_North_ArabianNbatNabataeanNewaNkooNkoNshuNushuOgamOghamOlckOl_ChikiOrkhOld_TurkicOryaOriyaOsgeOsageOsmaOsmanyaOugrOld_UyghurPalmPalmyrenePaucPau_Cin_HauPermOld_PermicPhagPhags_PaPhliInscriptional_PahlaviPhlpPsalter_PahlaviPhnxPhoenicianPlrdMiaoPrtiInscriptional_ParthianRjngRejangRohgHanifi_RohingyaRunrRunicSamrSamaritanSarbOld_South_ArabianSaurSaurashtraSgnwSignWritingShawShavianShrdSharadaSiddSiddhamSindKhudawadiSinhSinhalaSogdSogdianSogoOld_SogdianSoraSora_SompengSoyoSoyomboSundSundaneseSyloSyloti_NagriSyrcSyriacTagbTagbanwaTakrTakriTaleTai_LeTaluNew_Tai_LueTamlTamilTangTangutTavtTai_VietTeluTeluguTfngTifinaghTglgTagalogThaaThaanaThaiTibtTibetanTirhTirhutaTnsaTangsaTotoUgarUgariticVaiiVaiVithVithkuqiWaraWarang_CitiWchoWanchoXpeoOld_PersianXsuxCuneiformYeziYezidiYiiiYiZanbZanabazar_SquareZinhInheritedQaaiZyyyCommonZzzzUnknown",
);

const KEY_LENS_BINARY_UNICODE_PROPERTIES: Bytes = KEY_LENS_BINARY_UNICODE_PROPERTIES_TABLE;
const KEY_LENS_BINARY_UNICODE_PROPERTIES_OF_STRINGS: Bytes = KEY_LENS_BINARY_UNICODE_PROPERTIES_OF_STRINGS_TABLE;
const KEY_LENS_GENERAL_CATEGORY_VALUES: Bytes = KEY_LENS_GENERAL_CATEGORY_VALUES_TABLE;
const KEY_LENS_SCRIPT_VALUES: Bytes = KEY_LENS_SCRIPT_VALUES_TABLE;

function binaryunicodepropertiesContains(key: Bytes): boolean {
  "use inline";
  return (
    sortedKeyIndex(
      key,
      SORTED_KEYS_BINARY_UNICODE_PROPERTIES,
      SORTED_BUCKETS_BINARY_UNICODE_PROPERTIES,
      SORTED_ORDER_BINARY_UNICODE_PROPERTIES,
    ) !== 0xffffffff
  );
}

function binaryunicodepropertiesofstringsContains(key: Bytes): boolean {
  switch (key.length) {
    case 9:
      if (isText(key, "RGI_Emoji")) return true;
      return false;
    case 11:
      if (isText(key, "Basic_Emoji")) return true;
      return false;
    case 21:
      if (isText(key, "Emoji_Keycap_Sequence")) return true;
      return false;
    case 22:
      if (isText(key, "RGI_Emoji_Tag_Sequence")) return true;
      if (isText(key, "RGI_Emoji_ZWJ_Sequence")) return true;
      return false;
    case 23:
      if (isText(key, "RGI_Emoji_Flag_Sequence")) return true;
      return false;
    case 27:
      if (isText(key, "RGI_Emoji_Modifier_Sequence")) return true;
      return false;
    default:
      return false;
  }
}

function generalcategoryvaluesContains(key: Bytes): boolean {
  "use inline";
  return (
    sortedKeyIndex(
      key,
      SORTED_KEYS_GENERAL_CATEGORY_VALUES,
      SORTED_BUCKETS_GENERAL_CATEGORY_VALUES,
      SORTED_ORDER_GENERAL_CATEGORY_VALUES,
    ) !== 0xffffffff
  );
}

function scriptvaluesContains(key: Bytes): boolean {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_SCRIPT_VALUES, SORTED_BUCKETS_SCRIPT_VALUES, SORTED_ORDER_SCRIPT_VALUES) !== 0xffffffff;
}

/** `regExpParser`, plus the parts of its underlying `Scanner` that it uses. */
class RegExpParser implements Value {
  constructor(
    readonly text: Bytes,
    public pos: usize,
    /** Position of the `/` that ends the body. */
    readonly end: usize,
    readonly target: ScriptTarget,
    public anyUnicodeMode: boolean,
    public unicodeSetsMode: boolean,
    /** True if the pattern contains a `(?<name>`. */
    readonly namedCaptureGroups: boolean,
    /** See `scanClassSetExpression`. */
    public mayContainStrings: boolean,
    /** Counts both named and unnamed groups. */
    public numberOfCapturingGroups: usize,
    /** The names of all named capturing groups. */
    readonly groupSpecifiers: Inline<Pinned<Vec<Cow<Bytes, Pinned<Buf>>>>>,
    /** For each `\k<name>`: the name's span and the name. */
    readonly groupNameReferences: Inline<Pinned<Vec<[usize, usize, Cow<Bytes, Pinned<Buf>>]>>>,
    /** For each `\1`: the number's span and the number. */
    readonly decimalEscapes: Inline<Pinned<Vec<[usize, usize, usize]>>>,
    /**
     * Indexes into `groupSpecifiers` of the groups in the alternatives being parsed. tsgo has a
     * stack of sets, one per alternative.
     */
    readonly namedCapturingGroups: Inline<Pinned<Vec<usize>>>,
    /**
     * Without `u` or `v`, a character above U+FFFF counts as two. This is the second half, set
     * when the first half was returned without advancing.
     */
    public pendingLowSurrogate: u32,
    /** Position of the most recently reported error. */
    public lastError: usize | null,
    readonly scanErrors: Pinned<Vec<[u32, u32, u32, Pinned<Vec<Pinned<Buf>>>]>>,
  ) {}

  /**
   * Reports an error, with the filter that `checkGrammarRegularExpressionLiteral` applies to the
   * scanner's errors: an error at the same position as the previous one is dropped.
   */
  error(this: Pinned<RegExpParser>, code: u32, start: usize, length: usize): void {
    this.errorWith(code, start, length, () => {
      return new Vec<Pinned<Buf>>();
    });
  }

  /** Same as `error`, for a message with arguments. */
  errorWith(this: Pinned<RegExpParser>, code: u32, start: usize, length: usize, args: () => Pinned<Vec<Pinned<Buf>>>): void {
    "use inline";
    if (this.lastError !== start) {
      this.lastError = start;
      const end = length === 0 ? NO_LENGTH : (start + length) >>> 0;
      this.scanErrors.push([start >>> 0, end, code, args()]);
    }
  }

  /** Reports 1508 for the character `ch` at `start`. */
  errorUnexpected(this: Pinned<RegExpParser>, start: usize, ch_: u8): void {
    this.errorWith(1508, start, 1, () => vecOf([Buf.of(oneByte(ch_))]));
  }

  /** `char`. Returns `null` where tsgo returns -1, at the end of the body. */
  peek(this: Pinned<RegExpParser>): u8 | null {
    return this.peekAt(0);
  }

  /** `charAt` */
  peekAt(this: Pinned<RegExpParser>, offset: usize): u8 | null {
    "use inline";
    if (this.pos + offset < this.end) return this.text[this.pos + offset];
    return null;
  }

  /** `checkRegularExpressionFlagAvailability` */
  checkFlagAvailability(this: Pinned<RegExpParser>, flag: u8, pos: usize, size: usize): void {
    let availableFrom: ScriptTarget;
    let name: string;
    switch (flag) {
      case HAS_INDICES:
        availableFrom = ScriptTarget.ES2022;
        name = "es2022";
        break;
      case DOT_ALL:
        availableFrom = ScriptTarget.ES2018;
        name = "es2018";
        break;
      case UNICODE_SETS:
        availableFrom = ScriptTarget.ES2024;
        name = "es2024";
        break;
      default:
        return;
    }
    const name2 = name;
    if (scriptTargetCmp(this.target, availableFrom) < 0) this.errorWith(1501, pos, size, () => vecOf([Buf.ofText(name2)]));
  }

  /** `run` */
  run(this: Pinned<RegExpParser>): void {
    this.scanDisjunction();
    const groupSpecifiers = pinned(this.groupSpecifiers.taken());
    const all = this.groupNameReferences.taken().all();
    for (const [pos, end, name] of all) {
      if (!groupSpecifiers.all().some(other => isSame(cowDeref_U8s(other), cowDeref_U8s(name)))) {
        this.errorWith(1532, pos, end - pos, () => vecOf([Buf.of(cowDeref_U8s(name))]));
        const cows = groupSpecifiers.all();
        const text = cowDeref_U8s(name);
        const start = pos >>> 0;
        const end2 = (pos + (end - pos)) >>> 0;
        if (this.scanErrors.length > 0) {
          const last = this.scanErrors.room[this.scanErrors.length - 1];
          if (last[0] === start && last[1] === end2) {
            const nameRunes = pinned(runesOf(text));
            let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
            let best: Bytes | null = null;
            for (const cow of cows) {
              const candidate = cowDeref_U8s(cow);
              const distance = distanceOfCandidate([text, nameRunes.all()], candidate, bestDistance);
              if (distance === null) continue;
              if (distance < bestDistance) {
                bestDistance = distance;
                best = candidate;
              } else {
                if (best === null || orderOfBytes(candidate, best) < 0) best = candidate;
              }
            }
            if (best !== null) {
              const suggestion = pinned(Buf.of(best));
              this.scanErrors.push([start, end2, 1369, vecOf([suggestion])]);
            }
          }
        }
      }
    }
    // With Annex B, a number greater than the number of groups is an octal escape or literal
    // digits. It's most likely a mistake anyway.
    for (const item of this.decimalEscapes.taken().all()) {
      const [pos, end] = item;
      if (item[2] > this.numberOfCapturingGroups) {
        const groups = this.numberOfCapturingGroups;
        this.errorWith(this.numberOfCapturingGroups > 0 ? 1533 : 1534, pos, end - pos, (): Pinned<Vec<Pinned<Buf>>> =>
          vecOf([numberText(groups)]),
        );
      }
    }
  }

  /**
   * `scanDisjunction`: `Alternative ('|' Alternative)*`. A group's disjunction is scanned by the
   * same loop. tsgo recurses instead, on a stack that grows.
   */
  scanDisjunction(this: Pinned<RegExpParser>): void {
    // For each open group, the state of the alternative that contains it:
    // `isPreviousTermQuantifiable` after the group, and the length of `namedCapturingGroups`
    // at the start of the alternative.
    const openGroups = pinned(new Vec<[boolean, usize]>());
    let isPreviousTermQuantifiable: boolean = false;
    let outer: usize = this.namedCapturingGroups.length;
    for (;;) {
      const isInGroup = openGroups.length !== 0;
      const opened = this.scanAlternative(isInGroup, isPreviousTermQuantifiable);
      isPreviousTermQuantifiable = false;
      if (opened !== null) {
        openGroups.push([opened, outer]);
        outer = this.namedCapturingGroups.length;
        continue;
      }
      this.namedCapturingGroups.truncate(outer);
      if (this.peek() === ch("|")) {
        this.pos++;
        continue;
      }
      if (openGroups.length === 0) return;
      const enclosing = openGroups.pop();
      this.scanExpectedChar(ch(")"));
      const [lhs, enclosingLhs] = enclosing;
      isPreviousTermQuantifiable = lhs;
      outer = enclosingLhs;
    }
  }

  /**
   * `scanAlternative`: `Term*`, where a term is an assertion, or an atom with an optional quantifier.
   * Returns `Some` if a group's disjunction is next. The value is `isPreviousTermQuantifiable` after the
   * group, to pass back in when the alternative resumes. Returns `null` at the end of the alternative.
   */
  scanAlternative(this: Pinned<RegExpParser>, isInGroup: boolean, isPreviousTermQuantifiable: boolean): boolean | null {
    for (let ch_: u8 | null = this.peek(); ch_ !== null; ch_ = this.peek()) {
      const start = this.pos;
      switch (ch_) {
        case ch("^"):
        case ch("$"):
          this.pos++;
          isPreviousTermQuantifiable = false;
          continue;
        case ch("\\"): {
          this.pos++;
          const peek = this.peek();
          if (peek !== null && (peek === 98 || peek === 66)) {
            this.pos++;
            isPreviousTermQuantifiable = false;
          } else {
            this.scanAtomEscape();
            isPreviousTermQuantifiable = true;
          }
          continue;
        }
        case ch("("):
          this.pos++;
          if (this.peek() === ch("?")) {
            this.pos++;
            const peek = this.peek();
            if (peek !== null && (peek === ch("=") || peek === ch("!"))) {
              this.pos++;
              // In Annex B, `(?=Disjunction)` and `(?!Disjunction)` are quantifiable.
              isPreviousTermQuantifiable = !this.anyUnicodeMode;
            } else if (peek !== null && peek === ch("<")) {
              const groupNameStart = this.pos;
              this.pos++;
              const peek2 = this.peek();
              if (peek2 !== null && (peek2 === 61 || peek2 === 33)) {
                this.pos++;
                isPreviousTermQuantifiable = false;
              } else {
                this.scanGroupName(false);
                this.scanExpectedChar(ch(">"));
                if (scriptTargetCmp(this.target, ScriptTarget.ES2018) < 0) this.error(1503, groupNameStart, this.pos - groupNameStart);
                this.numberOfCapturingGroups++;
                isPreviousTermQuantifiable = true;
              }
            } else {
              const flagsStart = this.pos;
              const setFlags = this.scanPatternModifiers(0);
              if (this.peek() === ch("-")) {
                this.pos++;
                this.scanPatternModifiers(setFlags);
                if (this.pos === flagsStart + 1) this.error(1504, flagsStart, this.pos - flagsStart);
              }
              this.scanExpectedChar(ch(":"));
              isPreviousTermQuantifiable = true;
            }
          } else {
            this.numberOfCapturingGroups++;
            isPreviousTermQuantifiable = true;
          }
          return isPreviousTermQuantifiable;
        case ch("{"):
        case ch("*"):
        case ch("+"):
        case ch("?"):
          if (ch_ === ch("{") && !this.scanBracedQuantifier()) {
            isPreviousTermQuantifiable = true;
            continue;
          }
          this.pos++;
          if (this.peek() === ch("?")) this.pos++;
          if (!isPreviousTermQuantifiable) this.error(1507, start, this.pos - start);
          isPreviousTermQuantifiable = false;
          continue;
        case ch("."):
          // Non-greedy
          this.pos++;
          isPreviousTermQuantifiable = true;
          continue;
        case ch("["):
          this.pos++;
          if (this.unicodeSetsMode) {
            this.scanClassSetExpression();
          } else {
            this.scanClassRanges();
            this.pendingLowSurrogate = 0;
          }
          this.scanExpectedChar(ch("]"));
          isPreviousTermQuantifiable = true;
          continue;
        case ch(")"):
          if (isInGroup) return null;
          break;
        case ch("]"):
        case ch("}"):
          break;
        case ch("/"):
        case ch("|"):
          return null;
        default:
          this.scanSourceCharacter();
          isPreviousTermQuantifiable = true;
          continue;
      }
      if (this.anyUnicodeMode || ch_ === ch(")")) this.errorUnexpected(this.pos, ch_);
      this.pos++;
      isPreviousTermQuantifiable = true;
    }
    return null;
  }

  /**
   * The `{` case of `scanAlternative`. Returns true if the `{` opens a quantifier, with the closing
   * token next. Returns false if it's an ordinary character, as are the characters consumed after it.
   */
  scanBracedQuantifier(this: Pinned<RegExpParser>): boolean {
    const start = this.pos;
    this.pos++;
    const digitsStart = this.pos;
    const min = this.scanDigits();
    if (!this.anyUnicodeMode && min.length === 0) return false;
    if (this.peek() === ch(",")) {
      this.pos++;
      const max = this.scanDigits();
      if (min.length === 0) {
        if (max.length !== 0 || this.peek() === ch("}")) {
          this.error(1505, digitsStart, 0);
        } else {
          this.errorUnexpected(start, ch("{"));
          return false;
        }
      } else if (max.length !== 0 && compareDecimalStrings(min, max) > 0 && (this.anyUnicodeMode || this.peek() === ch("}"))) {
        this.error(1506, digitsStart, this.pos - digitsStart);
      }
    } else if (min.length === 0) {
      if (this.anyUnicodeMode) this.errorUnexpected(start, ch("{"));
      return false;
    }
    if (this.peek() !== ch("}")) {
      if (!this.anyUnicodeMode) return false;
      this.errorWith(1005, this.pos, 0, () => vecOf([Buf.ofText("}")]));
      this.pos--;
    }
    return true;
  }

  /** `scanPatternModifiers`: the flags in `(?ims-ims:` */
  scanPatternModifiers(this: Pinned<RegExpParser>, currFlags: u8): u8 {
    while (this.pos < this.end) {
      const [ch_, size]: [u32, usize] = decodeRune(cut(this.text, this.pos));
      if (ch_ === RUNE_ERROR || !isIdentifierPart(ch_)) break;
      const flag = regexpFlag(ch_);
      if (flag === null) {
        this.error(1499, this.pos, size);
      } else if (flag !== null && (currFlags & flag) !== 0) {
        this.error(1500, this.pos, size);
      } else if (flag !== null && (flag & MODIFIERS) === 0) {
        this.error(1509, this.pos, size);
      } else {
        if (flag === null) unreachable();
        currFlags |= flag;
        this.checkFlagAvailability(flag, this.pos, size);
      }
      this.pos += size;
    }
    return currFlags;
  }

  /** `scanAtomEscape`: after the backslash, a number, a class, a character, or `k<name>`. */
  scanAtomEscape(this: Pinned<RegExpParser>): void {
    const peek = this.peek();
    if (peek !== null && peek === ch("k")) {
      this.pos++;
      if (this.peek() === ch("<")) {
        this.pos++;
        this.scanGroupName(true);
        this.scanExpectedChar(ch(">"));
        return;
      }
      if (this.anyUnicodeMode || this.namedCaptureGroups) {
        this.error(1510, this.pos - 2, 2);
        return;
      }
      return;
    }
    if (peek !== null && peek === ch("q") && this.unicodeSetsMode) {
      this.pos++;
      this.error(1511, this.pos - 2, 2);
      return;
    }
    if (!this.scanCharacterClassEscape() && !this.scanDecimalEscape()) this.scanCharacterEscape(true);
  }

  /** `scanDecimalEscape`: `[1-9] [0-9]*` */
  scanDecimalEscape(this: Pinned<RegExpParser>): boolean {
    const peek = this.peek();
    if (!(peek !== null && peek >= 49 && peek <= 57)) return false;
    const start = this.pos;
    const digits = this.scanDigits();
    let sum: usize = 0;
    for (const digit of digits) sum = saturatingAddUsize(saturatingMulUsize(sum, 10), (digit - ch("0")) & 255);
    this.decimalEscapes.push([start, this.pos, sum]);
    return true;
  }

  /**
   * `scanCharacterEscape`: after the backslash, `c` and a letter, a syntax character, or an
   * escape that `scanEscapeSequence` handles.
   */
  scanCharacterEscape(this: Pinned<RegExpParser>, atomEscape: boolean): ClassAtom {
    const ch_ = this.peek();
    if (ch_ === null) {
      this.error(1513, this.pos - 1, 1);
      return { kind: ClassAtomKind.Char, value: BACKSLASH };
    }
    switch (ch_) {
      case ch("c"): {
        this.pos++;
        const ch2 = this.peek();
        if (ch2 !== null && isAsciiLetter(ch2)) {
          this.pos++;
          return { kind: ClassAtomKind.Char, value: ch2 & 31 };
        }
        if (this.anyUnicodeMode) {
          this.error(1512, this.pos - 2, 2);
        } else if (atomEscape) {
          this.pos--;
          return { kind: ClassAtomKind.Char, value: BACKSLASH };
        }
        return { kind: ClassAtomKind.Char, value: ch2 ?? RUNE_ERROR };
      }
      case ch("^"):
      case ch("$"):
      case ch("/"):
      case ch("\\"):
      case ch("."):
      case ch("*"):
      case ch("+"):
      case ch("?"):
      case ch("("):
      case ch(")"):
      case ch("["):
      case ch("]"):
      case ch("{"):
      case ch("}"):
      case ch("|"):
        this.pos++;
        return { kind: ClassAtomKind.Char, value: ch_ };
      default:
        // Back up to the backslash.
        this.pos--;
        return this.scanEscapeSequence(atomEscape);
    }
  }

  /**
   * `scanEscapeSequence`, at the backslash, with the flags that `scanCharacterEscape` passes it:
   * `RegularExpression`, `AnnexB`, `AnyUnicodeMode` in that mode, and `AtomEscape` outside a class.
   */
  scanEscapeSequence(this: Pinned<RegExpParser>, atomEscape: boolean): ClassAtom {
    const start = this.pos;
    this.pos++;
    const ch_ = this.peek();
    if (ch_ === null) {
      this.error(1126, this.pos, 0);
      return { kind: ClassAtomKind.None };
    }
    this.pos++;
    switch (ch_) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"): {
        // `\08` is `\0` then `8`, but a zero before any digit still counts as an octal escape.
        if (ch_ === ch("0")) {
          const peek = this.peek();
          if (!(peek !== null && isAsciiDigit(peek))) return { kind: ClassAtomKind.Char, value: 0 };
        }
        // `\1`, `\17`, `\177`; `\4`, `\47`, but not `\477`.
        if (ch_ <= ch("3")) {
          const ch2 = this.peek();
          if (ch2 !== null && ch2 >= 48 && ch2 <= 55) this.pos++;
        }
        const ch2 = this.peek();
        if (ch2 !== null && ch2 >= 48 && ch2 <= 55) this.pos++;
        const all = this.text;
        const from = start + 1;
        const to = this.pos;
        let sum: u32 = 0;
        for (let i = from; i < to; i++) sum = ((Math.imul(sum, 8) >>> 0) + ((all[i] - ch("0")) & 255)) >>> 0;
        this.errorWith(!atomEscape && ch_ !== ch("0") ? 0x600 : 1487, start, this.pos - start, (): Pinned<Vec<Pinned<Buf>>> =>
          vecOf([
            Buf.of(fourBytes(ch("\\"), ch("x"), "0123456789abcdef".charCodeAt((sum >>> 4) & 15), "0123456789abcdef".charCodeAt(sum & 15))),
          ]),
        );
        return { kind: ClassAtomKind.Char, value: sum };
      }
      case ch("8"):
      case ch("9"): {
        const { text, pos: end } = this;
        this.errorWith(atomEscape ? 1488 : 1537, start, end - start, (): Pinned<Vec<Pinned<Buf>>> =>
          vecOf([Buf.of(cut(text, start, end))]),
        );
        return { kind: ClassAtomKind.Char, value: ch_ };
      }
      case ch("b"):
        return { kind: ClassAtomKind.Char, value: 8 };
      case ch("t"):
        return { kind: ClassAtomKind.Char, value: 9 };
      case ch("n"):
        return { kind: ClassAtomKind.Char, value: 10 };
      case ch("v"):
        return { kind: ClassAtomKind.Char, value: 11 };
      case ch("f"):
        return { kind: ClassAtomKind.Char, value: 12 };
      case ch("r"):
        return { kind: ClassAtomKind.Char, value: 13 };
      case ch("'"):
      case ch('"'):
        return { kind: ClassAtomKind.Char, value: ch_ };
      case ch("u"): {
        const extended = this.peek() === ch("{");
        this.pos -= 2;
        const codePoint = this.scanUnicodeEscape(true);
        if (extended) {
          if (!this.anyUnicodeMode) this.error(1538, start, this.pos - start);
          return codePoint !== null ? { kind: ClassAtomKind.Char, value: codePoint } : { kind: ClassAtomKind.Text };
        }
        if (codePoint === null) return { kind: ClassAtomKind.Text };
        // With `u` or `v`, two four-digit escapes that form a surrogate pair are one
        // character. Braced escapes never pair up, and nothing pairs up without those flags.
        if (
          codePoint >= 55296 &&
          codePoint <= 56319 &&
          this.anyUnicodeMode &&
          this.peek() === ch("\\") &&
          this.peekAt(1) === ch("u") &&
          this.peekAt(2) !== ch("{")
        ) {
          const savedPos = this.pos;
          const next = this.scanUnicodeEscape(true);
          if (next !== null && next >= 56320 && next <= 57343) {
            return {
              kind: ClassAtomKind.Char,
              value: (((0x10000 + (((codePoint - 55296) << 10) >>> 0)) >>> 0) + ((next - 56320) >>> 0)) >>> 0,
            };
          }
          this.pos = savedPos;
        }
        return { kind: ClassAtomKind.Char, value: codePoint };
      }
      case ch("x"):
        while (this.pos < start + 4) {
          const peek = this.peek();
          if (!(peek !== null && isAsciiHexDigit(peek))) {
            this.error(1125, this.pos, 0);
            return { kind: ClassAtomKind.Text };
          }
          this.pos++;
        }
        return { kind: ClassAtomKind.Char, value: parseHex(cut(this.text, start + 2, this.pos)) };
      case 13:
        if (this.peek() === 10) this.pos++;
        return { kind: ClassAtomKind.None };
      case 10:
        return { kind: ClassAtomKind.None };
      default: {
        let ch2: u32 = ch_;
        if (ch2 >= 128) {
          this.pos--;
          const [decoded, size]: [u32, usize] = decodeRune(cut(this.text, this.pos));
          ch2 = decoded;
          this.pos += size;
        }
        if (ch2 === 8232 || ch2 === 8233) return { kind: ClassAtomKind.None };
        if (this.anyUnicodeMode) this.error(1535, start, this.pos - start);
        return { kind: ClassAtomKind.Char, value: ch2 };
      }
    }
  }

  /** `scanUnicodeEscape`, at the backslash of a `\u`. Returns `null` where tsgo returns -1. */
  scanUnicodeEscape(this: Pinned<RegExpParser>, shouldEmitInvalidEscapeError: boolean): u32 | null {
    this.pos += 2;
    const start = this.pos;
    const extended = this.peek() === ch("{");
    if (extended) this.pos++;
    // `scanHexDigits`: exactly four digits, or one or more in braces.
    const digitsStart = this.pos;
    while (extended || this.pos < digitsStart + 4) {
      const peek = this.peek();
      if (!(peek !== null && isAsciiHexDigit(peek))) break;
      this.pos++;
    }
    const minCount = extended ? 1 : 4;
    if (this.pos - digitsStart < minCount) {
      if (shouldEmitInvalidEscapeError) this.error(1125, this.pos, 0);
      return null;
    }
    const value = parseHex(cut(this.text, digitsStart, this.pos));
    if (extended) {
      let isInvalidExtendedEscape: boolean = false;
      if (value > 0x10ffff) {
        if (shouldEmitInvalidEscapeError) this.error(1198, start + 1, this.pos - start - 1);
        isInvalidExtendedEscape = true;
      }
      const next = this.peek();
      if (next !== null && next === ch("}")) {
        this.pos++;
      } else {
        if (shouldEmitInvalidEscapeError) this.error(next === null ? 1126 : 1199, this.pos, 0);
        isInvalidExtendedEscape = true;
      }
      if (isInvalidExtendedEscape) return null;
    }
    return value;
  }

  /** `peekUnicodeEscape`, at a backslash. */
  peekUnicodeEscape(this: Pinned<RegExpParser>): u32 | null {
    if (this.peekAt(1) !== ch("u")) return null;
    const savePos = this.pos;
    const codePoint = this.scanUnicodeEscape(false);
    this.pos = savePos;
    return codePoint;
  }

  /** `scanGroupName`, past the `<`. */
  scanGroupName(this: Pinned<RegExpParser>, isReference: boolean): void {
    const start = this.pos;
    const name = this.scanIdentifier();
    if (this.pos === start) {
      this.error(1514, this.pos, 0);
      return;
    }
    if (isReference) {
      this.groupNameReferences.push([start, this.pos, name]);
      return;
    }
    if (this.namedCapturingGroups.all().some(x => isSame(cowDeref_U8s(this.groupSpecifiers.room[x]), cowDeref_U8s(name)))) {
      this.error(1515, start, this.pos - start);
      return;
    }
    this.namedCapturingGroups.push(this.groupSpecifiers.length);
    this.groupSpecifiers.push(name);
  }

  /**
   * `scanIdentifier`, `scanIdentifierParts`. Returns the name with its escapes decoded. The name
   * can't start with an escape.
   */
  scanIdentifier(this: Pinned<RegExpParser>): Cow<Bytes, Pinned<Buf>> {
    const { text, pos: start } = this;
    const rune = decodeRune(cut(text, this.pos));
    let ch_: u32 = rune[0];
    let size: usize = rune[1];
    if (!isIdentifierStart(ch_)) return { kind: CowKind.Borrowed, value: cut(text, start, start) };
    for (;;) {
      this.pos += size;
      const [lhs, lhs2]: [u32, usize] = decodeRune(cut(text, this.pos));
      ch_ = lhs;
      size = lhs2;
      if (!isIdentifierPart(ch_)) break;
    }
    if (ch_ !== BACKSLASH) return { kind: CowKind.Borrowed, value: cut(text, start, this.pos) };
    const name = pinned(Buf.of(cut(text, start, this.pos)));
    let start2: usize = this.pos;
    for (;;) {
      const [ch, size]: [u32, usize] = decodeRune(cut(text, this.pos));
      if (isIdentifierPart(ch)) {
        this.pos += size;
        continue;
      }
      if (ch === BACKSLASH) {
        const escaped = this.peekUnicodeEscape();
        if (escaped !== null && isIdentifierPart(escaped)) {
          const escaped2 = fromU32(escaped);
          if (escaped2 !== null) {
            name.add(cut(text, start2, this.pos));
            const room = zeros(4);
            const length = storeWtf8(room, escaped2);
            name.addText(latin1(room.subarray(0, length)));
            this.scanUnicodeEscape(true);
            start2 = this.pos;
            continue;
          }
        }
      }
      break;
    }
    name.add(cut(text, start2, this.pos));
    return { kind: CowKind.Owned, value: name };
  }

  /** `isClassContentExit` for the next character. */
  isClassContentExit(this: Pinned<RegExpParser>): boolean {
    const peek = this.peek();
    if (peek === null || (peek !== null && peek === 93)) return true;
    return false;
  }

  /** `scanClassRanges`: `'^'? (ClassAtom ('-' ClassAtom)?)*` */
  scanClassRanges(this: Pinned<RegExpParser>): void {
    this.pendingLowSurrogate = 0;
    if (this.peek() === ch("^")) this.pos++;
    while (!this.isClassContentExit()) {
      const minStart = this.pos;
      const minCharacter = this.scanClassAtom();
      if (this.peek() !== ch("-")) continue;
      this.pos++;
      if (this.isClassContentExit()) return;
      if (minCharacter.kind === ClassAtomKind.None && this.anyUnicodeMode) this.error(1516, minStart, this.pos - 1 - minStart);
      const maxStart = this.pos;
      const maxCharacter = this.scanClassAtom();
      if (maxCharacter.kind === ClassAtomKind.None && this.anyUnicodeMode) {
        this.error(1516, maxStart, this.pos - maxStart);
        continue;
      }
      // tsgo decodes the empty string as U+FFFD with length 0, which equals the string's
      // length, so it's compared like a single character.
      const maxCharacter2: ClassAtom =
        maxCharacter.kind === ClassAtomKind.None ? { kind: ClassAtomKind.Char, value: RUNE_ERROR } : maxCharacter;
      if (minCharacter.kind === ClassAtomKind.Char && maxCharacter2.kind === ClassAtomKind.Char) {
        const min = minCharacter.value;
        const max = maxCharacter2.value;
        if (min > max) this.error(1517, minStart, this.pos - minStart);
      }
    }
  }

  /** True if `--` or `&&` is next. */
  isAtClassSetOperator(this: Pinned<RegExpParser>): boolean {
    const peek = this.peek();
    const peekAt = this.peekAt(1);
    if (
      (peek !== null && peek === 45 && peekAt !== null && peekAt === 45) ||
      (peek !== null && peek === 38 && peekAt !== null && peekAt === 38)
    )
      return true;
    return false;
  }

  /**
   * `scanClassSetExpression`: `'^'? (ClassUnion | ClassIntersection | ClassSubtraction)`, the contents of
   * brackets with `v`. A nested class is scanned by the same loop. tsgo recurses instead, on a stack that grows.
   *
   * Sets `mayContainStrings` to true if the expression can match more than one character at a time:
   * - a union, if any operand can
   * - an intersection, if all operands can
   * - a subtraction, if the first operand can
   * - `\q{..}`, unless every alternative is one character
   * - `\p{..}`, if it's a property of strings
   */
  scanClassSetExpression(this: Pinned<RegExpParser>): void {
    const enclosing = pinned(new Vec<ClassSetExpression>());
    const startClassSetExpression = this.startClassSetExpression();
    let class_ = startClassSetExpression[0];
    let callsOperand = startClassSetExpression[1];
    for (;;) {
      let operand: ClassAtom | null;
      if (callsOperand) {
        operand = this.scanClassSetOperand();
      } else {
        // Finish the `scanClassSetOperand` that called this expression.
        if (enclosing.length === 0) return;
        const outer = enclosing.pop();
        class_ = outer;
        this.scanExpectedChar(ch("]"));
        operand = { kind: ClassAtomKind.None };
      }
      if (operand !== null) {
        const ref = new Ref<ClassSetExpression>(class_);
        const result = this.continueClassSetExpression(ref, operand);
        class_ = ref.value;
        callsOperand = result;
      } else {
        const [nested, nestedCallsOperand]: [ClassSetExpression, boolean] = this.startClassSetExpression();
        const old = class_;
        class_ = nested;
        enclosing.push(old);
        callsOperand = nestedCallsOperand;
      }
    }
  }

  /**
   * `scanClassSetExpression` up to its first `scanClassSetOperand` call. The flag is false if it
   * returned without making that call.
   */
  startClassSetExpression(this: Pinned<RegExpParser>): [ClassSetExpression, boolean] {
    const isCharacterComplement = this.peek() === ch("^");
    if (isCharacterComplement) this.pos++;
    let class_: ClassSetExpression = new ClassSetExpression(
      isCharacterComplement,
      /* expressionMayContainStrings */ false,
      /* subExpressionMayContainStrings */ false,
      /* start */ this.pos,
      this.peek() ?? 0,
      /* operand */ { kind: ClassAtomKind.None },
      /* continuesAfter */ { kind: ClassSetOperandKind.First },
    );
    if (this.isClassContentExit()) return [class_, false];
    if (this.isAtClassSetOperator()) {
      this.error(1520, this.pos, 0);
      this.mayContainStrings = false;
      const ref = new Ref<ClassSetExpression>(class_);
      const callsOperand = this.continueClassSetExpression(ref, { kind: ClassAtomKind.None });
      class_ = ref.value;
      return [class_, callsOperand];
    }
    return [class_, true];
  }

  /**
   * `scanClassSetExpression` from where `scanClassSetOperand` returned `operand` up to the next
   * call. Returns false if it returned without another call.
   */
  continueClassSetExpression(this: Pinned<RegExpParser>, class_: Ref<ClassSetExpression>, operand: ClassAtom): boolean {
    const { isCharacterComplement, continuesAfter: x } = class_.value;
    switch (x.kind) {
      case ClassSetOperandKind.First: {
        class_.value = class_.value.withOperand(operand);
        const peek = this.peek();
        if (peek !== null && peek === ch("-")) {
          if (this.peekAt(1) === ch("-")) {
            if (isCharacterComplement && this.mayContainStrings) this.error(1518, class_.value.start, this.pos - class_.value.start);
            class_.value = class_.value.withExpressionMayContainStrings(this.mayContainStrings);
            class_.value = class_.value.withSubExpressionMayContainStrings(this.mayContainStrings);
            return this.scanClassSetSubExpression(class_, ClassSetExpressionType.ClassSubtraction);
          }
        } else if (peek !== null && peek === ch("&")) {
          if (this.peekAt(1) === ch("&")) {
            class_.value = class_.value.withSubExpressionMayContainStrings(this.mayContainStrings);
            return this.scanClassSetSubExpression(class_, ClassSetExpressionType.ClassIntersection);
          }
          // tsgo's message shows the expression's first character, not the `&`.
          this.errorUnexpected(this.pos, class_.value.first);
        } else {
          if (isCharacterComplement && this.mayContainStrings) this.error(1518, class_.value.start, this.pos - class_.value.start);
          class_.value = class_.value.withExpressionMayContainStrings(this.mayContainStrings);
        }
        return this.scanClassUnion(class_, false);
      }
      case ClassSetOperandKind.RangeEnd: {
        const secondStart = x.value;
        if (isCharacterComplement && this.mayContainStrings) this.error(1518, secondStart, this.pos - secondStart);
        class_.value = class_.value.withExpressionMayContainStrings(
          either(class_.value.expressionMayContainStrings, this.mayContainStrings),
        );
        if (operand.kind === ClassAtomKind.None) {
          this.error(1516, secondStart, this.pos - secondStart);
        } else {
          const operand2 = class_.value.operand;
          if (operand2.kind === ClassAtomKind.Char && operand.kind === ClassAtomKind.Char) {
            const min = operand2.value;
            const max = operand.value;
            if (min > max) this.error(1517, class_.value.start, this.pos - class_.value.start);
          }
        }
        return this.scanClassUnion(class_, true);
      }
      case ClassSetOperandKind.Union:
        class_.value = class_.value.withOperand(operand);
        return this.scanClassUnion(class_, false);
      case ClassSetOperandKind.SubExpression: {
        const expressionType = x.value;
        if (expressionType === ClassSetExpressionType.ClassIntersection)
          class_.value = class_.value.withSubExpressionMayContainStrings(
            both(class_.value.subExpressionMayContainStrings, this.mayContainStrings),
          );
        return this.scanClassSetSubExpression(class_, expressionType);
      }
    }
  }

  /**
   * `scanClassSetExpression`'s loop up to the next `scanClassSetOperand` call. Returns false if it
   * returned without another call. With `isAfterRange`, the loop resumes after its `switch`.
   */
  scanClassUnion(this: Pinned<RegExpParser>, class_: Ref<ClassSetExpression>, isAfterRange: boolean): boolean {
    for (let ch_: u8 | null = this.peek(); ch_ !== null; ch_ = this.peek()) {
      const old = isAfterRange;
      isAfterRange = false;
      const isAtSwitch = !old;
      if (ch_ === ch("-") && isAtSwitch) {
        this.pos++;
        if (this.isClassContentExit()) break;
        if (this.peek() === ch("-")) {
          this.pos++;
          this.error(1519, this.pos - 2, 2);
          class_.value = class_.value.withStart(this.pos - 2);
          class_.value = class_.value.withOperand({ kind: ClassAtomKind.Text });
          continue;
        }
        if (class_.value.operand.kind === ClassAtomKind.None) this.error(1516, class_.value.start, this.pos - 1 - class_.value.start);
        class_.value = class_.value.withContinuesAfter({ kind: ClassSetOperandKind.RangeEnd, value: this.pos });
        return true;
      }
      if (ch_ === ch("&") && isAtSwitch) {
        class_.value = class_.value.withStart(this.pos);
        this.pos++;
        if (this.peek() === ch("&")) {
          this.pos++;
          this.error(1519, this.pos - 2, 2);
          if (this.peek() === ch("&")) {
            this.errorUnexpected(this.pos, ch_);
            this.pos++;
          }
          class_.value = class_.value.withOperand({ kind: ClassAtomKind.Text });
        } else {
          this.errorUnexpected(this.pos - 1, ch_);
          class_.value = class_.value.withOperand({ kind: ClassAtomKind.Char, value: ch_ });
        }
        continue;
      }
      if (this.isClassContentExit()) break;
      class_.value = class_.value.withStart(this.pos);
      if (!this.isAtClassSetOperator()) {
        class_.value = class_.value.withContinuesAfter({ kind: ClassSetOperandKind.Union });
        return true;
      }
      this.error(1519, this.pos, 2);
      this.pos += 2;
      class_.value = class_.value.withOperand({ kind: ClassAtomKind.Text });
    }
    this.mayContainStrings = !class_.value.isCharacterComplement && class_.value.expressionMayContainStrings;
    return false;
  }

  /**
   * `scanClassSetSubExpression`: `('&&' ClassSetOperand)+` or `('--' ClassSetOperand)+`, after
   * an operand and up to the next `scanClassSetOperand` call. Returns false if it returned
   * without another call, and so did the `scanClassSetExpression` that called it.
   */
  scanClassSetSubExpression(this: Pinned<RegExpParser>, class_: Ref<ClassSetExpression>, expressionType: ClassSetExpressionType): boolean {
    if (!this.isClassContentExit()) {
      const peek = this.peek();
      if (peek !== null && peek === ch("-")) {
        this.pos++;
        if (this.peek() === ch("-")) {
          this.pos++;
          if (expressionType !== ClassSetExpressionType.ClassSubtraction) this.error(1519, this.pos - 2, 2);
        } else {
          this.error(1519, this.pos - 1, 1);
        }
      } else if (peek !== null && peek === ch("&")) {
        this.pos++;
        if (this.peek() === ch("&")) {
          this.pos++;
          if (expressionType !== ClassSetExpressionType.ClassIntersection) this.error(1519, this.pos - 2, 2);
          if (this.peek() === ch("&")) {
            this.errorUnexpected(this.pos, ch("&"));
            this.pos++;
          }
        } else {
          this.errorUnexpected(this.pos - 1, ch("&"));
        }
      } else {
        // Expected the operator.
        this.errorWith(1005, this.pos, 0, () => {
          return vecOf<Pinned<Buf>>([Buf.of(expressionType === ClassSetExpressionType.ClassSubtraction ? letters("--") : letters("&&"))]);
        });
      }
      if (!this.isClassContentExit()) {
        class_.value = class_.value.withContinuesAfter({ kind: ClassSetOperandKind.SubExpression, value: expressionType });
        return true;
      }
      this.error(1520, this.pos, 0);
    }
    this.mayContainStrings = class_.value.subExpressionMayContainStrings;
    if (expressionType === ClassSetExpressionType.ClassIntersection) {
      if (class_.value.isCharacterComplement && this.mayContainStrings) this.error(1518, class_.value.start, this.pos - class_.value.start);
      class_.value = class_.value.withExpressionMayContainStrings(this.mayContainStrings);
    }
    this.mayContainStrings = !class_.value.isCharacterComplement && class_.value.expressionMayContainStrings;
    return false;
  }

  /**
   * `scanClassSetOperand`: a class in brackets, a class escape, `\q{..}`, or a character.
   * Returns `null` if the contents of a class in brackets are next.
   */
  scanClassSetOperand(this: Pinned<RegExpParser>): ClassAtom | null {
    this.mayContainStrings = false;
    const peek = this.peek();
    if (peek !== null && peek === ch("[")) {
      this.pos++;
      return null;
    }
    if (peek !== null && peek === ch("\\")) {
      this.pos++;
      if (this.scanCharacterClassEscape()) return { kind: ClassAtomKind.None };
      if (this.peek() === ch("q")) {
        this.pos++;
        if (this.peek() === ch("{")) {
          this.pos++;
          this.scanClassStringDisjunctionContents();
          this.scanExpectedChar(ch("}"));
          return { kind: ClassAtomKind.None };
        }
        this.error(1521, this.pos - 2, 2);
        return { kind: ClassAtomKind.Char, value: 113 };
      }
      this.pos--;
      return this.scanClassSetCharacter();
    }
    return this.scanClassSetCharacter();
  }

  /** `scanClassStringDisjunctionContents`: `ClassSetCharacter* ('|' ClassSetCharacter*)*`, past the `{` of `\q{`. */
  scanClassStringDisjunctionContents(this: Pinned<RegExpParser>): void {
    let characterCount: i32 = 0;
    for (let ch_: u8 | null = this.peek(); ch_ !== null; ch_ = this.peek()) {
      if (ch_ === ch("}")) {
        if (characterCount !== 1) this.mayContainStrings = true;
        return;
      }
      if (ch_ === ch("|")) {
        if (characterCount !== 1) this.mayContainStrings = true;
        this.pos++;
        characterCount = 0;
      } else {
        this.scanClassSetCharacter();
        characterCount = (characterCount + 1) | 0;
      }
    }
  }

  /**
   * `scanClassSetCharacter`: an escape, or a character that's neither a class syntax character
   * nor a doubled punctuator.
   */
  scanClassSetCharacter(this: Pinned<RegExpParser>): ClassAtom {
    const ch_ = this.peek();
    if (ch_ === null) return { kind: ClassAtomKind.None };
    if (ch_ === ch("\\")) {
      this.pos++;
      const inner = this.peek();
      if (inner !== null && inner === ch("b")) {
        this.pos++;
        return { kind: ClassAtomKind.Char, value: 8 };
      }
      if (
        inner !== null &&
        (inner === ch("&") ||
          inner === ch("-") ||
          inner === ch("!") ||
          inner === ch("#") ||
          inner === ch("%") ||
          inner === ch(",") ||
          inner === ch(":") ||
          inner === ch(";") ||
          inner === ch("<") ||
          inner === ch("=") ||
          inner === ch(">") ||
          inner === ch("@") ||
          inner === ch("`") ||
          inner === ch("~"))
      ) {
        this.pos++;
        return { kind: ClassAtomKind.Char, value: inner };
      }
      return this.scanCharacterEscape(false);
    }
    let peekAt: boolean = this.peekAt(1) === ch_;
    if (peekAt) {
      switch (ch_) {
        case 38:
        case 33:
        case 35:
        case 37:
        case 42:
        case 43:
        case 44:
        case 46:
        case 58:
        case 59:
        case 60:
        case 61:
        case 62:
        case 63:
        case 64:
        case 96:
        case 126:
          peekAt = true;
          break;
        default:
          peekAt = false;
      }
    }
    if (peekAt) {
      this.error(1522, this.pos, 2);
      this.pos += 2;
      return { kind: ClassAtomKind.Text };
    }
    switch (ch_) {
      case 47:
      case 40:
      case 41:
      case 91:
      case 93:
      case 123:
      case 125:
      case 45:
      case 124:
        this.errorUnexpected(this.pos, ch_);
        this.pos++;
        return { kind: ClassAtomKind.Char, value: ch_ };
    }
    return this.scanSourceCharacter();
  }

  /** `scanClassAtom`: any character but `\` and `]`, or an escape: `\b`, `\-`, a class, a character. */
  scanClassAtom(this: Pinned<RegExpParser>): ClassAtom {
    if (this.peek() !== ch("\\")) return this.scanSourceCharacter();
    this.pos++;
    const peek = this.peek();
    if (peek !== null && peek === ch("b")) {
      this.pos++;
      return { kind: ClassAtomKind.Char, value: 8 };
    }
    if (peek !== null && peek === ch("-")) {
      this.pos++;
      return { kind: ClassAtomKind.Char, value: 45 };
    }
    if (this.scanCharacterClassEscape()) {
      return { kind: ClassAtomKind.None };
    }
    return this.scanCharacterEscape(false);
  }

  /**
   * `scanCharacterClassEscape`: after the backslash, one of `dDsSwW`, or `p` or `P` and a
   * property in braces.
   */
  scanCharacterClassEscape(this: Pinned<RegExpParser>): boolean {
    const start = this.pos - 1;
    const peek = this.peek();
    if (
      peek !== null &&
      (peek === ch("d") || peek === ch("D") || peek === ch("s") || peek === ch("S") || peek === ch("w") || peek === ch("W"))
    ) {
      this.pos++;
      return true;
    }
    let isCharacterComplement: boolean;
    if (peek !== null && peek === ch("P")) {
      isCharacterComplement = true;
    } else if (peek !== null && peek === ch("p")) {
      isCharacterComplement = false;
    } else {
      return false;
    }
    const isCharacterComplement2 = isCharacterComplement;
    this.pos++;
    if (this.peek() === ch("{")) {
      this.pos++;
      const propertyNameOrValueStart = this.pos;
      const propertyNameOrValue = this.scanWordCharacters();
      if (this.peek() === ch("=")) {
        const values = nonbinaryunicodepropertiesGet(propertyNameOrValue);
        if (this.pos === propertyNameOrValueStart) {
          this.error(1523, this.pos, 0);
        } else if (values === null) {
          this.error(1524, propertyNameOrValueStart, propertyNameOrValue.length);
          // `getSpellingSuggestionForUnicodePropertyName`
          let off: usize = 0;
          const start = propertyNameOrValueStart >>> 0;
          const end = (propertyNameOrValueStart + propertyNameOrValue.length) >>> 0;
          if (this.scanErrors.length > 0) {
            const last = this.scanErrors.room[this.scanErrors.length - 1];
            if (last[0] === start && last[1] === end) {
              const nameRunes = pinned(runesOf(propertyNameOrValue));
              let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
              let best: Bytes | null = null;
              for (const item of KEY_LENS_NON_BINARY_UNICODE_PROPERTIES) {
                const key = cut(KEY_BLOB_NON_BINARY_UNICODE_PROPERTIES, off, off + item);
                off += item;
                const distance = distanceOfCandidate([propertyNameOrValue, nameRunes.all()], key, bestDistance);
                if (distance === null) continue;
                if (distance < bestDistance) {
                  bestDistance = distance;
                  best = key;
                } else {
                  if (best === null || orderOfBytes(key, best) < 0) best = key;
                }
              }
              if (best !== null) {
                const suggestion = pinned(Buf.of(best));
                this.scanErrors.push([start, end, 1369, vecOf([suggestion])]);
              }
            }
          }
        }
        this.pos++;
        const propertyValueStart = this.pos;
        const propertyValue = this.scanWordCharacters();
        if (this.pos === propertyValueStart) {
          this.error(1525, this.pos, 0);
        } else if (values !== null && !(values ? generalcategoryvaluesContains(propertyValue) : scriptvaluesContains(propertyValue))) {
          const length = propertyValue.length;
          this.error(1526, propertyValueStart, length);
          // `getSpellingSuggestionForUnicodePropertyValue`
          if (values) {
            let off: usize = 0;
            const start = propertyValueStart >>> 0;
            const end = (propertyValueStart + length) >>> 0;
            if (this.scanErrors.length > 0) {
              const last = this.scanErrors.room[this.scanErrors.length - 1];
              if (last[0] === start && last[1] === end) {
                const nameRunes = pinned(runesOf(propertyValue));
                let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
                let best: Bytes | null = null;
                for (const item of KEY_LENS_GENERAL_CATEGORY_VALUES) {
                  const key = cut(KEY_BLOB_GENERAL_CATEGORY_VALUES, off, off + item);
                  off += item;
                  const distance = distanceOfCandidate([propertyValue, nameRunes.all()], key, bestDistance);
                  if (distance === null) continue;
                  if (distance < bestDistance) {
                    bestDistance = distance;
                    best = key;
                  } else {
                    if (best === null || orderOfBytes(key, best) < 0) best = key;
                  }
                }
                if (best !== null) {
                  const suggestion = pinned(Buf.of(best));
                  this.scanErrors.push([start, end, 1369, vecOf([suggestion])]);
                }
              }
            }
          } else {
            let off: usize = 0;
            const start = propertyValueStart >>> 0;
            const end = (propertyValueStart + length) >>> 0;
            if (this.scanErrors.length > 0) {
              const last = this.scanErrors.room[this.scanErrors.length - 1];
              if (last[0] === start && last[1] === end) {
                const nameRunes = pinned(runesOf(propertyValue));
                let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
                let best: Bytes | null = null;
                for (const item of KEY_LENS_SCRIPT_VALUES) {
                  const key = cut(KEY_BLOB_SCRIPT_VALUES, off, off + item);
                  off += item;
                  const distance = distanceOfCandidate([propertyValue, nameRunes.all()], key, bestDistance);
                  if (distance === null) continue;
                  if (distance < bestDistance) {
                    bestDistance = distance;
                    best = key;
                  } else {
                    if (best === null || orderOfBytes(key, best) < 0) best = key;
                  }
                }
                if (best !== null) {
                  const suggestion = pinned(Buf.of(best));
                  this.scanErrors.push([start, end, 1369, vecOf([suggestion])]);
                }
              }
            }
          }
        }
      } else if (this.pos === propertyNameOrValueStart) {
        this.error(1527, this.pos, 0);
      } else if (binaryunicodepropertiesofstringsContains(propertyNameOrValue)) {
        if (!this.unicodeSetsMode) {
          this.error(1528, propertyNameOrValueStart, propertyNameOrValue.length);
        } else if (isCharacterComplement2) {
          this.error(1518, propertyNameOrValueStart, propertyNameOrValue.length);
        } else {
          this.mayContainStrings = true;
        }
      } else if (!generalcategoryvaluesContains(propertyNameOrValue) && !binaryunicodepropertiesContains(propertyNameOrValue)) {
        this.error(1529, propertyNameOrValueStart, propertyNameOrValue.length);
        // `getSpellingSuggestionForUnicodePropertyNameOrValue`
        let off: usize = 0;
        let off2: usize = 0;
        let off3: usize = 0;
        const start = propertyNameOrValueStart >>> 0;
        const end = (propertyNameOrValueStart + propertyNameOrValue.length) >>> 0;
        if (this.scanErrors.length > 0) {
          const last = this.scanErrors.room[this.scanErrors.length - 1];
          if (last[0] === start && last[1] === end) {
            const nameRunes = pinned(runesOf(propertyNameOrValue));
            let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
            let best: Bytes | null = null;
            for (const item of KEY_LENS_GENERAL_CATEGORY_VALUES) {
              const key = cut(KEY_BLOB_GENERAL_CATEGORY_VALUES, off, off + item);
              off += item;
              const distance = distanceOfCandidate([propertyNameOrValue, nameRunes.all()], key, bestDistance);
              if (distance === null) continue;
              if (distance < bestDistance) {
                bestDistance = distance;
                best = key;
              } else {
                if (best === null || orderOfBytes(key, best) < 0) best = key;
              }
            }
            for (const item of KEY_LENS_BINARY_UNICODE_PROPERTIES) {
              const key = cut(KEY_BLOB_BINARY_UNICODE_PROPERTIES, off2, off2 + item);
              off2 += item;
              const distance = distanceOfCandidate([propertyNameOrValue, nameRunes.all()], key, bestDistance);
              if (distance === null) continue;
              if (distance < bestDistance) {
                bestDistance = distance;
                best = key;
              } else {
                if (best === null || orderOfBytes(key, best) < 0) best = key;
              }
            }
            for (const item of KEY_LENS_BINARY_UNICODE_PROPERTIES_OF_STRINGS) {
              const key = cut(KEY_BLOB_BINARY_UNICODE_PROPERTIES_OF_STRINGS, off3, off3 + item);
              off3 += item;
              const distance = distanceOfCandidate([propertyNameOrValue, nameRunes.all()], key, bestDistance);
              if (distance === null) continue;
              if (distance < bestDistance) {
                bestDistance = distance;
                best = key;
              } else {
                if (best === null || orderOfBytes(key, best) < 0) best = key;
              }
            }
            if (best !== null) {
              const suggestion = pinned(Buf.of(best));
              this.scanErrors.push([start, end, 1369, vecOf([suggestion])]);
            }
          }
        }
      }
      this.scanExpectedChar(ch("}"));
      if (!this.anyUnicodeMode) {
        this.error(1530, start, this.pos - start);
      }
    } else if (this.anyUnicodeMode) {
      this.errorWith(1531, this.pos - 2, 2, () => vecOf([Buf.of(oneByte(isCharacterComplement2 ? ch("P") : ch("p")))]));
    } else {
      this.pos--;
      return false;
    }
    return true;
  }

  /** `scanWordCharacters` */
  scanWordCharacters(this: Pinned<RegExpParser>): Bytes {
    const { text, pos: start } = this;
    for (;;) {
      const ch_ = this.peek();
      if (!(ch_ !== null && (isAsciiAlphanumeric(ch_) || ch_ === ch("_")))) break;
      this.pos++;
    }
    return cut(text, start, this.pos);
  }

  /** `scanSourceCharacter` */
  scanSourceCharacter(this: Pinned<RegExpParser>): ClassAtom {
    if (this.pos >= this.end) {
      return { kind: ClassAtomKind.None };
    }
    const [ch_, size]: [u32, usize] = decodeRune(cut(this.text, this.pos));
    if (this.anyUnicodeMode) {
      this.pos += size;
      if (ch_ === RUNE_ERROR) {
        return { kind: ClassAtomKind.None };
      }
      return { kind: ClassAtomKind.Char, value: ch_ };
    }
    if (this.pendingLowSurrogate !== 0) {
      this.pos += size;
      const old = this.pendingLowSurrogate;
      this.pendingLowSurrogate = 0;
      return { kind: ClassAtomKind.Char, value: old };
    }
    if (ch_ === RUNE_ERROR) {
      // Invalid UTF-8: consume one byte.
      this.pos++;
      return { kind: ClassAtomKind.Char, value: this.text[this.pos - 1] };
    }
    if (ch_ > 0xffff) {
      this.pendingLowSurrogate = 56320 + ((ch_ - 0x10000) & 0x3ff);
      return { kind: ClassAtomKind.Char, value: 55296 + ((ch_ - 0x10000) >>> 10) };
    }
    this.pos += size;
    return { kind: ClassAtomKind.Char, value: ch_ };
  }

  /** `scanExpectedChar` */
  scanExpectedChar(this: Pinned<RegExpParser>, ch_: u8): void {
    if (this.peek() === ch_) {
      this.pos++;
      return;
    }
    this.errorWith(1005, this.pos, 0, () => vecOf([Buf.of(oneByte(ch_))]));
  }

  /** `scanDigits` */
  scanDigits(this: Pinned<RegExpParser>): Bytes {
    const { text, pos: start } = this;
    for (;;) {
      const peek = this.peek();
      if (!(peek !== null && isAsciiDigit(peek))) break;
      this.pos++;
    }
    return cut(text, start, this.pos);
  }
}

/** `compareDecimalStrings`. Handles numbers of any length. */
function compareDecimalStrings(a: Bytes, b: Bytes): int {
  const a2 = withoutLeadingZeros(a);
  const b2 = withoutLeadingZeros(b);
  const order = orderOf(a2.length, b2.length);
  return order !== 0 ? order : orderOfBytes(a2, b2);
}

function withoutLeadingZeros(digits: Bytes): Bytes {
  "use inline";
  return cut(digits, positionFrom(0, digits.length, i => digits[i] !== ch("0")) ?? digits.length);
}

/** `strconv.ParseInt(digits, 16, 32)`. Saturates, so an overflowing value is only known to be large. */
function parseHex(digits: Bytes): u32 {
  "use inline";
  let sum: u32 = 0;
  for (const digit of digits) {
    sum = saturatingAddU32(saturatingMulU32(sum, 16), toDigit(digit, 16) ?? 0);
  }
  return sum;
}

/**
 * `utf8.DecodeRuneInString`: the first character and its length in bytes. Invalid UTF-8 yields
 * U+FFFD with length 1. Empty input yields U+FFFD with length 0.
 */
function decodeRune(text: Bytes): [u32, usize] {
  if (text.length === 0) return [RUNE_ERROR, 0];
  const first = text[0];
  let size: usize;
  let least: u32;
  let bits: u8;
  matched: {
    if (first <= 127) return [first, 1];
    if (first >= 194 && first <= 223) {
      size = 2;
      least = 128;
      bits = first & 31;
      break matched;
    }
    switch (first) {
      case 224:
      case 225:
      case 226:
      case 227:
      case 228:
      case 229:
      case 230:
      case 231:
      case 232:
      case 233:
      case 234:
      case 235:
      case 236:
      case 237:
      case 238:
      case 239:
        size = 3;
        least = 0x800;
        bits = first & 15;
        break matched;
      case 240:
      case 241:
      case 242:
      case 243:
      case 244:
        size = 4;
        least = 0x10000;
        bits = first & 7;
        break matched;
    }
    return [RUNE_ERROR, 1];
  }
  if (!(1 <= size && size <= text.length)) return [RUNE_ERROR, 1];
  const rest = cut(text, 1, size);
  let ch_: u32 = bits;
  for (const byte of rest) {
    if ((byte & 192) !== 128) return [RUNE_ERROR, 1];
    ch_ = ((ch_ << 6) | (byte & 63)) >>> 0;
  }
  if (ch_ < least || fromU32(ch_) === null) return [RUNE_ERROR, 1];
  return [ch_, size];
}

export function runesOf(text: Bytes): Vec<u32> {
  "use noinline";
  if (isAscii(text)) {
    const all = pinned(new Vec<u32>());
    all.reserve(text.length);
    for (const item of text) {
      all.push(item);
    }
    return all.moved();
  }
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(text);
  const all = pinned(new Vec<u32>());
  for (let c = iterator.next(); c !== null; c = iterator.next()) {
    const text = latin1(c.valid);
    const all2: Lasting<u32[]> = c.invalid.length !== 0 ? [65533] : [];
    for (let next: usize = 0; next < text.length;) {
      const found = charIn(text, next);
      next = next + found[1];
      all.push(found[0]);
    }
    for (const item of all2) {
      all.push(item);
    }
  }
  return all.moved();
}

/** How far `candidate_name` is from `name`, unless it's farther away than `best_distance` or isn't compared at all. */
export function distanceOfCandidate(given: [Bytes, Lasting<u32[]>], candidateName: Bytes, bestDistance: number): number | null {
  "use noinline";
  const [name, nameRunes] = given;
  const maximumLengthDifference = Math.max(2, usizeOfFloat(nameRunes.length * 0.34));
  if (
    candidateName.length === 0 ||
    absDiff(candidateName.length, nameRunes.length) > maximumLengthDifference ||
    isSame(candidateName, name)
  )
    return null;
  // FOR SPEED: a character that only one of the two names holds, whatever its case, is inserted or deleted on the way from
  // one to the other, which costs 1. Most names of a like length hold too many of them.
  if (isAscii(name) && isAscii(candidateName)) {
    let sum: u64 = 0n;
    for (const item of name) {
      sum |= wrapU64(1n << u64(lower(item) & 63));
    }
    let sum2: u64 = 0n;
    for (const item of candidateName) {
      sum2 |= wrapU64(1n << u64(lower(item) & 63));
    }
    if (popcount64(sum ^ sum2) > bestDistance) return null;
  }
  const candidateRunes = pinned(runesOf(candidateName));
  // Two-letter names are easy to distinguish, unless they differ only by case.
  if (candidateName.length < 3) {
    const runes = candidateRunes.all();
    const all = pinned(new Vec<u32>());
    for (const part of runes) {
      for (const item of toLowercaseChar(part)) {
        all.push(item);
      }
    }
    const vec = pinned(new Vec<u32>());
    for (const part of nameRunes) {
      for (const item of toLowercaseChar(part)) {
        vec.push(item);
      }
    }
    if (!isSameList(all.all(), vec.all(), (x, y) => x === y)) return null;
  }
  return levenshteinWithMax(nameRunes, candidateRunes.all(), bestDistance);
}

/** `GetSpellingSuggestion` */
export function getSpellingSuggestion(
  name: Bytes,
  candidates: [usize, usize],
  getName: (a: usize) => Bytes,
  compare: (a: usize, b: usize) => int,
): usize | null {
  const nameRunes = pinned(runesOf(name));
  // Candidates farther away than this aren't suggested.
  let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
  let best: usize | null = null;
  const [from, end] = candidates;
  for (let candidate = from; candidate < end; candidate++) {
    const distance = distanceOfCandidate([name, nameRunes.all()], getName(candidate), bestDistance);
    if (distance === null) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate as usize | null;
    } else {
      if (best === null || compare(candidate, best) < 0) best = candidate as usize | null;
    }
  }
  return best;
}

/**
 * `levenshteinWithMax`: a substitution costs 2, and a case change costs almost nothing. Returns
 * `None` where tsgo returns -1, when the distance exceeds `max_value`.
 */
function levenshteinWithMax(s: Lasting<u32[]>, s2: Lasting<u32[]>, maxValue: number): number | null {
  const end = s2.length + 1;
  const all = pinned(new Vec<number>());
  all.reserve(end);
  for (let i = 0; i < end; i++) {
    all.push(i);
  }
  let previous = all;
  let current: Pinned<Vec<number>> = vecOf(filled(s2.length + 1, 0));
  const big: number = maxValue + 0.01;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const row: number = i + 1;
    const minJ = row > maxValue ? usizeOfFloat(Math.ceil(+(row - maxValue))) : 1;
    const maxJ = Math.min(usizeOfFloat(Math.floor(+(maxValue + row))), s2.length);
    let colMin: number = row;
    current.room[0] = row;
    const to = Math.min(minJ, s2.length + 1);
    for (let i2 = 1; i2 < to; i2++) {
      current.room[i2] = big;
    }
    const end = maxJ + 1;
    for (let j = minJ; j < end; j++) {
      const c2 = s2[j - 1];
      let distance: number;
      if (c === c2) {
        distance = previous.room[j - 1];
      } else {
        const x = isAsciiCode(c) && isAsciiCode(c2);
        let differsByCase: boolean;
        if (x) {
          differsByCase = isSameLetter(c, c2);
        } else {
          const left = toLowercaseChar(c);
          const left2 = toLowercaseChar(c2);
          const count = left.length;
          differsByCase = count === left2.length && allFrom(0, count, i2 => left[i2] === left2[i2]);
        }
        const substitution: number = previous.room[j - 1] + (differsByCase ? 0.1 : 2);
        distance = numberMin(+numberMin(+(previous.room[j] + 1), +(current.room[j - 1] + 1)), +substitution);
      }
      current.room[j] = distance;
      colMin = numberMin(+colMin, +distance);
    }
    const from = Math.min(maxJ + 1, s2.length + 1);
    for (let i2 = from; i2 < current.length; i2++) {
      current.room[i2] = big;
    }
    if (colMin > maxValue) return null;
    const old = previous;
    previous = current;
    current = old;
  }
  const distance = previous.room[s2.length];
  return distance <= maxValue ? distance : null;
}

// From src/sema/check/regexp_scanner.rs:
// Ported from TypeScript 7.0.2:
// - regexp.go and unicodeproperties.go from the scanner
// - `ReScanSlashToken`, `scanEscapeSequence`, `scanUnicodeEscape`, `scanIdentifier` and
//   `scanIdentifierParts` from scanner.go, as far as regular expressions use them
// - `checkGrammarRegularExpressionLiteral` from grammarchecks.go, which decides which of those errors are reported
