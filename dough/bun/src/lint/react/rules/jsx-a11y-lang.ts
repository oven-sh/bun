"use on demand";
"use among threads";
import { orderOfBytes, orderOfTextAndBytes, stripPrefix, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isAsciiAlphanumeric, isAsciiLetter, isSame, isText, lower } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Wide } from "../../../../rust/wide.ts";
import { ch, int, letters, u64 } from "dough";
import { split, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import type { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxPropIgnoreCase, jsxIsUndefined } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** The lang prop on the `<html>` element must be a valid IETF BCP 47 language tag. */
export class Lang implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "lang", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): Lang {
    return new Lang();
  }

  onExpr(e: Expr, cx: Pinned<Cx<Lang>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    if (!isText(cowDeref_U8s(getElementType(cx.base.file, jsxEl)), "html")) return;
    const langProp = hasJsxPropIgnoreCase(jsxEl, "lang");
    if (langProp !== null && isValidLangProp(langProp)) return;
    if (langProp !== null) {
      cx.report(langProp, LANG).drop();
      return;
    }
    const name = jsxEl.tag();
    if (name !== null) cx.report(name, LANG).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const LANG: Message = Message.new("", "`lang` attribute must have a valid value.");

function isValidLangProp(prop: Prop): boolean {
  const propValue = getPropValue(prop);
  if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer) {
    const e = propValue.value;
    if (!e.isMissing()) {
      const kind = getInnerExpression(e).kind();
      if (kind.kind === ExprKindTag.String) return isValidLanguageTag(mappedBytes(kind.value.bytes(), lower).bytes());
      if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        if (template.getExprs().isEmpty(Expr)) {
          const cooked = template.cooked(0);
          return cooked === null || isValidLanguageTag(mappedBytes(cooked.bytes(), lower).bytes());
        }
      }
      return !jsxIsUndefined(e);
    }
  }
  if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
    const literal = propValue.value;
    return isValidLanguageTag(mappedBytes(literal.value, lower).bytes());
  }
  return true;
}

function afterCmp(self: After, other: After): int {
  return orderOf(self, other);
}

/** The kind of subtag parsed last. */
const enum After {
  /** A language of two or three letters, or its extended language. */
  Language,
  /** A longer language. */
  LongLanguage,
  Script,
  /** Or a variant. */
  Region,
  Extension,
  PrivateUse,
}

/**
 * `LanguageTag::parse(tag).is_ok_and(LanguageTag::isValid)` from the `language-tags` crate, version 0.3.2. The tag
 * has to be well-formed per RFC 5646 with every subtag registered, an extended language or variant has to follow one
 * of its registered prefixes, and there's at most one extended language and no repeated variant or extension. `tag`:
 * lowercased.
 */
