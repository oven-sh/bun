"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { defined } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { EMPTY, letters } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { asJsxElement, getStringLiteralPropValue, hasJsxProp } from "../jsx.ts";
import { findUrlQueryValue, getNextScriptImportLocalName, isNextPolyfilledFeature } from "../nextjs.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SRC_BIT: u32 = bitOfName("src");
const EXPR_HTTPS_CDN_POLYFILL_I_ETC: Lasting<Bytes[]> = [letters("https://cdn.polyfill.io/v2/"), letters("https://polyfill.io/v3/")];

const EXPR_HTTPS_POLYFILL_FASTL_ETC: Lasting<Bytes[]> = [
  letters("https://polyfill-fastly.net/"),
  letters("https://polyfill-fastly.io/"),
  letters("https://cdnjs.cloudflare.com/polyfill/"),
];

/** Prevent use of unsafe polyfill.io domains and duplicate polyfills. */
export class NoUnwantedPolyfillio implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-unwanted-polyfillio", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoUnwantedPolyfillio {
    return new NoUnwantedPolyfillio();
  }

  start(file: File): Name | null | undefined | Empty {
    return mentionsBit(file, SRC_BIT) ? undefined : EMPTY;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnwantedPolyfillio, Name | null | undefined>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    const tag = jsx.tag();
    const tagName = tag !== null ? tag.asIdent() : null;
    const src = hasJsxProp(jsx, "src");
    if (!(tagName !== null && src !== null)) return;
    const srcStr = getStringLiteralPropValue(src);
    if (!(srcStr !== null && startsWithText(srcStr, "https://"))) return;
    const prefixes = EXPR_HTTPS_CDN_POLYFILL_I_ETC;
    const isUnsafe = prefixes.some(x => startsWith(srcStr, x));
    if (!isUnsafe) {
      const prefixes = EXPR_HTTPS_POLYFILL_FASTL_ETC;
      if (!prefixes.some(x => startsWith(srcStr, x))) return;
    }
    if (!tagName.is("script")) {
      if (cx.state === undefined) cx.state = getNextScriptImportLocalName(cx.base.file);
      if (defined(cx.state)?.eq2(tagName) !== true) return;
    }
    if (isUnsafe) {
      cx.report(src, POLYFILL_IO_SECURITY_WARNING).drop();
      return;
    }
    const featuresValue = findUrlQueryValue(srcStr, letters("features"));
    if (featuresValue === null) return;
    const polyfillName = pinned(new Buf());
    let count: i32 = 0;
    const iterator = split(featuresValue, letters("%2C"));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const iterator2 = split(next, letters(","));
      for (let feature = iterator2.iteratorNext(); feature !== null; feature = iterator2.iteratorNext()) {
        if (!isNextPolyfilledFeature(feature)) continue;
        if (count > 0) polyfillName.addShort(0x202cn, 2);
        polyfillName.add(feature);
        count = (count + 1) | 0;
      }
    }
    if (count > 0) {
      polyfillName.addText(count > 1 ? " are" : " is");
      cx.report(src, NO_UNWANTED_POLYFILLIO).data("polyfill_name", polyfillName).drop();
    }
  }
}

const NO_UNWANTED_POLYFILLIO: Message = Message.new(
  "",
  "No duplicate polyfills from Polyfill.io are allowed. {{polyfill_name}} already shipped with Next.js.",
);

const POLYFILL_IO_SECURITY_WARNING: Message = Message.new("", "Using polyfill.io is a security risk due to a supply chain attack in 2024.");
