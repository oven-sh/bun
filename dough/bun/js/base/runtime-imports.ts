// The functions of bun:wrap that a file has asked for
"use on demand";
import { fixed, fixedOf } from "dough";
import { bytesOf } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { NO_REF, refOrNull } from "./ref.ts";
import type { SymbolRef } from "./ref.ts";

const NAMES = (
  "__name __require __export __reExport __exportValue __exportDefault __merge __legacyDecorateClassTS __legacyDecorateParamTS __legacyMetadataTS " +
  "__publicField __privateIn __privateGet __privateAdd __privateSet __privateMethod __decoratorStart __decoratorMetadata __runInitializers " +
  "__decorateElement $$typeof __using __callDispose __jsonParse __promiseAll __MEMO_CACHE_SENTINEL __EARLY_RETURN_SENTINEL __rawTemplate"
).split(" ");
export const RUNTIME_NAMES = fixedOf<Bytes>(NAMES.map(name => bytesOf(name)));

export class RuntimeImports {
  private readonly refs: Fixed<SymbolRef> = fixed<SymbolRef>(NAMES.length, NO_REF);

  get require(): SymbolRef {
    return this.refs[1];
  }

  set require(ref: SymbolRef) {
    this.refs[1] = ref;
  }

  get(i: usize): SymbolRef | null {
    return refOrNull(this.refs[i]);
  }

  at(name: string): SymbolRef | null {
    const i = NAMES.indexOf(name);
    return i < 0 ? null : refOrNull(this.refs[i]);
  }

  has(name: string): boolean {
    return this.at(name) !== null;
  }

  put(name: string, ref: SymbolRef): void {
    const i = NAMES.indexOf(name);
    if (i >= 0) this.refs[i] = ref;
  }

  /** In the order of the names */
  used(): Uint8Array {
    const order = NAMES.map((name, i): u8 => i as u8).filter(i => this.refs[i] !== NO_REF);
    order.sort((a, b) => (NAMES[a] < NAMES[b] ? -1 : 1));
    return new Uint8Array(order);
  }
}
