"use on demand";
"use among threads";
import { Buf, orderOfBytes, orderOfTextAndBytes, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiLower, isSame, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode } from "../../../../rust/formatting.ts";
import { asUtf8, isAscii } from "../../../../rust/highway.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { isLowercaseChar, isUppercaseChar } from "../../../../rust/texts.ts";
import { Vec, mappedList, pinned, searchBy } from "../../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { contains, containsChar } from "../../../bun-core/string/immutable.ts";
import {
  type Wtf8Codepoints,
  wtf8Codepoints,
  wtf8CodepointsNext,
  wtf8FirstCodepoint,
} from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Key, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { getIdentifierName } from "../../oxlint/ast-util.ts";
import { isValidAriaProperty } from "../a11y.ts";
import { isJsx } from "../react.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isLowerCase, toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** oxlint doesn't have the last two. */
const DOM_PROPERTIES_IGNORE_CASE: Lasting<string[]> = [
  "charset",
  "allowFullScreen",
  "webkitAllowFullScreen",
  "mozAllowFullScreen",
  "webkitDirectory",
  "popoverTarget",
  "popoverTargetAction",
];

const DOM_PROPERTIES_IGNORE_CASE_AT_HAND: Inline<Lasting<string[]>, 7> = DOM_PROPERTIES_IGNORE_CASE.slice();

/** Disallow usage of unknown DOM property. */
export class NoUnknownProperty implements Value {
  constructor(
    readonly ignore: Pinned<Vec<Bytes>>,
    readonly requireDataLowercase: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-unknown-property", Kind.None).withFixable(Fixable.Code).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoUnknownProperty {
    const options2 = optionsObject(options, 0);
    const list = pinned(objectStrings(options2, "ignore"));
    return new NoUnknownProperty(
      mappedList<string, Bytes>(list.all(), item => bytesNear(item)),
      objectBoolOr(options2, "requireDataLowercase", false),
    );
  }

