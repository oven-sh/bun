"use on demand";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import type { JsonTape, JsonValue, PropertyJSON, TapeAlloc } from "../../ast/e.ts";
import type { Loc, Log, Source } from "../../ast/index.ts";
import { immutableCountChar } from "../../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../alloc/borrow.ts";
import { LocalKey, LocalKey2 } from "../std/thread/local.ts";
import type { JSONOptions } from "../../parsers/json.ts";
import type { StructuralIndex } from "../../parsers/json-index.ts";
import { Parser } from "../../parsers/json-stage2.ts";

const AT_FIRST: boolean = false;

let IS_PASSING_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
export function IS_PASSING(): Pinned<LocalKey<boolean>> {
  return (IS_PASSING_HERE ??= pinned(new LocalKey<boolean>(AT_FIRST)));
}

class Left implements Value {
  constructor(
    readonly props: Inline<Pinned<Records<PropertyJSON>>>,
    readonly items: Inline<Pinned<Vec<JsonValue>>>,
    readonly valueLocs: Inline<Pinned<Vec<Loc>>>,
    readonly itemLocs: Inline<Pinned<Vec<Loc>>>,
    public tape: Pinned<JsonTape> | null,
  ) {}

  static default(): Left {
    "use inline";
    return new Left(
      /* props */ new Records<PropertyJSON>(),
      /* items */ new Vec<JsonValue>(),
      /* valueLocs */ new Vec<i32>(),
      /* itemLocs */ new Vec<i32>(),
      /* tape */ null,
    );
  }
}

let PARSER_LEFT_HERE: PerThread<Pinned<LocalKey2<Pinned<Left>>> | null> = null;
function LEFT(): Pinned<LocalKey2<Pinned<Left>>> {
  return (PARSER_LEFT_HERE ??= pinned(new LocalKey2<Pinned<Left>>(atFirst())));
}

function atFirst(): Left {
  return Left.default();
}

export function ParserNew(source: Pinned<Source>, log: Log, idx: Pinned<StructuralIndex>, opts: JSONOptions, tape: TapeAlloc): Parser {
  const it = pinned(Parser.new(source, log, idx, opts, tape));
  const localkey = LEFT();
  const f = (left: Pinned<Left>): void => {
    const x = pinned(left.props.taken());
    const leftX = pinned(left.items.taken());
    it.scratchProps.become(x);
    it.scratchJsonItems.become(leftX);
    const x2 = pinned(left.valueLocs.taken());
    const x3 = pinned(left.itemLocs.taken());
    it.scratchPropValueLocs.become(x2);
    it.scratchItemLocs.become(x3);
    const localkey = IS_PASSING();
    const old = localkey.value;
    localkey.value = false;
    if (!old) return;
    const tape = it.tapeMut();
    const last = left.tape;
    left.tape = null as Pinned<JsonTape> | null;
    if (last !== null) {
      const old = pinned(tape.props.moved());
      tape.props.become(last.props.moved());
      last.props.become(old);
      const tapeOld = pinned(tape.items.moved());
      tape.items.become(last.items.moved());
      last.items.become(tapeOld);
      const old2 = pinned(tape.propValueLocs.moved());
      tape.propValueLocs.become(last.propValueLocs.moved());
      last.propValueLocs.become(old2);
      const old10 = pinned(tape.itemLocs.moved());
      tape.itemLocs.become(last.itemLocs.moved());
      last.itemLocs.become(old10);
      tape.props.length = 0;
      tape.items.length = 0;
      tape.propValueLocs.length = 0;
      tape.itemLocs.length = 0;
    }
    left.tape = tape;
  };
  f(localkey.value);
  const isFirstAndLong = it.tapeMut().items.capacity() === 0 && cowDeref_U8s(source.contents).length > 0x10000;
  const lists = isFirstAndLong ? immutableCountChar(cowDeref_U8s(source.contents), ch("[")) : 0;
  it.tapeMut().reserve(Math.min(Math.trunc(cowDeref_U8s(source.contents).length / 40), 0x10000), Math.min(4 * lists, 0x10000));
  return it.moved();
}

/** Spaces in front of a token are not in a string, and a comment does not end with one of these. */
export function newlineBefore(it: Pinned<Parser>, p: usize): boolean {
  "use inline";
  let at: usize = p;
  while (at > 0 && it.contents[at - 1] === ch(" ")) at--;
  if (at === 0) return p === 0 || it.newlineInGapBefore(p);
  switch (it.contents[at - 1]) {
    case 10:
    case 13:
      return true;
    case ch('"'):
    case ch(","):
    case ch("{"):
    case ch("}"):
    case ch("["):
    case ch("]"):
      return false;
    default:
      return it.newlineInGapBefore(p);
  }
}

export function intoTape(it: Pinned<Parser>): Pinned<JsonTape> | null {
  const localkey = LEFT();
  const left = localkey.value;
  const x = pinned(it.scratchProps.taken());
  const x2 = pinned(it.scratchJsonItems.taken());
  left.props.become(x);
  left.items.become(x2);
  const x3 = pinned(it.scratchPropValueLocs.taken());
  const x4 = pinned(it.scratchItemLocs.taken());
  left.valueLocs.become(x3);
  left.itemLocs.become(x4);
  return it.intoTape();
}
