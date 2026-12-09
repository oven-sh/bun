"use dough";
import { addressesOf, getDefaultResultOrder, setDefaultResultOrder } from "./dns-lookup.ts";

export { getDefaultResultOrder, lookup, setDefaultResultOrder } from "./dns-lookup.ts";
export { BADFAMILY, BADNAME, BADQUERY, BADRESP, CANCELLED, CONNREFUSED, EOF, FORMERR, NODATA, NOTFOUND, NOTIMP, REFUSED, SERVFAIL, TIMEOUT } from "./dns-promises.ts";
export const ADDRCONFIG = 32, V4MAPPED = 8, ALL = 16, promises = { lookup: addressesOf, getDefaultResultOrder, setDefaultResultOrder };
