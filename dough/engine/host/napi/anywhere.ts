"use dough";
// What addons call on any thread
import { u64, wrapU64 } from "dough";
import { at, C, Common, libc, low, peek, peek32, poke, poke32, Word } from "./memory.ts";
import { aborted, cancel, describeError, fatalError, Name, nameOf, Outer, post, serve, Shared, Status, Store, underLock, unsupported } from "./shared.ts";
import { onLoop } from "./uv-loop.ts";
import { clockBy, withoutLoop } from "./uv.ts";

/** On a thread that has no business with it */
function elsewhere(who: u32, env: u64, a: u64): Status {
  if (env === 0n || a === 0n) return Status.InvalidArg;
  const common = peek(env, Outer.Common);
  if (who === Name.CancelWork) return cancel(a) ? Status.Ok : Status.GenericFailure;
  if (who === Name.DeleteWork) libc(common, C.Free, a);
  else if (who === Name.GetInstanceData) poke(a, 0, peek(env, Outer.InstanceData));
  else if (who === Name.GetLastError) describeError(common, env, Status.GenericFailure, a);
  else if (who === Name.GetVersion) poke32(a, 0, 10);
  else return Status.GenericFailure;
  return Status.Ok;
}

const MASK = 296;

/** A handler of signals. This thread does not hear of it again, and the main thread finds it waiting. */
function forward(common: u64, signal: u64, context: u64): u64 {
  poke(context, MASK, peek(context, MASK) | (1n << ((signal + 63n) & 63n)));
  return libc(common, C.SignalThread, peek(common, Common.MainThread), signal);
}

function destroyStore(common: u64, store: u64): u64 {
  return post(common, peek(store, Store.Box), store) ? 0n : libc(common, C.Free, store);
}

export function anywhere(number: u64, registers: u64, common: u64): u64 {
  "use no context";
  const who = low(number);
  const [a, b, c] = [peek(registers), peek(registers, Word.Second), peek(registers, Word.Third)];
  switch (who) {
    case Name.Serve:
      return serve(common);
    case Name.FatalError:
      return fatalError(common, a, b, c, peek(registers, Word.Fourth));
    case Name.GetContext:
      poke(b, 0, peek(a, Shared.Context));
      return 0n;
    case Name.Call:
    case Name.Acquire:
    case Name.Release:
      return underLock(common, who, a, b, c);
    case Name.Ref:
    case Name.Unref:
      return underLock(common, who, b, 0n, 0n);
    case Name.OpenCallbackScope:
    case Name.CloseCallbackScope:
    case Name.DisposeStore:
    case Name.CollectSample:
      return 0n;
    case Name.Forward:
      return forward(common, a, c);
    case Name.Aborted:
      return aborted(common, a);
    case Name.CurrentIsolate:
    case Name.CurrentIsolate + 1:
    case Name.CurrentIsolate + 2:
      return libc(common, C.GetLocal, u64(peek32(common, Common.Key)));
    case Name.IsInUse:
      return 1n;
    case Name.Now:
      return clockBy(common, at(registers, Word.Fifth)) / 1000n;
    case Name.DataOfStore:
      return peek(a);
    case Name.DestroyStore:
      return destroyStore(common, wrapU64(a - u64(Store.Counted)));
    default:
      if (who < Name.Either) return who < Name.Unsupported ? withoutLoop(common, who, a, b, c, at(registers, Word.Fifth)) : unsupported(common, nameOf(common, who));
      if (who >= Name.OfLoop && who < Name.OfIsolate) return onLoop(common, 0n, who, registers);
      return who < Name.OfV8 ? u64(elsewhere(who, a, b)) : 0n;
  }
}
