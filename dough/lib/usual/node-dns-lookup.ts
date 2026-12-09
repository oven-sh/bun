import { readFileSync } from "./node-fs.ts";
import { isIP } from "./node-net.ts";
import { $offThread } from "./timers.ts";

class Unknown extends Error {
  syscall = "getaddrinfo";

  constructor(
    public code: string,
    public errno: number,
    hostname: string,
  ) {
    super("getaddrinfo " + code + " " + hostname);
    this.hostname = hostname;
  }

  hostname: string;

  $isNameless(): void {}
}

function isUnknown(name: string, errno: number): Error {
  return new Unknown(errno === -3001 ? "EAI_AGAIN" : "ENOTFOUND", errno, name);
}

function asked(name: string): string[] {
  check($mentions("node:io/names"));
  const found = $addressesAfar(name);
  if (typeof found === "number") throw isUnknown(name, found);
  return found;
}

function known(name: string): string[] {
  if (isIP(name) > 0) return [name];
  const found: string[] = [];
  for (const line of readFileSync("/etc/hosts", "latin1").split("\n")) {
    const words = line.split("#")[0].$$replaceAll("\t", " ").$$replaceAll("\r", " ").split(" ").filter(it => it !== "");
    if (words.slice(1).some(it => asciiLower(it) === asciiLower(name))) found.push(words[0]);
  }
  const all = found.length > 0 ? found : asked(name);
  return [...new Set<string>([...all.filter(it => it === "::1"), ...all])];
}

export function addressesOf(name: string, family: number): Promise<$Shared<string[]>> {
  return $offThread((): string[] => {
    const found = known(name).filter(it => family === 0 || isIP(name) > 0 || isIP(it) === family);
    if (found.length === 0) throw isUnknown(name, -3007);
    return found;
  });
}
