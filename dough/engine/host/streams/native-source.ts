"use dough";
// What `$bunNativePtr` is in Bun's modules
import * as E from "../../index.ts";
import { JSArray, JSObject, JSPromise, Loose, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { bytesOf, expose } from "../system.ts";
import { ReadableObject, Supply } from "./readable.ts";
import { afterwards } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

class SourceObject extends Loose {
  constructor(
    private readonly stream: ReadableObject,
    readonly supply: Supply,
  ) {
    super(sourceShape ?? makeShape());
    if (supply.canPause()) expose(this, "setFlowing", 1, (self, args) => void supply.flow(args.at(0) === true));
  }

  private tell(outcome: JS, closer: JS): JS {
    if (outcome !== null && !this.supply.isOver()) return outcome;
    if (closer instanceof JSArray) E.setIndex(closer, 0, true);
    this.stream.close();
    return outcome ?? 0;
  }

  private fail(thrown: JS): never {
    this.stream.fail(thrown);
    throw thrown;
  }

  /** How much has been put into `view`, or a chunk, or a promise for one of them */
  pull(view: JS, closer: JS): JS {
    const count = this.supply.fill(bytesOf(view, "view"));
    if (count >= 0) return this.tell(count, closer);
    const chunk = E.attempt<JS>(
      () => this.supply.next(),
      thrown => this.fail(thrown),
    );
    if (!(chunk instanceof JSPromise)) return this.tell(chunk, closer);
    return afterwards(chunk, (value, isRejected) => (isRejected ? this.fail(value) : this.tell(value, closer)));
  }

  cancel(): void {
    this.supply.cancel();
    this.stream.close();
  }
}

let sourceShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(sourceShape, (sourceShape = it)), () => null);

function makeShape(): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const act = (name: Atom, body: Own<(source: SourceObject, args: E.Args) => JS>): void =>
    expose(proto, name, 0, (self, args) => (self instanceof SourceObject ? body(self, args) : E.throwType("Not a source")));
  act("start", () => 0);
  act("drain", () => undefined);
  act("pull", (source, args) => source.pull(args.at(0), args.at(1)));
  act("cancel", source => void source.cancel());
  act("updateRef", (source, args) => void source.supply.reference(args.at(0) === true));
  return (sourceShape = E.rootShape(proto));
}

export function sourceOf(stream: ReadableObject): JSObject | undefined {
  return stream.supply === null ? undefined : new SourceObject(stream, stream.supply);
}

/** The stream gives it up, unless something has started it. */
export function takeSource(stream: ReadableObject): JSObject | undefined {
  if (stream.supply === null || stream.dormant === null || stream.isLocked) return undefined;
  stream.dormant = null;
  stream.isConsumed = stream.isDisturbed = true;
  stream.supply.setLocked(true);
  return sourceOf(stream);
}
