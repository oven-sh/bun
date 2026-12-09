import { lookUpNow } from "../../bun/dns/at-once.ts";

/** What is negative is an error. */
export function $addressesAfar(host: string): string[] | number {
  const found = lookUpNow(host, 0);
  return typeof found === "number" ? found : found.map(it => it.ip);
}

export function addressesOf(host: string): $Shared<string[]> | number {
  return $addressesAfar(host);
}
