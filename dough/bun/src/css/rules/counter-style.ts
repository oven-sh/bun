"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import type { DeclarationBlock } from "../declaration.ts";
import type { Printer } from "../printer.ts";
import { declBlock as rulesDeclBlock, declBlockToCss } from "./index.ts";
import { customIdentToCssWithOptions } from "../values/ident.ts";

/** A [@counter-style](https://drafts.csswg.org/css-counter-styles/#the-counter-style-rule) rule. */
export class CounterStyleRule implements Value {
  constructor(
    /** The name of the counter style to declare. */
    readonly name: Bytes,
    /** Declarations in the `@counter-style` rule. */
    readonly declarations: Pinned<DeclarationBlock>,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@counter-style ");
    if (result instanceof ThrownPrintErr) return result;
    // `list-style` and `counter()` name it unhashed, so a CSS module leaves it global.
    const cssWithOptions = customIdentToCssWithOptions(this.name, dest, false);
    if (cssWithOptions instanceof ThrownPrintErr) return cssWithOptions;
    return declBlockToCss(this.declarations, dest);
  }

  deepClone(): CounterStyleRule {
    "use inline";
    return new CounterStyleRule(this.name, rulesDeclBlock(this.declarations));
  }
}
