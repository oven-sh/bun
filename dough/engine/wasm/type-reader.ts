"use dough";
import { DefType, H, Module, nextHeapType, Reader, ref } from "./front.ts";
import type { ValType } from "./front.ts";

/** By the byte, from 0x69. */
const ABSTRACT = [H.Exn, H.Array, H.Struct, H.I31, H.Eq, H.Any, H.Extern, H.Func, H.None, H.NoExtern, H.NoFunc, H.NoExn];

/** What both sections and code have. */
export class TypeReader extends Reader {
  /** How many types the group has that is being read. */
  groupSize: u32 = 0;

  constructor(
    readonly m: Module,
    at: u32,
    end: u32,
  ) {
    super(m.bytes, at, end);
  }

  /** Of the last heap type: its place in the module, or -1 */
  lastNamed: int = -1;

  heapType(complaint: string): i32 {
    const n = this.i33("get heap type");
    if (n < -23 || (n < 0 && n > -12) || n >= this.m.types.length + this.groupSize) this.malformed(complaint);
    this.lastNamed = Math.max(n, -1);
    if (n < 0) return ABSTRACT[n + 23];
    if (n < this.m.types.length) return this.m.types[n].id;
    return nextHeapType() + (n - this.m.types.length);
  }

  /** `what` begins with a verb. */
  valType(what: string): ValType {
    const b = this.byte(what);
    if (b >= 0x7b && b <= 0x7f) return b - 128;
    if (b === 0x63 || b === 0x64) return ref(this.heapType("can't " + what), b === 0x63);
    if (b < 0x69 || b > 0x74) this.malformed("can't " + what);
    return ref(ABSTRACT[b - 0x69], true);
  }

  index(what: string, limit: int): u32 {
    const i = this.u32("get " + what);
    if (i >= limit) this.malformed(what + " " + i + " invalid, limit is " + limit);
    return i;
  }

  funcType(what: string): DefType {
    const i = this.index(what, this.m.types.length);
    if (this.m.types[i].kind !== H.Func) this.malformed(what + " " + i + " doesn't have a function signature");
    return this.m.types[i];
  }
}