  start(file: File): [u64, u64, u64] | null | undefined {
    "use inline";
    return !file.language.isOxlint || isJsx(file) ? null : undefined;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnknownProperty, [u64, u64, u64] | null>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const attributes = jsx.attrs();
    const file = cx.base.file;
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = jsx.tag();
    if (!(tag !== null && !attributes.isEmpty(Prop))) return;
    const tag2 = tag.tag();
    const name = getIdentifierName(jsx);
    if (tag2 === ExprTag.Dot) return;
    let elType: Bytes;
    if (name !== null) {
      // oxlint has no name for `<this>` and skips `<a:b>`. Upstream still checks the `data-*` attributes of
      // `<a:b>`.
      elType = name.bytes();
    } else {
      if (name === null && isOxlint) return;
      if (tag2 === ExprTag.This && name === null) elType = letters("this");
      else elType = NOTHING;
    }
    const isFbt = isText(elType, "fbt") || isText(elType, "fbs");
    // Skip components. `fbt` and `fbs` aren't DOM elements either, but upstream still checks their `data-*`
    // attributes.
    if (isOxlint) {
      let startsWithLowercase: boolean;
      done2: {
        if (elType.length > 0) {
          const first = elType[0];
          if (isAsciiCode(first)) {
            startsWithLowercase = isAsciiLower(first);
            break done2;
          }
        }
        startsWithLowercase = containsChar(elType, ch("-"));
        if (startsWithLowercase) {
          const wtf8FirstCodepoint2 = wtf8FirstCodepoint(elType);
          const it = wtf8FirstCodepoint2 !== null ? fromU32(wtf8FirstCodepoint2) : null;
          startsWithLowercase = it !== null && isLowercaseChar(it);
        }
      }
      if (!startsWithLowercase || isFbt) return;
    }
    let isValidHtmlTag: boolean = !isFbt && matchesHtmlTagConventions(elType);
    if (isValidHtmlTag) {
      const found = attributes.some(Prop, attribute => {
        const key = attribute.key();
        if (key === null) return false;
        return key.is("is");
      });
      isValidHtmlTag = !found;
    }
    if (!isValidHtmlTag && !this.requireDataLowercase) return;
    for (const attribute of attributes.each(Prop)) {
      const attributeKey = attribute.key();
      if (attributeKey === null) continue;
      const f = (key: Key): [Key, Bytes] | null => {
        const name = key.getName();
        if (name === null) return null;
        return [key, name.bytes()];
      };
      const attributeKeyF = f(attributeKey);
      if (attributeKeyF === null) continue;
      const key = attributeKeyF[0];
      let actualName = attributeKeyF[1];
      // Upstream uses the source text, which can contain whitespace and comments: `a : b`.
      if (!isOxlint && containsChar(actualName, ch(":"))) actualName = slice(file, key.span(file));
      if (this.ignore.all().some(x => isSame(x, actualName))) continue;
      if (isValidDataAttr(actualName, isOxlint)) {
        if (!this.requireDataLowercase) continue;
        // oxlint reports the name, here and everywhere below, and uses Unicode properties.
        if (
          isOxlint &&
          anyChar(actualName, a => {
            return isUppercaseChar(a);
          })
        ) {
          cx.report(key.span(file), OXLINT_DATA_LOWERCASE_REQUIRED)
            .helpWith(() => `Use '${asUtf8(mappedBytes(actualName, lower).bytes())}' instead`)
            .drop();
        } else if (!isOxlint && !isLowerCase(actualName)) {
          cx.report(attribute, DATA_LOWERCASE_REQUIRED).data("name", actualName).data("lowerCaseName", toLowerCase(actualName)).drop();
        }
        continue;
      }
      // oxlint doesn't have these two.
      const isAria =
        isValidAriaProperty(actualName) ||
        (!isOxlint && (isText(actualName, "aria-colindextext") || isText(actualName, "aria-rowindextext")));
      if (!isValidHtmlTag || isAria) continue;
      // For upstream the Kelvin sign lowercases to `k`.
      const folded: Cow<Bytes, Pinned<Buf>> = isOxlint || isAscii(actualName)
        ? { kind: CowKind.Borrowed, value: actualName }
        : toLowerCase(actualName);
      const count = Math.min(7, isOxlint ? 5 : 7);
      let name: Bytes | null = null;
      for (let i = 0; i < count; i++) {
        if (eqIgnoreAsciiCase(bytesNear(DOM_PROPERTIES_IGNORE_CASE_AT_HAND[i]), cowDeref_U8s(folded))) {
          name = bytesNear(DOM_PROPERTIES_IGNORE_CASE_AT_HAND[i]);
          break;
        }
      }
      const name2: Bytes = name ?? actualName;
      const tags = allowedTags(name2, isOxlint);
      if (tags !== null) {
        if (tags.some(x => isText(elType, x))) continue;
        if (isOxlint) {
          const gone = pinned(
            cx.report(key.span(file), OXLINT_INVALID_PROP_ON_TAG).helpWith(() => {
              const prop = actualName;
              return `Property '${asUtf8(prop)}' is only allowed on: ${tags.join(", ")}`;
            }),
          );
          gone.drop();
        } else {
          cx.report(attribute, INVALID_PROP_ON_TAG)
            .data("name", actualName)
            .data("tagName", elType)
            .data("allowedTags", tags.join(", "))
            .drop();
        }
        continue;
      }
      const version = (): [u64, u64, u64] => {
        if (cx.state === null) cx.state = getReactVersionFromContext(file);
        return cx.state;
      };
      const standardName = getStandardName(name2, cowDeref_U8s(folded), isOxlint, version);
      if (standardName !== null && isText(name2, standardName)) continue;
      const span = key.span(file);
      // oxlint suggests what upstream fixes.
      if (standardName !== null && isOxlint) {
        const gone = pinned(
          cx
            .report(span, OXLINT_UNKNOWN_PROP)
            .helpWith(() => `Use '${standardName}' instead`)
            .suggestWith(USE_STANDARD_NAME, [["x1", bytesNear(standardName)]], fixer => pinned(fixerReplace(fixer, span, standardName))),
        );
        gone.drop();
      } else if (standardName === null && isOxlint) {
        cx.report(span, OXLINT_UNKNOWN_PROP).helpString("Remove unknown property").drop();
      } else if (standardName !== null && !isOxlint) {
        const gone = pinned(
          cx
            .report(attribute, UNKNOWN_PROP_WITH_STANDARD_NAME)
            .data("name", actualName)
            .data("standardName", standardName)
            .fix(fixer => pinned(fixerReplace(fixer, span, standardName))),
        );
        gone.drop();
      } else {
        cx.report(attribute, UNKNOWN_PROP).data("name", actualName).drop();
      }
    }
  }
}

const INVALID_PROP_ON_TAG: Message = Message.new(
  "invalidPropOnTag",
  "Invalid property '{{name}}' found on tag '{{tagName}}', but it is only allowed on: {{allowedTags}}",
);

const UNKNOWN_PROP_WITH_STANDARD_NAME: Message = Message.new(
  "unknownPropWithStandardName",
  "Unknown property '{{name}}' found, use '{{standardName}}' instead",
);

const UNKNOWN_PROP: Message = Message.new("unknownProp", "Unknown property '{{name}}' found");

const DATA_LOWERCASE_REQUIRED: Message = Message.new(
  "dataLowercaseRequired",
  "React does not recognize data-* props with uppercase characters on a DOM element. Found '{{name}}', use '{{lowerCaseName}}' instead",
);

const OXLINT_INVALID_PROP_ON_TAG: Message = Message.new("", "Invalid property found");

const OXLINT_DATA_LOWERCASE_REQUIRED: Message = Message.new(
  "",
  "React does not recognize data-* props with uppercase characters on a DOM element",
);

