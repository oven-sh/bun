"use on demand";
"use among threads";
import { Vec } from "../../../../rust/vec.ts";
import type { PrivateReference } from "../runtime.ts";
import type { ClassId } from "../../hir.ts";

export class State implements Value {
  constructor(
    readonly privateEnvironments: Inline<Pinned<Vec<ClassId>>>,
    readonly privateReferences: Inline<Pinned<Vec<PrivateReference>>>,
  ) {}

  static default(): State {
    "use inline";
    return new State(new Vec<u32>(), new Vec<PrivateReference>());
  }
}
