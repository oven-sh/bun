"use on demand";
"use among threads";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, Meta, On, Plugin } from "../../rule.ts";
import { FormatterKind } from "../../formats.ts";
import type { Json } from "../../../sema/json.ts";
import { Settings } from "../prettier.ts";

/**
 * Report code that `bun fmt` would print differently. It has the options and messages of `prettier/prettier`, and
 * doesn't need `prettier` installed. `PRETTIER`: the `prettier/prettier` rule itself, which reports code that Prettier
 * would print differently.
 */
export class Format<PRETTIER_ extends Exact<boolean>> implements Value {
  constructor(
    readonly value: Settings,
    readonly prettier: PRETTIER_,
  ) {}

  static META<PRETTIER_ extends Exact<boolean>>(prettier: PRETTIER_): Pinned<Meta> {
    "use inline";
    return prettier
      ? Meta.withPlugin(Plugin.Prettier, "prettier", Kind.Layout).withFixable(Fixable.Code).getHandsBack()
      : Meta.withPlugin(Plugin.Bun, "format", Kind.Layout).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<PRETTIER_ extends Exact<boolean>>(options: Lasting<Json[]>, prettier: PRETTIER_): Format<PRETTIER_> {
    return new Format<PRETTIER_>(Settings.new(options), prettier);
  }

  finish(cx: Pinned<Cx<Format<PRETTIER_>>>): void {
    "use inline";
    this.value.check(this.prettier ? FormatterKind.InstalledPrettier : FormatterKind.BunFormat, cx);
  }

  start(given: File): true | null {
    return true;
  }
}
