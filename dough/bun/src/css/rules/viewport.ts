"use on demand";
"use among threads";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import type { DeclarationBlock } from "../declaration.ts";
import type { VendorPrefix } from "../index.ts";
import type { Printer } from "../printer.ts";
import { declBlock as rulesDeclBlock, declBlockToCss, vendorPrefixToCss } from "./index.ts";

/** A [@viewport](https://drafts.csswg.org/css-device-adapt/#atviewport-rule) rule. */
export class ViewportRule implements Value {
  constructor(
    /** The vendor prefix for this rule, e.g. `@-ms-viewport`. */
    readonly vendorPrefix: VendorPrefix,
    /** The declarations within the `@viewport` rule. */
    readonly declarations: Pinned<DeclarationBlock>,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeChar(ch("@"));
    if (result instanceof ThrownPrintErr) return result;
    const vendorPrefix = vendorPrefixToCss(this.vendorPrefix, dest);
    if (vendorPrefix instanceof ThrownPrintErr) return vendorPrefix;
    const writeStrString = dest.writeStrString("viewport");
    if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    return declBlockToCss(this.declarations, dest);
  }

  deepClone(): ViewportRule {
    return new ViewportRule(this.vendorPrefix, rulesDeclBlock(this.declarations));
  }
}