function isValidLanguageTag(tag: Bytes): boolean {
  const iterator = split(bytesNear(GRANDFATHERED), letters(" "));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isSame(next, tag)) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const privateUse = stripPrefix(tag, "x-");
  if (privateUse !== null) return privateUse.length !== 0 && privateUse.every(x => isAsciiAlphanumeric(x) || x === ch("-"));
  const subtags = split(tag, letters("-"));
  const it = subtags.next();
  if (!(it !== null && it.length >= 2 && it.length <= 8 && it.every(x => isAsciiLetter(x)))) return false;
  if (!between(it, "qaa", "qtz") && !(it.length <= 3 && hasCode(LANGUAGES, it))) return false;
  let after: After = it.length < 4 ? After.Language : After.LongLanguage;
  // True while an extension or private-use singleton has no subtag after it yet.
  let isEmpty: boolean = false;
  const variants = new Wide(0n, 0n);
  const extensions = new Wide(0n, 0n);
  let hasExtendedLanguage: boolean = false;
  let variants2 = variants;
  let extensions2 = extensions;
  for (;;) {
    const subtag = subtags.iteratorNext();
    if (subtag === null) break;
    if (!(subtag.length >= 1 && subtag.length <= 8) || !subtag.every(x => isAsciiAlphanumeric(x))) return false;
    if (after === After.PrivateUse) {
      isEmpty = false;
    } else if (subtag.length === 1) {
      const singleton = subtag[0];
      const bit: Wide = new Wide(1n, 0n).shl(singleton);
      if (isEmpty || !extensions2.and(bit).isZero()) return false;
      extensions2 = extensions2.or(bit);
      after = singleton === ch("x") ? After.PrivateUse : After.Extension;
      isEmpty = true;
    } else if ((after as After) === After.Extension) {
      isEmpty = false;
    } else if (subtag.length === 3 && (after as After) === After.Language && subtag.every(x => isAsciiLetter(x))) {
      if (hasExtendedLanguage) return false;
      const iterator = split(bytesNear(EXTENDED_LANGUAGES), letters(" "));
      let holds: boolean = false;
      for (let iteratorIt = iterator.iteratorNext(); iteratorIt !== null; iteratorIt = iterator.iteratorNext()) {
        const parts = splitOnceChar(iteratorIt, ch(":"));
        if (parts !== null) {
          const [prefix, all] = parts;
          if (
            isSame(prefix, it) &&
            holdsFor(Math.trunc(all.length / 3), count => anyFrom(0, count, i => isSame(all.subarray(i * 3, (i + 1) * 3), subtag)))
          ) {
            holds = true;
            break;
          }
        }
      }
      if (!holds) return false;
      hasExtendedLanguage = true;
    } else if (subtag.length === 4 && afterCmp(after, After.LongLanguage) <= 0 && subtag.every(x => isAsciiLetter(x))) {
      if (!between(subtag, "qaaa", "qabx")) {
        const length = SCRIPTS.length;
        const units = bytesNear(SCRIPTS);
        const count = Math.trunc(length / 4);
        if (!anyFrom(0, count, i => isSame(units.subarray(i * 4, (i + 1) * 4), subtag))) return false;
      }
      after = After.Script;
    } else if (subtag.length === 2 && afterCmp(after, After.Script) <= 0 && subtag.every(x => isAsciiLetter(x))) {
      if (!between(subtag, "qm", "qz") && !between(subtag, "xa", "xz") && !hasCode(REGIONS, subtag)) return false;
      after = After.Region;
    } else if (
      subtag.length === 3 &&
      subtag[0] >= ch("0") &&
      subtag[0] <= ch("9") &&
      subtag[1] >= ch("0") &&
      subtag[1] <= ch("9") &&
      subtag[2] >= ch("0") &&
      subtag[2] <= ch("9") &&
      afterCmp(after, After.Script) <= 0
    ) {
      const length = NUMERIC_REGIONS.length;
      const units = bytesNear(NUMERIC_REGIONS);
      const count = Math.trunc(length / 3);
      if (!anyFrom(0, count, i => isSame(units.subarray(i * 3, (i + 1) * 3), subtag))) return false;
      after = After.Region;
    } else if (
      (subtag.length >= 5 && subtag[0] >= ch("a") && subtag[0] <= ch("z")) ||
      (subtag.length >= 4 && subtag[0] >= ch("0") && subtag[0] <= ch("9"))
    ) {
      const iterator = split(bytesNear(VARIANTS), letters(" "));
      let bytes: [usize, [Bytes, Bytes]] | null = null;
      let count = 0;
      for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
        const parts = splitOnceChar(it, ch(":"));
        const i = count++;
        const it2 = parts ?? [it, NOTHING];
        if (isSame(it2[0], subtag)) {
          bytes = [i, it2];
          break;
        }
      }
      if (bytes === null) return false;
      const index = bytes[0];
      const prefixes = bytes[1][1];
      if (!variants2.shr(index).and(new Wide(1n, 0n)).isZero()) return false;
      if (prefixes.length !== 0) {
        const iterator = split(prefixes, letters(","));
        let holds: boolean = false;
        for (let prefix = iterator.iteratorNext(); prefix !== null; prefix = iterator.iteratorNext()) {
          const rest = stripPrefixBytes(tag, prefix);
          if (rest !== null && rest.length > 0 && rest[0] === ch("-")) {
            holds = true;
            break;
          }
        }
        if (!holds) return false;
      }
      variants2 = variants2.or(new Wide(1n, 0n).shl(index));
      after = After.Region;
    } else {
      return false;
    }
  }
  return !isEmpty;
}

function between(subtag: Bytes, first: string, last: string): boolean {
  "use inline";
  return orderOfTextAndBytes(first, subtag) <= 0 && orderOfBytes(subtag, bytesNear(last)) <= 0;
}

