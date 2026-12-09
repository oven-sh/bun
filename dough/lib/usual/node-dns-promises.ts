import { $CodedTypeError } from "./coded.ts";
import { $inspected } from "./inspecting.ts";
import { addressesOf } from "./node-dns-lookup.ts";
import { isIP } from "./node-net.ts";

export type LookupAddress = $Shared<{ address: string; family: number }>;

export const NODATA = "ENODATA", FORMERR = "EFORMERR", SERVFAIL = "ESERVFAIL", NOTFOUND = "ENOTFOUND", NOTIMP = "ENOTIMP", REFUSED = "EREFUSED", BADQUERY = "EBADQUERY", BADNAME = "EBADNAME";
export const BADFAMILY = "EBADFAMILY", BADRESP = "EBADRESP", CONNREFUSED = "ECONNREFUSED", TIMEOUT = "ETIMEOUT", EOF = "EOF", CANCELLED = "ECANCELLED";

let order = "verbatim";

function option(options, name) {
  if ($isDynamic(options)) $leaveClosed("What is asked of this name is not known");
  return options != null && typeof options !== "number" && name in options ? options[name] : undefined;
}

function familyOf<T>(given: T): number {
  const family = $asMade(given, (it): number => (typeof it === "number" ? it : it === "IPv4" ? 4 : it === "IPv6" ? 6 : it == null ? 0 : NaN));
  if (![0, 4, 6].includes(family)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The property 'options.family' must be one of: 0, 4, 6. Received " + $inspected(given));
  return family;
}

export function $lookedUp(name: string, options): Promise<$Shared<LookupAddress[]>> {
  const wanted: string = option(options, "order") ?? order;
  return addressesOf(name, familyOf(typeof options === "number" ? options : option(options, "family"))).then((all): $Shared<LookupAddress[]> => {
    const found = all.map((address): LookupAddress => ({ address, family: isIP(address) }));
    return found.toSorted((a, b) => (wanted === "verbatim" ? 0 : wanted === "ipv4first" ? a.family - b.family : b.family - a.family));
  });
}

export function $wantsAll(options) {
  return option(options, "all") === true;
}

export function lookup(name: string, options?) {
  return $lookedUp(name, options).then(all => ($wantsAll(options) ? all : all[0]));
}

export function getDefaultResultOrder(): string {
  return order;
}

export function setDefaultResultOrder(value: string): void {
  if (!["ipv4first", "ipv6first", "verbatim"].includes(value)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'dnsOrder' must be one of: 'ipv4first', 'ipv6first', 'verbatim'. Received " + $inspected(value));
  order = value;
}
