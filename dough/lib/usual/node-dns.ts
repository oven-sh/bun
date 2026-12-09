import { $lookedUp, $wantsAll } from "./node-dns-promises.ts";

export { BADFAMILY, BADNAME, BADQUERY, BADRESP, CANCELLED, CONNREFUSED, EOF, FORMERR, getDefaultResultOrder, NODATA, NOTFOUND, NOTIMP, REFUSED, SERVFAIL, setDefaultResultOrder, TIMEOUT } from "./node-dns-promises.ts";
export type { LookupAddress } from "./node-dns-promises.ts";
export * as promises from "./node-dns-promises.ts";

export const ADDRCONFIG = 32, V4MAPPED = 8, ALL = 16;

function ask(name: string, options, done): void {
  const isAll = $wantsAll(options);
  $lookedUp(name, options).then(all => (isAll ? process.nextTick(done, null, all, undefined) : process.nextTick(done, null, all[0].address, all[0].family)), (e: unknown) => process.nextTick(done, e, undefined, undefined));
}

export function lookup(name: string, options, done?): void {
  if ($mentions("%$$promised")) $leaveClosed("This is there for programs without types");
  if (typeof options === "function") ask(name, undefined, options);
  else ask(name, options, done);
}
