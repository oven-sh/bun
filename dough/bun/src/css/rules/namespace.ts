"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import type { Printer } from "../printer.ts";
import { cssStringFnsToCss } from "../values/css-string.ts";
import { identToCss } from "../values/ident.ts";

/** A [@namespace](https://drafts.csswg.org/css-namespaces/#declaration) rule. */
export class NamespaceRule implements Value {
  constructor(
    /** An optional namespace prefix to declare, or `null` to declare the default namespace. */
    readonly prefix: Bytes | null,
    /** The url of the namespace. */
    readonly url: Bytes,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@namespace ");
    if (result instanceof ThrownPrintErr) return result;
    const prefix = this.prefix;
    if (prefix !== null) {
      const css = identToCss(prefix, dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    const css = cssStringFnsToCss(this.url, dest);
    if (css instanceof ThrownPrintErr) return css;
    return dest.writeChar(ch(";"));
  }

  deepClone(): NamespaceRule {
    "use inline";
    const ident = this.prefix;
    return new NamespaceRule(ident !== null ? ident : null, this.url);
  }
}
