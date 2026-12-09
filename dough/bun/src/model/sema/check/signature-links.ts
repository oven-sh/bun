"use on demand";
import { type Aim, ToItem } from "../../../../rust/pointers.ts";
import { Vec } from "../../../../rust/vec.ts";
import { localNumber } from "../../../ahead.ts";
import type { Predicate } from "../../../sema/check/decl.ts";
import type { SigId } from "../../../sema/types.ts";

const PAGE: usize = 64;

/** The rows and the pages are one after the other. */
export class SignatureLinks implements Value {
  constructor(
    readonly own: Inline<Pinned<Vec<u32>>>,
    readonly pages: Inline<Pinned<Vec<u32>>>,
    readonly published: Inline<Pinned<Vec<u32>>>,
    readonly typePredicates: Inline<Pinned<Vec<Predicate>>>,
  ) {}

  moved(): SignatureLinks {
    return new SignatureLinks(this.own.moved(), this.pages.moved(), this.published.moved(), this.typePredicates.moved());
  }

  static default(): SignatureLinks {
    "use inline";
    return new SignatureLinks(/* own */ new Vec<u32>(), /* pages */ new Vec<u32>(), /* published */ new Vec<u32>(), new Vec<Predicate>());
  }

  static place(sig: SigId, page: u32, at: usize): usize {
    "use inline";
    return ((page - 1) * PAGE + (sig % PAGE)) * 2 + at;
  }

  cell(this: Pinned<SignatureLinks>, sig: SigId, at: usize): u32 {
    const at2 = Math.trunc(sig / PAGE);
    const index = localNumber(sig);
    if (index !== null) {
      const at2 = index * 2 + at;
      return at2 < this.own.length ? this.own.room[at2] : 0;
    }
    if (index === null && at2 < this.pages.length) {
      const page = this.pages.room[at2];
      if (page !== 0) return this.published.room[SignatureLinks.place(sig, page, at)];
    }
    return 0;
  }

  cellMut(this: Pinned<SignatureLinks>, sig: SigId, at: usize): Aim<u32> {
    const index = localNumber(sig);
    if (index !== null) {
      if (index * 2 >= this.own.length) this.own.resize(index * 2 + 2, 0);
      const at2 = index * 2 + at;
      return new ToItem<u32>(this.own, at2);
    }
    const page = Math.trunc(sig / PAGE);
    if (page >= this.pages.length) this.pages.resize(page + 1, 0);
    if (this.pages.room[page] === 0) {
      this.published.resize(this.published.length + PAGE * 2, 0);
      this.pages.room[page] = Math.trunc(this.published.length / (PAGE * 2));
    }
    const at2 = SignatureLinks.place(sig, this.pages.room[page], at);
    return new ToItem<u32>(this.published, at2);
  }
}
