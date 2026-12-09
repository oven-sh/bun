"use on demand";
import { Buf, hasByte, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isSame,
  isText,
  lower,
  startsWithText,
} from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { xxHash64Of } from "../../rust/highway.ts";
import { checkedAddU64, checkedMulU64 } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { trim } from "../bun-alloc/index.ts";
import { sortedKeyIndex, sortedKeySlice } from "../bun-core/comptime-string-map.ts";
import { containsChar, immutableIndexOfChar, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { type StringPointer, vecWriteAll } from "../bun-core/util.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import type { Headers } from "./etag.ts";
import { mimeTypeListFromMimeLiteral, mimeTypeListSlice } from "./mime-type-list-enum.ts";
import { BUCKETS, NAMES } from "./mime-type-list-sorted.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { percentEncodingDecodeFaultTolerant } from "../url/index.ts";

export const enum FetchRedirect {
  Follow,
  Manual,
  Error,
}

class Parsed implements Value {
  constructor(
    readonly tag: Bytes,
    readonly isWeak: boolean,
  ) {}
}

export class URLPath implements Value {
  constructor(
    readonly path: Bytes,
    readonly pathname: Bytes,
    readonly queryString: Bytes,
  ) {}
}

/** Parse a single entity tag from a string, returns the tag without quotes and whether it's weak */
function ETagParse(tagStr: Bytes): Parsed {
  let str = trim(tagStr, letters(" \t"));
  // Check for weak indicator
  let isWeak: boolean = false;
  if (startsWithText(str, "W/")) {
    isWeak = true;
    str = str.subarray(2);
    // bun_string has no multi-char trim_left; inline it (trailing
    // whitespace was already stripped above).
    for (;;) {
      if (!(str.length >= 1 && (str[0] === ch(" ") || str[0] === 9))) break;
      const rest = str.subarray(1);
      str = rest;
    }
  }
  // Remove surrounding quotes
  if (str.length >= 2 && str[0] === ch('"') && str[str.length - 1] === ch('"')) str = str.subarray(1, str.length - 1);
  return new Parsed(str, isWeak);
}

/** Percent-decodes `pathname` for `parse`. `null` if it has no `%`. */
export function decode(pathname: Bytes): Pinned<Buf> | null {
  if (immutableIndexOfChar(pathname, ch("%")) === null) return null;
  // The decode buffer is capped at 16384 bytes of input.
  const capped = pathname.subarray(0, Math.min(pathname.length, 0x4000));
  const buf = pinned(new Buf(capped.length));
  const n = percentEncodingDecodeFaultTolerant(buf, capped, true, vecWriteAll);
  buf.truncate(n);
  return buf;
}

export function URLPathParse(decodedPathname: Bytes): URLPath {
  // The slicing below assumes a leading byte to skip.
  if (decodedPathname.length === 0) decodedPathname = letters("/");
  let questionMarkI: i32 = -1;
  let periodI: i32 = -1;
  let lastSlash: i32 = -1;
  let i: i32 = (decodedPathname.length - 1) | 0;
  while (i >= 0) {
    const c = decodedPathname[i];
    switch (c) {
      case ch("?"):
        questionMarkI = Math.max(questionMarkI, i);
        if (questionMarkI < periodI) periodI = -1;
        if (lastSlash > questionMarkI) lastSlash = -1;
        break;
      case ch("."):
        periodI = Math.max(periodI, i);
        break;
      case ch("/"):
        lastSlash = Math.max(lastSlash, i);
        break;
    }
    i = (i - 1) | 0;
  }
  if (lastSlash > periodI) periodI = -1;
  // .js.map
  //    ^
  let extname: Bytes;
  if (questionMarkI > -1 && periodI > -1) {
    periodI = (periodI + 1) | 0;
    extname = decodedPathname.subarray(periodI, questionMarkI);
  } else if (periodI > -1) {
    periodI = (periodI + 1) | 0;
    extname = decodedPathname.subarray(periodI);
  } else {
    extname = OF_TEXT_TABLE;
  }
  // `path` is the pathname without the leading byte and without the query
  // string. When the input begins with '?' the end index is 0, so clamp the
  // start to avoid a 1..0 slice.
  const pathEnd = questionMarkI < 0 ? decodedPathname.length : questionMarkI;
  let path = decodedPathname.subarray(Math.min(1, pathEnd), pathEnd);
  // For a source map (`foo.js.map`), strip the trailing `.map` so the path
  // names the mapped file — but only when an inner extension exists.
  if (isText(extname, "map") && path.length > 4) {
    const stripped = path.subarray(0, path.length - 4);
    if (containsChar(stripped, ch("."))) path = stripped;
  }
  return new URLPath(decodedPathname.length === 1 ? letters(".") : path, decodedPathname, decodedPathname.subarray(pathEnd));
}

export class MimeType implements Value {
  constructor(
    readonly value: Cow<Bytes, Pinned<Buf>>,
    readonly category: Category,
  ) {}

  clone(): MimeType {
    const cow = this.value;
    const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: cow.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
    return new MimeType(cow2, this.category);
  }

  static initComptime(str: Bytes, t: Category): MimeType {
    return new MimeType({ kind: CowKind.Borrowed, value: str }, t);
  }

  static init(str_: Bytes): MimeType {
    let str = str_;
    const slash = indexOfCharUsize(str, ch("/"));
    if (slash !== null) {
      const category_ = str.subarray(0, slash);
      if (category_.length === 0 || category_[0] === ch("*") || str.length <= slash + 1) return OTHER();
      str = str.subarray(slash + 1);
      const semicolon = indexOfCharUsize(str, ch(";"));
      if (semicolon !== null) str = str.subarray(0, semicolon);
      const len = category_.length;
      if (len === 11) {
        if (isText(category_, "application") && (isText(str, "json") || isText(str, "geo+json"))) return JSON();
        if (isText(str, "octet-stream")) return OTHER();
        if (isText(str, "wasm")) return WASM();
        return new MimeType({ kind: CowKind.Owned, value: pinned(Buf.of(str_)) }, Category.Application);
      }
      if (len === 4) {
        if (isText(category_, "font")) return new MimeType({ kind: CowKind.Owned, value: pinned(Buf.of(str_)) }, Category.Font);
        if (isText(category_, "text")) {
          if (isText(str, "css")) return CSS();
          if (isText(str, "html")) return HTML();
          if (isText(str, "javascript")) return JAVASCRIPT();
          if (isText(str, "plain")) return TEXT();
          return new MimeType({ kind: CowKind.Owned, value: pinned(Buf.of(str_)) }, Category.Text);
        }
      } else if (len === 5) {
        if (isText(category_, "image")) return new MimeType({ kind: CowKind.Owned, value: pinned(Buf.of(str_)) }, Category.Image);
        if (isText(category_, "audio")) return new MimeType({ kind: CowKind.Owned, value: pinned(Buf.of(str_)) }, Category.Audio);
        if (isText(category_, "video")) return new MimeType({ kind: CowKind.Owned, value: pinned(Buf.of(str_)) }, Category.Video);
      }
    }
    return new MimeType({ kind: CowKind.Owned, value: pinned(Buf.of(str_)) }, Category.Other);
  }
}

/** RFC 9110 §8.6 `1*DIGIT`, strictly: `null` for anything else, or a value that overflows `u64`. */
export function parseContentLengthStrict(value: Bytes): u64 | null {
  if (value.length === 0) return null;
  let n: u64 = 0n;
  for (const c of value) {
    if (!isAsciiDigit(c)) return null;
    const checkedMulU642 = checkedMulU64(n, 10n);
    if (checkedMulU642 === null) return null;
    const x = checkedAddU64(checkedMulU642, u64((c - ch("0")) & 255));
    if (x === null) return null;
    n = x;
  }
  return n;
}

export const enum CommonAbortReason {
  Timeout = 1,
  UserAbort,
  ConnectionClosed,
  RequestBodyTooLarge,
}

/** Perform weak comparison between two entity tags according to RFC 9110 Section 8.8.3.2 */
function weakMatch(tag: Bytes, isWeak: boolean, tag2: Bytes, isWeak2: boolean): boolean {
  "use inline";
  // For weak comparison, we only compare the opaque tag values, ignoring weak indicators
  return isSame(tag, tag2);
}

function compactToMimeType(self: string): MimeType {
  if (!isSame(mimeTypeListSlice(self), bytesOf(self))) unreachable();
  // `t!` wraps an unchecked `&'static str` literal and the compares are
  // runtime string equality (see the macro definition above for the caveats).
  if (self === mimeTypeListFromMimeLiteral("application/webassembly")) return WASM();
  if (self === mimeTypeListFromMimeLiteral("application/javascript")) return JAVASCRIPT();
  if (self === mimeTypeListFromMimeLiteral("application/json")) return JSON();
  if (self === mimeTypeListFromMimeLiteral("application/x-www-form-urlencoded"))
    return compactToMimeType(mimeTypeListFromMimeLiteral("application/x-www-form-urlencoded;charset=UTF-8"));
  if (self === mimeTypeListFromMimeLiteral("image/vnd.microsoft.icon")) return ICO();
  if (self === mimeTypeListFromMimeLiteral("text/css")) return CSS();
  if (self === mimeTypeListFromMimeLiteral("text/html")) return HTML();
  if (self === mimeTypeListFromMimeLiteral("text/javascript")) return JAVASCRIPT();
  if (self === mimeTypeListFromMimeLiteral("text/jsx")) return JAVASCRIPT();
  if (self === mimeTypeListFromMimeLiteral("text/plain")) return TEXT();
  const slice = mimeTypeListSlice(self);
  return new MimeType({ kind: CowKind.Borrowed, value: slice }, categoryFromTable(self));
}

/**
 * Format `hash` as a quoted RFC 9110 entity tag: `"` + 16 lowercase hex
 * digits (zero-padded) + `"`. Returns the written prefix of `buf`.
 */
export function format(hash: u64, buf: Bytes): Bytes {
  let cursor = buf;
  // Always emit exactly 16 hex chars (zero-padded); `{:x}` alone is
  // variable-width.
  const how = Formatter.with(1761607712, 16, null);
  const bytes = bytesOf(`"${how.number(hash.toString(16), "0x")}"`);
  const fits = Math.min(bytes.length, cursor.length);
  cursor.set(bytes.subarray(0, fits));
  cursor = cursor.subarray(fits);
  const len = 40 - cursor.length;
  return buf.subarray(0, len);
}

/** RFC 9110 §5.6.2 `tchar`. */
export function isTokenChar(c: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(c) || hasByte("!#$%&'*+-.^_`|~", c);
}

/** A response `:status`: three digits, 100 to 999, and never 101, which HTTP/2 and HTTP/3 don't have (RFC 9113 §8.6, RFC 9114 §4.5). */
export function parseStatusPseudoHeader(value: Bytes): u16 | null {
  if (!(
    value.length === 3 &&
    value[0] >= ch("1") &&
    value[0] <= ch("9") &&
    value[1] >= ch("0") &&
    value[1] <= ch("9") &&
    value[2] >= ch("0") &&
    value[2] <= ch("9")
  ))
    return null;
  const a = value[0];
  const b = value[1];
  const c = value[2];
  const status = ((a - ch("0")) & 255) * 100 + ((b - ch("0")) & 255) * 10 + ((c - ch("0")) & 255);
  return status !== 101 ? status : null;
}

export function appendToHeaders(bytes: Bytes, headers: Pinned<Headers>): void {
  "use inline";
  const hash = xxhash64(0n, bytes);
  const etagBuf = zeros(40);
  const etagStr = format(hash, etagBuf);
  headers.append(letters("etag"), etagStr);
}

function xxhash64(seed: u64, bytes: Bytes): u64 {
  return xxHash64Of(seed, bytes);
}

/**
 * Split an `If-None-Match` list into entity-tag fragments, honoring RFC 9110
 * DQUOTE boundaries: a comma inside an opaque-tag (e.g. `"ab,cd"`) is part of
 * the tag, not a list separator.
 */
class EntityTagSplit implements Value {
  constructor(
    public rest: Bytes,
    public done: boolean,
  ) {}

  next(this: Pinned<EntityTagSplit>): Bytes | null {
    if (this.done) return null;
    const bytes = this.rest;
    let inQuotes: boolean = false;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === ch('"')) {
        inQuotes = !inQuotes;
      } else if (b === ch(",") && !inQuotes) {
        const head = bytes.subarray(0, i);
        const tail = bytes.subarray(i);
        this.rest = tail.subarray(1);
        return head;
      }
    }
    this.done = true;
    return bytes;
  }
}

/**
 * Case-sensitive lookup of a full MIME string against the interned set
 * (`mime_type_list.txt`). A hit hands back the static spelling — and, for a
 * few, the canonical constant, see `Compact::to_mime_type` — so `Blob` can
 * hold it as `BlobContentType::Static`; anything else takes the copy path.
 */
export function internedName(name: Bytes): Bytes | null {
  "use inline";
  return sortedKeySlice(name, NAMES, BUCKETS);
}

function splitEntityTags(list: Bytes): Pinned<EntityTagSplit> {
  return new EntityTagSplit(list, false);
}

export function byNameStatic(name: Bytes): MimeType | null {
  const interned = sortedKeySlice(name, NAMES, BUCKETS);
  if (interned === null) return null;
  return isText(interned, "application/webassembly")
    ? WASM()
    : isText(interned, "application/javascript") || isText(interned, "text/javascript") || isText(interned, "text/jsx")
      ? JAVASCRIPT()
      : isText(interned, "application/json")
        ? JSON()
        : isText(interned, "application/x-www-form-urlencoded")
          ? new MimeType({ kind: CowKind.Borrowed, value: VALUE }, categoryFromInterned(VALUE))
          : isText(interned, "image/vnd.microsoft.icon")
            ? ICO()
            : isText(interned, "text/css")
              ? CSS()
              : isText(interned, "text/html")
                ? HTML()
                : isText(interned, "text/plain")
                  ? TEXT()
                  : new MimeType({ kind: CowKind.Borrowed, value: interned }, categoryFromInterned(interned));
}

const VALUE: Bytes = bytesOf("application/x-www-form-urlencoded;charset=UTF-8");

/**
 * RFC 9110 §13.1.1: evaluate `If-Match` using the strong comparison
 * (§8.8.3.2: both not weak and opaque-tags byte-equal). `*` is true for any
 * current representation. Returns `true` when the condition holds (continue);
 * `false` means respond 412.
 */
