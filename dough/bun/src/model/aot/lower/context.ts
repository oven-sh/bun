"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { LeftOutCode } from "../../../aot/compile/program-reach.ts";
import type { RemovableOptions } from "../../../aot/options.ts";
import type { KnownHelpers } from "../../../aot/known-helpers.ts";
import type { FileId } from "../../../sema/program.ts";

export class LoweringInputs implements Value {
  constructor(
    public runsTests: boolean,
    readonly showsFunctions: boolean,
    readonly removable: RemovableOptions,
    readonly pageManifests: Lasting<[FileId, Pinned<Buf>][]>,
    readonly leftOut: Pinned<LeftOutCode>,
    readonly helpers: Pinned<KnownHelpers>,
  ) {}
}