/**
 * Returns the bit index for a code of two or three lowercase letters. Three-letter codes come after the two-letter
 * ones.
 */
function indexOfCode(code: Bytes): usize {
  "use inline";
  let sum: usize = 0;
  for (const item of code) sum = sum * 26 + ((item - ch("a")) & 255);
  return sum + (code.length === 3 ? 676 : 0);
}

function hasCode(codes: Lasting<u64[]>, code: Bytes): boolean {
  const index = indexOfCode(code);
  const at = Math.trunc(index / 64);
  return at < codes.length && ((codes[at] >> u64(index % 64)) & 1n) !== 0n;
}

/** One bit per language, at `indexOfCode`. Private-use languages aren't included. */
const LANGUAGES: Lasting<u64[]> = [
  0x91019c747263433n,
  0x1c68108800045364n,
  0x4443028094090c84n,
  0x8004045c6559c690n,
  0xc00e1850d767f411n,
  0x61204489a16d0e6dn,
  0x10000003024040n,
  0x9b7447f7ddd141c0n,
  0x1001044202044053n,
  0x4100000020000400n,
  0xefdfdff040020400n,
  0xafefffbdbbfffeffn,
  0x873976f573c1ff7fn,
  0xfff03bf70fffffffn,
  0xffdffe9628505cffn,
  0xfffffff77ffffff7n,
  0xfffffe9e3fffffffn,
  0xfffffbe7a0abc4dfn,
  0xffffffffff7fffefn,
  0x49fe75df0f1f42bdn,
  0x1c93f9feddf20071n,
  0xfffffffffeebff82n,
  0xd7fffffffff7ffffn,
  0xfffff7ff7fffffffn,
  0xfffffbfe7fffffffn,
  0xfbfffffffffeffffn,
  0xff3ffffdffffffffn,
  0xffffeffffff6ffbfn,
  0xffdfffff7fffffbfn,
  0xeffffffdf7ffffffn,
  0xffbdfffffdffffffn,
  0x7fffffffffffefffn,
  0xf407fadd5fdbf7ffn,
  0x4125082c43c19cfn,
  0xff2ffbb800044500n,
  0x788349bd64542b49n,
  0xc0e7d555617e77bfn,
  0x85dff9feff37b371n,
  0xfbfffbc100008653n,
  0xfc7c73e377ffffffn,
  0x8005b0008101ffdn,
  0x2000040030000000n,
  0xefedeff7dffd0219n,
  0xfc1198d640200045n,
  0xe6ddf000000227bdn,
  0xffdfffef3d9e526dn,
  0xd100860c41149fcn,
  0x75e99d65f67c7f00n,
  0x20003efedbn,
  0xc01699257da77c00n,
  0x7f7ffff47bd62n,
  0x3560c01000n,
  0x1000a16510714bn,
  0x600000491110000n,
  0x4440000100000001n,
  0x5000018048010000n,
  0x5500000042880000n,
  0x5f553243564102ddn,
  0x800003cde2bfdn,
  0x9170400000000004n,
  0xa798219957dd013n,
  0x4000000824001000n,
  0x4004001020000000n,
  0x20039abfeb000004n,
  0x40000000n,
  0x4400020000n,
  0x5a88310000000020n,
  0x6042004000000000n,
  0x508108000408an,
  0x408631080n,
  0x4081003f50300400n,
  0x13b33be00000000n,
  0x1100800n,
  0xf000000000000000n,
  0x283cfdffffffffffn,
  0x3e51fef27dfffc0an,
  0xb2545a6c5b220100n,
  0x48d403dff9df039n,
  0x8db5493e3810e019n,
  0xdfffff96dff7ff33n,
  0xf3c1221010008047n,
  0x40040444f850ffd5n,
  0x7f41be8d6fffdff0n,
  0x2797b2000000da33n,
  0xfe7ffff00084070n,
  0x800000008104180n,
  0x11c941n,
  0x5feb408040040100n,
  0xc0424910000400can,
  0x8f67ffbfff060006n,
  0x1100036edf9f051n,
  0x882b6b5054000000n,
  0xffdffe2510400042n,
  0x40050809053n,
  0xc000010000n,
  0x81448e76c02a1000n,
  0x78047c0208n,
  0x844785244050cc0n,
  0x1885002200010204n,
  0x11d3750eeecd1001n,
  0x833eb5906691n,
  0x4500000001040052n,
  0x74781a75dd649964n,
  0x800008001000fb9n,
  0x10002010045400n,
  0x9f7ebf8080600804n,
  0x1040c0000169dc43n,
  0x1a2dd20200n,
  0xdf01004000044120n,
  0x6d00100800413959n,
  0x24c6290f01000401n,
  0x8000446004a0102dn,
  0x68000c02000020n,
  0xfd8f000000000080n,
  0x10000080215en,
  0x1000011000000n,
  0xffffffde3d7ff000n,
  0xffffeffff7ffffffn,
  0xffffffffffffffffn,
  0xffffddbfffffbffdn,
  0xffffffffffffefffn,
  0xfdffffdfffffffffn,
  0xfffffffffffffdcfn,
  0xffffffffffbfefffn,
  0xffffffdfffefffffn,
  0xfffffeffffffffffn,
  0xbfffffffffffffffn,
  0xc0598bcffdfddfd7n,
  0x8007ffffff007ff2n,
  0x72e6061b3dc3000n,
  0xb9f3022447f7cfffn,
  0xf3ffff257fffd1e7n,
  0x47fffff7951ef2fn,
  0xa9f5540000002018n,
  0x3d05187112ef9db8n,
  0xc58d105014077fffn,
  0x204100040005n,
  0xffefefdb77b800a2n,
  0xfffeffffffffffffn,
  0xfffffffffff7ffffn,
  0xfdffffff7fffffffn,
  0xfefffffff7fffff7n,
  0xffffffffbffffbdfn,
  0xff7fffff7fffd7fdn,
  0xfffffeffffbfffffn,
  0x7efbfffdf7ffffffn,
  0xffffffffffffffffn,
  0xfffffff7ffffffefn,
  0xfffff7ffdfffcfffn,
  0x27ff77ffffeffbe9n,
  0xfd7ffffffff04820n,
  0xfe79ee2fff7ffffen,
  0xfffffcdfd56fff7fn,
  0xf7dfffdffeffffffn,
  0xf5dd097c40651a70n,
  0xf5b5d63fffdffa6an,
  0x1570014203ffffffn,
  0xfffffe24df565825n,
  0x400220005c50542dn,
  0x6010041050810697n,
  0x5605100000000000n,
  0x200106000001040n,
  0x66b67fdf19201180n,
  0xb9d4dfbed5706950n,
  0x421500406204837n,
  0xe105ff9835400000n,
  0x3113f7df46c98n,
  0x900000002n,
  0x400100100a000n,
  0xfffcfbe7dbffddffn,
  0xa5dffb061841442bn,
  0x727142d490002047n,
  0x200003fefbff1edfn,
  0xbfdffbbfc1ee0c70n,
  0xdf5fcfffff7fdf7fn,
  0xfc40101107ff447en,
  0xf86055ff9ddf7ff7n,
  0x30000003dbd77f5en,
  0x3010000400042714n,
  0x800194n,
  0n,
  0n,
  0n,
  0n,
  0n,
  0n,
  0n,
  0x7bdef00000000000n,
  0x140c1095d13ee57en,
  0x800117fa2n,
  0x2300bffffef00n,
  0x3b53000000800002n,
  0x16241100000010en,
  0x5001a3831002010n,
  0x481183010n,
  0x87f10aa127fffdffn,
  0x20800052dn,
  0x2100019020210400n,
  0x319c5f61104n,
  0x1000020025c010n,
  0xfdfbf00002001420n,
  0xdcfdedf3ffffffffn,
  0x404b7fffffafffbn,
  0xbfffff7fdeffdf11n,
  0xf7ff17bf16fffdffn,
  0xbffbfeff7eeff7ffn,
  0xf57bf7efdffdfffdn,
  0xffdf7dc9f76816ffn,
  0xf575ffffefbfffffn,
  0xffffe6218505fef5n,
  0x17dc67d0f159f159n,
  0xfffffff7ef7f592an,
  0xff6fdffffddfdfffn,
  0xfe3ff0298403fff5n,
  0x7fdfffdffef6f3fn,
  0xfffbeffbc7b153edn,
  0xeffff7ff7fffff7fn,
  0xf802feffdd7f7dbfn,
  0xfff9fffffffffc5bn,
  0xf067fdfbffdfffffn,
  0x67dcf5ddbf8ff771n,
  0x201ea07beab91n,
  0x4482404023n,
  0x4000400000406d44n,
  0x80050060130000n,
  0xc100004002400000n,
  0x6f14f140f4dd758dn,
  0x400a4ad5641n,
  0xbffdc00000008004n,
  0x4a0244148581fen,
  0x1000224012300n,
  0x1000000000n,
  0x100936fbf1010800n,
  0n,
  0x2d80cn,
  0x2c286c00000000a0n,
  0x218ff010000000n,
  0x25003f79fff0120n,
  0xa00000n,
  0x90003100040000n,
  0x8300000100002n,
  0x100000n,
  0xf000000000000000n,
  0x1011be7ecffffffn,
  0x5ef1cd440192000n,
  0x1105504143000010n,
  0x4057a3ff6040n,
  0x1df7d9775552080bn,
  0x46757f543d578cc7n,
  0x72c0000000000011n,
  0x5680360541fdbfn,
  0x30000001ba388b1n,
  0x2110310000044240n,
  0x7d7fff5f00000010n,
  0x150157a78d670bcdn,
  0xb00000041e984a40n,
  0xa9030e8007452396n,
  0xfffefff020000926n,
  0xdf2ffffeff453857n,
  0xffffffc42f54cc7dn,
  0xb9f16cc56c080001n,
  0x1afa4bdffef7d37fn,
  0x84a4e5d0118440n,
  0x24201080e030285n,
  0x80601fe6fffffff0n,
  0xe2b15010116400a8n,
  0x2456990100000013n,
  0x3bfbfe101020n,
  0xf449e54d1a7d4100n,
  0x3d42055b3668ffddn,
  0xc000000803d30d8cn,
  0x200506f84c511f44n,
  0x200007dbbf7f502n,
  0x44061045b2841n,
  0xffdfff0001102120n,
  0x8000000811602057n,
  0x20c10000n,
  0x330084280230830n,
  0xae4cb0000002423cn,
  0x67ffffff114c8463n,
  0xffffc07508401011n,
  0x10138104000010ffn,
  0x3081676e140121c0n,
  0x1000000100n,
  0x80400a242200000n,
  0n,
];

