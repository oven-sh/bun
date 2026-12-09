"use on demand";
"use among threads";
import { orderOfBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, isText, startsWithText } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { swapped128 } from "../../../rust/rare.ts";
import { searchBy } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, letters } from "dough";
import { START_TAG_TABLE } from "../../common/tables.ts";
import { ContentType } from "./lexer.ts";
import { CLOSING_TAG_OMITTED_TABLE, CLOSING_TAG_OMITTED_OPTION_ETC, CLOSING_TAG_OMITTED_TBODY_ETC } from "../tables.ts";

const ATTRIBUTES_OF_ELEMENT_TABLE: Lasting<Bytes[]> = [
  letters("accesskey"),
  letters("autocapitalize"),
  letters("autocorrect"),
  letters("autofocus"),
  letters("class"),
  letters("contenteditable"),
  letters("dir"),
  letters("draggable"),
  letters("enterkeyhint"),
  letters("exportparts"),
  letters("hidden"),
  letters("id"),
  letters("inert"),
  letters("inputmode"),
  letters("is"),
  letters("itemid"),
  letters("itemprop"),
  letters("itemref"),
  letters("itemscope"),
  letters("itemtype"),
  letters("lang"),
  letters("nonce"),
  letters("part"),
  letters("popover"),
  letters("slot"),
  letters("spellcheck"),
  letters("style"),
  letters("tabindex"),
  letters("title"),
  letters("translate"),
  letters("writingsuggestions"),
];

