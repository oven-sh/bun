"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, aimed } from "../../rust/pointers.ts";
import { Display } from "../model/core/fmt.ts";

export class BStrAsDisplay extends Display {
  constructor(readonly it: Aim<Bytes>) {
    super();
  }

  fmt(a: Formatter): true | null {
    a.pad(asUtf8(aimed<Bytes>(this.it)));
    return true;
  }
}
