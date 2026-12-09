"use on demand";
import { systemGroup, systemUser } from "../../../rust/calls.ts";

export function getuid(): u32 {
  return systemUser();
}

export function getgid(): u32 {
  return systemGroup();
}