const OXLINT_UNKNOWN_PROP: Message = Message.new("", "Unknown property found");
const USE_STANDARD_NAME: Message = Message.new("", "Use '{{x1}}' instead");

/** The elements each attribute is valid on, in the order oxlint lists them. Sorted by attribute. */
const ATTRIBUTE_TAGS_MAP: Lasting<[string, Lasting<string[]>][]> = [
  ["abbr", ["td", "th"]],
  ["align", ["table", "th", "colgroup", "img", "caption", "hr", "tfoot", "thead", "tr", "col", "iframe", "td", "applet", "tbody"]],
  ["allowFullScreen", ["video", "iframe"]],
  ["as", ["link"]],
  ["autoPictureInPicture", ["video"]],
  ["charset", ["meta"]],
  ["checked", ["input"]],
  ["closedby", ["dialog"]],
  ["controls", ["audio", "video"]],
  ["controlsList", ["audio", "video"]],
  ["credentialless", ["iframe"]],
  ["crossOrigin", ["audio", "script", "link", "image", "video", "img"]],
  ["disablePictureInPicture", ["video"]],
  ["disableRemotePlayback", ["audio", "video"]],
  ["displaystyle", ["math"]],
  ["download", ["a", "area"]],
  ["fetchPriority", ["script", "img", "link"]],
  [
    "fill",
    [
      "tspan",
      "set",
      "animateColor",
      "line",
      "svg",
      "path",
      "text",
      "ellipse",
      "use",
      "marker",
      "tref",
      "rect",
      "polygon",
      "symbol",
      "g",
      "mask",
      "textPath",
      "altGlyph",
      "animateMotion",
      "polyline",
      "circle",
      "animateTransform",
      "animate",
    ],
  ],
  ["focusable", ["svg"]],
  ["imageSizes", ["link"]],
  ["imageSrcSet", ["link"]],
  ["loop", ["audio", "video"]],
  ["mozAllowFullScreen", ["video", "iframe"]],
  ["muted", ["audio", "video"]],
  ["noModule", ["script"]],
  ["onAbort", ["audio", "video"]],
  ["onCanPlay", ["audio", "video"]],
  ["onCanPlayThrough", ["audio", "video"]],
  ["onCancel", ["dialog"]],
  ["onClose", ["dialog"]],
  ["onDurationChange", ["audio", "video"]],
  ["onEmptied", ["audio", "video"]],
  ["onEncrypted", ["audio", "video"]],
  ["onEnded", ["audio", "video"]],
  ["onError", ["img", "iframe", "video", "picture", "audio", "link", "source", "script"]],
  ["onLoad", ["iframe", "link", "body", "script", "source", "object", "img", "picture"]],
  ["onLoadStart", ["audio", "video"]],
  ["onLoadedData", ["audio", "video"]],
  ["onLoadedMetadata", ["audio", "video"]],
  ["onPause", ["audio", "video"]],
  ["onPlay", ["audio", "video"]],
  ["onPlaying", ["audio", "video"]],
  ["onProgress", ["audio", "video"]],
  ["onRateChange", ["audio", "video"]],
  ["onResize", ["audio", "video"]],
  ["onSeeked", ["audio", "video"]],
  ["onSeeking", ["audio", "video"]],
  ["onStalled", ["audio", "video"]],
  ["onSuspend", ["audio", "video"]],
  ["onTimeUpdate", ["audio", "video"]],
  ["onVolumeChange", ["audio", "video"]],
  ["onWaiting", ["audio", "video"]],
  ["playsInline", ["video"]],
  ["popoverTarget", ["input", "button"]],
  ["popoverTargetAction", ["input", "button"]],
  ["poster", ["video"]],
  ["precedence", ["link", "style"]],
  ["preload", ["audio", "video"]],
  ["property", ["meta"]],
  ["returnValue", ["dialog"]],
  ["scrolling", ["iframe"]],
  ["shadowrootclonable", ["template"]],
  ["shadowrootdelegatesfocus", ["template"]],
  ["shadowrootmode", ["template"]],
  ["shadowrootserializable", ["template"]],
  ["transform-origin", ["rect"]],
  ["valign", ["tfoot", "col", "tr", "th", "td", "colgroup", "thead", "tbody"]],
  ["viewBox", ["symbol", "svg", "marker", "pattern", "view"]],
  ["webkitAllowFullScreen", ["video", "iframe"]],
  ["webkitDirectory", ["input"]],
];

/**
 * Upstream's version of the `ATTRIBUTE_TAGS_MAP` entries that differ, with the elements in its order. An empty list
 * means upstream has no such entry.
 */
