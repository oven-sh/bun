"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsFirstObject } from "../../options.ts";
import {
  AttributeValueKind,
  type Child,
  ChildKind,
  asJsxElement,
  getElementType,
  getJsxAttributeName,
  getPropValue,
  getStringLiteralPropValue,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks if `<audio>` and `<video>` elements have a `<track>` element for captions. */
export class MediaHasCaption implements Value {
  constructor(
    readonly audioOrVideo: Pinned<Vec<string>>,
    readonly track: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "media-has-caption", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): MediaHasCaption {
    const config = optionsFirstObject(options);
    const audio = pinned(objectStrings(config, "audio"));
    const video = pinned(objectStrings(config, "video"));
    const track = pinned(objectStrings(config, "track"));
    const all = audio.all();
    const videoAll = video.all();
    const audioOrVideo = pinned(new Vec<string>());
    for (const item of ["audio", "video"] as const) audioOrVideo.push(item);
    for (const item of all) audioOrVideo.push(item);
    for (const item of videoAll) audioOrVideo.push(item);
    const trackAll = track.all();
    const vec = pinned(new Vec<string>());
    for (const item of ["track"] as const) vec.push(item);
    for (const item of trackAll) vec.push(item);
    return new MediaHasCaption(audioOrVideo, vec);
  }

  onExpr(e: Expr, cx: Pinned<Cx<MediaHasCaption>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const names = this.audioOrVideo.all();
    const name = cowDeref_U8s(getElementType(cx.base.file, jsxEl));
    if (!names.some(x => isText(name, x)) || jsxEl.attrs().some(Prop, attr => isMuted(attr))) return;
    const iterator = pinned(jsxEl.childrenWithWhitespace());
    let found: boolean = false;
    for (let child = iterator.next(); child !== null; child = iterator.next()) {
      let child2: Child;
      if (child.kind === JsxChildKind.Whitespace) {
        const span = child.value;
        child2 = { kind: ChildKind.Text, value: slice(cx.base.file, span) };
      } else {
        const e = child.value;
        const kind = e.kind();
        matched: {
          switch (kind.kind) {
            case ExprKindTag.Spread:
              if (e.jsxContainerSpan() !== null) {
                child2 = { kind: ChildKind.Spread };
                break matched;
              }
              break;
          }
          if (e.jsxContainerSpan() !== null) {
            child2 = { kind: ChildKind.ExpressionContainer, value: e };
            break matched;
          }
          switch (kind.kind) {
            case ExprKindTag.Jsx: {
              const jsx = kind.value;
              if (jsx.isFragment()) {
                child2 = { kind: ChildKind.Fragment, value: jsx };
                break matched;
              }
              const jsx2 = kind.value;
              child2 = { kind: ChildKind.Element, value: jsx2 };
              break matched;
            }
          }
          child2 = { kind: ChildKind.Text, value: e.text() };
        }
      }
      if (child2.kind === ChildKind.Element) {
        const childEl = child2.value;
        const names = this.track.all();
        const name = cowDeref_U8s(getElementType(cx.base.file, childEl));
        if (names.some(x => isText(name, x)) && childEl.attrs().some(Prop, attr => isKindCaptions(attr))) {
          found = true;
          break;
        }
      }
    }
    if (!found) cx.report(e, MEDIA_HAS_CAPTION).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const MEDIA_HAS_CAPTION: Message = Message.new("", "Missing `<track>` element with captions inside `<audio>` or `<video>` element");

/** `muted`, `muted="true"`, `muted={true}` */
function isMuted(attr: Prop): boolean {
  const jsxAttributeName = getJsxAttributeName(attr);
  if (!(jsxAttributeName !== null && isText(jsxAttributeName, "muted"))) return false;
  const propValue = getPropValue(attr);
  const holds =
    propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer
      ? propValue.value.tag() === ExprTag.True && !propValue.value.isParenthesized()
      : propValue !== null && propValue.kind === AttributeValueKind.StringLiteral
        ? isText(propValue.value.value, "true")
        : propValue !== null
          ? false
          : true;
  return holds;
}

function isKindCaptions(attr: Prop): boolean {
  "use inline";
  const jsxAttributeName = getJsxAttributeName(attr);
  if (!(jsxAttributeName !== null && isText(jsxAttributeName, "kind"))) return false;
  const stringLiteralPropValue = getStringLiteralPropValue(attr);
  return stringLiteralPropValue !== null && eqIgnoreAsciiCase(stringLiteralPropValue, letters("captions"));
}
