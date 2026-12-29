// There is no room for the text of a URL whose query has changed.
import vm from "node:vm";
import { attempt, leave, release } from "./room.mjs";

const lengthOf = vm.runInThisContext("/* bun:jsc */ url => url.href.length");
const url = new URL("http://localhost/");
attempt("short", () => lengthOf(new URL(url)));
url.searchParams.append("a", Buffer.alloc(2 ** 21, "%").toString());
leave(2);
attempt("long", () => lengthOf(url));
release();
attempt("long", () => [lengthOf(url), url.href.length]);