const UPSTREAM_ATTRIBUTE_TAGS_MAP: Lasting<[string, Lasting<string[]>][]> = [
  ["abbr", ["th", "td"]],
  ["align", ["applet", "caption", "col", "colgroup", "hr", "iframe", "img", "table", "tbody", "td", "tfoot", "th", "thead", "tr"]],
  ["allowFullScreen", ["iframe", "video"]],
  ["closedby", []],
  ["credentialless", []],
  ["crossOrigin", ["script", "img", "video", "audio", "link", "image"]],
  ["fetchPriority", []],
  [
    "fill",
    [
      "altGlyph",
      "circle",
      "ellipse",
      "g",
      "line",
      "marker",
      "mask",
      "path",
      "polygon",
      "polyline",
      "rect",
      "svg",
      "symbol",
      "text",
      "textPath",
      "tref",
      "tspan",
      "use",
      "animate",
      "animateColor",
      "animateMotion",
      "animateTransform",
      "set",
    ],
  ],
  ["mozAllowFullScreen", ["iframe", "video"]],
  ["onError", ["audio", "video", "img", "link", "source", "script", "picture", "iframe"]],
  ["onLoad", ["script", "img", "link", "picture", "iframe", "object", "source"]],
  ["popoverTarget", []],
  ["popoverTargetAction", []],
  ["precedence", []],
  ["valign", ["tr", "td", "th", "thead", "tbody", "tfoot", "colgroup", "col"]],
  ["viewBox", ["marker", "pattern", "svg", "symbol", "view"]],
  ["webkitAllowFullScreen", ["iframe", "video"]],
];

/**
 * The names that both tools recognize. Like the next two tables, it's sorted case-insensitively, and no two names
 * differ only in case.
 */
