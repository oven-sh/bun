"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import type { MediaList } from "../media-query.ts";
import type { Printer } from "../printer.ts";
import { dashedIdentToCss } from "../values/ident.ts";

/** A [@custom-media](https://drafts.csswg.org/mediaqueries-5/#custom-mq) rule. */
export class CustomMediaRule implements Value {
  constructor(
    /** The name of the declared media query. */
    public name: Bytes,
    /** The media query to declare. */
    readonly query: Inline<Pinned<MediaList>>,
  ) {}

  swapWith(this: Pinned<CustomMediaRule>, other: Pinned<CustomMediaRule>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): CustomMediaRule {
    return new CustomMediaRule(this.name, this.query.moved());
  }

  become(this: Pinned<CustomMediaRule>, other: CustomMediaRule): void {
    this.name = other.name;
    this.query.become(other.query);
  }

  deepClone(this: Pinned<CustomMediaRule>): CustomMediaRule {
    return new CustomMediaRule(this.name, this.query.deepClone());
  }

  toCss(this: Pinned<CustomMediaRule>, dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@custom-media ");
    if (result instanceof ThrownPrintErr) return result;
    const css = dashedIdentToCss(this.name, dest);
    if (css instanceof ThrownPrintErr) return css;
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css2 = this.query.toCss(dest);
    if (css2 instanceof ThrownPrintErr) return css2;
    return dest.writeChar(ch(";"));
  }
}
