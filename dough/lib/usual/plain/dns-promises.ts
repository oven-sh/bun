"use dough";
export { addressesOf as lookup, getDefaultResultOrder, setDefaultResultOrder } from "./dns-lookup.ts";
export const NODATA = "ENODATA", FORMERR = "EFORMERR", SERVFAIL = "ESERVFAIL", NOTFOUND = "ENOTFOUND", NOTIMP = "ENOTIMP", REFUSED = "EREFUSED", BADQUERY = "EBADQUERY", BADNAME = "EBADNAME";
export const BADFAMILY = "EBADFAMILY", BADRESP = "EBADRESP", CONNREFUSED = "ECONNREFUSED", TIMEOUT = "ETIMEOUT", EOF = "EOF", CANCELLED = "ECANCELLED";