const DOM_PROPERTIES_NAMES: Lasting<string[]> = [
  "accentHeight",
  "accept",
  "acceptCharset",
  "accessKey",
  "accumulate",
  "action",
  "additive",
  "alignmentBaseline",
  "allow",
  "alphabetic",
  "alt",
  "amplitude",
  "arabicForm",
  "as",
  "ascent",
  "async",
  "attributeName",
  "attributeType",
  "autoCapitalize",
  "autoComplete",
  "autoCorrect",
  "autoFocus",
  "autoPictureInPicture",
  "autoPlay",
  "autoSave",
  "azimuth",
  "baseFrequency",
  "baselineShift",
  "baseProfile",
  "bbox",
  "begin",
  "bias",
  "border",
  "buffered",
  "by",
  "calcMode",
  "capHeight",
  "capture",
  "cellPadding",
  "cellSpacing",
  "challenge",
  "children",
  "cite",
  "classID",
  "className",
  "clip",
  "clipPath",
  "clipPathUnits",
  "clipRule",
  "code",
  "codeBase",
  "color",
  "colorInterpolation",
  "colorInterpolationFilters",
  "colorProfile",
  "colorRendering",
  "cols",
  "colSpan",
  "content",
  "contentEditable",
  "contentScriptType",
  "contentStyleType",
  "contextMenu",
  "controls",
  "controlsList",
  "coords",
  "crossOrigin",
  "csp",
  "cursor",
  "cx",
  "cy",
  "d",
  "dangerouslySetInnerHTML",
  "data",
  "dateTime",
  "decelerate",
  "decoding",
  "default",
  "defaultChecked",
  "defaultValue",
  "defer",
  "descent",
  "diffuseConstant",
  "dir",
  "direction",
  "disabled",
  "disablePictureInPicture",
  "disableRemotePlayback",
  "display",
  "divisor",
  "dominantBaseline",
  "draggable",
  "dur",
  "dx",
  "dy",
  "edgeMode",
  "elevation",
  "enableBackground",
  "encType",
  "end",
  "enterKeyHint",
  "exponent",
  "exportParts",
  "fill",
  "fillOpacity",
  "fillRule",
  "filter",
  "filterRes",
  "filterUnits",
  "floodColor",
  "floodOpacity",
  "fontFamily",
  "fontSize",
  "fontSizeAdjust",
  "fontStretch",
  "fontStyle",
  "fontVariant",
  "fontWeight",
  "form",
  "formAction",
  "format",
  "formEncType",
  "formMethod",
  "formNoValidate",
  "formTarget",
  "fr",
  "frameBorder",
  "from",
  "fx",
  "fy",
  "g1",
  "g2",
  "glyphName",
  "glyphOrientationHorizontal",
  "glyphOrientationVertical",
  "glyphRef",
  "gradientTransform",
  "gradientUnits",
  "hanging",
  "headers",
  "height",
  "hidden",
  "high",
  "horizAdvX",
  "horizOriginX",
  "href",
  "hrefLang",
  "htmlFor",
  "httpEquiv",
  "icon",
  "id",
  "ideographic",
  "imageRendering",
  "imageSizes",
  "imageSrcSet",
  "importance",
  "in",
  "in2",
  "inert",
  "inputMode",
  "integrity",
  "intercept",
  "isMap",
  "itemID",
  "itemProp",
  "itemRef",
  "itemScope",
  "itemType",
  "k",
  "k1",
  "k2",
  "k3",
  "k4",
  "kernelMatrix",
  "kernelUnitLength",
  "kerning",
  "key",
  "keyParams",
  "keyPoints",
  "keySplines",
  "keyTimes",
  "keyType",
  "kind",
  "label",
  "lang",
  "language",
  "lengthAdjust",
  "letterSpacing",
  "lightingColor",
  "limitingConeAngle",
  "list",
  "loading",
  "local",
  "loop",
  "low",
  "manifest",
  "marginHeight",
  "marginWidth",
  "markerEnd",
  "markerHeight",
  "markerMid",
  "markerStart",
  "markerUnits",
  "markerWidth",
  "mask",
  "maskContentUnits",
  "maskUnits",
  "mathematical",
  "max",
  "maxLength",
  "media",
  "mediaGroup",
  "method",
  "min",
  "minLength",
  "mode",
  "multiple",
  "muted",
  "name",
  "nonce",
  "noValidate",
  "numOctaves",
  "offset",
  "onAbort",
  "onAbortCapture",
  "onAnimationEnd",
  "onAnimationEndCapture",
  "onAnimationIteration",
  "onAnimationStart",
  "onAnimationStartCapture",
  "onAuxClick",
  "onAuxClickCapture",
  "onBeforeInput",
  "onBeforeInputCapture",
  "onBeforeToggle",
  "onBlur",
  "onBlurCapture",
  "onCanPlay",
  "onCanPlayCapture",
  "onCanPlayThrough",
  "onCanPlayThroughCapture",
  "onChange",
  "onChangeCapture",
  "onClick",
  "onClickCapture",
  "onCompositionEnd",
  "onCompositionEndCapture",
  "onCompositionStart",
  "onCompositionStartCapture",
  "onCompositionUpdate",
  "onCompositionUpdateCapture",
  "onContextMenu",
  "onContextMenuCapture",
  "onCopy",
  "onCopyCapture",
  "onCut",
  "onCutCapture",
  "onDoubleClick",
  "onDoubleClickCapture",
  "onDrag",
  "onDragCapture",
  "onDragEnd",
  "onDragEndCapture",
  "onDragEnter",
  "onDragEnterCapture",
  "onDragExit",
  "onDragExitCapture",
  "onDragLeave",
  "onDragLeaveCapture",
  "onDragOver",
  "onDragOverCapture",
  "onDragStart",
  "onDragStartCapture",
  "onDrop",
  "onDropCapture",
  "onDurationChange",
  "onDurationChangeCapture",
  "onEmptied",
  "onEmptiedCapture",
  "onEncrypted",
  "onEncryptedCapture",
  "onEnded",
  "onEndedCapture",
  "onError",
  "onErrorCapture",
  "onFocus",
  "onFocusCapture",
  "onGotPointerCaptureCapture",
  "onInput",
  "onInputCapture",
  "onInvalid",
  "onInvalidCapture",
  "onKeyDown",
  "onKeyDownCapture",
  "onKeyPress",
  "onKeyPressCapture",
  "onKeyUp",
  "onKeyUpCapture",
  "onLoad",
  "onLoadCapture",
  "onLoadedData",
  "onLoadedDataCapture",
  "onLoadedMetadata",
  "onLoadedMetadataCapture",
  "onLoadStart",
  "onLoadStartCapture",
  "onLostPointerCapture",
  "onLostPointerCaptureCapture",
  "onMouseDown",
  "onMouseDownCapture",
  "onMouseEnter",
  "onMouseLeave",
  "onMouseMove",
  "onMouseMoveCapture",
  "onMouseOut",
  "onMouseOutCapture",
  "onMouseOver",
  "onMouseOverCapture",
  "onMouseUp",
  "onMouseUpCapture",
  "onPaste",
  "onPasteCapture",
  "onPause",
  "onPauseCapture",
  "onPlay",
  "onPlayCapture",
  "onPlaying",
  "onPlayingCapture",
  "onPointerCancel",
  "onPointerCancelCapture",
  "onPointerDown",
  "onPointerDownCapture",
  "onPointerEnter",
  "onPointerEnterCapture",
  "onPointerLeave",
  "onPointerLeaveCapture",
  "onPointerMove",
  "onPointerMoveCapture",
  "onPointerOut",
  "onPointerOutCapture",
  "onPointerOver",
  "onPointerOverCapture",
  "onPointerUp",
  "onPointerUpCapture",
  "onProgress",
  "onProgressCapture",
  "onRateChange",
  "onRateChangeCapture",
  "onReset",
  "onResetCapture",
  "onResize",
  "onScroll",
  "onScrollCapture",
  "onSeeked",
  "onSeekedCapture",
  "onSeeking",
  "onSeekingCapture",
  "onSelect",
  "onSelectCapture",
  "onStalled",
  "onStalledCapture",
  "onSubmit",
  "onSubmitCapture",
  "onSuspend",
  "onSuspendCapture",
  "onTimeUpdate",
  "onTimeUpdateCapture",
  "onToggle",
  "onTouchCancel",
  "onTouchCancelCapture",
  "onTouchEnd",
  "onTouchEndCapture",
  "onTouchMove",
  "onTouchMoveCapture",
  "onTouchStart",
  "onTouchStartCapture",
  "onTransitionEnd",
  "onTransitionEndCapture",
  "onVolumeChange",
  "onVolumeChangeCapture",
  "onWaiting",
  "onWaitingCapture",
  "onWheel",
  "onWheelCapture",
  "opacity",
  "open",
  "operator",
  "optimum",
  "order",
  "orient",
  "orientation",
  "origin",
  "overflow",
  "overlinePosition",
  "overlineThickness",
  "paintOrder",
  "panose1",
  "part",
  "path",
  "pathLength",
  "pattern",
  "patternContentUnits",
  "patternTransform",
  "patternUnits",
  "ping",
  "placeholder",
  "pointerEvents",
  "points",
  "pointsAtX",
  "pointsAtY",
  "pointsAtZ",
  "popover",
  "poster",
  "preload",
  "preserveAlpha",
  "preserveAspectRatio",
  "primitiveUnits",
  "profile",
  "property",
  "r",
  "radioGroup",
  "radius",
  "readOnly",
  "ref",
  "referrerPolicy",
  "refX",
  "refY",
  "rel",
  "repeatCount",
  "repeatDur",
  "required",
  "requiredExtensions",
  "requiredFeatures",
  "restart",
  "result",
  "results",
  "reversed",
  "role",
  "rotate",
  "rows",
  "rowSpan",
  "rx",
  "ry",
  "sandbox",
  "scale",
  "scope",
  "seamless",
  "security",
  "seed",
  "selected",
  "shape",
  "shapeRendering",
  "size",
  "sizes",
  "slope",
  "slot",
  "spacing",
  "span",
  "specularConstant",
  "specularExponent",
  "speed",
  "spellCheck",
  "spreadMethod",
  "src",
  "srcDoc",
  "srcLang",
  "srcSet",
  "start",
  "startOffset",
  "stdDeviation",
  "stemh",
  "stemv",
  "step",
  "stitchTiles",
  "stopColor",
  "stopOpacity",
  "strikethroughPosition",
  "strikethroughThickness",
  "string",
  "stroke",
  "strokeDasharray",
  "strokeDashoffset",
  "strokeLinecap",
  "strokeLinejoin",
  "strokeMiterlimit",
  "strokeOpacity",
  "strokeWidth",
  "style",
  "summary",
  "suppressContentEditableWarning",
  "suppressHydrationWarning",
  "surfaceScale",
  "systemLanguage",
  "tabIndex",
  "tableValues",
  "target",
  "targetX",
  "targetY",
  "textAnchor",
  "textDecoration",
  "textLength",
  "textRendering",
  "title",
  "to",
  "transform",
  "transformOrigin",
  "translate",
  "type",
  "u1",
  "u2",
  "underlinePosition",
  "underlineThickness",
  "unicode",
  "unicodeBidi",
  "unicodeRange",
  "unitsPerEm",
  "useMap",
  "vAlphabetic",
  "value",
  "values",
  "vectorEffect",
  "version",
  "vertAdvY",
  "vertOriginX",
  "vertOriginY",
  "vHanging",
  "vIdeographic",
  "viewBox",
  "viewTarget",
  "visibility",
  "vMathematical",
  "width",
  "widths",
  "wmode",
  "wordSpacing",
  "wrap",
  "writingMode",
  "x",
  "x1",
  "x2",
  "xChannelSelector",
  "xHeight",
  "xlinkActuate",
  "xlinkArcrole",
  "xlinkHref",
  "xlinkRole",
  "xlinkShow",
  "xlinkTitle",
  "xlinkType",
  "xmlBase",
  "xmlLang",
  "xmlns",
  "xmlnsXlink",
  "xmlSpace",
  "y",
  "y1",
  "y2",
  "yChannelSelector",
  "z",
  "zoomAndPan",
];

