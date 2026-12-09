"use on demand";
import type { VendorPrefix } from "../../css/index.ts";

export class Flag implements Value {
  constructor(
    readonly name: string,
    readonly value: VendorPrefix,
  ) {}

  static new(name: string, value: VendorPrefix): Flag {
    return new Flag(name, value);
  }
}
