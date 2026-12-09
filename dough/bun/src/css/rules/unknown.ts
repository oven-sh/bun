"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import type { Location } from "../index.ts";
import type { Printer } from "../printer.ts";
import type { TokenList } from "../properties/custom.ts";

/** An unknown at-rule, stored as raw tokens. */
export class UnknownAtRule implements Value {
  constructor(
    /** The name of the at-rule (without the @). */
    readonly name: Bytes,
    /** The prelude of the rule. */
    readonly prelude: Inline<Pinned<TokenList>>,
    /** The contents of the block, if any. */
    readonly block: Pinned<TokenList> | null,
    /** The location of the rule in the source file. */
    readonly loc: Location,
  ) {}

  toCss(this: Pinned<UnknownAtRule>, dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeChar(ch("@"));
    if (result instanceof ThrownPrintErr) return result;
    const serializeIdentifier = dest.serializeIdentifier(this.name);
    if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
    if (this.prelude.v.length !== 0) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = this.prelude.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    const block = this.block;
    if (block !== null) {
      return dest.block(d => {
        const newline = d.newline();
        if (newline instanceof ThrownPrintErr) return newline;
        const css = block.toCss(d);
        if (css instanceof ThrownPrintErr) return css;
        return true;
      });
    }
    return dest.writeChar(ch(";"));
  }

  deepClone(this: Pinned<UnknownAtRule>): UnknownAtRule {
    // `name` is an arena-owned slice → identity copy; `TokenList`
    // carries `#[derive(DeepClone)]`.
    const deepClone2 = pinned(this.prelude.deepClone());
    const block = this.block;
    return new UnknownAtRule(this.name, /* prelude */ deepClone2.moved(), block !== null ? block.deepClone() : null, this.loc);
  }
}