/**
 * The names that only oxlint recognizes, or that it looks up before `DOM_ATTRIBUTES_TO_CAMEL`. Upstream has
 * `hreflang` too but never reaches it, because it finds `hrefLang` first.
 */
const OXLINT_NAMES: Lasting<string[]> = [
  "hreflang",
  "maskType",
  "onFullscreenChange",
  "onFullscreenChangeCapture",
  "onFullscreenError",
  "onFullscreenErrorCapture",
  "onScrollEnd",
  "onScrollEndCapture",
  "onTransitionCancel",
  "onTransitionCancelCapture",
  "onTransitionRun",
  "onTransitionRunCapture",
  "onTransitionStart",
  "onTransitionStartCapture",
  "rendering-intent",
];

/** The names that only upstream recognizes, or that it looks up after `DOM_ATTRIBUTES_TO_CAMEL`. */
const ESLINT_NAMES: Lasting<string[]> = [
  "allowTransparency",
  "fetchPriority",
  "onGotPointerCapture",
  "popoverTarget",
  "popoverTargetAction",
  "precedence",
  "rendering-intent",
];

const DOM_ATTRIBUTES_TO_CAMEL: Lasting<[string, string][]> = [
  ["accent-height", "accentHeight"],
  ["accept-charset", "acceptCharset"],
  ["alignment-baseline", "alignmentBaseline"],
  ["arabic-form", "arabicForm"],
  ["baseline-shift", "baselineShift"],
  ["cap-height", "capHeight"],
  ["class", "className"],
  ["clip-path", "clipPath"],
  ["clip-rule", "clipRule"],
  ["color-interpolation", "colorInterpolation"],
  ["color-interpolation-filters", "colorInterpolationFilters"],
  ["color-profile", "colorProfile"],
  ["color-rendering", "colorRendering"],
  ["crossorigin", "crossOrigin"],
  ["dominant-baseline", "dominantBaseline"],
  ["enable-background", "enableBackground"],
  ["fetchpriority", "fetchPriority"],
  ["fill-opacity", "fillOpacity"],
  ["fill-rule", "fillRule"],
  ["flood-color", "floodColor"],
  ["flood-opacity", "floodOpacity"],
  ["font-family", "fontFamily"],
  ["font-size", "fontSize"],
  ["font-size-adjust", "fontSizeAdjust"],
  ["font-stretch", "fontStretch"],
  ["font-style", "fontStyle"],
  ["font-variant", "fontVariant"],
  ["font-weight", "fontWeight"],
  ["for", "htmlFor"],
  ["glyph-name", "glyphName"],
  ["glyph-orientation-horizontal", "glyphOrientationHorizontal"],
  ["glyph-orientation-vertical", "glyphOrientationVertical"],
  ["horiz-adv-x", "horizAdvX"],
  ["horiz-origin-x", "horizOriginX"],
  ["http-equiv", "httpEquiv"],
  ["image-rendering", "imageRendering"],
  ["letter-spacing", "letterSpacing"],
  ["lighting-color", "lightingColor"],
  ["marker-end", "markerEnd"],
  ["marker-mid", "markerMid"],
  ["marker-start", "markerStart"],
  ["mask-type", "maskType"],
  ["nomodule", "noModule"],
  ["overline-position", "overlinePosition"],
  ["overline-thickness", "overlineThickness"],
  ["paint-order", "paintOrder"],
  ["panose-1", "panose1"],
  ["pointer-events", "pointerEvents"],
  ["popovertarget", "popoverTarget"],
  ["popovertargetaction", "popoverTargetAction"],
  ["rendering-intent", "renderingIntent"],
  ["shape-rendering", "shapeRendering"],
  ["stop-color", "stopColor"],
  ["stop-opacity", "stopOpacity"],
  ["strikethrough-position", "strikethroughPosition"],
  ["strikethrough-thickness", "strikethroughThickness"],
  ["stroke-dasharray", "strokeDasharray"],
  ["stroke-dashoffset", "strokeDashoffset"],
  ["stroke-linecap", "strokeLinecap"],
  ["stroke-linejoin", "strokeLinejoin"],
  ["stroke-miterlimit", "strokeMiterlimit"],
  ["stroke-opacity", "strokeOpacity"],
  ["stroke-width", "strokeWidth"],
  ["text-anchor", "textAnchor"],
  ["text-decoration", "textDecoration"],
  ["text-rendering", "textRendering"],
  ["underline-position", "underlinePosition"],
  ["underline-thickness", "underlineThickness"],
  ["unicode-bidi", "unicodeBidi"],
  ["unicode-range", "unicodeRange"],
  ["units-per-em", "unitsPerEm"],
  ["v-alphabetic", "vAlphabetic"],
  ["v-hanging", "vHanging"],
  ["v-ideographic", "vIdeographic"],
  ["v-mathematical", "vMathematical"],
  ["vector-effect", "vectorEffect"],
  ["vert-adv-y", "vertAdvY"],
  ["vert-origin-x", "vertOriginX"],
  ["vert-origin-y", "vertOriginY"],
  ["word-spacing", "wordSpacing"],
  ["writing-mode", "writingMode"],
  ["x-height", "xHeight"],
  ["xlink:actuate", "xlinkActuate"],
  ["xlink:arcrole", "xlinkArcrole"],
  ["xlink:href", "xlinkHref"],
  ["xlink:role", "xlinkRole"],
  ["xlink:show", "xlinkShow"],
  ["xlink:title", "xlinkTitle"],
  ["xlink:type", "xlinkType"],
  ["xml:base", "xmlBase"],
  ["xml:lang", "xmlLang"],
  ["xml:space", "xmlSpace"],
];

