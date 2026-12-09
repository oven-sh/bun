"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Global, LanguageOptions, SourceType } from "../../../lint/language.ts";
import { configGlobalsInOrder as linterGlobalsConfigGlobalsInOrder } from "../../../lint/linter/globals/index.ts";
import { type Cow, CowKind } from "../../alloc/borrow.ts";
import { LocalKey } from "../../std/thread/local.ts";

let GLOBALS_LAST_HERE: PerThread<Pinned<LocalKey<Last | null>> | null> = null;
function LAST(): Pinned<LocalKey<Last | null>> {
  return (GLOBALS_LAST_HERE ??= pinned(new LocalKey<Last | null>(__RUST_STD_INTERNAL_INIT())));
}

function __RUST_STD_INTERNAL_INIT(): Last | null {
  return null;
}

class Last implements Value {
  constructor(
    readonly of: [u32, boolean, SourceType],
    readonly given: Pinned<Vec<[Bytes, Global]>>,
    readonly all: Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, Global]>>,
  ) {}
}

/** It is asked for each variable that is not defined, and only read. */
export function configGlobalsInOrder(language: Pinned<LanguageOptions>): Vec<[Cow<Bytes, Pinned<Buf>>, Global]> {
  const of = language.ecmaVersion;
  const of2 = language.eslint8 !== null;
  const of3 = language.sourceType;
  const localkey = LAST();
  const it = localkey.value;
  if (!(it !== null && it.of[0] === of && it.of[1] === of2 && it.of[2] === of3 && it.given === language.globals)) {
    const all = linterGlobalsConfigGlobalsInOrder(language).all();
    const globals = language.globals;
    const vec = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, Global]>());
    vec.reserve(all.length);
    for (const item of all) {
      const x = item[0];
      const buf: Pinned<Buf> = x.kind === CowKind.Borrowed ? Buf.of(x.value) : x.value;
      vec.push([{ kind: CowKind.Borrowed, value: buf.bytes() }, item[1]]);
    }
    localkey.value = new Last([of, of2, of3], globals, vec);
  }
  return localkey.value!.all.moved();
}