const ATTRIBUTES_OF_ELEMENT_ALIGN_ETC: Lasting<Bytes[]> = [
  letters("align"),
  letters("char"),
  letters("charoff"),
  letters("span"),
  letters("valign"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_CITE_ETC: Lasting<Bytes[]> = [letters("cite"), letters("datetime")];
const ATTRIBUTES_OF_ELEMENT_NAME_ETC: Lasting<Bytes[]> = [letters("name"), letters("open")];
const ATTRIBUTES_OF_ELEMENT_CLOSEDBY_ETC: Lasting<Bytes[]> = [letters("closedby"), letters("open")];
const ATTRIBUTES_OF_ELEMENT_HEIGHT_ETC: Lasting<Bytes[]> = [letters("height"), letters("src"), letters("type"), letters("width")];
const ATTRIBUTES_OF_ELEMENT_DISABLED_ETC: Lasting<Bytes[]> = [letters("disabled"), letters("form"), letters("name")];

const ATTRIBUTES_OF_ELEMENT_ACCEPT_ETC: Lasting<Bytes[]> = [
  letters("accept"),
  letters("accept-charset"),
  letters("action"),
  letters("autocomplete"),
  letters("enctype"),
  letters("method"),
  letters("name"),
  letters("novalidate"),
  letters("target"),
];

const ATTRIBUTES_OF_ELEMENT_FRAMEBORDER_ETC: Lasting<Bytes[]> = [
  letters("frameborder"),
  letters("longdesc"),
  letters("marginheight"),
  letters("marginwidth"),
  letters("name"),
  letters("noresize"),
  letters("scrolling"),
  letters("src"),
];

const ATTRIBUTES_OF_ELEMENT_COLS_ETC: Lasting<Bytes[]> = [letters("cols"), letters("rows")];
const ATTRIBUTES_OF_ELEMENT_ALIGN_ETC_2: Lasting<Bytes[]> = [letters("align"), letters("noshade"), letters("size"), letters("width")];

const ATTRIBUTES_OF_ELEMENT_CHARSET_ETC: Lasting<Bytes[]> = [
  letters("charset"),
  letters("coords"),
  letters("download"),
  letters("href"),
  letters("hreflang"),
  letters("name"),
  letters("ping"),
  letters("referrerpolicy"),
  letters("rel"),
  letters("rev"),
  letters("shape"),
  letters("target"),
  letters("type"),
];

const ATTRIBUTES_OF_ELEMENT_MANIFEST_ETC: Lasting<Bytes[]> = [letters("manifest"), letters("version")];

const ATTRIBUTES_OF_ELEMENT_ALIGN_ETC_3: Lasting<Bytes[]> = [
  letters("align"),
  letters("allow"),
  letters("allowfullscreen"),
  letters("allowpaymentrequest"),
  letters("allowusermedia"),
  letters("frameborder"),
  letters("height"),
  letters("loading"),
  letters("longdesc"),
  letters("marginheight"),
  letters("marginwidth"),
  letters("name"),
  letters("referrerpolicy"),
  letters("sandbox"),
  letters("scrolling"),
  letters("src"),
  letters("srcdoc"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_TABLE_22: Lasting<Bytes[]> = [
  letters("align"),
  letters("alt"),
  letters("border"),
  letters("crossorigin"),
  letters("decoding"),
  letters("fetchpriority"),
  letters("height"),
  letters("hspace"),
  letters("ismap"),
  letters("loading"),
  letters("longdesc"),
  letters("name"),
  letters("referrerpolicy"),
  letters("sizes"),
  letters("src"),
  letters("srcset"),
  letters("usemap"),
  letters("vspace"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_ACCEPT_ETC_2: Lasting<Bytes[]> = [
  letters("accept"),
  letters("align"),
  letters("alpha"),
  letters("alt"),
  letters("autocomplete"),
  letters("checked"),
  letters("colorspace"),
  letters("dirname"),
  letters("disabled"),
  letters("form"),
  letters("formaction"),
  letters("formenctype"),
  letters("formmethod"),
  letters("formnovalidate"),
  letters("formtarget"),
  letters("height"),
  letters("ismap"),
  letters("list"),
  letters("max"),
  letters("maxlength"),
  letters("min"),
  letters("minlength"),
  letters("multiple"),
  letters("name"),
  letters("pattern"),
  letters("placeholder"),
  letters("popovertarget"),
  letters("popovertargetaction"),
  letters("readonly"),
  letters("required"),
  letters("size"),
  letters("src"),
  letters("step"),
  letters("type"),
  letters("usemap"),
  letters("value"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_FOR_ETC: Lasting<Bytes[]> = [letters("for"), letters("form")];
const ATTRIBUTES_OF_ELEMENT_TYPE_ETC: Lasting<Bytes[]> = [letters("type"), letters("value")];

const ATTRIBUTES_OF_ELEMENT_AS_ETC: Lasting<Bytes[]> = [
  letters("as"),
  letters("blocking"),
  letters("charset"),
  letters("color"),
  letters("crossorigin"),
  letters("disabled"),
  letters("fetchpriority"),
  letters("href"),
  letters("hreflang"),
  letters("imagesizes"),
  letters("imagesrcset"),
  letters("integrity"),
  letters("media"),
  letters("referrerpolicy"),
  letters("rel"),
  letters("rev"),
  letters("sizes"),
  letters("target"),
  letters("type"),
];

const ATTRIBUTES_OF_ELEMENT_CHARSET_ETC_2: Lasting<Bytes[]> = [
  letters("charset"),
  letters("content"),
  letters("http-equiv"),
  letters("media"),
  letters("name"),
  letters("scheme"),
];

const ATTRIBUTES_OF_ELEMENT_HIGH_ETC: Lasting<Bytes[]> = [
  letters("high"),
  letters("low"),
  letters("max"),
  letters("min"),
  letters("optimum"),
  letters("value"),
];

const ATTRIBUTES_OF_ELEMENT_TABLE_29: Lasting<Bytes[]> = [
  letters("align"),
  letters("archive"),
  letters("border"),
  letters("classid"),
  letters("codebase"),
  letters("codetype"),
  letters("data"),
  letters("declare"),
  letters("form"),
  letters("height"),
  letters("hspace"),
  letters("name"),
  letters("standby"),
  letters("type"),
  letters("typemustmatch"),
  letters("usemap"),
  letters("vspace"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_TABLE_3: Lasting<Bytes[]> = [
  letters("align"),
  letters("alt"),
  letters("archive"),
  letters("code"),
  letters("codebase"),
  letters("height"),
  letters("hspace"),
  letters("name"),
  letters("object"),
  letters("vspace"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_COMPACT_ETC: Lasting<Bytes[]> = [letters("compact"), letters("reversed"), letters("start"), letters("type")];
const ATTRIBUTES_OF_ELEMENT_DISABLED_ETC_2: Lasting<Bytes[]> = [letters("disabled"), letters("label")];

const ATTRIBUTES_OF_ELEMENT_DISABLED_ETC_3: Lasting<Bytes[]> = [
  letters("disabled"),
  letters("label"),
  letters("selected"),
  letters("value"),
];

const ATTRIBUTES_OF_ELEMENT_FOR_ETC_2: Lasting<Bytes[]> = [letters("for"), letters("form"), letters("name")];
const ATTRIBUTES_OF_ELEMENT_NAME_ETC_2: Lasting<Bytes[]> = [letters("name"), letters("type"), letters("value"), letters("valuetype")];
const ATTRIBUTES_OF_ELEMENT_MAX_ETC: Lasting<Bytes[]> = [letters("max"), letters("value")];

const ATTRIBUTES_OF_ELEMENT_ASYNC_ETC: Lasting<Bytes[]> = [
  letters("async"),
  letters("blocking"),
  letters("charset"),
  letters("crossorigin"),
  letters("defer"),
  letters("fetchpriority"),
  letters("integrity"),
  letters("language"),
  letters("nomodule"),
  letters("referrerpolicy"),
  letters("src"),
  letters("type"),
];

const ATTRIBUTES_OF_ELEMENT_AUTOCOMPLETE_ETC: Lasting<Bytes[]> = [
  letters("autocomplete"),
  letters("disabled"),
  letters("form"),
  letters("multiple"),
  letters("name"),
  letters("required"),
  letters("size"),
];

const ATTRIBUTES_OF_ELEMENT_HEIGHT_ETC_2: Lasting<Bytes[]> = [
  letters("height"),
  letters("media"),
  letters("sizes"),
  letters("src"),
  letters("srcset"),
  letters("type"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_BLOCKING_ETC: Lasting<Bytes[]> = [letters("blocking"), letters("media"), letters("type")];

const ATTRIBUTES_OF_ELEMENT_ALT_ETC: Lasting<Bytes[]> = [
  letters("alt"),
  letters("coords"),
  letters("download"),
  letters("href"),
  letters("hreflang"),
  letters("nohref"),
  letters("ping"),
  letters("referrerpolicy"),
  letters("rel"),
  letters("shape"),
  letters("target"),
  letters("type"),
];

const ATTRIBUTES_OF_ELEMENT_TABLE_40: Lasting<Bytes[]> = [
  letters("align"),
  letters("bgcolor"),
  letters("border"),
  letters("cellpadding"),
  letters("cellspacing"),
  letters("frame"),
  letters("rules"),
  letters("summary"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_TABLE_41: Lasting<Bytes[]> = [letters("align"), letters("char"), letters("charoff"), letters("valign")];

const ATTRIBUTES_OF_ELEMENT_ABBR_ETC: Lasting<Bytes[]> = [
  letters("abbr"),
  letters("align"),
  letters("axis"),
  letters("bgcolor"),
  letters("char"),
  letters("charoff"),
  letters("colspan"),
  letters("headers"),
  letters("height"),
  letters("nowrap"),
  letters("rowspan"),
  letters("scope"),
  letters("valign"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_SHADOWROOTCLONABLE_ETC: Lasting<Bytes[]> = [
  letters("shadowrootclonable"),
  letters("shadowrootcustomelementregistry"),
  letters("shadowrootdelegatesfocus"),
  letters("shadowrootmode"),
  letters("shadowrootserializable"),
];

const ATTRIBUTES_OF_ELEMENT_AUTOCOMPLETE_ETC_2: Lasting<Bytes[]> = [
  letters("autocomplete"),
  letters("cols"),
  letters("dirname"),
  letters("disabled"),
  letters("form"),
  letters("maxlength"),
  letters("minlength"),
  letters("name"),
  letters("placeholder"),
  letters("readonly"),
  letters("required"),
  letters("rows"),
  letters("wrap"),
];

const ATTRIBUTES_OF_ELEMENT_TABLE_45: Lasting<Bytes[]> = [
  letters("align"),
  letters("bgcolor"),
  letters("char"),
  letters("charoff"),
  letters("valign"),
];

const ATTRIBUTES_OF_ELEMENT_DEFAULT_ETC: Lasting<Bytes[]> = [
  letters("default"),
  letters("kind"),
  letters("label"),
  letters("src"),
  letters("srclang"),
];

const ATTRIBUTES_OF_ELEMENT_COMPACT_ETC_2: Lasting<Bytes[]> = [letters("compact"), letters("type")];

const ATTRIBUTES_OF_ELEMENT_AUTOPLAY_ETC: Lasting<Bytes[]> = [
  letters("autoplay"),
  letters("controls"),
  letters("crossorigin"),
  letters("height"),
  letters("loop"),
  letters("muted"),
  letters("playsinline"),
  letters("poster"),
  letters("preload"),
  letters("src"),
  letters("width"),
];

const ATTRIBUTES_OF_ELEMENT_AUTOPLAY_ETC_2: Lasting<Bytes[]> = [
  letters("autoplay"),
  letters("controls"),
  letters("crossorigin"),
  letters("loop"),
  letters("muted"),
  letters("preload"),
  letters("src"),
];

const ATTRIBUTES_OF_ELEMENT_HREF_ETC: Lasting<Bytes[]> = [letters("href"), letters("target")];

const ATTRIBUTES_OF_ELEMENT_ALINK_ETC: Lasting<Bytes[]> = [
  letters("alink"),
  letters("background"),
  letters("bgcolor"),
  letters("link"),
  letters("text"),
  letters("vlink"),
];

const ATTRIBUTES_OF_ELEMENT_COMMAND_ETC: Lasting<Bytes[]> = [
  letters("command"),
  letters("commandfor"),
  letters("disabled"),
  letters("form"),
  letters("formaction"),
  letters("formenctype"),
  letters("formmethod"),
  letters("formnovalidate"),
  letters("formtarget"),
  letters("name"),
  letters("popovertarget"),
  letters("popovertargetaction"),
  letters("type"),
  letters("value"),
];

const ATTRIBUTES_OF_ELEMENT_HEIGHT_ETC_3: Lasting<Bytes[]> = [letters("height"), letters("width")];

/** `HtmlTagDefinition` */
export class TagDefinition implements Value {
  constructor(
    public closedByChildren: Lasting<Bytes[]>,
    readonly implicitNamespacePrefix: Bytes | null,
    readonly contentType: ContentType,
    readonly closedByParent: boolean,
    readonly isVoid: boolean,
    readonly ignoreFirstLf: boolean,
    readonly preventNamespaceInheritance: boolean,
    readonly canSelfClose: boolean,
  ) {}

  isClosedByChild(this: Pinned<TagDefinition>, name: Bytes): boolean {
    "use inline";
    return this.isVoid || this.closedByChildren.some(x => eqIgnoreAsciiCase(x, name));
  }
}

const DATA_KNOWN_KEPT: Pinned<TagDefinition> = KNOWN();
const DATA_MATH_KEPT: Pinned<TagDefinition> = MATH();

const P_TABLE: Lasting<Bytes[]> = [
  letters("address"),
  letters("article"),
  letters("aside"),
  letters("blockquote"),
  letters("div"),
  letters("dl"),
  letters("fieldset"),
  letters("footer"),
  letters("form"),
  letters("h1"),
  letters("h2"),
  letters("h3"),
  letters("h4"),
  letters("h5"),
  letters("h6"),
  letters("header"),
  letters("hgroup"),
  letters("hr"),
  letters("main"),
  letters("nav"),
  letters("ol"),
  letters("p"),
  letters("pre"),
  letters("section"),
  letters("table"),
  letters("ul"),
];

const DATA_P_KEPT: Pinned<TagDefinition> = P();
const DATA_RAW_KEPT: Pinned<TagDefinition> = RAW();
const DATA_VOID_KEPT: Pinned<TagDefinition> = VOID();
const DD_KEPT: Pinned<TagDefinition> = DD();
const DT_KEPT: Pinned<TagDefinition> = DT();
const FOREIGN_OBJECT_KEPT: Pinned<TagDefinition> = FOREIGN_OBJECT();
const LI_KEPT: Pinned<TagDefinition> = LI();
const OPTGROUP_KEPT: Pinned<TagDefinition> = OPTGROUP();
const OPTION_KEPT: Pinned<TagDefinition> = OPTION();
const PRE_KEPT: Pinned<TagDefinition> = PRE();
const RB_TABLE: Lasting<Bytes[]> = [letters("rb"), letters("rt"), letters("rtc"), letters("rp")];
const RB_KEPT: Pinned<TagDefinition> = RB();
const RTC_TABLE: Lasting<Bytes[]> = [letters("rb"), letters("rtc"), letters("rp")];
const RTC_KEPT: Pinned<TagDefinition> = RTC();
const SVG_KEPT: Pinned<TagDefinition> = SVG();
const TBODY_KEPT: Pinned<TagDefinition> = TBODY();
const TD_TABLE: Lasting<Bytes[]> = [letters("td"), letters("th")];
const TD_KEPT: Pinned<TagDefinition> = TD();
const TEXTAREA_KEPT: Pinned<TagDefinition> = TEXTAREA();
const TFOOT_KEPT: Pinned<TagDefinition> = TFOOT();
const THEAD_KEPT: Pinned<TagDefinition> = THEAD();
const TITLE_KEPT: Pinned<TagDefinition> = TITLE();
const TR_KEPT: Pinned<TagDefinition> = TR();

/** The value of the CSS `display` property, reduced to the distinctions that matter here. */
export const enum Display {
  None,
  Block,
  ListItem,
  InlineBlock,
  /** Starts with `table` and isn't `table-cell`. */
  Table,
  TableCell,
  /** `inline` and everything else. */
  Inline,
}

/** Parses the display that a `<!-- display: .. -->` comment requests. */
export function displayFromName(name: Bytes): Display {
  "use inline";
  if (isText(name, "none")) return Display.None;
  if (isText(name, "block")) return Display.Block;
  if (startsWithText(name, "table")) return Display.Table;
  return Display.Inline;
}

/** `isBlockLikeCssDisplay` */
export function displayIsBlockLike(self: Display): boolean {
  "use inline";
  if (self === Display.Block || self === Display.ListItem || self === Display.Table || self === Display.TableCell) return true;
  return false;
}

/** Packs `name` and its length into a number. Returns 0 if it's empty or longer than 15 bytes. */
function dataKey(name: Bytes): Wide {
  "use inline";
  const bytes = zeros(16);
  if (name.length < 16) {
    bytes.set(name);
    bytes[15] = name.length & 255;
  }
  return swapped128(Wide.load(bytes, 0));
}

/** Looks up `name` in `table`, which must be sorted. */
function lookup<T>(table: Lasting<[Wide, T][]>, name: Bytes): T | null {
  const key = dataKey(name);
  const result = searchBy(table, ([x2]) => {
    return x2.isBelow(key) ? -1 : bitOf(key.isBelow(x2));
  });
  if (!!(result instanceof ThrownUsize)) return null;
  return result < table.length ? table[result][1] : null;
}

/** For an element that's in Angular's schema but doesn't have its own definition. */
function KNOWN(): Pinned<TagDefinition> {
  return new TagDefinition(
    /* closedByChildren */ [],
    /* implicitNamespacePrefix */ null,
    ContentType.ParsableData,
    /* closedByParent */ false,
    /* isVoid */ false,
    /* ignoreFirstLf */ false,
    /* preventNamespaceInheritance */ false,
    /* canSelfClose */ false,
  );
}

export const DEFAULT_TAG_DEFINITION: Pinned<TagDefinition> = new TagDefinition(
  /* closedByChildren */ [],
  /* implicitNamespacePrefix */ null,
  ContentType.ParsableData,
  /* closedByParent */ false,
  /* isVoid */ false,
  /* ignoreFirstLf */ false,
  /* preventNamespaceInheritance */ false,
  /* canSelfClose */ true,
);

function closedBy(children: Lasting<Bytes[]>, closedByParent: boolean): TagDefinition {
  "use inline";
  return new TagDefinition(
    children,
    /* implicitNamespacePrefix */ null,
    ContentType.ParsableData,
    closedByParent,
    /* isVoid */ false,
    /* ignoreFirstLf */ false,
    /* preventNamespaceInheritance */ false,
    /* canSelfClose */ false,
  );
}

function namespace(prefix: Bytes, preventNamespaceInheritance: boolean): TagDefinition {
  "use inline";
  return new TagDefinition(
    /* closedByChildren */ [],
    prefix,
    ContentType.ParsableData,
    /* closedByParent */ false,
    /* isVoid */ false,
    /* ignoreFirstLf */ false,
    preventNamespaceInheritance,
    /* canSelfClose */ false,
  );
}

function content(contentType: ContentType, ignoreFirstLf: boolean): TagDefinition {
  "use inline";
  return new TagDefinition(
    /* closedByChildren */ [],
    /* implicitNamespacePrefix */ null,
    contentType,
    /* closedByParent */ false,
    /* isVoid */ false,
    ignoreFirstLf,
    /* preventNamespaceInheritance */ false,
    /* canSelfClose */ false,
  );
}

function VOID(): Pinned<TagDefinition> {
  return new TagDefinition(
    /* closedByChildren */ [],
    /* implicitNamespacePrefix */ null,
    ContentType.ParsableData,
    /* closedByParent */ true,
    /* isVoid */ true,
    /* ignoreFirstLf */ false,
    /* preventNamespaceInheritance */ false,
    /* canSelfClose */ false,
  );
}

function P(): Pinned<TagDefinition> {
  return closedBy(P_TABLE, true);
}

function THEAD(): Pinned<TagDefinition> {
  return closedBy(CLOSING_TAG_OMITTED_TBODY_ETC, false);
}

function TBODY(): Pinned<TagDefinition> {
  return closedBy(CLOSING_TAG_OMITTED_TBODY_ETC, true);
}

function TFOOT(): Pinned<TagDefinition> {
  return closedBy([letters("tbody")], true);
}

function TR(): Pinned<TagDefinition> {
  return closedBy([letters("tr")], true);
}

function TD(): Pinned<TagDefinition> {
  return closedBy(TD_TABLE, true);
}

function SVG(): Pinned<TagDefinition> {
  return namespace(letters("svg"), false);
}

function FOREIGN_OBJECT(): Pinned<TagDefinition> {
  return namespace(letters("svg"), true);
}

function MATH(): Pinned<TagDefinition> {
  return namespace(letters("math"), false);
}

function LI(): Pinned<TagDefinition> {
  return closedBy([letters("li")], true);
}

function DT(): Pinned<TagDefinition> {
  return closedBy(CLOSING_TAG_OMITTED_TABLE, false);
}

function DD(): Pinned<TagDefinition> {
  return closedBy(CLOSING_TAG_OMITTED_TABLE, true);
}

function RB(): Pinned<TagDefinition> {
  return closedBy(RB_TABLE, true);
}

function RTC(): Pinned<TagDefinition> {
  return closedBy(RTC_TABLE, true);
}

function OPTGROUP(): Pinned<TagDefinition> {
  return closedBy([letters("optgroup")], true);
}

function OPTION(): Pinned<TagDefinition> {
  return closedBy(CLOSING_TAG_OMITTED_OPTION_ETC, true);
}

function PRE(): Pinned<TagDefinition> {
  return content(ContentType.ParsableData, true);
}

function RAW(): Pinned<TagDefinition> {
  return content(ContentType.RawText, false);
}

function TITLE(): Pinned<TagDefinition> {
  return content(ContentType.EscapableRawText, false);
}

function TEXTAREA(): Pinned<TagDefinition> {
  return content(ContentType.EscapableRawText, true);
}

/** The entries of `getHtmlTagDefinition`, sorted by key. */
const TAG_DEFINITIONS: Lasting<[Wide, Pinned<TagDefinition>][]> = [
  [dataKey(letters("[element]")), DATA_KNOWN_KEPT],
  [dataKey(letters("[htmlelement]")), DATA_KNOWN_KEPT],
  [dataKey(letters("a")), DATA_KNOWN_KEPT],
  [dataKey(letters("abbr")), DATA_KNOWN_KEPT],
  [dataKey(letters("address")), DATA_KNOWN_KEPT],
  [dataKey(letters("area")), DATA_VOID_KEPT],
  [dataKey(letters("article")), DATA_KNOWN_KEPT],
  [dataKey(letters("aside")), DATA_KNOWN_KEPT],
  [dataKey(letters("audio")), DATA_KNOWN_KEPT],
  [dataKey(letters("b")), DATA_KNOWN_KEPT],
  [dataKey(letters("base")), DATA_VOID_KEPT],
  [dataKey(letters("bdi")), DATA_KNOWN_KEPT],
  [dataKey(letters("bdo")), DATA_KNOWN_KEPT],
  [dataKey(letters("blockquote")), DATA_KNOWN_KEPT],
  [dataKey(letters("body")), DATA_KNOWN_KEPT],
  [dataKey(letters("br")), DATA_VOID_KEPT],
  [dataKey(letters("button")), DATA_KNOWN_KEPT],
  [dataKey(letters("canvas")), DATA_KNOWN_KEPT],
  [dataKey(letters("caption")), DATA_KNOWN_KEPT],
  [dataKey(letters("cite")), DATA_KNOWN_KEPT],
  [dataKey(letters("code")), DATA_KNOWN_KEPT],
  [dataKey(letters("col")), DATA_VOID_KEPT],
  [dataKey(letters("colgroup")), DATA_KNOWN_KEPT],
  [dataKey(letters("content")), DATA_KNOWN_KEPT],
  [dataKey(letters("data")), DATA_KNOWN_KEPT],
  [dataKey(letters("datalist")), DATA_KNOWN_KEPT],
  [dataKey(letters("dd")), DD_KEPT],
  [dataKey(letters("del")), DATA_KNOWN_KEPT],
  [dataKey(letters("details")), DATA_KNOWN_KEPT],
  [dataKey(letters("dfn")), DATA_KNOWN_KEPT],
  [dataKey(letters("dialog")), DATA_KNOWN_KEPT],
  [dataKey(letters("dir")), DATA_KNOWN_KEPT],
  [dataKey(letters("div")), DATA_KNOWN_KEPT],
  [dataKey(letters("dl")), DATA_KNOWN_KEPT],
  [dataKey(letters("dt")), DT_KEPT],
  [dataKey(letters("em")), DATA_KNOWN_KEPT],
  [dataKey(letters("embed")), DATA_VOID_KEPT],
  [dataKey(letters("fieldset")), DATA_KNOWN_KEPT],
  [dataKey(letters("figcaption")), DATA_KNOWN_KEPT],
  [dataKey(letters("figure")), DATA_KNOWN_KEPT],
  [dataKey(letters("font")), DATA_KNOWN_KEPT],
  [dataKey(letters("footer")), DATA_KNOWN_KEPT],
  [dataKey(letters("foreignObject")), FOREIGN_OBJECT_KEPT],
  [dataKey(letters("form")), DATA_KNOWN_KEPT],
  [dataKey(letters("frame")), DATA_KNOWN_KEPT],
  [dataKey(letters("frameset")), DATA_KNOWN_KEPT],
  [dataKey(letters("geolocation")), DATA_KNOWN_KEPT],
  [dataKey(letters("h1")), DATA_KNOWN_KEPT],
  [dataKey(letters("h2")), DATA_KNOWN_KEPT],
  [dataKey(letters("h3")), DATA_KNOWN_KEPT],
  [dataKey(letters("h4")), DATA_KNOWN_KEPT],
  [dataKey(letters("h5")), DATA_KNOWN_KEPT],
  [dataKey(letters("h6")), DATA_KNOWN_KEPT],
  [dataKey(letters("head")), DATA_KNOWN_KEPT],
  [dataKey(letters("header")), DATA_KNOWN_KEPT],
  [dataKey(letters("hgroup")), DATA_KNOWN_KEPT],
  [dataKey(letters("hr")), DATA_VOID_KEPT],
  [dataKey(letters("html")), DATA_KNOWN_KEPT],
  [dataKey(letters("i")), DATA_KNOWN_KEPT],
  [dataKey(letters("iframe")), DATA_KNOWN_KEPT],
  [dataKey(letters("img")), DATA_VOID_KEPT],
  [dataKey(letters("input")), DATA_VOID_KEPT],
  [dataKey(letters("ins")), DATA_KNOWN_KEPT],
  [dataKey(letters("kbd")), DATA_KNOWN_KEPT],
  [dataKey(letters("keygen")), DATA_KNOWN_KEPT],
  [dataKey(letters("label")), DATA_KNOWN_KEPT],
  [dataKey(letters("legend")), DATA_KNOWN_KEPT],
  [dataKey(letters("li")), LI_KEPT],
  [dataKey(letters("link")), DATA_VOID_KEPT],
  [dataKey(letters("listing")), PRE_KEPT],
  [dataKey(letters("main")), DATA_KNOWN_KEPT],
  [dataKey(letters("map")), DATA_KNOWN_KEPT],
  [dataKey(letters("mark")), DATA_KNOWN_KEPT],
  [dataKey(letters("marquee")), DATA_KNOWN_KEPT],
  [dataKey(letters("math")), DATA_MATH_KEPT],
  [dataKey(letters("media")), DATA_KNOWN_KEPT],
  [dataKey(letters("menu")), DATA_KNOWN_KEPT],
  [dataKey(letters("menuitem")), DATA_KNOWN_KEPT],
  [dataKey(letters("meta")), DATA_VOID_KEPT],
  [dataKey(letters("meter")), DATA_KNOWN_KEPT],
  [dataKey(letters("nav")), DATA_KNOWN_KEPT],
  [dataKey(letters("noscript")), DATA_KNOWN_KEPT],
  [dataKey(letters("object")), DATA_KNOWN_KEPT],
  [dataKey(letters("ol")), DATA_KNOWN_KEPT],
  [dataKey(letters("optgroup")), OPTGROUP_KEPT],
  [dataKey(letters("option")), OPTION_KEPT],
  [dataKey(letters("output")), DATA_KNOWN_KEPT],
  [dataKey(letters("p")), DATA_P_KEPT],
  [dataKey(letters("param")), DATA_VOID_KEPT],
  [dataKey(letters("picture")), DATA_KNOWN_KEPT],
  [dataKey(letters("pre")), PRE_KEPT],
  [dataKey(letters("progress")), DATA_KNOWN_KEPT],
  [dataKey(letters("q")), DATA_KNOWN_KEPT],
  [dataKey(letters("rb")), RB_KEPT],
  [dataKey(letters("rp")), RB_KEPT],
  [dataKey(letters("rt")), RB_KEPT],
  [dataKey(letters("rtc")), RTC_KEPT],
  [dataKey(letters("ruby")), DATA_KNOWN_KEPT],
  [dataKey(letters("s")), DATA_KNOWN_KEPT],
  [dataKey(letters("samp")), DATA_KNOWN_KEPT],
  [dataKey(letters("script")), DATA_RAW_KEPT],
  [dataKey(letters("search")), DATA_KNOWN_KEPT],
  [dataKey(letters("section")), DATA_KNOWN_KEPT],
  [dataKey(letters("select")), DATA_KNOWN_KEPT],
  [dataKey(letters("selectedcontent")), DATA_KNOWN_KEPT],
  [dataKey(letters("slot")), DATA_KNOWN_KEPT],
  [dataKey(letters("small")), DATA_KNOWN_KEPT],
  [dataKey(letters("source")), DATA_VOID_KEPT],
  [dataKey(letters("span")), DATA_KNOWN_KEPT],
  [dataKey(letters("strong")), DATA_KNOWN_KEPT],
  [dataKey(letters("style")), DATA_RAW_KEPT],
  [dataKey(letters("sub")), DATA_KNOWN_KEPT],
  [dataKey(letters("summary")), DATA_KNOWN_KEPT],
  [dataKey(letters("sup")), DATA_KNOWN_KEPT],
  [dataKey(letters("svg")), SVG_KEPT],
  [dataKey(letters("table")), DATA_KNOWN_KEPT],
  [dataKey(letters("tbody")), TBODY_KEPT],
  [dataKey(letters("td")), TD_KEPT],
  [dataKey(letters("template")), DATA_KNOWN_KEPT],
  [dataKey(letters("textarea")), TEXTAREA_KEPT],
  [dataKey(letters("tfoot")), TFOOT_KEPT],
  [dataKey(letters("th")), TD_KEPT],
  [dataKey(letters("thead")), THEAD_KEPT],
  [dataKey(letters("time")), DATA_KNOWN_KEPT],
  [dataKey(letters("title")), TITLE_KEPT],
  [dataKey(letters("tr")), TR_KEPT],
  [dataKey(letters("track")), DATA_VOID_KEPT],
  [dataKey(letters("u")), DATA_KNOWN_KEPT],
  [dataKey(letters("ul")), DATA_KNOWN_KEPT],
  [dataKey(letters("unknown")), DATA_KNOWN_KEPT],
  [dataKey(letters("var")), DATA_KNOWN_KEPT],
  [dataKey(letters("video")), DATA_KNOWN_KEPT],
  [dataKey(letters("wbr")), DATA_VOID_KEPT],
];

/** `getHtmlTagDefinition` */
export function tagDefinition(name: Bytes): Pinned<TagDefinition> {
  return lookup<Pinned<TagDefinition>>(TAG_DEFINITIONS, name) ?? DEFAULT_TAG_DEFINITION;
}

/** `HTML_TAGS.has(name)` */
export function isHtmlTag(name: Bytes): boolean {
  "use inline";
  return !(searchBy(HTML_TAGS, x => orderOfBytes(x, name)) instanceof ThrownUsize);
}

/** `htmlEventAttributes.has(name)` */
export function isEventAttribute(name: Bytes): boolean {
  "use inline";
  return startsWithText(name, "on") && !(searchBy(HTML_EVENT_ATTRIBUTES, x => orderOfBytes(x, name)) instanceof ThrownUsize);
}

/** True if `element` is a known element that has an attribute named `attribute`. */
export function isAttributeOfElement(element: Bytes, attribute: Bytes): boolean {
  const attributes = attributesOfElement(element);
  if (attributes === null) return false;
  const holds =
    !(searchBy(attributes, x => orderOfBytes(x, attribute)) instanceof ThrownUsize) ||
    isSomeAnd(
      attributesOfElement(letters("*")),
      attributesOfElement2 => !(searchBy(attributesOfElement2, x => orderOfBytes(x, attribute)) instanceof ThrownUsize),
    );
  return holds;
}

/** `CSS_DISPLAY_TAGS`, sorted by key. */
const CSS_DISPLAY_TAGS: Lasting<[Wide, Display][]> = [
  [dataKey(letters("address")), Display.Block],
  [dataKey(letters("area")), Display.None],
  [dataKey(letters("article")), Display.Block],
  [dataKey(letters("aside")), Display.Block],
  [dataKey(letters("audio")), Display.InlineBlock],
  [dataKey(letters("base")), Display.None],
  [dataKey(letters("basefont")), Display.None],
  [dataKey(letters("blockquote")), Display.Block],
  [dataKey(letters("body")), Display.Block],
  [dataKey(letters("button")), Display.InlineBlock],
  [dataKey(letters("caption")), Display.Table],
  [dataKey(letters("center")), Display.Block],
  [dataKey(letters("col")), Display.Table],
  [dataKey(letters("colgroup")), Display.Table],
  [dataKey(letters("datalist")), Display.None],
  [dataKey(letters("dd")), Display.Block],
  [dataKey(letters("details")), Display.Block],
  [dataKey(letters("dialog")), Display.Block],
  [dataKey(letters("dir")), Display.Block],
  [dataKey(letters("div")), Display.Block],
  [dataKey(letters("dl")), Display.Block],
  [dataKey(letters("dt")), Display.Block],
  [dataKey(letters("fieldset")), Display.Block],
  [dataKey(letters("figcaption")), Display.Block],
  [dataKey(letters("figure")), Display.Block],
  [dataKey(letters("footer")), Display.Block],
  [dataKey(letters("form")), Display.Block],
  [dataKey(letters("h1")), Display.Block],
  [dataKey(letters("h2")), Display.Block],
  [dataKey(letters("h3")), Display.Block],
  [dataKey(letters("h4")), Display.Block],
  [dataKey(letters("h5")), Display.Block],
  [dataKey(letters("h6")), Display.Block],
  [dataKey(letters("head")), Display.None],
  [dataKey(letters("header")), Display.Block],
  [dataKey(letters("hgroup")), Display.Block],
  [dataKey(letters("hr")), Display.Block],
  [dataKey(letters("html")), Display.Block],
  [dataKey(letters("input")), Display.InlineBlock],
  [dataKey(letters("legend")), Display.Block],
  [dataKey(letters("li")), Display.ListItem],
  [dataKey(letters("link")), Display.None],
  [dataKey(letters("listing")), Display.Block],
  [dataKey(letters("main")), Display.Block],
  [dataKey(letters("marquee")), Display.InlineBlock],
  [dataKey(letters("menu")), Display.Block],
  [dataKey(letters("meta")), Display.None],
  [dataKey(letters("meter")), Display.InlineBlock],
  [dataKey(letters("nav")), Display.Block],
  [dataKey(letters("noembed")), Display.None],
  [dataKey(letters("noframes")), Display.None],
  [dataKey(letters("object")), Display.InlineBlock],
  [dataKey(letters("ol")), Display.Block],
  [dataKey(letters("optgroup")), Display.Block],
  [dataKey(letters("option")), Display.Block],
  [dataKey(letters("p")), Display.Block],
  [dataKey(letters("param")), Display.Block],
  [dataKey(letters("plaintext")), Display.Block],
  [dataKey(letters("pre")), Display.Block],
  [dataKey(letters("progress")), Display.InlineBlock],
  [dataKey(letters("rp")), Display.None],
  [dataKey(letters("rt")), Display.Inline],
  [dataKey(letters("ruby")), Display.Inline],
  [dataKey(letters("script")), Display.Block],
  [dataKey(letters("search")), Display.Block],
  [dataKey(letters("section")), Display.Block],
  [dataKey(letters("select")), Display.InlineBlock],
  [dataKey(letters("slot")), Display.Inline],
  [dataKey(letters("source")), Display.Block],
  [dataKey(letters("style")), Display.None],
  [dataKey(letters("summary")), Display.Block],
  [dataKey(letters("table")), Display.Table],
  [dataKey(letters("tbody")), Display.Table],
  [dataKey(letters("td")), Display.TableCell],
  [dataKey(letters("template")), Display.Inline],
  [dataKey(letters("tfoot")), Display.Table],
  [dataKey(letters("th")), Display.TableCell],
  [dataKey(letters("thead")), Display.Table],
  [dataKey(letters("title")), Display.None],
  [dataKey(letters("tr")), Display.Table],
  [dataKey(letters("track")), Display.Block],
  [dataKey(letters("ul")), Display.Block],
  [dataKey(letters("video")), Display.InlineBlock],
  [dataKey(letters("xmp")), Display.Block],
];

/** `CSS_DISPLAY_TAGS[name]` */
export function cssDisplayOfTag(name: Bytes): Display | null {
  return lookup<Display>(CSS_DISPLAY_TAGS, name);
}

/** True if `CSS_WHITE_SPACE_TAGS[name]` starts with `pre`. */
export function isPreTag(name: Bytes): boolean {
  "use inline";
  if (isText(name, "listing") || isText(name, "plaintext") || isText(name, "pre") || isText(name, "textarea") || isText(name, "xmp"))
    return true;
  return false;
}

/** `@prettier/html-tags`, sorted. */
const HTML_TAGS: Lasting<Bytes[]> = [
  letters("a"),
  letters("abbr"),
  letters("acronym"),
  letters("address"),
  letters("applet"),
  letters("area"),
  letters("article"),
  letters("aside"),
  letters("audio"),
  letters("b"),
  letters("base"),
  letters("basefont"),
  letters("bdi"),
  letters("bdo"),
  letters("bgsound"),
  letters("big"),
  letters("blink"),
  letters("blockquote"),
  letters("body"),
  letters("br"),
  letters("button"),
  letters("canvas"),
  letters("caption"),
  letters("center"),
  letters("cite"),
  letters("code"),
  letters("col"),
  letters("colgroup"),
  letters("command"),
  letters("content"),
  letters("data"),
  letters("datalist"),
  letters("dd"),
  letters("del"),
  letters("details"),
  letters("dfn"),
  letters("dialog"),
  letters("dir"),
  letters("div"),
  letters("dl"),
  letters("dt"),
  letters("em"),
  letters("embed"),
  letters("fencedframe"),
  letters("fieldset"),
  letters("figcaption"),
  letters("figure"),
  letters("font"),
  letters("footer"),
  letters("form"),
  letters("frame"),
  letters("frameset"),
  letters("geolocation"),
  letters("h1"),
  letters("h2"),
  letters("h3"),
  letters("h4"),
  letters("h5"),
  letters("h6"),
  letters("head"),
  letters("header"),
  letters("hgroup"),
  letters("hr"),
  letters("html"),
  letters("i"),
  letters("iframe"),
  letters("image"),
  letters("img"),
  letters("input"),
  letters("ins"),
  letters("isindex"),
  letters("kbd"),
  letters("keygen"),
  letters("label"),
  letters("legend"),
  letters("li"),
  letters("link"),
  letters("listing"),
  letters("main"),
  letters("map"),
  letters("mark"),
  letters("marquee"),
  letters("math"),
  letters("menu"),
  letters("menuitem"),
  letters("meta"),
  letters("meter"),
  letters("multicol"),
  letters("nav"),
  letters("nextid"),
  letters("nobr"),
  letters("noembed"),
  letters("noframes"),
  letters("noscript"),
  letters("object"),
  letters("ol"),
  letters("optgroup"),
  letters("option"),
  letters("output"),
  letters("p"),
  letters("param"),
  letters("picture"),
  letters("plaintext"),
  letters("pre"),
  letters("progress"),
  letters("q"),
  letters("rb"),
  letters("rbc"),
  letters("rp"),
  letters("rt"),
  letters("rtc"),
  letters("ruby"),
  letters("s"),
  letters("samp"),
  letters("script"),
  letters("search"),
  letters("section"),
  letters("select"),
  letters("selectedcontent"),
  letters("shadow"),
  letters("slot"),
  letters("small"),
  letters("source"),
  letters("spacer"),
  letters("span"),
  letters("strike"),
  letters("strong"),
  letters("style"),
  letters("sub"),
  letters("summary"),
  letters("sup"),
  letters("svg"),
  letters("table"),
  letters("tbody"),
  letters("td"),
  letters("template"),
  letters("textarea"),
  letters("tfoot"),
  letters("th"),
  letters("thead"),
  letters("time"),
  letters("title"),
  letters("tr"),
  letters("track"),
  letters("tt"),
  letters("u"),
  letters("ul"),
  letters("var"),
  letters("video"),
  letters("wbr"),
  letters("xmp"),
];

/** `@prettier/html-event-attributes`, sorted. */
const HTML_EVENT_ATTRIBUTES: Lasting<Bytes[]> = [
  letters("onabort"),
  letters("onafterprint"),
  letters("onauxclick"),
  letters("onbeforeinput"),
  letters("onbeforematch"),
  letters("onbeforeprint"),
  letters("onbeforetoggle"),
  letters("onbeforeunload"),
  letters("onblur"),
  letters("oncancel"),
  letters("oncanplay"),
  letters("oncanplaythrough"),
  letters("onchange"),
  letters("onclick"),
  letters("onclose"),
  letters("oncommand"),
  letters("oncontextlost"),
  letters("oncontextmenu"),
  letters("oncontextrestored"),
  letters("oncopy"),
  letters("oncuechange"),
  letters("oncut"),
  letters("ondblclick"),
  letters("ondrag"),
  letters("ondragend"),
  letters("ondragenter"),
  letters("ondragleave"),
  letters("ondragover"),
  letters("ondragstart"),
  letters("ondrop"),
  letters("ondurationchange"),
  letters("onemptied"),
  letters("onended"),
  letters("onerror"),
  letters("onfocus"),
  letters("onformdata"),
  letters("onhashchange"),
  letters("oninput"),
  letters("oninvalid"),
  letters("onkeydown"),
  letters("onkeypress"),
  letters("onkeyup"),
  letters("onlanguagechange"),
  letters("onload"),
  letters("onloadeddata"),
  letters("onloadedmetadata"),
  letters("onloadstart"),
  letters("onmessage"),
  letters("onmessageerror"),
  letters("onmousedown"),
  letters("onmouseenter"),
  letters("onmouseleave"),
  letters("onmousemove"),
  letters("onmouseout"),
  letters("onmouseover"),
  letters("onmouseup"),
  letters("onoffline"),
  letters("ononline"),
  letters("onpagehide"),
  letters("onpagereveal"),
  letters("onpageshow"),
  letters("onpageswap"),
  letters("onpaste"),
  letters("onpause"),
  letters("onplay"),
  letters("onplaying"),
  letters("onpopstate"),
  letters("onprogress"),
  letters("onratechange"),
  letters("onrejectionhandled"),
  letters("onreset"),
  letters("onresize"),
  letters("onscroll"),
  letters("onscrollend"),
  letters("onsecuritypolicyviolation"),
  letters("onseeked"),
  letters("onseeking"),
  letters("onselect"),
  letters("onslotchange"),
  letters("onstalled"),
  letters("onstorage"),
  letters("onsubmit"),
  letters("onsuspend"),
  letters("ontimeupdate"),
  letters("ontoggle"),
  letters("onunhandledrejection"),
  letters("onunload"),
  letters("onvolumechange"),
  letters("onwaiting"),
  letters("onwheel"),
];

/** `html-element-attributes`: the sorted attributes of the element `name`. `*` has the attributes of all elements. */
function attributesOfElement(name: Bytes): Lasting<Bytes[]> | null {
  if (name.length === 1 && name[0] === ch("*")) return ATTRIBUTES_OF_ELEMENT_TABLE;
  if (name.length === 1 && name[0] === ch("a")) return ATTRIBUTES_OF_ELEMENT_CHARSET_ETC;
  if (isText(name, "applet")) return ATTRIBUTES_OF_ELEMENT_TABLE_3;
  if (isText(name, "area")) return ATTRIBUTES_OF_ELEMENT_ALT_ETC;
  if (isText(name, "audio")) return ATTRIBUTES_OF_ELEMENT_AUTOPLAY_ETC_2;
  if (isText(name, "base")) return ATTRIBUTES_OF_ELEMENT_HREF_ETC;
  if (isText(name, "basefont") || isText(name, "font")) return START_TAG_TABLE;
  if (isText(name, "blockquote") || (name.length === 1 && name[0] === ch("q"))) return [letters("cite")];
  if (isText(name, "body")) return ATTRIBUTES_OF_ELEMENT_ALINK_ETC;
  if (isText(name, "br")) return [letters("clear")];
  if (isText(name, "button")) return ATTRIBUTES_OF_ELEMENT_COMMAND_ETC;
  if (isText(name, "canvas")) return ATTRIBUTES_OF_ELEMENT_HEIGHT_ETC_3;
  if (
    isText(name, "caption") ||
    isText(name, "div") ||
    isText(name, "h1") ||
    isText(name, "h2") ||
    isText(name, "h3") ||
    isText(name, "h4") ||
    isText(name, "h5") ||
    isText(name, "h6") ||
    isText(name, "legend") ||
    (name.length === 1 && name[0] === ch("p"))
  ) {
    return [letters("align")];
  }
  if (isText(name, "col") || isText(name, "colgroup")) return ATTRIBUTES_OF_ELEMENT_ALIGN_ETC;
  if (isText(name, "data")) return [letters("value")];
  if (isText(name, "del") || isText(name, "ins")) return ATTRIBUTES_OF_ELEMENT_CITE_ETC;
  if (isText(name, "details")) return ATTRIBUTES_OF_ELEMENT_NAME_ETC;
  if (isText(name, "dialog")) return ATTRIBUTES_OF_ELEMENT_CLOSEDBY_ETC;
  if (isText(name, "dir") || isText(name, "dl") || isText(name, "menu")) return [letters("compact")];
  if (isText(name, "embed")) return ATTRIBUTES_OF_ELEMENT_HEIGHT_ETC;
  if (isText(name, "fieldset")) return ATTRIBUTES_OF_ELEMENT_DISABLED_ETC;
  if (isText(name, "form")) return ATTRIBUTES_OF_ELEMENT_ACCEPT_ETC;
  if (isText(name, "frame")) return ATTRIBUTES_OF_ELEMENT_FRAMEBORDER_ETC;
  if (isText(name, "frameset")) return ATTRIBUTES_OF_ELEMENT_COLS_ETC;
  if (isText(name, "head")) return [letters("profile")];
  if (isText(name, "hr")) return ATTRIBUTES_OF_ELEMENT_ALIGN_ETC_2;
  if (isText(name, "html")) return ATTRIBUTES_OF_ELEMENT_MANIFEST_ETC;
  if (isText(name, "iframe")) return ATTRIBUTES_OF_ELEMENT_ALIGN_ETC_3;
  if (isText(name, "img")) return ATTRIBUTES_OF_ELEMENT_TABLE_22;
  if (isText(name, "input")) return ATTRIBUTES_OF_ELEMENT_ACCEPT_ETC_2;
  if (isText(name, "isindex")) return [letters("prompt")];
  if (isText(name, "label")) return ATTRIBUTES_OF_ELEMENT_FOR_ETC;
  if (isText(name, "li")) return ATTRIBUTES_OF_ELEMENT_TYPE_ETC;
  if (isText(name, "link")) return ATTRIBUTES_OF_ELEMENT_AS_ETC;
  if (isText(name, "map") || isText(name, "slot")) return [letters("name")];
  if (isText(name, "meta")) return ATTRIBUTES_OF_ELEMENT_CHARSET_ETC_2;
  if (isText(name, "meter")) return ATTRIBUTES_OF_ELEMENT_HIGH_ETC;
  if (isText(name, "object")) return ATTRIBUTES_OF_ELEMENT_TABLE_29;
  if (isText(name, "ol")) return ATTRIBUTES_OF_ELEMENT_COMPACT_ETC;
  if (isText(name, "optgroup")) return ATTRIBUTES_OF_ELEMENT_DISABLED_ETC_2;
  if (isText(name, "option")) return ATTRIBUTES_OF_ELEMENT_DISABLED_ETC_3;
  if (isText(name, "output")) return ATTRIBUTES_OF_ELEMENT_FOR_ETC_2;
  if (isText(name, "param")) return ATTRIBUTES_OF_ELEMENT_NAME_ETC_2;
  if (isText(name, "pre")) return [letters("width")];
  if (isText(name, "progress")) return ATTRIBUTES_OF_ELEMENT_MAX_ETC;
  if (isText(name, "script")) return ATTRIBUTES_OF_ELEMENT_ASYNC_ETC;
  if (isText(name, "select")) return ATTRIBUTES_OF_ELEMENT_AUTOCOMPLETE_ETC;
  if (isText(name, "source")) return ATTRIBUTES_OF_ELEMENT_HEIGHT_ETC_2;
  if (isText(name, "style")) return ATTRIBUTES_OF_ELEMENT_BLOCKING_ETC;
  if (isText(name, "table")) return ATTRIBUTES_OF_ELEMENT_TABLE_40;
  if (isText(name, "tbody") || isText(name, "tfoot") || isText(name, "thead")) return ATTRIBUTES_OF_ELEMENT_TABLE_41;
  if (isText(name, "td") || isText(name, "th")) return ATTRIBUTES_OF_ELEMENT_ABBR_ETC;
  if (isText(name, "template")) return ATTRIBUTES_OF_ELEMENT_SHADOWROOTCLONABLE_ETC;
  if (isText(name, "textarea")) return ATTRIBUTES_OF_ELEMENT_AUTOCOMPLETE_ETC_2;
  if (isText(name, "time")) return [letters("datetime")];
  if (isText(name, "tr")) return ATTRIBUTES_OF_ELEMENT_TABLE_45;
  if (isText(name, "track")) return ATTRIBUTES_OF_ELEMENT_DEFAULT_ETC;
  if (isText(name, "ul")) return ATTRIBUTES_OF_ELEMENT_COMPACT_ETC_2;
  if (isText(name, "video")) return ATTRIBUTES_OF_ELEMENT_AUTOPLAY_ETC;
  return null;
}