export function ifMatch(etag: Bytes | null, ifMatch2: Bytes): boolean {
  if (isText(trim(ifMatch2, letters(" \t")), "*")) return true;
  if (etag === null) return false;
  const ours = ETagParse(etag);
  if (ours.isWeak) return false;
  const iterator = splitEntityTags(ifMatch2);
  for (let tagStr = iterator.next(); tagStr !== null; tagStr = iterator.next()) {
    const parsed = ETagParse(tagStr);
    if (!parsed.isWeak && isSame(parsed.tag, ours.tag)) return true;
  }
  return false;
}

const EXTENSIONS_MAX_LEN: usize = 13;

const EXTENSIONS_MIN_LEN: usize = 1;

const SORTED_BUCKETS_EXTENSIONS: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [6, 6],
  [134, 70],
  [2402, 826],
  [3322, 0x420],
  [3607, 1113],
  [3769, 1140],
  [3909, 1160],
  [3997, 1171],
  [4069, 1179],
  [4079, 1180],
  [0x1010, 1183],
  [0x1010, 1183],
  [4125, 1184],
];

const SORTED_KEYS_EXTENSIONS: Bytes = bytesOf(
  "cfhpst7zacaiauawbzcccudpesezfhfmfog3gvgzhhinjsmambmdmemsn3nbncnqntp8plpmpsqtrarlrmrqrsscshsmsostt3tdtktrtsuuwgwmxmxoxzz1z2z3z4z5z6z7z81231km3ds3g23gp3mfaabaacaamaasabwaccaceacuadpaepafmafpageaifairaitamiamrapkaprarcarjascasfasmasoasxatcatxaviazfazsazvazwb16batbdfbdmbedbh2binblbbmibmpboxbozbpkbspbz2c4dc4fc4gc4pc4ucabcafcapcarcatcb7cbacbrcbtcbzccocctcdfcdxcdycercfscgmchmcifciicilcjsclaclpcmccmlcmpcmxcodcomcplcppcptcrdcrlcrtcrxcshcslcspcsscstcsvctscwwcxtcxxdaedafdbfdbkdcrdd2dddddfddsdebdefderdgcdicdirdisdjvdlldmgdmpdmsdnadocdotdpgdradscdtbdtddtsdvbdvidwddwfdwgdxfdxpdxrearedmedxei6elcemfemlemzeoleotepses3esaesfet3etxevaevyexeexiexpexrextez2ez3f4vf77f90fbsfcsfdffdtfg5fgdfh4fh5fh7fhcfigflifloflvflwflxflyfncforfpxfscfstftcftifvtfxpfzsg2wg3wgacgamgbrgcagdlgedgeogexggbggtghfgifgimglbgmlgmxgphgpxgqfgqsgregrvgsfgtmgtwgxfgxthalhbshddhdfhlphpshqxhtchtmhvdhvphvsi2gicciceicmicoicsiefifbifmigligmigsigxiifimgimpimsiniinkipkirmirpisoitpitsivpivujadjamjarjhcjlsjltjngjp2jpejpfjpgjphjpmjpxjsxjxrjxskarkeykfokiakmlkmzkneknpkonkprkptkspktrktxktzkwdkwtlbdlbeleslgrlhalnkloglrflrmltflualvplwplzhm13m14m1vm21m2am2vm3am3um4am4pm4sm4um4vmagmanmapmarmbkmc1mcdmdbmdimdxmfmmftmgpmgzmidmiemifmj2mjsmkamkdmksmkvmlpmmdmmfmmlmmrmngmnymovmp2mp3mp4mpcmpdmpempfmpgmpmmpnmppmptmpymqymrcmsfmsgmshmsimslmsmmspmtlmtsmusmvbmvtmwfmxfmxlmxsmxun-gnbpncxnfonlunmlnndnnsnnwnpxnscnsfntfnzboa2oa3oasobdobjodaodbodcodfodgodiodmodpodsodtogaoggogvogxopforgosfosmotcotfotgothotiotpotsottovaovfowloxtp10p12p7bp7cp7mp7rp7spacpaspawpbdpbmpcfpclpctpcxpdbpdepdfpempfapfbpfmpfrpfxpgmpgnpgpphppicpkgpkiplbplcplfplspmlpngpnmpotppdppmppspptpqaprcpreprfpsbpsdpsfptipubpvbpwnpyapyvqamqboqfxqpsqwdqwtqxbqxdqxlqxtramrarrasrdfrdzrepresrgbrifriprisrlcrldrmirmprmsrncrngroarp9rpmrsdrssrtfrtxruns3msafscdscmscqscssdasdcsddsdpsdwseaseesersfssfvsgisglsgmshfsidsigsilsissitsivskdskmskpsktslmslssltsmfsmismvsndsnfspcspfsplsppspqspxsqlsrcsrtsrusrxssessfstcstdstfstistkstlstrstwsubsussvcsvdsvgswaswfswisxcsxdsxgsxisxmsxwt38taotaptartclteitextfitfmtfxtgatiftmotpltpttratrmtsdtsvtsxttcttfttltwdtxdtxftxtu32u3dubjufdulxumjuriutzuvauvduvfuvguvhuviuvmuvpuvsuvtuvuuvvuvxuvzvcdvcfvcgvcsvcxvdivdsvhdvisvivvobvorvoxvsdvsfvssvstvswvtfvttvtuw3dwadwarwavwaxwbswcmwdbwdpwgtwifwkswmawmdwmfwmlwmvwmxwmzwpdwplwpswqdwriwrlwscwtbwvxx32x3dx_bx_txapxarxavxbdxbmxcaxcsxdfxdmxdpxdwxelxerxhtxifxlaxlcxlfxlmxlsxltxlwxmlxnsxopxpixplxpmxprxpsxpwxpxxsdxslxsmxulxvmxwdxyzyinymlympzazzipzirzmm3dml3gppaifcaiffapngatomavciavcsavifbdocbmmlbookbtifcdfxchatchrtclkkclkpclktclkwclkxcmdfconfcpiocsmlcurldartdfacdistdjvudocmdocxdotmdotxdrledsscdumpecmaefifemmaepubfcdtfitsflacfxplgdocgltfgramgtarh261h263h264hbciheicheifhej2heldhpglhpidhsj2htkehtmligesiotajadejavajispjnlpjodajpegjpg2jpgmjpgvjsonjxrajxrsjxscjxsijxsskdbxkpxxktx2lesslistluacm3u8madsmaeimboxmeshmetsmidimimemjp2mk3dmobimodsmp21mp2amp4amp4smp4vmpegmpg4mpgampkgmrcxmseqmstymtsxmusdmxmfmxmlnitfobgxodftogexopmloprcopusoxpspcappotmpotxppamppsmppsxpptmpptxptidramlrapdrelormvbroffrpssrpstrsatrusdsasssbmlscsssdkdsdkmseedsemasemdsemfsgmlsharshexsilosisxsitxsldmsldxslimsmilspdxspotssdlssmlstpxstpzstylsuspsvgztcaptexitextthmxtifftomltrigttmltwdsudebufdluomlurisurlsusdzuvvauvvduvvfuvvguvvhuvviuvvmuvvpuvvsuvvtuvvuuvvvuvvxuvvzvboxvmdkvrmlvxmlwadlwasmwbmpwebawebmwebpwmlcwmlswoffwsdlx3dbx3dvx3dzxamlxbapxencxfdfxfdlxlamxlsbxlsmxlsxxltmxltxxsltxspfxvmlyamlyangzirzacutcaheadbcpioblorbccxmlcdkeycdmiacdmiccdmidcdmiocdmiqcdxmlclassdcurldistzdtshdframegrxmlheicsheifshjsoninkmlipfixjson5latexmakermcurlmeta4moviemscmlmseedngdatomdocpagespclxlpcurlprovxscurlsfd-hshtmlsievesmzipstpxzu8dsnu8hdru8mdnu8msgustarvcardwbxmlwmlscwoff2x3dbzx3dvzxdsscxhtmlxhvmlbufferc11amcc11amzcoffeedeploygrampsgsheetjsonldjsonmlkarbonlasxmllink66mathmlonepkgonetmponetocosfpvgpkpassrsheetsenmlxsetpaysetregstylussv4crctagletvbox-ewebappatomcatatomsvccdbcmsggeojsongslidesinstalljardifflistafplostxmlnumbersonetoc2pkipathportpkgpskcxmlsensmlxsv4cpioswidtagteachertexinfotorrentappcachedatalessdavmountgnumericlist3820manifestmarkdownmetalinkmusicxmlunitywebwspolicyecelp4800ecelp7470ecelp9600emotionmlfe_launchlitcoffeercprofileteicorpuscryptonoteapplicationatomdeletedwebmanifestdisposition-n",
);

const SORTED_ORDER_EXTENSIONS: Lasting<u16[]> = [
  84, 259, 341, 676, 808, 929, 8, 14, 25, 51, 56, 82, 102, 162, 205, 243, 0x100, 271, 285, 287, 300, 337, 340, 356, 389, 428, 500, 0x1ff,
  517, 521, 579, 607, 608, 610, 621, 624, 684, 716, 721, 743, 759, 766, 782, 785, 798, 799, 813, 845, 870, 878, 896, 930, 938, 953, 961,
  965, 998, 1072, 1076, 1145, 1148, 1167, 1171, 1172, 1173, 1174, 1175, 1176, 1177, 1178, 0, 1, 3, 4, 5, 7, 9, 10, 11, 12, 13, 15, 16, 17,
  19, 20, 21, 22, 23, 26, 29, 30, 31, 32, 33, 37, 38, 39, 40, 41, 42, 43, 44, 45, 50, 54, 57, 58, 59, 60, 61, 62, 64, 65, 67, 68, 69, 70,
  72, 74, 76, 77, 78, 79, 83, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 103, 104, 107, 115, 117, 118, 119, 120, 122,
  124, 125, 126, 127, 128, 135, 136, 138, 139, 140, 141, 143, 146, 147, 148, 149, 150, 151, 152, 154, 155, 157, 158, 159, 160, 161, 164,
  165, 166, 167, 168, 172, 173, 174, 176, 177, 178, 179, 180, 181, 183, 185, 186, 187, 188, 192, 194, 195, 196, 197, 198, 199, 202, 206,
  207, 209, 211, 212, 213, 216, 217, 218, 219, 220, 221, 222, 223, 224, 229, 230, 232, 233, 234, 235, 238, 239, 240, 241, 244, 245, 246,
  247, 248, 249, 250, 251, 252, 253, 254, 255, 0x101, 0x102, 0x104, 261, 262, 263, 265, 266, 267, 269, 270, 0x110, 273, 274, 275, 276, 279,
  280, 281, 282, 283, 284, 286, 0x120, 289, 291, 292, 293, 294, 295, 296, 298, 299, 301, 302, 303, 304, 305, 306, 308, 309, 311, 312, 313,
  314, 315, 316, 317, 319, 0x140, 322, 323, 324, 325, 328, 329, 331, 335, 336, 338, 339, 345, 347, 348, 349, 358, 361, 362, 364, 366, 368,
  369, 370, 371, 372, 373, 374, 375, 376, 377, 378, 379, 381, 382, 383, 0x180, 385, 386, 387, 388, 390, 391, 396, 397, 398, 399, 400, 401,
  402, 403, 404, 406, 407, 410, 412, 413, 414, 417, 418, 420, 421, 425, 426, 427, 433, 434, 437, 441, 444, 445, 446, 447, 448, 449, 450,
  451, 452, 453, 455, 456, 457, 459, 460, 461, 464, 465, 466, 468, 469, 475, 476, 478, 479, 480, 481, 483, 484, 485, 486, 487, 488, 489,
  490, 491, 492, 493, 495, 496, 497, 498, 499, 503, 505, 507, 508, 0x200, 0x202, 515, 518, 519, 0x208, 526, 527, 0x210, 529, 530, 532, 533,
  535, 537, 539, 540, 541, 542, 543, 0x220, 545, 546, 547, 548, 549, 552, 554, 557, 558, 562, 563, 564, 566, 567, 571, 572, 573, 574, 575,
  0x240, 577, 583, 584, 585, 586, 587, 588, 589, 591, 592, 594, 597, 598, 599, 600, 601, 604, 605, 606, 609, 611, 612, 615, 616, 617, 618,
  619, 620, 622, 623, 625, 627, 628, 629, 630, 631, 633, 634, 635, 636, 637, 639, 0x280, 641, 642, 643, 644, 645, 647, 648, 649, 655, 659,
  660, 662, 663, 664, 665, 666, 667, 668, 669, 670, 671, 672, 673, 675, 677, 678, 679, 680, 681, 682, 683, 685, 687, 688, 689, 690, 692,
  693, 695, 697, 698, 699, 700, 701, 702, 703, 704, 705, 706, 707, 708, 709, 710, 711, 712, 713, 717, 718, 719, 720, 722, 723, 724, 726,
  730, 731, 732, 735, 738, 739, 740, 741, 744, 745, 746, 748, 750, 751, 752, 753, 754, 755, 756, 757, 758, 760, 761, 762, 763, 764, 765,
  767, 770, 771, 773, 774, 776, 777, 778, 779, 780, 781, 783, 784, 786, 787, 788, 790, 791, 792, 794, 795, 801, 803, 804, 805, 806, 809,
  810, 814, 815, 816, 817, 820, 821, 822, 825, 826, 827, 828, 835, 839, 840, 841, 842, 843, 848, 850, 852, 853, 855, 857, 859, 860, 861,
  862, 863, 867, 868, 869, 871, 872, 874, 876, 877, 879, 881, 882, 884, 885, 886, 887, 888, 889, 890, 891, 893, 894, 897, 898, 899, 900,
  901, 902, 906, 907, 910, 911, 915, 916, 917, 919, 920, 921, 923, 924, 925, 926, 927, 928, 931, 933, 934, 935, 937, 940, 942, 946, 947,
  948, 949, 951, 954, 959, 960, 962, 964, 967, 968, 966, 969, 970, 971, 973, 975, 976, 977, 978, 979, 984, 986, 988, 989, 992, 997, 999,
  1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 0x401, 0x402, 1030, 1031, 0x408, 1033, 1034, 1035, 1036, 1037, 1038,
  1039, 1041, 1042, 1043, 1045, 1046, 1047, 1048, 1049, 1050, 1051, 1052, 1054, 1055, 1057, 1059, 1060, 1062, 1064, 1065, 1066, 1073, 1074,
  1075, 1077, 1078, 1079, 1080, 1084, 1085, 1086, 1089, 1090, 1091, 1092, 1093, 1094, 1095, 1098, 1099, 1102, 1103, 1100, 1101, 1110, 1111,
  1112, 1114, 1115, 1116, 1117, 1118, 1119, 1120, 1122, 1123, 1125, 1128, 1131, 1132, 1134, 1135, 1136, 1137, 1141, 1144, 1146, 1147, 1149,
  1150, 1151, 0x480, 1153, 1154, 1155, 1156, 1157, 1158, 1160, 1162, 1163, 1165, 1166, 1169, 957, 1170, 1179, 1180, 1181, 1183, 2, 6, 27,
  28, 34, 46, 52, 53, 55, 66, 73, 75, 80, 108, 121, 123, 130, 131, 132, 133, 134, 137, 144, 145, 156, 163, 169, 184, 190, 193, 200, 201,
  203, 204, 208, 210, 215, 228, 231, 236, 242, 0x108, 277, 278, 297, 307, 318, 326, 334, 342, 343, 344, 346, 350, 352, 354, 355, 359, 360,
  363, 365, 367, 380, 394, 405, 409, 411, 415, 416, 419, 422, 423, 424, 429, 435, 436, 438, 439, 440, 443, 454, 458, 467, 471, 482, 494,
  501, 502, 0x201, 522, 525, 531, 534, 536, 538, 550, 551, 555, 556, 559, 560, 561, 565, 568, 569, 570, 578, 582, 590, 593, 595, 602, 603,
  614, 632, 638, 646, 656, 657, 658, 674, 691, 727, 728, 729, 733, 734, 736, 737, 749, 0x300, 769, 775, 789, 793, 796, 797, 800, 807, 811,
  812, 818, 823, 824, 829, 830, 831, 832, 844, 846, 847, 854, 856, 858, 864, 865, 866, 873, 880, 883, 892, 895, 903, 905, 908, 912, 918,
  936, 943, 945, 950, 952, 955, 963, 972, 974, 985, 987, 991, 993, 994, 995, 1011, 1012, 1013, 1014, 1015, 1016, 1017, 1018, 1019, 1020,
  1021, 1022, 0x3ff, 0x400, 0x404, 0x410, 1044, 1053, 0x420, 1058, 1061, 1067, 1069, 1071, 1081, 1082, 1087, 1096, 1104, 1106, 1108, 1109,
  1113, 1124, 1126, 1127, 1133, 1138, 1139, 1140, 1142, 1143, 1159, 1161, 1164, 956, 1168, 1182, 18, 24, 63, 71, 105, 109, 110, 111, 112,
  113, 114, 116, 129, 175, 191, 214, 290, 330, 351, 353, 357, 392, 395, 430, 463, 504, 0x204, 523, 553, 580, 581, 613, 650, 686, 694, 696,
  742, 819, 838, 849, 851, 875, 904, 980, 981, 982, 983, 996, 1029, 1063, 1083, 0x440, 1105, 1107, 1121, 1129, 1130, 81, 85, 86, 142, 182,
  327, 332, 431, 432, 442, 462, 470, 510, 651, 652, 653, 661, 715, 802, 833, 836, 837, 909, 914, 932, 1027, 1068, 47, 49, 106, 310, 333,
  393, 408, 473, 477, 626, 654, 714, 725, 747, 834, 913, 922, 939, 944, 958, 35, 170, 171, 321, 472, 506, 509, 524, 596, 990, 1097, 225,
  226, 227, 237, 268, 474, 772, 941, 153, 36, 48, 1070, 189,
];

