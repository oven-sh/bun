import { $lastOf, $Line, $linked, $linkedAll, $watched } from "./pipelines.ts";
import { $setting } from "./streams.ts";

function lineFor(promise: Promise<unknown>, options): $Line {
  return new $Line((e, value) => (e ? promise.$fail(e) : promise.$accept(value)), $setting(options, "signal"), $setting(options, "end") !== false);
}

function ofList(stages, options): Promise<unknown> {
  const promise = new Promise<unknown>();
  try {
    $linkedAll(lineFor(promise, options), stages);
  } catch (e) {
    promise.$fail(e);
  }
  return promise;
}

export function pipeline<A>(...stages: A): Promise<unknown> {
  if (!$isTuple(stages)) return ofList(stages, undefined);
  const last = $lastOf(...stages), hasOptions = $kindOf(last) === $Kind.Object;
  if (stages.length === (hasOptions ? 2 : 1) && $kindOf(stages[0]) === $Kind.List) return ofList(stages[0], hasOptions ? last : undefined);
  const promise = new Promise<unknown>();
  try {
    if (hasOptions) $linked(lineFor(promise, last), ...stages);
    else $linked(lineFor(promise, undefined), ...stages, undefined);
  } catch (e) {
    promise.$fail(e);
  }
  return promise;
}

class Cleanup {
  run: (() => void) | null = null;
}

export function finished(stream, options?): Promise<void> {
  const promise = new Promise<void>(), cleanup = new Cleanup(), cleansUp = !!$setting(options, "cleanup");
  cleanup.run = $watched(stream, options, e => {
    if (cleansUp) cleanup.run!();
    if (e) promise.$fail(e);
    else promise.$accept(undefined);
  });
  return promise;
}
