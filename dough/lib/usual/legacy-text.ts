import { Legacy } from "../../bun/text/legacy.ts";
import { $CodedRangeError } from "./coded.ts";

export class $InLegacy {
  readonly name: string;
  private readonly by: Legacy;

  constructor(label: string, given: string) {
    const by = label === "" ? null : Legacy.of(label);
    if (by === null) throw new $CodedRangeError("ERR_ENCODING_NOT_SUPPORTED", 'Unsupported encoding label "' + given.slice(0, 200) + '"');
    this.by = by;
    this.name = by.name;
  }

  decode(bytes: Uint8Array, isLast: boolean, isFatal: boolean): string | null {
    return this.by.decode(bytes, isLast, isFatal);
  }
}
