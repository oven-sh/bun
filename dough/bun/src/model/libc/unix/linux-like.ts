"use on demand";

export class EpollEvent implements Value {
  constructor(readonly events: u32) {}
}

export class Utsname implements Value {
  constructor(readonly release: Inline<Lasting<i8[]>, 65>) {}
}

export function WIFEXITED(status: i32): boolean {
  return (status & 127) === 0;
}

export function WEXITSTATUS(status: i32): i32 {
  return (status >> 8) & 255;
}

export function WIFSIGNALED(status: i32): boolean {
  "use inline";
  return (((status & 127) + 1) << 24) >> 24 >= 2;
}

export function WTERMSIG(status: i32): i32 {
  return status & 127;
}

export function WIFSTOPPED(status: i32): boolean {
  return (status & 255) === 127;
}

export function WSTOPSIG(status: i32): i32 {
  return (status >> 8) & 255;
}
