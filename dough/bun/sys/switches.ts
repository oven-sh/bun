"use dough";
import { asciiLower, getenv } from "dough";

/** As Bun reads a variable of the environment that turns something on */
export function isSwitchedOn(name: string): boolean {
  const value = getenv(name);
  return value !== undefined && !["", "0", "false", "no", "off"].includes(asciiLower(value) ?? value);
}

/** The same where nothing may be thrown */
export function isSurelyOn(name: string): boolean {
  try {
    return isSwitchedOn(name);
  } catch {
    return false;
  }
}

export function numberSetFor(name: string, usual: number): number {
  try {
    const value = getenv(name) ?? "";
    return value !== "" && [...value].every(c => c >= "0" && c <= "9") && Number(value) < 2 ** 64 ? Number(value) : usual;
  } catch {
    return usual;
  }
}