/** The same for two-letter regions. */
const REGIONS: Lasting<u64[]> = [
  0xdeddfdefeedf797dn,
  0x1e00d58015963f6fn,
  0x15fb9fb2095c02n,
  0x340400f781c068dn,
  0xfd4f8141f42b1d00n,
  0x100086b25d7fffcn,
  0x40000001538f3c40n,
  0xbfbb7be7fdf15100n,
  0x4085570430419an,
  0x18000000004002n,
  0x908400418n,
];

/** Three digits each. */
const NUMERIC_REGIONS: string = "001002003005009011013014015017018019021029030034035039053054057061142143145150151154155202419";

/** Four letters each. */
const SCRIPTS: string =
  "adlmafakaghbahomarabaranarmiarmnavstbalibamubassbatkbengbhksblisbopobrahbraibugibuhdcakmcanscarichamcherchrscirtcoptcpmncprtcyrlcyrsdevadiakdogrdsrtduplegydegyhegypelbaelymethigeokgeorglaggonggonmgothgrangrekgujrguruhanbhanghanihanohanshanthatrhebrhirahluwhmnghmnphrkthungindsitaljamojavajpanjurckalikanakharkhmrkhojkitlkitskndakorekpelkthilanalaoolatflatglatnlekelepclimblinalinblisulomalycilydimahjmakamandmanimarcmayamedfmendmercmeromlymmodimongmoonmroomteimultmymrnandnarbnbatnewankdbnkgbnkoonshuogamolckorkhoryaosgeosmaougrpalmpaucpcunpelmpermphagphliphlpphlvphnxpiqdplrdprtipsinranjrjngrohgrororunrsamrsarasarbsaursgnwshawshrdshuisiddsindsinhsogdsogosorasoyosundsylosyrcsyresyrjsyrntagbtakrtaletalutamltangtavttelutengtfngtglgthaathaitibttirhtnsatotougarvaiivispvithwarawchowolexpeoxsuxyeziyiiizanbzinhzmthzsyezsymzxxxzyyyzzzz";

