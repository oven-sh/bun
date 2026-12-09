"use on demand";
"use among threads";
import { Records } from "../../rust/records.ts";
import { only } from "../../rust/vec.ts";
import { Relaxed, u64 } from "dough";
import "../model/core/iter/sources/successors.ts";
import { HashMap } from "../model/hashbrown/map.ts";
import { hashSetWithHasherIn } from "../model/hashbrown/set.ts";
import "../model/std/thread/local.ts";
import { OfSym, type Sym, type SymbolMap } from "./program.ts";
import "./program/retire.ts";
import "./util/memory.ts";
import "../threading/guarded.ts";

export function mapIn<K, V, OfK>(ofK: OfK): HashMap<K, V, OfK> {
  return HashMap.withHasherIn(ofK);
}

export function mapIn_SymSymbolMap(): HashMap<Sym, Pinned<SymbolMap>, typeof OfSym, Records<SymbolMap>> {
  return HashMap.withHasherIn_2(OfSym);
}

export function setIn<K, OfK>(ofK: OfK): HashMap<K, true, OfK> {
  return hashSetWithHasherIn(ofK);
}

/** Starts at 1. */
const NEXT_SESSION_NUMBER: Lasting<u64[]> = only<u64>(1n);

/** One check. What it has allocated goes to the collector. */
export class Session implements Value {
  constructor(
    /** Sequence number among all sessions ever created. */
    public number: u64,
  ) {}

  moved(): Session {
    return new Session(this.number);
  }

  become(this: Pinned<Session>, other: Session): void {
    this.number = other.number;
  }

  clone(this: Pinned<Session>): Pinned<Session> {
    return this;
  }

  session(this: Pinned<Session>): Pinned<Session> {
    return this;
  }

  /** Afterwards the session is like new. */
  empty(this: Pinned<Session>): void {
    this.become(Session.new());
  }

  static new(): Session {
    return new Session(Relaxed.add(NEXT_SESSION_NUMBER, 0, 1n));
  }

  drop(this: Pinned<Session>): void {
    "use inline";
  }

  [Symbol.dispose](this: Pinned<Session>): void {
    "use inline";
  }
}
