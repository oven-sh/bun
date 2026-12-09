"use on demand";
"use among threads";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { semicolonsIsAlways } from "../../options.ts";

/** A `;`, unless the options turn semicolons off. */
export class OptionalSemicolon implements Value {
  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (semicolonsIsAlways(f.options().semicolons)) write(f, ";");
  }
}