/** Each entry is a language, a colon, and the extended languages that can follow it, three letters each. */
const EXTENDED_LANGUAGES: string =
  "ar:aaoabhabvacmacqacwacxacyadfaebaecafbajpapcapdarbarqarsaryarzauzavlayhaylaynaypbbzpgashussh kok:gomknn lv:ltglvs ms:bjnbtjbvebvucoaduphjijakjaxkvbkvrkxdlcelcfliwmaxmeomfamfbminmqgmsimuiornorspelpsetmwurkvkkvktxmmzlmzmizsm sgn:adsaedaenafgaseasfaspasqaswbfibfkbogbqnbqybvlbzscdscsccsdcsecsfcsgcslcsncsqcsrcsxdoqdsedslecsehseslesnesoethfcsfsefslfssgdsgsegsggsmgssgushabhafhdshkshoshpshshhslicliksilsinlinsiseisgisrjcsjhsjksjlsjosjsljuskgikvklbsllslsblsglsllsnlsolsplstlsvlsylwsmdlmfsmremsdmsrmzcmzgmzynbsncsnsinslnspnsrnzsoklpgzpksprlprzpscpsdpsgpslpsopsppsrpysrmsrsirslrsmsdlsfbsfssggsgxslfslssqksqssqxsspssrsvkswlsyyszstsetsmtsqtsstsytzaugnugyukluksvgtvsivslvsvwbsxkixmlxmsydsygsyhsyslysmzibzsl sw:swcswh uz:uznuzs zh:cdocjycmncnpcpxcspczhczoganhakhsnlzhmnpnanwuuyue";

