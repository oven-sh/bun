// The processor for which is compiled, and where the system has what goes with it.
import { isArm64 } from "dough";
import { existsSync } from "node:fs";
import { Arch } from "../all.ts";

export const HERE: Arch = isArm64() ? Arch.Arm64 : Arch.X64;

/** By `--target=` */
export function archIn(words: string[]): Arch {
  const it = words.findLast(word => word.startsWith("--target="))?.slice(9) ?? "";
  return it.startsWith("aarch64") || it.startsWith("arm64") ? Arch.Arm64 : it.startsWith("x86_64") ? Arch.X64 : HERE;
}

export class Places {
  readonly headers: string[];
  readonly libraries: string[];
  readonly loader: string;

  constructor(arch: Arch) {
    const name = arch === Arch.X64 ? "x86_64-linux-gnu" : "aarch64-linux-gnu";
    const isApart = (arch !== HERE || isArm64()) && !existsSync(`/usr/include/${name}`) && existsSync(`/usr/${name}/lib`);
    this.headers = isApart ? [`/usr/${name}/include`] : ["/usr/local/include", `/usr/include/${name}`, "/usr/include"];
    this.libraries = isApart
      ? [`/usr/${name}/lib`]
      : [`/lib/${name}`, `/usr/lib/${name}`, "/lib64", "/usr/lib64", "/lib", "/usr/lib", "/usr/local/lib"];
    this.loader = arch === Arch.X64 ? "/lib64/ld-linux-x86-64.so.2" : "/lib/ld-linux-aarch64.so.1";
  }
}