/** Returns the value for `key` in the sorted `table`. */
function reactNoUnknownPropertyGet<T>(table: Lasting<[string, T][]>, key: Bytes): T | null {
  "use inline";
  const at = searchBy(table, it => orderOfTextAndBytes(it[0], key));
  if (!!(at instanceof ThrownUsize)) return null;
  return at < table.length ? table[at][1] : null;
}

/** Returns the name in `table` that equals `name`, ignoring ASCII case. */
function findIgnoringCase(table: Lasting<string[]>, name: Bytes): string | null {
  const result = searchBy(table, it => {
    const all = pinned(new Buf());
    all.reserve(it.length);
    for (let i = 0; i < it.length; i++) all.push(lower(it.charCodeAt(i)));
    const buf = pinned(new Buf());
    buf.reserve(name.length);
    for (const item of name) buf.push(lower(item));
    return orderOfBytes(all.bytes(), buf.bytes());
  });
  if (!!(result instanceof ThrownUsize)) return null;
  return result < table.length ? table[result] : null;
}

/** Returns the elements the attribute `name` is valid on, unless it's valid on all of them. */
function allowedTags(name: Bytes, isOxlint: boolean): Lasting<string[]> | null {
  const tags = reactNoUnknownPropertyGet(ATTRIBUTE_TAGS_MAP, name);
  if (tags === null) return null;
  if (isOxlint) return tags;
  const x = reactNoUnknownPropertyGet(UPSTREAM_ATTRIBUTE_TAGS_MAP, name);
  return (x !== null ? x : tags).length !== 0 ? (x !== null ? x : tags) : null;
}

