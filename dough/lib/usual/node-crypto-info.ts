import { $isOutOfRange } from "./coded.ts";

class Known {
  constructor(
    readonly name: string,
    readonly mode: string,
    readonly nid: number,
    readonly keyLength: number,
    readonly blockSize: number,
    readonly ivLength: number,
  ) {}
}

/** The name, the number, the lengths of keys, blocks and vectors */
const KNOWN =
  "aes-128-cbc 419 16 16 16,aes-128-cfb 421 16 1 16,aes-128-ctr 904 16 1 16,aes-128-ecb 418 16 16 0,aes-128-gcm 895 16 1 12,aes-128-ofb 420 16 1 16,aes-192-cbc 423 24 16 16,aes-192-ctr 905 24 1 16," +
  "aes-192-ecb 422 24 16 0,aes-192-gcm 898 24 1 12,aes-192-ofb 424 24 1 16,aes-256-cbc 427 32 16 16,aes-256-cfb 429 32 1 16,aes-256-ctr 906 32 1 16,aes-256-ecb 426 32 16 0,aes-256-gcm 901 32 1 12," +
  "aes-256-ofb 428 32 1 16,bf-cbc 91 16 8 8,bf-cfb 93 16 1 8,bf-ecb 92 16 8 8,des-cbc 31 8 8 8,des-ecb 29 8 8 0,des-ede 32 16 8 0,des-ede-cbc 43 16 8 8,des-ede3 33 24 8 0,des-ede3-cbc 44 24 8 8," +
  "rc2-40-cbc 98 5 8 8,rc2-cbc 37 16 8 8,rc4 5 16 0 0";
const ALIASES = "aes128 aes-128-cbc aes192 aes-192-cbc aes256 aes-256-cbc 3des des-ede3-cbc des3 des-ede3-cbc des-ede3-ecb des-ede3".split(" ");

function known(which: string | number): Known | null {
  const lower = typeof which === "string" ? asciiLower(which) : "", at = ALIASES.indexOf(lower ?? ""), name = at >= 0 && at % 2 === 0 ? ALIASES[at + 1] : lower;
  const row = KNOWN.split(",").map(it => it.split(" ")).find(it => (typeof which === "string" ? it[0] === name : Number(it[1]) === which));
  if (row === undefined) return null;
  const mode = row[0] === "rc4" ? "stream" : row[0].startsWith("des-ede") && !row[0].endsWith("cbc") ? "ecb" : row[0].slice(-3);
  return new Known(row[0], mode, Number(row[1]), Number(row[2]), Number(row[3]), Number(row[4]));
}

function lengthIn(options, name): number | undefined {
  const given: number | undefined = options !== undefined && name in options ? options[name] : undefined;
  if (given !== undefined && !Number.isInteger(given)) $isOutOfRange("options." + name, "an integer", given);
  if (given !== undefined && (given < 0 || given > 4294967295)) $isOutOfRange("options." + name, ">= 0 && <= 4294967295", given);
  return given;
}

export function getCipherInfo(nameOrNid: string | number, options?): $Shared<$Record<unknown>> | undefined {
  const key = lengthIn(options, "keyLength"), iv = lengthIn(options, "ivLength"), it = known(nameOrNid);
  if (it === null) return undefined;
  const keyLength = key ?? it.keyLength, ivLength = iv ?? it.ivLength, takesAnyKey = it.name.startsWith("bf") || it.name.startsWith("rc");
  if ((keyLength !== it.keyLength && !(keyLength > 0 && takesAnyKey)) || (it.mode !== "gcm" && ivLength !== it.ivLength)) return undefined;
  const all: $Shared<$Record<unknown>> = new $Record<unknown>();
  all.$makeBare();
  all.$set("mode", it.mode);
  all.$set("name", it.mode === "gcm" ? "id-aes" + it.name.slice(4) : it.name);
  all.$set("nid", it.nid);
  all.$set("keyLength", keyLength);
  all.$set("blockSize", it.blockSize || undefined);
  all.$set("ivLength", ivLength || undefined);
  return all;
}
