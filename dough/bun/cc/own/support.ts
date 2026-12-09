// The text of the unit that is compiled with every program.
import type { int } from "dough";
import { Arch, OF_ARM64, OF_X64 } from "../all.ts";
import forArm64 from "./support-arm64.c.txt" with { type: "text" };
import text from "./support.c.txt" with { type: "text" };

/** By leaf, subleaf and register of `cpuid`: the bits. */
const BITS: [string, string][] = [
  [
    "1,0,2",
    "sse3 0 pclmul 1 ssse3 9 fma 12 cx16 13 sse4.1 19 sse4.2 20 crc32 20 movbe 22 popcnt 23 aes 25 xsave 26 avx 28 f16c 29 rdrnd 30",
  ],
  [
    "7,0,1",
    "fsgsbase 0 bmi 3 avx2 5 bmi2 8 rtm 11 avx512f 16 avx512dq 17 rdseed 18 adx 19 avx512ifma 21 clflushopt 23 clwb 24 " +
      "avx512cd 28 sha 29 avx512bw 30 avx512vl 31",
  ],
  ["7,0,2", "avx512vbmi 1 avx512vbmi2 6 gfni 8 vaes 9 vpclmulqdq 10 avx512vnni 11 avx512bitalg 12 avx512vpopcntdq 14 rdpid 22"],
  ["7,0,3", "avx512vp2intersect 8 avx512fp16 23"],
  ["7,1,0", "avxvnni 4 avx512bf16 5 avxifma 23"],
  ["13,1,0", "xsaveopt 0 xsavec 1 xsaves 3"],
  ["0x80000001,0,2", "sahf 0 abm 5 lzcnt 5 sse4a 6 prfchw 8 xop 11 fma4 16 tbm 21"],
];

function whereIs(feature: string): string {
  const saved = feature.startsWith("avx512")
    ? 0xe6
    : feature.startsWith("avx") || feature.startsWith("v") || feature.startsWith("fma") || feature === "f16c"
      ? 6
      : 0;
  for (const [place, bits] of BITS) {
    const words = bits.split(" ");
    const at = words.indexOf(feature);
    if (at >= 0) return `{${place},${words[at + 1]},${saved}}`;
  }
  return "{0,0,0,0,-1}";
}

/** The bits of `AT_HWCAP` and, from 32 on, of `AT_HWCAP2` */
const CAPABILITIES =
  "fp16 9 10,crc 7,aes 3 4,bf16 46,crypto 3 4 5 6,dotprod 20,fcma 14,fp16fml 23,frintts 40,i8mm 45,jscvt 13,lse 8,rcpc 15,rdm 12,sha2 5 6,sha3 17 21,sm4 18 19";

function bitsOf(feature: string): string {
  const bits = CAPABILITIES.split(",").find(it => it.startsWith(feature + " "))?.split(" ").slice(1).map(it => parseInt(it) | 0) ?? [63];
  return `{${[0, 1].map(word => bits.reduce<int>((all, it) => all | (it >> 5 === word ? 1 << (it & 31) : 0), 0) >>> 0).join()}}`;
}

export const support = (arch: Arch): string =>
  arch === Arch.X64
    ? `#define __ADDRESS 1\n#define __FEATURES ${OF_X64.map(line => whereIs(line.split(" ")[0])).join(",")}\n${text}`
    : `#define __ADDRESS 257\n#define __FEATURES ${OF_ARM64.map(line => bitsOf(line.split(" ")[0])).join(",")}\n${text}${forArm64}`;
