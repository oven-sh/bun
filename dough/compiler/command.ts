"use dough";
import { isolated, sys } from "dough";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { identityOf } from "./identity.ts";
import { ALL_LEFT, build, Order, Product } from "./pipeline.ts";
import { Program } from "./program.ts";

function whatWasRead(p: Program): string {
  return [...[...p.wasRead].map(([path, text]) => "read " + identityOf(text) + " " + path), ...p.aboutLinks(), ...(p.modules.has(p.libDir + "/usual/rehearsal.ts") ? ["rehearses"] : []), ""].join("\n");
}

/** root program.ts out.c [--host] [--about]   or   --guest host.abi kind,class,stage,byte out.c module.ts... */
export function compileDough(args: string[]): int {
  const isGuest = args[0] === "--guest";
  const order = new Order(args[isGuest ? 3 : 2], isGuest ? Product.Guest : args.includes("--host") ? Product.Host : Product.Whole);
  let root = args[0];
  if (isGuest) {
    order.host = readFileSync(args[1], "utf8");
    order.from = args[2].split(",").map(n => Number(n) | 0);
    order.modules = args.slice(4);
    root = order.host.split("\n").find(line => line.startsWith("root="))!.slice(5);
  }
  const about = args.includes("--about") ? order.out + ".about" : "";
  const make = (): int => build(root, args[isGuest ? 4 : 1], order, () => {}, p => void (about !== "" && writeFileSync(about, whatWasRead(p))));
  const mayBeErased = order.product === Product.Whole && order.erasure === "" && existsSync(args[1] + ".hints");
  for (const level of mayBeErased ? ["", "k", "1"] : []) {
    order.erasure = level;
    const result = isolated(0, () => (sys.endWithParent(1, 9), process.exit(make())));
    if (result === 0 || result === 1) return result;
    order.erasure = "2";
  }
  const code = make();
  return isGuest && code !== 0 && code !== ALL_LEFT ? 65 : code;
}