/**
 * Each variant, optionally followed by a colon and the prefixes it's registered for. A tag with the variant has to
 * start with one of them.
 */
const VARIANTS: string =
  "1606nict:frm 1694acad:fr 1901:de 1959acad:be 1994:sl-rozaj 1996:de abl1943:pt-br akuapem:tw alalc97 aluku:djk ao1990:pt,gl aranes:oc arevela:hy arevmda:hy arkaika:eo asante:tw auvern:oc baku1926:az,ba,crh,kk,krc,ky,sah,tk,tt,uz balanka:blo barla:kea basiceng:en bauddha:sa biscayan:eu biske:sl-rozaj bohoric:sl boont:en bornholm:da cisaup:oc colb1945:pt cornu:en creiss:oc dajnko:sl ekavsk:sr emodeng:en fonipa fonkirsh fonnapa fonupa fonxsamp gascon:oc grclass:oc grital:oc grmistr:oc hepburn:ja-latn heploc:ja-latn-hepburn hognorsk:nn hsistemo:eo ijekavsk:sr itihasa:sa ivanchov:bg jauer:rm jyutping:yue kkcor:kw kociewie:pl kscor:kw laukika:sa lemosin:oc lengadoc:oc lipaw:sl-rozaj luna1918:ru metelko:sl monoton:el ndyuka:djk nedis:sl newfound:en-ca nicard:oc njiva:sl-rozaj nulik:vo osojs:sl-rozaj oxendict:en pahawh2:mww,hnj pahawh3:mww,hnj pahawh4:mww,hnj pamaka:djk peano:la petr1708:ru pinyin:zh-latn,bo-latn polyton:el provenc:oc puter:rm rigik:vo rozaj:sl rumgr:rm scotland:en scouse:en simple solba:sl-rozaj sotav:kea spanglis:en,es surmiran:rm sursilv:rm sutsilv:rm tarask:be tongyong:zh-latn tunumiit:kl uccor:kw ucrcor:kw ulster:sco unifon:en,hup,kyh,tol,yur vaidika:sa valencia:ca vallader:rm vecdruka:lv vivaraup:oc wadegile:zh-latn xsistemo:eo";

const GRANDFATHERED: string =
  "art-lojban cel-gaulish en-gb-oed i-ami i-bnn i-default i-enochian i-hak i-klingon i-lux i-mingo i-navajo i-pwn i-tao i-tay i-tsu no-bok no-nyn sgn-be-fr sgn-be-nl sgn-ch-de zh-guoyu zh-hakka zh-min zh-min-nan zh-xiang";
