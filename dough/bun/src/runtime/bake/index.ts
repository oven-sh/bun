"use on demand";
import { BUN_DEV_SERVER_TEST_RUNNER } from "../../bun-core/env-var.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { flush } from "../../model/core/output.ts";
import { Format } from "../../options-types/bundle-enums.ts";

/** `bake.Mode`. */
export const enum Mode {
  Development,
  ProductionStatic,
}

export function modeOutputFormat(self: Mode): Format {
  "use inline";
  if (self === Mode.Development) return Format.InternalBakeDev;
  return Format.Esm;
}

export function printWarning(): void {
  // Silence this for the test suite
  //bun.com/discord<r>\n\
  if (BUN_DEV_SERVER_TEST_RUNNER.get() === null) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn${c.r}${c.d}:${c.r} Be advised that Bun Bake is highly experimental, and its API\nwill have breaking changes. Join the ${c.magenta}#bake${c.r} Discord\nchannel to help us find bugs: ${c.blue}https://bun.com/discord${c.r}\n\n`,
    );
    flush();
    flush();
  }
}