const VALUES_EXTENSIONS: Lasting<string[]> = [
  mimeTypeListFromMimeLiteral("application/vnd.lotus-1-2-3"),
  mimeTypeListFromMimeLiteral("application/vnd.1000minds.decision-model+xml"),
  mimeTypeListFromMimeLiteral("text/vnd.in3d.3dml"),
  mimeTypeListFromMimeLiteral("image/x-3ds"),
  mimeTypeListFromMimeLiteral("video/3gpp2"),
  mimeTypeListFromMimeLiteral("video/3gpp"),
  mimeTypeListFromMimeLiteral("video/3gpp"),
  mimeTypeListFromMimeLiteral("model/3mf"),
  mimeTypeListFromMimeLiteral("application/x-7z-compressed"),
  mimeTypeListFromMimeLiteral("application/x-authorware-bin"),
  mimeTypeListFromMimeLiteral("audio/x-aac"),
  mimeTypeListFromMimeLiteral("application/x-authorware-map"),
  mimeTypeListFromMimeLiteral("application/x-authorware-seg"),
  mimeTypeListFromMimeLiteral("application/x-abiword"),
  mimeTypeListFromMimeLiteral("application/vnd.nokia.n-gage.ac+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.americandynamics.acc"),
  mimeTypeListFromMimeLiteral("application/x-ace-compressed"),
  mimeTypeListFromMimeLiteral("application/vnd.acucobol"),
  mimeTypeListFromMimeLiteral("application/vnd.acucorp"),
  mimeTypeListFromMimeLiteral("audio/adpcm"),
  mimeTypeListFromMimeLiteral("application/vnd.audiograph"),
  mimeTypeListFromMimeLiteral("application/x-font-type1"),
  mimeTypeListFromMimeLiteral("application/vnd.ibm.modcap"),
  mimeTypeListFromMimeLiteral("application/vnd.age"),
  mimeTypeListFromMimeLiteral("application/vnd.ahead.space"),
  mimeTypeListFromMimeLiteral("application/postscript"),
  mimeTypeListFromMimeLiteral("audio/x-aiff"),
  mimeTypeListFromMimeLiteral("audio/x-aiff"),
  mimeTypeListFromMimeLiteral("audio/x-aiff"),
  mimeTypeListFromMimeLiteral("application/vnd.adobe.air-application-installer-package+zip"),
  mimeTypeListFromMimeLiteral("application/vnd.dvb.ait"),
  mimeTypeListFromMimeLiteral("application/vnd.amiga.ami"),
  mimeTypeListFromMimeLiteral("audio/amr"),
  mimeTypeListFromMimeLiteral("application/vnd.android.package-archive"),
  mimeTypeListFromMimeLiteral("image/apng"),
  mimeTypeListFromMimeLiteral("text/cache-manifest"),
  mimeTypeListFromMimeLiteral("application/x-ms-application"),
  mimeTypeListFromMimeLiteral("application/vnd.lotus-approach"),
  mimeTypeListFromMimeLiteral("application/x-freearc"),
  mimeTypeListFromMimeLiteral("application/x-arj"),
  mimeTypeListFromMimeLiteral("application/pgp-signature"),
  mimeTypeListFromMimeLiteral("video/x-ms-asf"),
  mimeTypeListFromMimeLiteral("text/x-asm"),
  mimeTypeListFromMimeLiteral("application/vnd.accpac.simply.aso"),
  mimeTypeListFromMimeLiteral("video/x-ms-asf"),
  mimeTypeListFromMimeLiteral("application/vnd.acucorp"),
  mimeTypeListFromMimeLiteral("application/atom+xml"),
  mimeTypeListFromMimeLiteral("application/atomcat+xml"),
  mimeTypeListFromMimeLiteral("application/atomdeleted+xml"),
  mimeTypeListFromMimeLiteral("application/atomsvc+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.antix.game-component"),
  mimeTypeListFromMimeLiteral("audio/basic"),
  mimeTypeListFromMimeLiteral("image/avci"),
  mimeTypeListFromMimeLiteral("image/avcs"),
  mimeTypeListFromMimeLiteral("video/x-msvideo"),
  mimeTypeListFromMimeLiteral("image/avif"),
  mimeTypeListFromMimeLiteral("application/applixware"),
  mimeTypeListFromMimeLiteral("application/vnd.airzip.filesecure.azf"),
  mimeTypeListFromMimeLiteral("application/vnd.airzip.filesecure.azs"),
  mimeTypeListFromMimeLiteral("image/vnd.airzip.accelerator.azv"),
  mimeTypeListFromMimeLiteral("application/vnd.amazon.ebook"),
  mimeTypeListFromMimeLiteral("image/vnd.pco.b16"),
  mimeTypeListFromMimeLiteral("application/x-msdownload"),
  mimeTypeListFromMimeLiteral("application/x-bcpio"),
  mimeTypeListFromMimeLiteral("application/x-font-bdf"),
  mimeTypeListFromMimeLiteral("application/vnd.syncml.dm+wbxml"),
  mimeTypeListFromMimeLiteral("application/x-bdoc"),
  mimeTypeListFromMimeLiteral("application/vnd.realvnc.bed"),
  mimeTypeListFromMimeLiteral("application/vnd.fujitsu.oasysprs"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/x-blorb"),
  mimeTypeListFromMimeLiteral("application/x-blorb"),
  mimeTypeListFromMimeLiteral("application/vnd.bmi"),
  mimeTypeListFromMimeLiteral("application/vnd.balsamiq.bmml+xml"),
  mimeTypeListFromMimeLiteral("image/x-ms-bmp"),
  mimeTypeListFromMimeLiteral("application/vnd.framemaker"),
  mimeTypeListFromMimeLiteral("application/vnd.previewsystems.box"),
  mimeTypeListFromMimeLiteral("application/x-bzip2"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("model/vnd.valve.source.compiled-map"),
  mimeTypeListFromMimeLiteral("image/prs.btif"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/x-bzip"),
  mimeTypeListFromMimeLiteral("application/x-bzip2"),
  mimeTypeListFromMimeLiteral("text/x-c"),
  mimeTypeListFromMimeLiteral("application/vnd.cluetrust.cartomobile-config"),
  mimeTypeListFromMimeLiteral("application/vnd.cluetrust.cartomobile-config-pkg"),
  mimeTypeListFromMimeLiteral("application/vnd.clonk.c4group"),
  mimeTypeListFromMimeLiteral("application/vnd.clonk.c4group"),
  mimeTypeListFromMimeLiteral("application/vnd.clonk.c4group"),
  mimeTypeListFromMimeLiteral("application/vnd.clonk.c4group"),
  mimeTypeListFromMimeLiteral("application/vnd.clonk.c4group"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-cab-compressed"),
  mimeTypeListFromMimeLiteral("audio/x-caf"),
  mimeTypeListFromMimeLiteral("application/vnd.tcpdump.pcap"),
  mimeTypeListFromMimeLiteral("application/vnd.curl.car"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-pki.seccat"),
  mimeTypeListFromMimeLiteral("application/x-cbr"),
  mimeTypeListFromMimeLiteral("application/x-cbr"),
  mimeTypeListFromMimeLiteral("application/x-cbr"),
  mimeTypeListFromMimeLiteral("application/x-cbr"),
  mimeTypeListFromMimeLiteral("application/x-cbr"),
  mimeTypeListFromMimeLiteral("text/x-c"),
  mimeTypeListFromMimeLiteral("application/x-cocoa"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("application/ccxml+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.contact.cmsg"),
  mimeTypeListFromMimeLiteral("application/x-netcdf"),
  mimeTypeListFromMimeLiteral("application/cdfx+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.mediastation.cdkey"),
  mimeTypeListFromMimeLiteral("application/cdmi-capability"),
  mimeTypeListFromMimeLiteral("application/cdmi-container"),
  mimeTypeListFromMimeLiteral("application/cdmi-domain"),
  mimeTypeListFromMimeLiteral("application/cdmi-object"),
  mimeTypeListFromMimeLiteral("application/cdmi-queue"),
  mimeTypeListFromMimeLiteral("chemical/x-cdx"),
  mimeTypeListFromMimeLiteral("application/vnd.chemdraw+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.cinderella"),
  mimeTypeListFromMimeLiteral("application/pkix-cert"),
  mimeTypeListFromMimeLiteral("application/x-cfs-compressed"),
  mimeTypeListFromMimeLiteral("image/cgm"),
  mimeTypeListFromMimeLiteral("application/x-chat"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-htmlhelp"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kchart"),
  mimeTypeListFromMimeLiteral("chemical/x-cif"),
  mimeTypeListFromMimeLiteral("application/vnd.anser-web-certificate-issue-initiation"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-artgalry"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("application/vnd.claymore"),
  mimeTypeListFromMimeLiteral("application/java-vm"),
  mimeTypeListFromMimeLiteral("application/vnd.crick.clicker.keyboard"),
  mimeTypeListFromMimeLiteral("application/vnd.crick.clicker.palette"),
  mimeTypeListFromMimeLiteral("application/vnd.crick.clicker.template"),
  mimeTypeListFromMimeLiteral("application/vnd.crick.clicker.wordbank"),
  mimeTypeListFromMimeLiteral("application/vnd.crick.clicker"),
  mimeTypeListFromMimeLiteral("application/x-msclip"),
  mimeTypeListFromMimeLiteral("application/vnd.cosmocaller"),
  mimeTypeListFromMimeLiteral("chemical/x-cmdf"),
  mimeTypeListFromMimeLiteral("chemical/x-cml"),
  mimeTypeListFromMimeLiteral("application/vnd.yellowriver-custom-menu"),
  mimeTypeListFromMimeLiteral("image/x-cmx"),
  mimeTypeListFromMimeLiteral("application/vnd.rim.cod"),
  mimeTypeListFromMimeLiteral("text/coffeescript"),
  mimeTypeListFromMimeLiteral("application/x-msdownload"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("application/x-cpio"),
  mimeTypeListFromMimeLiteral("application/cpl+xml"),
  mimeTypeListFromMimeLiteral("text/x-c"),
  mimeTypeListFromMimeLiteral("application/mac-compactpro"),
  mimeTypeListFromMimeLiteral("application/x-mscardfile"),
  mimeTypeListFromMimeLiteral("application/pkix-crl"),
  mimeTypeListFromMimeLiteral("application/x-x509-ca-cert"),
  mimeTypeListFromMimeLiteral("application/x-chrome-extension"),
  mimeTypeListFromMimeLiteral("application/vnd.rig.cryptonote"),
  mimeTypeListFromMimeLiteral("application/x-csh"),
  mimeTypeListFromMimeLiteral("application/vnd.citationstyles.style+xml"),
  mimeTypeListFromMimeLiteral("chemical/x-csml"),
  mimeTypeListFromMimeLiteral("application/vnd.commonspace"),
  mimeTypeListFromMimeLiteral("text/css"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("text/csv"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("application/cu-seeme"),
  mimeTypeListFromMimeLiteral("text/vnd.curl"),
  mimeTypeListFromMimeLiteral("application/prs.cww"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("text/x-c"),
  mimeTypeListFromMimeLiteral("model/vnd.collada+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.mobius.daf"),
  mimeTypeListFromMimeLiteral("application/vnd.dart"),
  mimeTypeListFromMimeLiteral("application/vnd.fdsn.seed"),
  mimeTypeListFromMimeLiteral("application/davmount+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.dbf"),
  mimeTypeListFromMimeLiteral("application/docbook+xml"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("text/vnd.curl.dcurl"),
  mimeTypeListFromMimeLiteral("application/vnd.oma.dd2+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.fujixerox.ddd"),
  mimeTypeListFromMimeLiteral("application/vnd.syncml.dmddf+xml"),
  mimeTypeListFromMimeLiteral("image/vnd.ms-dds"),
  mimeTypeListFromMimeLiteral("application/x-debian-package"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/x-x509-ca-cert"),
  mimeTypeListFromMimeLiteral("application/vnd.dreamfactory"),
  mimeTypeListFromMimeLiteral("application/x-dgc-compressed"),
  mimeTypeListFromMimeLiteral("text/x-c"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("application/vnd.mobius.dis"),
  mimeTypeListFromMimeLiteral("message/disposition-notification"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("image/vnd.djvu"),
  mimeTypeListFromMimeLiteral("image/vnd.djvu"),
  mimeTypeListFromMimeLiteral("application/x-msdownload"),
  mimeTypeListFromMimeLiteral("application/x-apple-diskimage"),
  mimeTypeListFromMimeLiteral("application/vnd.tcpdump.pcap"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/vnd.dna"),
  mimeTypeListFromMimeLiteral("application/msword"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-word.document.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
  mimeTypeListFromMimeLiteral("application/msword"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-word.template.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.wordprocessingml.template"),
  mimeTypeListFromMimeLiteral("application/vnd.osgi.dp"),
  mimeTypeListFromMimeLiteral("application/vnd.dpgraph"),
  mimeTypeListFromMimeLiteral("audio/vnd.dra"),
  mimeTypeListFromMimeLiteral("image/dicom-rle"),
  mimeTypeListFromMimeLiteral("text/prs.lines.tag"),
  mimeTypeListFromMimeLiteral("application/dssc+der"),
  mimeTypeListFromMimeLiteral("application/x-dtbook+xml"),
  mimeTypeListFromMimeLiteral("application/xml-dtd"),
  mimeTypeListFromMimeLiteral("audio/vnd.dts"),
  mimeTypeListFromMimeLiteral("audio/vnd.dts.hd"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("video/vnd.dvb.file"),
  mimeTypeListFromMimeLiteral("application/x-dvi"),
  mimeTypeListFromMimeLiteral("application/atsc-dwd+xml"),
  mimeTypeListFromMimeLiteral("model/vnd.dwf"),
  mimeTypeListFromMimeLiteral("image/vnd.dwg"),
  mimeTypeListFromMimeLiteral("image/vnd.dxf"),
  mimeTypeListFromMimeLiteral("application/vnd.spotfire.dxp"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("application/java-archive"),
  mimeTypeListFromMimeLiteral("audio/vnd.nuera.ecelp4800"),
  mimeTypeListFromMimeLiteral("audio/vnd.nuera.ecelp7470"),
  mimeTypeListFromMimeLiteral("audio/vnd.nuera.ecelp9600"),
  mimeTypeListFromMimeLiteral("application/ecmascript"),
  mimeTypeListFromMimeLiteral("application/vnd.novadigm.edm"),
  mimeTypeListFromMimeLiteral("application/vnd.novadigm.edx"),
  mimeTypeListFromMimeLiteral("application/vnd.picsel"),
  mimeTypeListFromMimeLiteral("application/vnd.pg.osasli"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("image/emf"),
  mimeTypeListFromMimeLiteral("message/rfc822"),
  mimeTypeListFromMimeLiteral("application/emma+xml"),
  mimeTypeListFromMimeLiteral("application/emotionml+xml"),
  mimeTypeListFromMimeLiteral("application/x-msmetafile"),
  mimeTypeListFromMimeLiteral("audio/vnd.digital-winds"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-fontobject"),
  mimeTypeListFromMimeLiteral("application/postscript"),
  mimeTypeListFromMimeLiteral("application/epub+zip"),
  mimeTypeListFromMimeLiteral("application/ecmascript"),
  mimeTypeListFromMimeLiteral("application/vnd.eszigno3+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.osgi.subsystem"),
  mimeTypeListFromMimeLiteral("application/vnd.epson.esf"),
  mimeTypeListFromMimeLiteral("application/vnd.eszigno3+xml"),
  mimeTypeListFromMimeLiteral("text/x-setext"),
  mimeTypeListFromMimeLiteral("application/x-eva"),
  mimeTypeListFromMimeLiteral("application/x-envoy"),
  mimeTypeListFromMimeLiteral("application/x-msdownload"),
  mimeTypeListFromMimeLiteral("application/exi"),
  mimeTypeListFromMimeLiteral("application/express"),
  mimeTypeListFromMimeLiteral("image/aces"),
  mimeTypeListFromMimeLiteral("application/vnd.novadigm.ext"),
  mimeTypeListFromMimeLiteral("application/andrew-inset"),
  mimeTypeListFromMimeLiteral("application/vnd.ezpix-album"),
  mimeTypeListFromMimeLiteral("application/vnd.ezpix-package"),
  mimeTypeListFromMimeLiteral("text/x-fortran"),
  mimeTypeListFromMimeLiteral("video/x-f4v"),
  mimeTypeListFromMimeLiteral("text/x-fortran"),
  mimeTypeListFromMimeLiteral("text/x-fortran"),
  mimeTypeListFromMimeLiteral("image/vnd.fastbidsheet"),
  mimeTypeListFromMimeLiteral("application/vnd.adobe.formscentral.fcdt"),
  mimeTypeListFromMimeLiteral("application/vnd.isac.fcs"),
  mimeTypeListFromMimeLiteral("application/vnd.fdf"),
  mimeTypeListFromMimeLiteral("application/fdt+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.denovo.fcselayout-link"),
  mimeTypeListFromMimeLiteral("application/vnd.fujitsu.oasysgp"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("image/x-freehand"),
  mimeTypeListFromMimeLiteral("image/x-freehand"),
  mimeTypeListFromMimeLiteral("image/x-freehand"),
  mimeTypeListFromMimeLiteral("image/x-freehand"),
  mimeTypeListFromMimeLiteral("image/x-freehand"),
  mimeTypeListFromMimeLiteral("application/x-xfig"),
  mimeTypeListFromMimeLiteral("image/fits"),
  mimeTypeListFromMimeLiteral("audio/x-flac"),
  mimeTypeListFromMimeLiteral("video/x-fli"),
  mimeTypeListFromMimeLiteral("application/vnd.micrografx.flo"),
  mimeTypeListFromMimeLiteral("video/x-flv"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kivio"),
  mimeTypeListFromMimeLiteral("text/vnd.fmi.flexstor"),
  mimeTypeListFromMimeLiteral("text/vnd.fly"),
  mimeTypeListFromMimeLiteral("application/vnd.framemaker"),
  mimeTypeListFromMimeLiteral("application/vnd.frogans.fnc"),
  mimeTypeListFromMimeLiteral("application/vnd.software602.filler.form+xml"),
  mimeTypeListFromMimeLiteral("text/x-fortran"),
  mimeTypeListFromMimeLiteral("image/vnd.fpx"),
  mimeTypeListFromMimeLiteral("application/vnd.framemaker"),
  mimeTypeListFromMimeLiteral("application/vnd.fsc.weblaunch"),
  mimeTypeListFromMimeLiteral("image/vnd.fst"),
  mimeTypeListFromMimeLiteral("application/vnd.fluxtime.clip"),
  mimeTypeListFromMimeLiteral("application/vnd.anser-web-funds-transfer-initiation"),
  mimeTypeListFromMimeLiteral("video/vnd.fvt"),
  mimeTypeListFromMimeLiteral("application/vnd.adobe.fxp"),
  mimeTypeListFromMimeLiteral("application/vnd.adobe.fxp"),
  mimeTypeListFromMimeLiteral("application/vnd.fuzzysheet"),
  mimeTypeListFromMimeLiteral("application/vnd.geoplan"),
  mimeTypeListFromMimeLiteral("image/g3fax"),
  mimeTypeListFromMimeLiteral("application/vnd.geospace"),
  mimeTypeListFromMimeLiteral("application/vnd.groove-account"),
  mimeTypeListFromMimeLiteral("application/x-tads"),
  mimeTypeListFromMimeLiteral("application/rpki-ghostbusters"),
  mimeTypeListFromMimeLiteral("application/x-gca-compressed"),
  mimeTypeListFromMimeLiteral("model/vnd.gdl"),
  mimeTypeListFromMimeLiteral("application/vnd.google-apps.document"),
  mimeTypeListFromMimeLiteral("text/vnd.familysearch.gedcom"),
  mimeTypeListFromMimeLiteral("application/vnd.dynageo"),
  mimeTypeListFromMimeLiteral("application/geo+json"),
  mimeTypeListFromMimeLiteral("application/vnd.geometry-explorer"),
  mimeTypeListFromMimeLiteral("application/vnd.geogebra.file"),
  mimeTypeListFromMimeLiteral("application/vnd.geogebra.tool"),
  mimeTypeListFromMimeLiteral("application/vnd.groove-help"),
  mimeTypeListFromMimeLiteral("image/gif"),
  mimeTypeListFromMimeLiteral("application/vnd.groove-identity-message"),
  mimeTypeListFromMimeLiteral("model/gltf-binary"),
  mimeTypeListFromMimeLiteral("model/gltf+json"),
  mimeTypeListFromMimeLiteral("application/gml+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.gmx"),
  mimeTypeListFromMimeLiteral("application/x-gnumeric"),
  mimeTypeListFromMimeLiteral("application/vnd.flographit"),
  mimeTypeListFromMimeLiteral("application/gpx+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.grafeq"),
  mimeTypeListFromMimeLiteral("application/vnd.grafeq"),
  mimeTypeListFromMimeLiteral("application/srgs"),
  mimeTypeListFromMimeLiteral("application/x-gramps-xml"),
  mimeTypeListFromMimeLiteral("application/vnd.geometry-explorer"),
  mimeTypeListFromMimeLiteral("application/vnd.groove-injector"),
  mimeTypeListFromMimeLiteral("application/srgs+xml"),
  mimeTypeListFromMimeLiteral("application/x-font-ghostscript"),
  mimeTypeListFromMimeLiteral("application/vnd.google-apps.spreadsheet"),
  mimeTypeListFromMimeLiteral("application/vnd.google-apps.presentation"),
  mimeTypeListFromMimeLiteral("application/x-gtar"),
  mimeTypeListFromMimeLiteral("application/vnd.groove-tool-message"),
  mimeTypeListFromMimeLiteral("model/vnd.gtw"),
  mimeTypeListFromMimeLiteral("text/vnd.graphviz"),
  mimeTypeListFromMimeLiteral("application/gxf"),
  mimeTypeListFromMimeLiteral("application/vnd.geonext"),
  mimeTypeListFromMimeLiteral("application/gzip"),
  mimeTypeListFromMimeLiteral("text/x-c"),
  mimeTypeListFromMimeLiteral("video/h261"),
  mimeTypeListFromMimeLiteral("video/h263"),
  mimeTypeListFromMimeLiteral("video/h264"),
  mimeTypeListFromMimeLiteral("application/vnd.hal+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.hbci"),
  mimeTypeListFromMimeLiteral("text/x-handlebars-template"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-hdd"),
  mimeTypeListFromMimeLiteral("application/x-hdf"),
  mimeTypeListFromMimeLiteral("image/heic"),
  mimeTypeListFromMimeLiteral("image/heic-sequence"),
  mimeTypeListFromMimeLiteral("image/heif"),
  mimeTypeListFromMimeLiteral("image/heif-sequence"),
  mimeTypeListFromMimeLiteral("image/hej2k"),
  mimeTypeListFromMimeLiteral("application/atsc-held+xml"),
  mimeTypeListFromMimeLiteral("text/x-c"),
  mimeTypeListFromMimeLiteral("application/hjson"),
  mimeTypeListFromMimeLiteral("application/winhlp"),
  mimeTypeListFromMimeLiteral("application/vnd.hp-hpgl"),
  mimeTypeListFromMimeLiteral("application/vnd.hp-hpid"),
  mimeTypeListFromMimeLiteral("application/vnd.hp-hps"),
  mimeTypeListFromMimeLiteral("application/mac-binhex40"),
  mimeTypeListFromMimeLiteral("image/hsj2"),
  mimeTypeListFromMimeLiteral("text/x-component"),
  mimeTypeListFromMimeLiteral("application/vnd.kenameaapp"),
  mimeTypeListFromMimeLiteral("text/html"),
  mimeTypeListFromMimeLiteral("text/html"),
  mimeTypeListFromMimeLiteral("application/vnd.yamaha.hv-dic"),
  mimeTypeListFromMimeLiteral("application/vnd.yamaha.hv-voice"),
  mimeTypeListFromMimeLiteral("application/vnd.yamaha.hv-script"),
  mimeTypeListFromMimeLiteral("application/vnd.intergeo"),
  mimeTypeListFromMimeLiteral("application/vnd.iccprofile"),
  mimeTypeListFromMimeLiteral("x-conference/x-cooltalk"),
  mimeTypeListFromMimeLiteral("application/vnd.iccprofile"),
  mimeTypeListFromMimeLiteral("image/x-icon"),
  mimeTypeListFromMimeLiteral("text/calendar"),
  mimeTypeListFromMimeLiteral("image/ief"),
  mimeTypeListFromMimeLiteral("text/calendar"),
  mimeTypeListFromMimeLiteral("application/vnd.shana.informed.formdata"),
  mimeTypeListFromMimeLiteral("model/iges"),
  mimeTypeListFromMimeLiteral("application/vnd.igloader"),
  mimeTypeListFromMimeLiteral("application/vnd.insors.igm"),
  mimeTypeListFromMimeLiteral("model/iges"),
  mimeTypeListFromMimeLiteral("application/vnd.micrografx.igx"),
  mimeTypeListFromMimeLiteral("application/vnd.shana.informed.interchange"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/vnd.accpac.simply.imp"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-ims"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("application/inkml+xml"),
  mimeTypeListFromMimeLiteral("application/inkml+xml"),
  mimeTypeListFromMimeLiteral("application/x-install-instructions"),
  mimeTypeListFromMimeLiteral("application/vnd.astraea-software.iota"),
  mimeTypeListFromMimeLiteral("application/ipfix"),
  mimeTypeListFromMimeLiteral("application/vnd.shana.informed.package"),
  mimeTypeListFromMimeLiteral("application/vnd.ibm.rights-management"),
  mimeTypeListFromMimeLiteral("application/vnd.irepository.package+xml"),
  mimeTypeListFromMimeLiteral("application/x-iso9660-image"),
  mimeTypeListFromMimeLiteral("application/vnd.shana.informed.formtemplate"),
  mimeTypeListFromMimeLiteral("application/its+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.immervision-ivp"),
  mimeTypeListFromMimeLiteral("application/vnd.immervision-ivu"),
  mimeTypeListFromMimeLiteral("text/vnd.sun.j2me.app-descriptor"),
  mimeTypeListFromMimeLiteral("text/jade"),
  mimeTypeListFromMimeLiteral("application/vnd.jam"),
  mimeTypeListFromMimeLiteral("application/java-archive"),
  mimeTypeListFromMimeLiteral("application/x-java-archive-diff"),
  mimeTypeListFromMimeLiteral("text/x-java-source"),
  mimeTypeListFromMimeLiteral("image/jphc"),
  mimeTypeListFromMimeLiteral("application/vnd.jisp"),
  mimeTypeListFromMimeLiteral("image/jls"),
  mimeTypeListFromMimeLiteral("application/vnd.hp-jlyt"),
  mimeTypeListFromMimeLiteral("image/x-jng"),
  mimeTypeListFromMimeLiteral("application/x-java-jnlp-file"),
  mimeTypeListFromMimeLiteral("application/vnd.joost.joda-archive"),
  mimeTypeListFromMimeLiteral("image/jp2"),
  mimeTypeListFromMimeLiteral("image/jpeg"),
  mimeTypeListFromMimeLiteral("image/jpeg"),
  mimeTypeListFromMimeLiteral("image/jpx"),
  mimeTypeListFromMimeLiteral("image/jpeg"),
  mimeTypeListFromMimeLiteral("image/jp2"),
  mimeTypeListFromMimeLiteral("video/jpm"),
  mimeTypeListFromMimeLiteral("video/jpeg"),
  mimeTypeListFromMimeLiteral("image/jph"),
  mimeTypeListFromMimeLiteral("video/jpm"),
  mimeTypeListFromMimeLiteral("image/jpx"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("application/json"),
  mimeTypeListFromMimeLiteral("application/json5"),
  mimeTypeListFromMimeLiteral("application/ld+json"),
  mimeTypeListFromMimeLiteral("application/jsonml+json"),
  mimeTypeListFromMimeLiteral("text/jsx"),
  mimeTypeListFromMimeLiteral("image/jxr"),
  mimeTypeListFromMimeLiteral("image/jxra"),
  mimeTypeListFromMimeLiteral("image/jxrs"),
  mimeTypeListFromMimeLiteral("image/jxs"),
  mimeTypeListFromMimeLiteral("image/jxsc"),
  mimeTypeListFromMimeLiteral("image/jxsi"),
  mimeTypeListFromMimeLiteral("image/jxss"),
  mimeTypeListFromMimeLiteral("audio/midi"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.karbon"),
  mimeTypeListFromMimeLiteral("application/x-keepass2"),
  mimeTypeListFromMimeLiteral("application/x-iwork-keynote-sffkey"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kformula"),
  mimeTypeListFromMimeLiteral("application/vnd.kidspiration"),
  mimeTypeListFromMimeLiteral("application/vnd.google-earth.kml+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.google-earth.kmz"),
  mimeTypeListFromMimeLiteral("application/vnd.kinar"),
  mimeTypeListFromMimeLiteral("application/vnd.kinar"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kontour"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kpresenter"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kpresenter"),
  mimeTypeListFromMimeLiteral("application/vnd.ds-keypoint"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kspread"),
  mimeTypeListFromMimeLiteral("application/vnd.kahootz"),
  mimeTypeListFromMimeLiteral("image/ktx"),
  mimeTypeListFromMimeLiteral("image/ktx2"),
  mimeTypeListFromMimeLiteral("application/vnd.kahootz"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kword"),
  mimeTypeListFromMimeLiteral("application/vnd.kde.kword"),
  mimeTypeListFromMimeLiteral("application/vnd.las.las+xml"),
  mimeTypeListFromMimeLiteral("application/x-latex"),
  mimeTypeListFromMimeLiteral("application/vnd.llamagraphics.life-balance.desktop"),
  mimeTypeListFromMimeLiteral("application/vnd.llamagraphics.life-balance.exchange+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.hhe.lesson-player"),
  mimeTypeListFromMimeLiteral("text/less"),
  mimeTypeListFromMimeLiteral("application/lgr+xml"),
  mimeTypeListFromMimeLiteral("application/x-lzh-compressed"),
  mimeTypeListFromMimeLiteral("application/vnd.route66.link66+xml"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("application/vnd.ibm.modcap"),
  mimeTypeListFromMimeLiteral("application/vnd.ibm.modcap"),
  mimeTypeListFromMimeLiteral("text/coffeescript"),
  mimeTypeListFromMimeLiteral("application/x-ms-shortcut"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("application/lost+xml"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-lrm"),
  mimeTypeListFromMimeLiteral("application/vnd.frogans.ltf"),
  mimeTypeListFromMimeLiteral("text/x-lua"),
  mimeTypeListFromMimeLiteral("application/x-lua-bytecode"),
  mimeTypeListFromMimeLiteral("audio/vnd.lucent.voice"),
  mimeTypeListFromMimeLiteral("application/vnd.lotus-wordpro"),
  mimeTypeListFromMimeLiteral("application/x-lzh-compressed"),
  mimeTypeListFromMimeLiteral("application/x-msmediaview"),
  mimeTypeListFromMimeLiteral("application/x-msmediaview"),
  mimeTypeListFromMimeLiteral("video/mpeg"),
  mimeTypeListFromMimeLiteral("application/mp21"),
  mimeTypeListFromMimeLiteral("audio/mpeg"),
  mimeTypeListFromMimeLiteral("video/mpeg"),
  mimeTypeListFromMimeLiteral("audio/mpeg"),
  mimeTypeListFromMimeLiteral("audio/x-mpegurl"),
  mimeTypeListFromMimeLiteral("application/vnd.apple.mpegurl"),
  mimeTypeListFromMimeLiteral("audio/x-m4a"),
  mimeTypeListFromMimeLiteral("application/mp4"),
  mimeTypeListFromMimeLiteral("video/iso.segment"),
  mimeTypeListFromMimeLiteral("video/vnd.mpegurl"),
  mimeTypeListFromMimeLiteral("video/x-m4v"),
  mimeTypeListFromMimeLiteral("application/mathematica"),
  mimeTypeListFromMimeLiteral("application/mads+xml"),
  mimeTypeListFromMimeLiteral("application/mmt-aei+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.ecowin.chart"),
  mimeTypeListFromMimeLiteral("application/vnd.framemaker"),
  mimeTypeListFromMimeLiteral("text/troff"),
  mimeTypeListFromMimeLiteral("text/cache-manifest"),
  mimeTypeListFromMimeLiteral("application/json"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("text/markdown"),
  mimeTypeListFromMimeLiteral("application/mathml+xml"),
  mimeTypeListFromMimeLiteral("application/mathematica"),
  mimeTypeListFromMimeLiteral("application/vnd.mobius.mbk"),
  mimeTypeListFromMimeLiteral("application/mbox"),
  mimeTypeListFromMimeLiteral("application/vnd.medcalcdata"),
  mimeTypeListFromMimeLiteral("application/vnd.mcd"),
  mimeTypeListFromMimeLiteral("text/vnd.curl.mcurl"),
  mimeTypeListFromMimeLiteral("text/markdown"),
  mimeTypeListFromMimeLiteral("application/x-msaccess"),
  mimeTypeListFromMimeLiteral("image/vnd.ms-modi"),
  mimeTypeListFromMimeLiteral("text/mdx"),
  mimeTypeListFromMimeLiteral("text/troff"),
  mimeTypeListFromMimeLiteral("model/mesh"),
  mimeTypeListFromMimeLiteral("application/metalink4+xml"),
  mimeTypeListFromMimeLiteral("application/metalink+xml"),
  mimeTypeListFromMimeLiteral("application/mets+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.mfmp"),
  mimeTypeListFromMimeLiteral("application/rpki-manifest"),
  mimeTypeListFromMimeLiteral("application/vnd.osgeo.mapguide.package"),
  mimeTypeListFromMimeLiteral("application/vnd.proteus.magazine"),
  mimeTypeListFromMimeLiteral("audio/midi"),
  mimeTypeListFromMimeLiteral("audio/midi"),
  mimeTypeListFromMimeLiteral("application/x-mie"),
  mimeTypeListFromMimeLiteral("application/vnd.mif"),
  mimeTypeListFromMimeLiteral("message/rfc822"),
  mimeTypeListFromMimeLiteral("video/mj2"),
  mimeTypeListFromMimeLiteral("video/mj2"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("video/x-matroska"),
  mimeTypeListFromMimeLiteral("audio/x-matroska"),
  mimeTypeListFromMimeLiteral("text/x-markdown"),
  mimeTypeListFromMimeLiteral("video/x-matroska"),
  mimeTypeListFromMimeLiteral("video/x-matroska"),
  mimeTypeListFromMimeLiteral("application/vnd.dolby.mlp"),
  mimeTypeListFromMimeLiteral("application/vnd.chipnuts.karaoke-mmd"),
  mimeTypeListFromMimeLiteral("application/vnd.smaf"),
  mimeTypeListFromMimeLiteral("text/mathml"),
  mimeTypeListFromMimeLiteral("image/vnd.fujixerox.edmics-mmr"),
  mimeTypeListFromMimeLiteral("video/x-mng"),
  mimeTypeListFromMimeLiteral("application/x-msmoney"),
  mimeTypeListFromMimeLiteral("application/x-mobipocket-ebook"),
  mimeTypeListFromMimeLiteral("application/mods+xml"),
  mimeTypeListFromMimeLiteral("video/quicktime"),
  mimeTypeListFromMimeLiteral("video/x-sgi-movie"),
  mimeTypeListFromMimeLiteral("audio/mpeg"),
  mimeTypeListFromMimeLiteral("application/mp21"),
  mimeTypeListFromMimeLiteral("audio/mpeg"),
  mimeTypeListFromMimeLiteral("audio/mpeg"),
  mimeTypeListFromMimeLiteral("video/mp4"),
  mimeTypeListFromMimeLiteral("audio/mp4"),
  mimeTypeListFromMimeLiteral("application/mp4"),
  mimeTypeListFromMimeLiteral("video/mp4"),
  mimeTypeListFromMimeLiteral("application/vnd.mophun.certificate"),
  mimeTypeListFromMimeLiteral("application/dash+xml"),
  mimeTypeListFromMimeLiteral("video/mpeg"),
  mimeTypeListFromMimeLiteral("video/mpeg"),
  mimeTypeListFromMimeLiteral("application/media-policy-dataset+xml"),
  mimeTypeListFromMimeLiteral("video/mpeg"),
  mimeTypeListFromMimeLiteral("video/mp4"),
  mimeTypeListFromMimeLiteral("audio/mpeg"),
  mimeTypeListFromMimeLiteral("application/vnd.apple.installer+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.blueice.multipass"),
  mimeTypeListFromMimeLiteral("application/vnd.mophun.application"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-project"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-project"),
  mimeTypeListFromMimeLiteral("application/vnd.ibm.minipay"),
  mimeTypeListFromMimeLiteral("application/vnd.mobius.mqy"),
  mimeTypeListFromMimeLiteral("application/marc"),
  mimeTypeListFromMimeLiteral("application/marcxml+xml"),
  mimeTypeListFromMimeLiteral("text/troff"),
  mimeTypeListFromMimeLiteral("application/mediaservercontrol+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.fdsn.mseed"),
  mimeTypeListFromMimeLiteral("application/vnd.mseq"),
  mimeTypeListFromMimeLiteral("application/vnd.epson.msf"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-outlook"),
  mimeTypeListFromMimeLiteral("model/mesh"),
  mimeTypeListFromMimeLiteral("application/x-msdownload"),
  mimeTypeListFromMimeLiteral("application/vnd.mobius.msl"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/vnd.muvee.style"),
  mimeTypeListFromMimeLiteral("model/mtl"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("application/vnd.musician"),
  mimeTypeListFromMimeLiteral("application/mmt-usd+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.recordare.musicxml+xml"),
  mimeTypeListFromMimeLiteral("application/x-msmediaview"),
  mimeTypeListFromMimeLiteral("application/vnd.mapbox-vector-tile"),
  mimeTypeListFromMimeLiteral("application/vnd.mfer"),
  mimeTypeListFromMimeLiteral("application/mxf"),
  mimeTypeListFromMimeLiteral("application/vnd.recordare.musicxml"),
  mimeTypeListFromMimeLiteral("audio/mobile-xmf"),
  mimeTypeListFromMimeLiteral("application/xv+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.triscape.mxs"),
  mimeTypeListFromMimeLiteral("video/vnd.mpegurl"),
  mimeTypeListFromMimeLiteral("application/vnd.nokia.n-gage.symbian.install"),
  mimeTypeListFromMimeLiteral("text/n3"),
  mimeTypeListFromMimeLiteral("application/mathematica"),
  mimeTypeListFromMimeLiteral("application/vnd.wolfram.player"),
  mimeTypeListFromMimeLiteral("application/x-netcdf"),
  mimeTypeListFromMimeLiteral("application/x-dtbncx+xml"),
  mimeTypeListFromMimeLiteral("text/x-nfo"),
  mimeTypeListFromMimeLiteral("application/vnd.nokia.n-gage.data"),
  mimeTypeListFromMimeLiteral("application/vnd.nitf"),
  mimeTypeListFromMimeLiteral("application/vnd.neurolanguage.nlu"),
  mimeTypeListFromMimeLiteral("application/vnd.enliven"),
  mimeTypeListFromMimeLiteral("application/vnd.noblenet-directory"),
  mimeTypeListFromMimeLiteral("application/vnd.noblenet-sealer"),
  mimeTypeListFromMimeLiteral("application/vnd.noblenet-web"),
  mimeTypeListFromMimeLiteral("image/vnd.net-fpx"),
  mimeTypeListFromMimeLiteral("application/n-quads"),
  mimeTypeListFromMimeLiteral("application/x-conference"),
  mimeTypeListFromMimeLiteral("application/vnd.lotus-notes"),
  mimeTypeListFromMimeLiteral("application/n-triples"),
  mimeTypeListFromMimeLiteral("application/vnd.nitf"),
  mimeTypeListFromMimeLiteral("application/x-iwork-numbers-sffnumbers"),
  mimeTypeListFromMimeLiteral("application/x-nzb"),
  mimeTypeListFromMimeLiteral("application/vnd.fujitsu.oasys2"),
  mimeTypeListFromMimeLiteral("application/vnd.fujitsu.oasys3"),
  mimeTypeListFromMimeLiteral("application/vnd.fujitsu.oasys"),
  mimeTypeListFromMimeLiteral("application/x-msbinder"),
  mimeTypeListFromMimeLiteral("application/vnd.openblox.game+xml"),
  mimeTypeListFromMimeLiteral("model/obj"),
  mimeTypeListFromMimeLiteral("application/oda"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.database"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.chart"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.formula"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.formula-template"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.graphics"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.image"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.text-master"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.presentation"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.spreadsheet"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.text"),
  mimeTypeListFromMimeLiteral("audio/ogg"),
  mimeTypeListFromMimeLiteral("model/vnd.opengex"),
  mimeTypeListFromMimeLiteral("audio/ogg"),
  mimeTypeListFromMimeLiteral("video/ogg"),
  mimeTypeListFromMimeLiteral("application/ogg"),
  mimeTypeListFromMimeLiteral("application/omdoc+xml"),
  mimeTypeListFromMimeLiteral("application/onenote"),
  mimeTypeListFromMimeLiteral("application/onenote"),
  mimeTypeListFromMimeLiteral("application/onenote"),
  mimeTypeListFromMimeLiteral("application/onenote"),
  mimeTypeListFromMimeLiteral("application/oebps-package+xml"),
  mimeTypeListFromMimeLiteral("text/x-opml"),
  mimeTypeListFromMimeLiteral("application/vnd.palm"),
  mimeTypeListFromMimeLiteral("audio/ogg"),
  mimeTypeListFromMimeLiteral("text/x-org"),
  mimeTypeListFromMimeLiteral("application/vnd.yamaha.openscoreformat"),
  mimeTypeListFromMimeLiteral("application/vnd.yamaha.openscoreformat.osfpvg+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.openstreetmap.data+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.chart-template"),
  mimeTypeListFromMimeLiteral("font/otf"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.graphics-template"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.text-web"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.image-template"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.presentation-template"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.spreadsheet-template"),
  mimeTypeListFromMimeLiteral("application/vnd.oasis.opendocument.text-template"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-ova"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-ovf"),
  mimeTypeListFromMimeLiteral("application/rdf+xml"),
  mimeTypeListFromMimeLiteral("application/oxps"),
  mimeTypeListFromMimeLiteral("application/vnd.openofficeorg.extension"),
  mimeTypeListFromMimeLiteral("text/x-pascal"),
  mimeTypeListFromMimeLiteral("application/pkcs10"),
  mimeTypeListFromMimeLiteral("application/x-pkcs12"),
  mimeTypeListFromMimeLiteral("application/x-pkcs7-certificates"),
  mimeTypeListFromMimeLiteral("application/pkcs7-mime"),
  mimeTypeListFromMimeLiteral("application/pkcs7-mime"),
  mimeTypeListFromMimeLiteral("application/x-pkcs7-certreqresp"),
  mimeTypeListFromMimeLiteral("application/pkcs7-signature"),
  mimeTypeListFromMimeLiteral("application/pkcs8"),
  mimeTypeListFromMimeLiteral("application/x-ns-proxy-autoconfig"),
  mimeTypeListFromMimeLiteral("application/x-iwork-pages-sffpages"),
  mimeTypeListFromMimeLiteral("text/x-pascal"),
  mimeTypeListFromMimeLiteral("application/vnd.pawaafile"),
  mimeTypeListFromMimeLiteral("application/vnd.powerbuilder6"),
  mimeTypeListFromMimeLiteral("image/x-portable-bitmap"),
  mimeTypeListFromMimeLiteral("application/vnd.tcpdump.pcap"),
  mimeTypeListFromMimeLiteral("application/x-font-pcf"),
  mimeTypeListFromMimeLiteral("application/vnd.hp-pcl"),
  mimeTypeListFromMimeLiteral("application/vnd.hp-pclxl"),
  mimeTypeListFromMimeLiteral("image/x-pict"),
  mimeTypeListFromMimeLiteral("application/vnd.curl.pcurl"),
  mimeTypeListFromMimeLiteral("image/x-pcx"),
  mimeTypeListFromMimeLiteral("application/x-pilot"),
  mimeTypeListFromMimeLiteral("text/x-processing"),
  mimeTypeListFromMimeLiteral("application/pdf"),
  mimeTypeListFromMimeLiteral("application/x-x509-ca-cert"),
  mimeTypeListFromMimeLiteral("application/x-font-type1"),
  mimeTypeListFromMimeLiteral("application/x-font-type1"),
  mimeTypeListFromMimeLiteral("application/x-font-type1"),
  mimeTypeListFromMimeLiteral("application/font-tdpfr"),
  mimeTypeListFromMimeLiteral("application/x-pkcs12"),
  mimeTypeListFromMimeLiteral("image/x-portable-graymap"),
  mimeTypeListFromMimeLiteral("application/x-chess-pgn"),
  mimeTypeListFromMimeLiteral("application/pgp-encrypted"),
  mimeTypeListFromMimeLiteral("application/x-httpd-php"),
  mimeTypeListFromMimeLiteral("image/x-pict"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/pkixcmp"),
  mimeTypeListFromMimeLiteral("application/pkix-pkipath"),
  mimeTypeListFromMimeLiteral("application/vnd.apple.pkpass"),
  mimeTypeListFromMimeLiteral("application/x-perl"),
  mimeTypeListFromMimeLiteral("application/vnd.3gpp.pic-bw-large"),
  mimeTypeListFromMimeLiteral("application/vnd.mobius.plc"),
  mimeTypeListFromMimeLiteral("application/vnd.pocketlearn"),
  mimeTypeListFromMimeLiteral("application/pls+xml"),
  mimeTypeListFromMimeLiteral("application/x-perl"),
  mimeTypeListFromMimeLiteral("application/vnd.ctc-posml"),
  mimeTypeListFromMimeLiteral("image/png"),
  mimeTypeListFromMimeLiteral("image/x-portable-anymap"),
  mimeTypeListFromMimeLiteral("application/vnd.macports.portpkg"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint.template.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.presentationml.template"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint.addin.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.cups-ppd"),
  mimeTypeListFromMimeLiteral("image/x-portable-pixmap"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint.slideshow.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.presentationml.slideshow"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint.presentation.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
  mimeTypeListFromMimeLiteral("application/vnd.palm"),
  mimeTypeListFromMimeLiteral("model/prc"),
  mimeTypeListFromMimeLiteral("application/vnd.lotus-freelance"),
  mimeTypeListFromMimeLiteral("application/pics-rules"),
  mimeTypeListFromMimeLiteral("application/provenance+xml"),
  mimeTypeListFromMimeLiteral("application/postscript"),
  mimeTypeListFromMimeLiteral("application/vnd.3gpp.pic-bw-small"),
  mimeTypeListFromMimeLiteral("image/vnd.adobe.photoshop"),
  mimeTypeListFromMimeLiteral("application/x-font-linux-psf"),
  mimeTypeListFromMimeLiteral("application/pskc+xml"),
  mimeTypeListFromMimeLiteral("image/prs.pti"),
  mimeTypeListFromMimeLiteral("application/vnd.pvi.ptid1"),
  mimeTypeListFromMimeLiteral("application/x-mspublisher"),
  mimeTypeListFromMimeLiteral("application/vnd.3gpp.pic-bw-var"),
  mimeTypeListFromMimeLiteral("application/vnd.3m.post-it-notes"),
  mimeTypeListFromMimeLiteral("audio/vnd.ms-playready.media.pya"),
  mimeTypeListFromMimeLiteral("video/vnd.ms-playready.media.pyv"),
  mimeTypeListFromMimeLiteral("application/vnd.epson.quickanime"),
  mimeTypeListFromMimeLiteral("application/vnd.intu.qbo"),
  mimeTypeListFromMimeLiteral("application/vnd.intu.qfx"),
  mimeTypeListFromMimeLiteral("application/vnd.publishare-delta-tree"),
  mimeTypeListFromMimeLiteral("video/quicktime"),
  mimeTypeListFromMimeLiteral("application/vnd.quark.quarkxpress"),
  mimeTypeListFromMimeLiteral("application/vnd.quark.quarkxpress"),
  mimeTypeListFromMimeLiteral("application/vnd.quark.quarkxpress"),
  mimeTypeListFromMimeLiteral("application/vnd.quark.quarkxpress"),
  mimeTypeListFromMimeLiteral("application/vnd.quark.quarkxpress"),
  mimeTypeListFromMimeLiteral("application/vnd.quark.quarkxpress"),
  mimeTypeListFromMimeLiteral("audio/x-realaudio"),
  mimeTypeListFromMimeLiteral("audio/x-pn-realaudio"),
  mimeTypeListFromMimeLiteral("application/raml+yaml"),
  mimeTypeListFromMimeLiteral("application/route-apd+xml"),
  mimeTypeListFromMimeLiteral("application/x-rar-compressed"),
  mimeTypeListFromMimeLiteral("image/x-cmu-raster"),
  mimeTypeListFromMimeLiteral("application/vnd.ipunplugged.rcprofile"),
  mimeTypeListFromMimeLiteral("application/rdf+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.data-vision.rdz"),
  mimeTypeListFromMimeLiteral("application/p2p-overlay+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.businessobjects"),
  mimeTypeListFromMimeLiteral("application/x-dtbresource+xml"),
  mimeTypeListFromMimeLiteral("image/x-rgb"),
  mimeTypeListFromMimeLiteral("application/reginfo+xml"),
  mimeTypeListFromMimeLiteral("audio/vnd.rip"),
  mimeTypeListFromMimeLiteral("application/x-research-info-systems"),
  mimeTypeListFromMimeLiteral("application/resource-lists+xml"),
  mimeTypeListFromMimeLiteral("image/vnd.fujixerox.edmics-rlc"),
  mimeTypeListFromMimeLiteral("application/resource-lists-diff+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.rn-realmedia"),
  mimeTypeListFromMimeLiteral("audio/midi"),
  mimeTypeListFromMimeLiteral("audio/x-pn-realaudio-plugin"),
  mimeTypeListFromMimeLiteral("application/vnd.jcp.javame.midlet-rms"),
  mimeTypeListFromMimeLiteral("application/vnd.rn-realmedia-vbr"),
  mimeTypeListFromMimeLiteral("application/relax-ng-compact-syntax"),
  mimeTypeListFromMimeLiteral("application/xml"),
  mimeTypeListFromMimeLiteral("application/rpki-roa"),
  mimeTypeListFromMimeLiteral("text/troff"),
  mimeTypeListFromMimeLiteral("application/vnd.cloanto.rp9"),
  mimeTypeListFromMimeLiteral("application/x-redhat-package-manager"),
  mimeTypeListFromMimeLiteral("application/vnd.nokia.radio-presets"),
  mimeTypeListFromMimeLiteral("application/vnd.nokia.radio-preset"),
  mimeTypeListFromMimeLiteral("application/sparql-query"),
  mimeTypeListFromMimeLiteral("application/rls-services+xml"),
  mimeTypeListFromMimeLiteral("application/atsc-rsat+xml"),
  mimeTypeListFromMimeLiteral("application/rsd+xml"),
  mimeTypeListFromMimeLiteral("application/urc-ressheet+xml"),
  mimeTypeListFromMimeLiteral("application/rss+xml"),
  mimeTypeListFromMimeLiteral("text/rtf"),
  mimeTypeListFromMimeLiteral("text/richtext"),
  mimeTypeListFromMimeLiteral("application/x-makeself"),
  mimeTypeListFromMimeLiteral("application/route-usd+xml"),
  mimeTypeListFromMimeLiteral("text/x-asm"),
  mimeTypeListFromMimeLiteral("audio/s3m"),
  mimeTypeListFromMimeLiteral("application/vnd.yamaha.smaf-audio"),
  mimeTypeListFromMimeLiteral("text/x-sass"),
  mimeTypeListFromMimeLiteral("application/sbml+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.ibm.secure-container"),
  mimeTypeListFromMimeLiteral("application/x-msschedule"),
  mimeTypeListFromMimeLiteral("application/vnd.lotus-screencam"),
  mimeTypeListFromMimeLiteral("application/scvp-cv-request"),
  mimeTypeListFromMimeLiteral("application/scvp-cv-response"),
  mimeTypeListFromMimeLiteral("text/x-scss"),
  mimeTypeListFromMimeLiteral("text/vnd.curl.scurl"),
  mimeTypeListFromMimeLiteral("application/vnd.stardivision.draw"),
  mimeTypeListFromMimeLiteral("application/vnd.stardivision.calc"),
  mimeTypeListFromMimeLiteral("application/vnd.stardivision.impress"),
  mimeTypeListFromMimeLiteral("application/vnd.solent.sdkm+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.solent.sdkm+xml"),
  mimeTypeListFromMimeLiteral("application/sdp"),
  mimeTypeListFromMimeLiteral("application/vnd.stardivision.writer"),
  mimeTypeListFromMimeLiteral("application/x-sea"),
  mimeTypeListFromMimeLiteral("application/vnd.seemail"),
  mimeTypeListFromMimeLiteral("application/vnd.fdsn.seed"),
  mimeTypeListFromMimeLiteral("application/vnd.sema"),
  mimeTypeListFromMimeLiteral("application/vnd.semd"),
  mimeTypeListFromMimeLiteral("application/vnd.semf"),
  mimeTypeListFromMimeLiteral("application/senml+xml"),
  mimeTypeListFromMimeLiteral("application/sensml+xml"),
  mimeTypeListFromMimeLiteral("application/java-serialized-object"),
  mimeTypeListFromMimeLiteral("application/set-payment-initiation"),
  mimeTypeListFromMimeLiteral("application/set-registration-initiation"),
  mimeTypeListFromMimeLiteral("application/vnd.hydrostatix.sof-data"),
  mimeTypeListFromMimeLiteral("application/vnd.spotfire.sfs"),
  mimeTypeListFromMimeLiteral("text/x-sfv"),
  mimeTypeListFromMimeLiteral("image/sgi"),
  mimeTypeListFromMimeLiteral("application/vnd.stardivision.writer-global"),
  mimeTypeListFromMimeLiteral("text/sgml"),
  mimeTypeListFromMimeLiteral("text/sgml"),
  mimeTypeListFromMimeLiteral("application/x-sh"),
  mimeTypeListFromMimeLiteral("application/x-shar"),
  mimeTypeListFromMimeLiteral("text/shex"),
  mimeTypeListFromMimeLiteral("application/shf+xml"),
  mimeTypeListFromMimeLiteral("text/html"),
  mimeTypeListFromMimeLiteral("image/x-mrsid-image"),
  mimeTypeListFromMimeLiteral("application/sieve"),
  mimeTypeListFromMimeLiteral("application/pgp-signature"),
  mimeTypeListFromMimeLiteral("audio/silk"),
  mimeTypeListFromMimeLiteral("model/mesh"),
  mimeTypeListFromMimeLiteral("application/vnd.symbian.install"),
  mimeTypeListFromMimeLiteral("application/vnd.symbian.install"),
  mimeTypeListFromMimeLiteral("application/x-stuffit"),
  mimeTypeListFromMimeLiteral("application/x-stuffitx"),
  mimeTypeListFromMimeLiteral("application/sieve"),
  mimeTypeListFromMimeLiteral("application/vnd.koan"),
  mimeTypeListFromMimeLiteral("application/vnd.koan"),
  mimeTypeListFromMimeLiteral("application/vnd.koan"),
  mimeTypeListFromMimeLiteral("application/vnd.koan"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-powerpoint.slide.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.presentationml.slide"),
  mimeTypeListFromMimeLiteral("text/slim"),
  mimeTypeListFromMimeLiteral("text/slim"),
  mimeTypeListFromMimeLiteral("application/route-s-tsid+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.epson.salt"),
  mimeTypeListFromMimeLiteral("application/vnd.stepmania.stepchart"),
  mimeTypeListFromMimeLiteral("application/vnd.stardivision.math"),
  mimeTypeListFromMimeLiteral("application/smil+xml"),
  mimeTypeListFromMimeLiteral("application/smil+xml"),
  mimeTypeListFromMimeLiteral("video/x-smv"),
  mimeTypeListFromMimeLiteral("application/vnd.stepmania.package"),
  mimeTypeListFromMimeLiteral("audio/basic"),
  mimeTypeListFromMimeLiteral("application/x-font-snf"),
  mimeTypeListFromMimeLiteral("application/octet-stream"),
  mimeTypeListFromMimeLiteral("application/x-pkcs7-certificates"),
  mimeTypeListFromMimeLiteral("text/spdx"),
  mimeTypeListFromMimeLiteral("application/vnd.yamaha.smaf-phrase"),
  mimeTypeListFromMimeLiteral("application/x-futuresplash"),
  mimeTypeListFromMimeLiteral("text/vnd.in3d.spot"),
  mimeTypeListFromMimeLiteral("application/scvp-vp-response"),
  mimeTypeListFromMimeLiteral("application/scvp-vp-request"),
  mimeTypeListFromMimeLiteral("audio/ogg"),
  mimeTypeListFromMimeLiteral("application/x-sql"),
  mimeTypeListFromMimeLiteral("application/x-wais-source"),
  mimeTypeListFromMimeLiteral("application/x-subrip"),
  mimeTypeListFromMimeLiteral("application/sru+xml"),
  mimeTypeListFromMimeLiteral("application/sparql-results+xml"),
  mimeTypeListFromMimeLiteral("application/ssdl+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.kodak-descriptor"),
  mimeTypeListFromMimeLiteral("application/vnd.epson.ssf"),
  mimeTypeListFromMimeLiteral("application/ssml+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.sailingtracker.track"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.calc.template"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.draw.template"),
  mimeTypeListFromMimeLiteral("application/vnd.wt.stf"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.impress.template"),
  mimeTypeListFromMimeLiteral("application/hyperstudio"),
  mimeTypeListFromMimeLiteral("model/stl"),
  mimeTypeListFromMimeLiteral("model/step+xml"),
  mimeTypeListFromMimeLiteral("model/step-xml+zip"),
  mimeTypeListFromMimeLiteral("model/step+zip"),
  mimeTypeListFromMimeLiteral("application/vnd.pg.format"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.writer.template"),
  mimeTypeListFromMimeLiteral("text/stylus"),
  mimeTypeListFromMimeLiteral("text/stylus"),
  mimeTypeListFromMimeLiteral("text/vnd.dvb.subtitle"),
  mimeTypeListFromMimeLiteral("application/vnd.sus-calendar"),
  mimeTypeListFromMimeLiteral("application/vnd.sus-calendar"),
  mimeTypeListFromMimeLiteral("application/x-sv4cpio"),
  mimeTypeListFromMimeLiteral("application/x-sv4crc"),
  mimeTypeListFromMimeLiteral("application/vnd.dvb.service"),
  mimeTypeListFromMimeLiteral("application/vnd.svd"),
  mimeTypeListFromMimeLiteral("image/svg+xml"),
  mimeTypeListFromMimeLiteral("image/svg+xml"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("application/x-shockwave-flash"),
  mimeTypeListFromMimeLiteral("application/vnd.aristanetworks.swi"),
  mimeTypeListFromMimeLiteral("application/swid+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.calc"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.draw"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.writer.global"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.impress"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.math"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.xml.writer"),
  mimeTypeListFromMimeLiteral("text/troff"),
  mimeTypeListFromMimeLiteral("application/x-t3vm-image"),
  mimeTypeListFromMimeLiteral("image/t38"),
  mimeTypeListFromMimeLiteral("application/vnd.mynfc"),
  mimeTypeListFromMimeLiteral("application/vnd.tao.intent-module-archive"),
  mimeTypeListFromMimeLiteral("image/vnd.tencent.tap"),
  mimeTypeListFromMimeLiteral("application/x-tar"),
  mimeTypeListFromMimeLiteral("application/vnd.3gpp2.tcap"),
  mimeTypeListFromMimeLiteral("application/x-tcl"),
  mimeTypeListFromMimeLiteral("application/urc-targetdesc+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.smart.teacher"),
  mimeTypeListFromMimeLiteral("application/tei+xml"),
  mimeTypeListFromMimeLiteral("application/tei+xml"),
  mimeTypeListFromMimeLiteral("application/x-tex"),
  mimeTypeListFromMimeLiteral("application/x-texinfo"),
  mimeTypeListFromMimeLiteral("application/x-texinfo"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("application/thraud+xml"),
  mimeTypeListFromMimeLiteral("application/x-tex-tfm"),
  mimeTypeListFromMimeLiteral("image/tiff-fx"),
  mimeTypeListFromMimeLiteral("image/x-tga"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-officetheme"),
  mimeTypeListFromMimeLiteral("image/tiff"),
  mimeTypeListFromMimeLiteral("image/tiff"),
  mimeTypeListFromMimeLiteral("application/x-tcl"),
  mimeTypeListFromMimeLiteral("application/vnd.tmobile-livetv"),
  mimeTypeListFromMimeLiteral("application/toml"),
  mimeTypeListFromMimeLiteral("text/yaml"),
  mimeTypeListFromMimeLiteral("text/yaml"),
  mimeTypeListFromMimeLiteral("application/x-bittorrent"),
  mimeTypeListFromMimeLiteral("application/vnd.groove-tool-template"),
  mimeTypeListFromMimeLiteral("application/vnd.trid.tpt"),
  mimeTypeListFromMimeLiteral("text/troff"),
  mimeTypeListFromMimeLiteral("application/vnd.trueapp"),
  mimeTypeListFromMimeLiteral("application/trig"),
  mimeTypeListFromMimeLiteral("application/x-msterminal"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("application/javascript"),
  mimeTypeListFromMimeLiteral("application/timestamped-data"),
  mimeTypeListFromMimeLiteral("text/tab-separated-values"),
  mimeTypeListFromMimeLiteral("font/collection"),
  mimeTypeListFromMimeLiteral("font/ttf"),
  mimeTypeListFromMimeLiteral("text/turtle"),
  mimeTypeListFromMimeLiteral("application/ttml+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.simtech-mindmapper"),
  mimeTypeListFromMimeLiteral("application/vnd.simtech-mindmapper"),
  mimeTypeListFromMimeLiteral("application/vnd.genomatix.tuxedo"),
  mimeTypeListFromMimeLiteral("application/vnd.mobius.txf"),
  mimeTypeListFromMimeLiteral("text/plain"),
  mimeTypeListFromMimeLiteral("application/x-authorware-bin"),
  mimeTypeListFromMimeLiteral("model/u3d"),
  mimeTypeListFromMimeLiteral("message/global-delivery-status"),
  mimeTypeListFromMimeLiteral("message/global-headers"),
  mimeTypeListFromMimeLiteral("message/global-disposition-notification"),
  mimeTypeListFromMimeLiteral("message/global"),
  mimeTypeListFromMimeLiteral("application/ubjson"),
  mimeTypeListFromMimeLiteral("application/x-debian-package"),
  mimeTypeListFromMimeLiteral("application/vnd.ufdl"),
  mimeTypeListFromMimeLiteral("application/vnd.ufdl"),
  mimeTypeListFromMimeLiteral("application/x-glulx"),
  mimeTypeListFromMimeLiteral("application/vnd.umajin"),
  mimeTypeListFromMimeLiteral("application/vnd.unity"),
  mimeTypeListFromMimeLiteral("application/vnd.uoml+xml"),
  mimeTypeListFromMimeLiteral("text/uri-list"),
  mimeTypeListFromMimeLiteral("text/uri-list"),
  mimeTypeListFromMimeLiteral("text/uri-list"),
  mimeTypeListFromMimeLiteral("model/vnd.usdz+zip"),
  mimeTypeListFromMimeLiteral("application/x-ustar"),
  mimeTypeListFromMimeLiteral("application/vnd.uiq.theme"),
  mimeTypeListFromMimeLiteral("text/x-uuencode"),
  mimeTypeListFromMimeLiteral("audio/vnd.dece.audio"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.data"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.data"),
  mimeTypeListFromMimeLiteral("image/vnd.dece.graphic"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.hd"),
  mimeTypeListFromMimeLiteral("image/vnd.dece.graphic"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.mobile"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.pd"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.sd"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.ttml+xml"),
  mimeTypeListFromMimeLiteral("video/vnd.uvvu.mp4"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.video"),
  mimeTypeListFromMimeLiteral("audio/vnd.dece.audio"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.data"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.data"),
  mimeTypeListFromMimeLiteral("image/vnd.dece.graphic"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.hd"),
  mimeTypeListFromMimeLiteral("image/vnd.dece.graphic"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.mobile"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.pd"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.sd"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.ttml+xml"),
  mimeTypeListFromMimeLiteral("video/vnd.uvvu.mp4"),
  mimeTypeListFromMimeLiteral("video/vnd.dece.video"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.unspecified"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.zip"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.unspecified"),
  mimeTypeListFromMimeLiteral("application/vnd.dece.zip"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-vbox-extpack"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-vbox"),
  mimeTypeListFromMimeLiteral("text/vcard"),
  mimeTypeListFromMimeLiteral("application/x-cdlink"),
  mimeTypeListFromMimeLiteral("text/x-vcard"),
  mimeTypeListFromMimeLiteral("application/vnd.groove-vcard"),
  mimeTypeListFromMimeLiteral("text/x-vcalendar"),
  mimeTypeListFromMimeLiteral("application/vnd.vcx"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-vdi"),
  mimeTypeListFromMimeLiteral("model/vnd.sap.vds"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-vhd"),
  mimeTypeListFromMimeLiteral("application/vnd.visionary"),
  mimeTypeListFromMimeLiteral("video/vnd.vivo"),
  mimeTypeListFromMimeLiteral("application/x-virtualbox-vmdk"),
  mimeTypeListFromMimeLiteral("video/x-ms-vob"),
  mimeTypeListFromMimeLiteral("application/vnd.stardivision.writer"),
  mimeTypeListFromMimeLiteral("application/x-authorware-bin"),
  mimeTypeListFromMimeLiteral("model/vrml"),
  mimeTypeListFromMimeLiteral("application/vnd.visio"),
  mimeTypeListFromMimeLiteral("application/vnd.vsf"),
  mimeTypeListFromMimeLiteral("application/vnd.visio"),
  mimeTypeListFromMimeLiteral("application/vnd.visio"),
  mimeTypeListFromMimeLiteral("application/vnd.visio"),
  mimeTypeListFromMimeLiteral("image/vnd.valve.source.texture"),
  mimeTypeListFromMimeLiteral("text/vtt"),
  mimeTypeListFromMimeLiteral("model/vnd.vtu"),
  mimeTypeListFromMimeLiteral("application/voicexml+xml"),
  mimeTypeListFromMimeLiteral("application/x-director"),
  mimeTypeListFromMimeLiteral("application/x-doom"),
  mimeTypeListFromMimeLiteral("application/vnd.sun.wadl+xml"),
  mimeTypeListFromMimeLiteral("application/java-archive"),
  mimeTypeListFromMimeLiteral("application/webassembly"),
  mimeTypeListFromMimeLiteral("audio/x-wav"),
  mimeTypeListFromMimeLiteral("audio/x-ms-wax"),
  mimeTypeListFromMimeLiteral("image/vnd.wap.wbmp"),
  mimeTypeListFromMimeLiteral("application/vnd.criticaltools.wbs+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.wap.wbxml"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-works"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-works"),
  mimeTypeListFromMimeLiteral("image/vnd.ms-photo"),
  mimeTypeListFromMimeLiteral("audio/webm"),
  mimeTypeListFromMimeLiteral("application/x-web-app-manifest+json"),
  mimeTypeListFromMimeLiteral("video/webm"),
  mimeTypeListFromMimeLiteral("application/manifest+json"),
  mimeTypeListFromMimeLiteral("image/webp"),
  mimeTypeListFromMimeLiteral("application/vnd.pmi.widget"),
  mimeTypeListFromMimeLiteral("application/widget"),
  mimeTypeListFromMimeLiteral("application/watcherinfo+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-works"),
  mimeTypeListFromMimeLiteral("video/x-ms-wm"),
  mimeTypeListFromMimeLiteral("audio/x-ms-wma"),
  mimeTypeListFromMimeLiteral("application/x-ms-wmd"),
  mimeTypeListFromMimeLiteral("image/wmf"),
  mimeTypeListFromMimeLiteral("text/vnd.wap.wml"),
  mimeTypeListFromMimeLiteral("application/vnd.wap.wmlc"),
  mimeTypeListFromMimeLiteral("text/vnd.wap.wmlscript"),
  mimeTypeListFromMimeLiteral("application/vnd.wap.wmlscriptc"),
  mimeTypeListFromMimeLiteral("video/x-ms-wmv"),
  mimeTypeListFromMimeLiteral("video/x-ms-wmx"),
  mimeTypeListFromMimeLiteral("application/x-msmetafile"),
  mimeTypeListFromMimeLiteral("font/woff"),
  mimeTypeListFromMimeLiteral("font/woff2"),
  mimeTypeListFromMimeLiteral("application/vnd.wordperfect"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-wpl"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-works"),
  mimeTypeListFromMimeLiteral("application/vnd.wqd"),
  mimeTypeListFromMimeLiteral("application/x-mswrite"),
  mimeTypeListFromMimeLiteral("model/vrml"),
  mimeTypeListFromMimeLiteral("message/vnd.wfa.wsc"),
  mimeTypeListFromMimeLiteral("application/wsdl+xml"),
  mimeTypeListFromMimeLiteral("application/wspolicy+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.webturbo"),
  mimeTypeListFromMimeLiteral("video/x-ms-wvx"),
  mimeTypeListFromMimeLiteral("model/vnd.parasolid.transmit.binary"),
  mimeTypeListFromMimeLiteral("model/vnd.parasolid.transmit.text"),
  mimeTypeListFromMimeLiteral("application/x-authorware-bin"),
  mimeTypeListFromMimeLiteral("model/x3d+xml"),
  mimeTypeListFromMimeLiteral("model/x3d+fastinfoset"),
  mimeTypeListFromMimeLiteral("model/x3d+binary"),
  mimeTypeListFromMimeLiteral("model/x3d+vrml"),
  mimeTypeListFromMimeLiteral("model/x3d+vrml"),
  mimeTypeListFromMimeLiteral("model/x3d+xml"),
  mimeTypeListFromMimeLiteral("application/xaml+xml"),
  mimeTypeListFromMimeLiteral("application/x-silverlight-app"),
  mimeTypeListFromMimeLiteral("application/vnd.xara"),
  mimeTypeListFromMimeLiteral("application/xcap-att+xml"),
  mimeTypeListFromMimeLiteral("application/x-ms-xbap"),
  mimeTypeListFromMimeLiteral("application/vnd.fujixerox.docuworks.binder"),
  mimeTypeListFromMimeLiteral("image/x-xbitmap"),
  mimeTypeListFromMimeLiteral("application/xcap-caps+xml"),
  mimeTypeListFromMimeLiteral("application/calendar+xml"),
  mimeTypeListFromMimeLiteral("application/xcap-diff+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.syncml.dm+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.adobe.xdp+xml"),
  mimeTypeListFromMimeLiteral("application/dssc+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.fujixerox.docuworks"),
  mimeTypeListFromMimeLiteral("application/xcap-el+xml"),
  mimeTypeListFromMimeLiteral("application/xenc+xml"),
  mimeTypeListFromMimeLiteral("application/patch-ops-error+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.adobe.xfdf"),
  mimeTypeListFromMimeLiteral("application/vnd.xfdl"),
  mimeTypeListFromMimeLiteral("application/xhtml+xml"),
  mimeTypeListFromMimeLiteral("application/xhtml+xml"),
  mimeTypeListFromMimeLiteral("application/xv+xml"),
  mimeTypeListFromMimeLiteral("image/vnd.xiff"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel.addin.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel"),
  mimeTypeListFromMimeLiteral("application/xliff+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel.sheet.binary.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel.sheet.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel.template.macroenabled.12"),
  mimeTypeListFromMimeLiteral("application/vnd.openxmlformats-officedocument.spreadsheetml.template"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-excel"),
  mimeTypeListFromMimeLiteral("audio/xm"),
  mimeTypeListFromMimeLiteral("application/xml"),
  mimeTypeListFromMimeLiteral("application/xcap-ns+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.olpc-sugar"),
  mimeTypeListFromMimeLiteral("application/xop+xml"),
  mimeTypeListFromMimeLiteral("application/x-xpinstall"),
  mimeTypeListFromMimeLiteral("application/xproc+xml"),
  mimeTypeListFromMimeLiteral("image/x-xpixmap"),
  mimeTypeListFromMimeLiteral("application/vnd.is-xpr"),
  mimeTypeListFromMimeLiteral("application/vnd.ms-xpsdocument"),
  mimeTypeListFromMimeLiteral("application/vnd.intercon.formnet"),
  mimeTypeListFromMimeLiteral("application/vnd.intercon.formnet"),
  mimeTypeListFromMimeLiteral("application/xml"),
  mimeTypeListFromMimeLiteral("application/xslt+xml"),
  mimeTypeListFromMimeLiteral("application/xslt+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.syncml+xml"),
  mimeTypeListFromMimeLiteral("application/xspf+xml"),
  mimeTypeListFromMimeLiteral("application/vnd.mozilla.xul+xml"),
  mimeTypeListFromMimeLiteral("application/xv+xml"),
  mimeTypeListFromMimeLiteral("application/xv+xml"),
  mimeTypeListFromMimeLiteral("image/x-xwindowdump"),
  mimeTypeListFromMimeLiteral("chemical/x-xyz"),
  mimeTypeListFromMimeLiteral("application/x-xz"),
  mimeTypeListFromMimeLiteral("application/yang"),
  mimeTypeListFromMimeLiteral("application/yin+xml"),
  mimeTypeListFromMimeLiteral("text/x-suse-ymp"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/x-zmachine"),
  mimeTypeListFromMimeLiteral("application/vnd.zzazz.deck+xml"),
  mimeTypeListFromMimeLiteral("application/zip"),
  mimeTypeListFromMimeLiteral("application/vnd.zul"),
  mimeTypeListFromMimeLiteral("application/vnd.zul"),
  mimeTypeListFromMimeLiteral("application/vnd.handheld-entertainment+xml"),
];

function categorybynameGet(key: Bytes): Category | null {
  switch (key.length) {
    case 4:
      if (isText(key, "font")) return Category.Font;
      return null;
    case 5:
      if (isText(key, "audio")) return Category.Audio;
      if (isText(key, "image")) return Category.Image;
      if (isText(key, "model")) return Category.Model;
      if (isText(key, "video")) return Category.Video;
      return null;
    case 7:
      if (isText(key, "message")) return Category.Message;
      return null;
    case 8:
      if (isText(key, "chemical")) return Category.Chemical;
      if (isText(key, "x-shader")) return Category.XShader;
      return null;
    case 9:
      if (isText(key, "multipart")) return Category.Multipart;
      return null;
    case 12:
      if (isText(key, "x-conference")) return Category.XConference;
      return null;
    default:
      return null;
  }
}

function categoryoverridesGet(key: Bytes): Category | null {
  switch (key.length) {
    case 8:
      if (isText(key, "text/css")) return Category.Css;
      return null;
    case 9:
      if (isText(key, "text/html")) return Category.Html;
      return null;
    case 15:
      if (isText(key, "text/javascript")) return Category.Javascript;
      return null;
    case 16:
      if (isText(key, "application/json")) return Category.Json;
      return null;
    case 21:
      if (isText(key, "text/css;charset=utf8")) return Category.Css;
      return null;
    case 22:
      if (isText(key, "application/javascript")) return Category.Javascript;
      if (isText(key, "text/css; charset=utf8")) return Category.Css;
      if (isText(key, "text/css;charset=utf-8")) return Category.Css;
      if (isText(key, "text/html;charset=utf8")) return Category.Html;
      return null;
    case 23:
      if (isText(key, "text/css; charset=utf-8")) return Category.Css;
      if (isText(key, "text/html; charset=utf8")) return Category.Html;
      if (isText(key, "text/html;charset=utf-8")) return Category.Html;
      return null;
    case 24:
      if (isText(key, "text/html; charset=utf-8")) return Category.Html;
      return null;
    case 29:
      if (isText(key, "application/json;charset=utf8")) return Category.Json;
      return null;
    case 30:
      if (isText(key, "application/json; charset=utf8")) return Category.Json;
      if (isText(key, "application/json;charset=utf-8")) return Category.Json;
      return null;
    case 31:
      if (isText(key, "application/json; charset=utf-8")) return Category.Json;
      return null;
    case 37:
      if (isText(key, "application/javascript; charset=utf-8")) return Category.Javascript;
      return null;
    default:
      return null;
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function extensionsGetAsciiCaseInsensitive(key: Bytes): string | null {
  if (key.length < EXTENSIONS_MIN_LEN || key.length > EXTENSIONS_MAX_LEN) return null;
  const buf = zeros(13);
  const buf2 = buf.subarray(0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  const at = extensionsKeyIndex(buf2);
  return at < 1184 ? VALUES_EXTENSIONS[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function extensionsKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_EXTENSIONS, SORTED_BUCKETS_EXTENSIONS, SORTED_ORDER_EXTENSIONS);
}

export const enum Category {
  None,
  Image,
  Text,
  Html,
  Font,
  Other,
  Css,
  Json,
  Audio,
  Video,
  Javascript,
  Wasm,
  Application,
  Model,
  Message,
  XConference,
  XShader,
  Chemical,
  Multipart,
}

export function ifNoneMatch(etag: Bytes, ifNoneMatch2: Bytes): boolean {
  const ourParsed = ETagParse(etag);
  // Handle "*" case
  // Condition is false, so we should return 304
  if (isText(trim(ifNoneMatch2, letters(" \t")), "*")) return true;
  // Parse comma-separated list of entity tags
  const iterator = splitEntityTags(ifNoneMatch2);
  for (let tagStr = iterator.next(); tagStr !== null; tagStr = iterator.next()) {
    const parsed = ETagParse(tagStr);
    // Condition is false, so we should return 304
    if (weakMatch(ourParsed.tag, ourParsed.isWeak, parsed.tag, parsed.isWeak)) return true;
  }
  // Condition is true, continue with normal processing
  return false;
}

function categoryFromTable(entry: string): Category {
  "use inline";
  return categoryFromInterned(mimeTypeListSlice(entry));
}

function categoryFromInterned(name: Bytes): Category {
  "use inline";
  const category = categoryoverridesGet(name);
  if (category !== null) return category;
  return categoryInit(name);
}

function categoryInit(str: Bytes): Category {
  const slash = immutableIndexOfChar(str, ch("/"));
  if (slash !== null) {
    const category = str.subarray(0, slash);
    let afterSlash: Bytes = str.length > slash + 1 ? str.subarray(slash + 1) : NOTHING;
    const semicolon = immutableIndexOfChar(afterSlash, ch(";"));
    if (semicolon !== null) afterSlash = afterSlash.subarray(0, semicolon);
    if (isText(category, "text")) {
      if (isText(afterSlash, "javascript")) return Category.Javascript;
      if (isText(afterSlash, "css")) return Category.Css;
      if (isText(afterSlash, "html")) return Category.Html;
      if (isText(afterSlash, "json")) return Category.Json;
      return Category.Text;
    }
    if (isText(category, "application")) {
      if (isText(afterSlash, "wasm")) return Category.Wasm;
      if (isText(afterSlash, "javascript")) return Category.Javascript;
      if (isText(afterSlash, "json")) return Category.Json;
      if (isText(afterSlash, "octet-stream")) return Category.Other;
      return Category.Application;
    }
    const matched = categorybynameGet(category);
    if (matched !== null) return matched;
  }
  return Category.Other;
}

export class HeaderEntry implements Value {
  constructor(
    readonly name: StringPointer,
    readonly value: StringPointer,
  ) {}
}

export function NONE(): MimeType {
  return MimeType.initComptime(NOTHING, Category.None);
}

export function OTHER(): MimeType {
  return MimeType.initComptime(letters("application/octet-stream"), Category.Other);
}

export function CSS(): MimeType {
  return MimeType.initComptime(letters("text/css;charset=utf-8"), Category.Css);
}

export function JAVASCRIPT(): MimeType {
  return MimeType.initComptime(letters("text/javascript;charset=utf-8"), Category.Javascript);
}

function ICO(): MimeType {
  return MimeType.initComptime(letters("image/vnd.microsoft.icon"), Category.Image);
}

export function HTML(): MimeType {
  return MimeType.initComptime(letters("text/html;charset=utf-8"), Category.Html);
}

export function JSON(): MimeType {
  return MimeType.initComptime(letters("application/json;charset=utf-8"), Category.Json);
}

function TEXT(): MimeType {
  return MimeType.initComptime(letters("text/plain;charset=utf-8"), Category.Html);
}

export function WASM(): MimeType {
  return MimeType.initComptime(letters("application/wasm"), Category.Wasm);
}

export const enum OptionalKind {
  Any,
  Method,
}
export type Optional = { readonly kind: OptionalKind.Any } | { readonly kind: OptionalKind.Method; readonly value: u64 };

export function byExtension(extWithoutLeadingDot: Bytes): MimeType {
  "use inline";
  return byExtensionNoDefault(extWithoutLeadingDot) ?? OTHER();
}

export function byExtensionNoDefault(extWithoutLeadingDot: Bytes): MimeType | null {
  "use inline";
  const entry = extensionsGetAsciiCaseInsensitive(extWithoutLeadingDot);
  if (entry !== null) return compactToMimeType(entry);
  return null;
}
