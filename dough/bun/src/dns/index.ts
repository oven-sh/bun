"use on demand";
import { repeated } from "../../rust/buf.ts";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { displayed } from "../../rust/formatting.ts";
import { Ordered } from "dough";
import { quote } from "../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { exit } from "../model/core.ts";

function ordermapGet(key: Bytes): Order | null {
  "use inline";
  switch (key.length) {
    case 1:
      if (isText(key, "0")) return Order.Verbatim;
      if (isText(key, "4")) return Order.Ipv4first;
      if (isText(key, "6")) return Order.Ipv6first;
      return null;
    case 8:
      if (isText(key, "verbatim")) return Order.Verbatim;
      return null;
    case 9:
      if (isText(key, "ipv4first")) return Order.Ipv4first;
      if (isText(key, "ipv6first")) return Order.Ipv6first;
      return null;
    default:
      return null;
  }
}

export const enum Order {
  Verbatim,
  Ipv4first = 4,
  Ipv6first = 6,
}

export function orderFromString_596(order: Bytes): Order | null {
  "use inline";
  return ordermapGet(order);
}

export function orderFromStringOrDie(order: Bytes): Order {
  const orderFromString = orderFromString_596(order);
  if (orderFromString !== null) return orderFromString;
  const p = quote(order);
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.r}${c.red}error${c.r}${c.d}:${c.r} Invalid --dns-result-order: ${displayed(p)}. Must be "verbatim", "ipv4first" or "ipv6first"\n`,
  );
  exit(1);
}

/** The address family `fetch()` and `Bun.connect()` dial first. Process-wide, like the DNS cache they share, and set only by the CLI flag and the main thread. */
export function orderForConnect(): Order {
  "use inline";
  const old = Ordered.load(CONNECT_ORDER, 0);
  if (old === 4) return Order.Ipv4first;
  if (old === 6) return Order.Ipv6first;
  return Order.Verbatim;
}

export function orderSetForConnect(order: Order): void {
  Ordered.store(CONNECT_ORDER, 0, order);
}

const CONNECT_ORDER: Bytes = repeated(0 + 0, 1);
