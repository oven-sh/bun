"use dough";
// Where the functions of N-API arrive. What is asked for most is done here if all goes well.
import { bitsOf, isAsked, isInside, numberOf, u64 } from "dough";
import * as E from "../../index.ts";
import { JSArray } from "../../index.ts";
import { Name, Status } from "./shared.ts";
import { answer, Env, latestEnv } from "./env.ts";
import { backTo, begin, FALSE, FRACTION, INTEGER, NULL, ofInteger, ofNumber, pushed, top, TRUE, UNDEFINED, valueOf } from "./handles.ts";
import { low, numberIn, poke, poke32, poke8 } from "./memory.ts";
import { getCallbackInfo, Instance } from "./objects.ts";
import { Type, typeOf } from "./values.ts";

const enum Frequent {
  GetCallbackInfo = Name.Frequent,
  TypeOf,
  GetUndefined,
  GetNull,
  GetBoolean,
  CreateInt32,
  CreateUint32,
  CreateDouble,
  GetInt32,
  GetUint32,
  GetDouble,
  GetBool,
  OpenScope,
  CloseScope,
  IsExceptionPending,
  CreateObject,
  Unwrap,
  SetElement,
}

export const FREQUENT =
  "get_cb_info typeof get_undefined get_null get_boolean create_int32 create_uint32 create_double get_value_int32 get_value_uint32 " +
  "get_value_double get_value_bool open_handle_scope close_handle_scope is_exception_pending create_object unwrap set_element";

function give(env: Env, result: u64, word: u64): u64 {
  "use inline";
  poke(result, 0, word);
  env.status = Status.Ok;
  return 0n;
}

function giveHalf(env: Env, result: u64, half: u32): u64 {
  "use inline";
  poke32(result, 0, half);
  env.status = Status.Ok;
  return 0n;
}

function tell(env: Env, result: u64, yes: boolean): u64 {
  "use inline";
  poke8(result, 0, yes ? 1 : 0);
  env.status = Status.Ok;
  return 0n;
}

export function direct(address: u64, a: u64, b: u64, c: u64, d: u64, e: u64, float: raw64, rest: raw64): u64 {
  "use no throw";
  const env = latestEnv();
  if (env === null || env.address !== address || env.barred !== 0 || isAsked()) return answer(address, a, b, c, d, e, float, rest);
  switch (numberIn(rest)) {
    case Frequent.GetCallbackInfo:
      return u64((env.status = getCallbackInfo(env, a, b, c, d, e)));
    case Frequent.TypeOf:
      if (a === 0n || b === 0n) break;
      return giveHalf(env, b, a >= FRACTION ? Type.Number : typeOf(valueOf(a)));
    case Frequent.GetUndefined:
      if (a === 0n) break;
      return give(env, a, UNDEFINED);
    case Frequent.GetNull:
      if (a === 0n) break;
      return give(env, a, NULL);
    case Frequent.GetBoolean:
      if (b === 0n) break;
      return give(env, b, (a & 255n) !== 0n ? TRUE : FALSE);
    case Frequent.CreateInt32:
      if (b === 0n) break;
      return give(env, b, ofInteger(low(a) | 0));
    case Frequent.CreateUint32:
      if (b === 0n || low(a) > 2147483647) break;
      return give(env, b, INTEGER | u64(low(a)));
    case Frequent.CreateDouble:
      if (a === 0n) break;
      return give(env, a, ofNumber(numberOf(float)));
    case Frequent.GetInt32:
    case Frequent.GetUint32: {
      if (a === 0n || b === 0n) break;
      const v = valueOf(a);
      if (typeof v !== "number") break;
      return giveHalf(env, b, v >>> 0);
    }
    case Frequent.GetDouble: {
      if (a === 0n || b === 0n) break;
      const v = valueOf(a);
      if (typeof v !== "number") break;
      return give(env, b, bitsOf(v));
    }
    case Frequent.GetBool: {
      if (a === 0n || b === 0n) break;
      const v = valueOf(a);
      if (typeof v !== "boolean") break;
      return tell(env, b, v);
    }
    case Frequent.OpenScope:
      if (a === 0n) break;
      return give(env, a, u64(begin()));
    case Frequent.CloseScope:
      if (a === 0n || low(a) >= top()) break;
      backTo(low(a));
      return u64((env.status = Status.Ok));
    case Frequent.IsExceptionPending:
      if (a === 0n) break;
      return tell(env, a, false);
    case Frequent.CreateObject:
      if (a === 0n) break;
      return give(env, a, pushed(E.newObject()));
    case Frequent.Unwrap: {
      if (a === 0n || b === 0n) break;
      const o = valueOf(a);
      const wrap = o instanceof Instance ? o.wrap : null;
      if (wrap === null) break;
      return give(env, b, wrap.data);
    }
    case Frequent.SetElement: {
      if (a === 0n || c === 0n) break;
      const [o, i] = [valueOf(a), low(b)];
      if (!(o instanceof JSArray) || !isInside(i, o.elems.length) || !o.isSimple() || (o.flags & E.O.AboveArrays) !== 0) break;
      o.elems[i] = valueOf(c);
      return u64((env.status = Status.Ok));
    }
    default:
  }
  return answer(address, a, b, c, d, e, float, rest);
}
