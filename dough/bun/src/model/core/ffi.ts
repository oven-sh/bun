"use on demand";
import { systemKernel, systemProcessNumber } from "../../../rust/calls.ts";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Utsname } from "../libc/unix/linux-like.ts";

export function uname(): Utsname {
  const all = systemKernel();
  const field = (n: usize): Lasting<i8[]> => {
    const vec = pinned(new Vec<i8>());
    vec.reserve(65);
    for (let i = 0; i < 65; i++) vec.push((all[n * 65 + i] << 24) >> 24);
    return vec.all();
  };
  field(0);
  field(1);
  const field2 = field(2);
  field(3);
  field(4);
  return new Utsname(field2.slice());
}

let ERRNO_HERE: PerThread<Gc<Ref<i32>> | null> = null;
export function ERRNO(): Gc<Ref<i32>> {
  return (ERRNO_HERE ??= boxed(0));
}

export function errno(): i32 {
  "use inline";
  const mine = ERRNO();
  return mine.value;
}

export function getpid(): i32 {
  return systemProcessNumber();
}