/** True if React `version` has `name`, which is in one of the tables: upstream's `getDOMPropertyNames`. */
function existsInReactVersion(name: Bytes, version: () => [u64, u64, u64]): boolean {
  if (isText(name, "allowTransparency")) {
    const [x, x2, x3]: [u64, u64, u64] = version();
    return (orderOf(x, 16n) || orderOf(x2, 1n) || orderOf(x3, 0n)) < 0;
  }
  if (isText(name, "precedence")) {
    const [x, x2, x3]: [u64, u64, u64] = version();
    return (orderOf(x, 19n) || orderOf(x2, 0n) || orderOf(x3, 0n)) >= 0;
  }
  if (!(startsWithText(name, "on") && contains(name, letters("Pointer")))) return true;
  const [x, x2, x3]: [u64, u64, u64] = version();
  return (orderOf(x, 16n) || orderOf(x2, 4n) || orderOf(x3, 0n)) >= 0;
}

/** Upstream's `getStandardName`. Returns `name` itself if it's a known name. `folded`: `name`, case-folded. */
function getStandardName(name: Bytes, folded: Bytes, isOxlint: boolean, version: () => [u64, u64, u64]): string | null {
  // oxlint doesn't check the React version.
  const it = findIgnoringCase(DOM_PROPERTIES_NAMES, folded);
  const shared = it !== null && (isOxlint || existsInReactVersion(bytesNear(it), version)) ? it : null;
  if (shared !== null && isText(name, shared)) return shared;
  // Only oxlint has `mask-type`.
  const x = reactNoUnknownPropertyGet(DOM_ATTRIBUTES_TO_CAMEL, name);
  const camel = x !== null && (isOxlint || x !== "maskType") ? x : null;
  if (!isOxlint && camel !== null) return camel;
  const own = isOxlint ? OXLINT_NAMES : ESLINT_NAMES;
  const ignoringCase = findIgnoringCase(own, folded);
  const own2 = ignoringCase !== null && (isOxlint || existsInReactVersion(bytesNear(ignoringCase), version)) ? ignoringCase : null;
  if (own2 !== null && isText(name, own2)) return own2;
  return shared ?? own2 ?? camel;
}

/** `data-a`, `data-a-b`. Not `data-xml..` in any case, not `data-a:b`. */
function isValidDataAttr(name: Bytes, isOxlint: boolean): boolean {
  // Upstream accepts a bare `data-`.
  const dataName = stripPrefix(name, "data-");
  return (
    dataName !== null &&
    !(isOxlint && dataName.length === 0) &&
    !(3 <= dataName.length && eqIgnoreAsciiCase(cut(dataName, 0, 3), letters("xml"))) &&
    !containsChar(dataName, ch(":"))
  );
}

/** True if it starts with a lowercase ASCII letter and has no hyphen. */
function matchesHtmlTagConventions(tag: Bytes): boolean {
  "use inline";
  return tag.length > 0 && isAsciiLower(tag[0]) && !containsChar(tag, ch("-"));
}

function anyChar(name: Bytes, predicate: (a: u32) => boolean): boolean {
  let iterator = wtf8Codepoints(name);
  let found: boolean = false;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const fromU322 = fromU32(result[1]);
    if (fromU322 === null) continue;
    if (predicate(fromU322)) {
      found = true;
      break;
    }
  }
  return found;
}
