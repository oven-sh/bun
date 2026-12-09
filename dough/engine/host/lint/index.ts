"use dough";
// What the program in lint/js_plugin/worker calls `native`
import * as E from "../../index.ts";
import { JSObject, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { expose } from "../system.ts";
import { deferRequires } from "./deferring.ts";
import { decode, Host, newUint32Array } from "./host.ts";
import { Dialect } from "./layouts.ts";
import { codePaths, listen, shape } from "./nodes.ts";
import { Reports } from "./report.ts";
import { Scopes } from "./scopes.ts";
import { SourceCode } from "./source-code.ts";
import { Tokens } from "./tokens.ts";

function index(v: JS, otherwise: int): int {
  return typeof v === "number" ? v >>> 0 : otherwise;
}

function newLintHost(rust: JSObject): JSObject {
  const native = E.newObject(), host = new Host(rust), tokens = new Tokens(host), scopes = new Scopes(host), reports = new Reports(host);
  const sourceCode = new SourceCode(host, tokens, scopes), layouts = sourceCode.layouts;
  host.forgets.push(() => tokens.forget());
  expose(native, "shape", 4, (self, args) => shape(args));
  expose(native, "listen", 2, (self, args) => listen(host, layouts, args));
  expose(native, "defineNodes", 1, (self, args) => {
    if (!(args.at(0) instanceof JSObject) || layouts.isLoaded || !layouts.load()) E.throwType("The layouts are not as expected");
    layouts.deprecated = args.at(0);
    return undefined;
  });
  expose(native, "typeId", 1, (self, args) => {
    const name = args.at(0), type = layouts.types.findIndex(each => each === name);
    return type < 0 ? undefined : type;
  });
  expose(native, "visitorKeys", 1, (self, args) => {
    const family = index(args.at(0), 0);
    return family > Dialect.Oxlint || !layouts.isLoaded ? E.throwType("The layouts are not as expected") : layouts.visitorKeys(family as Dialect);
  });
  expose(native, "codePaths", 2, (self, args) => codePaths(host, args));
  expose(native, "beginFile", 2, (self, args) => {
    const text = args.at(0), flags = args.at(1);
    if (typeof text !== "string" || typeof flags !== "number") E.throwType("Expected a text and flags");
    return void host.begin(text, flags >>> 0, true);
  });
  expose(native, "endFile", 0, () => void host.begin("", 0, false));
  expose(native, "reporter", 1, (self, args) => reports.reporter(args.at(0)));
  expose(native, "sendReports", 0, () => void reports.send());
  expose(native, "sourceCode", 2, (self, args) => sourceCode.newClass(args));
  native.append("TokenStore", tokens.newStore(), P.All);
  expose(native, "askText", 4, (self, args) => {
    const answer = host.askForProgram(args);
    return decode(answer.subarray(index(args.at(2), 0), index(args.at(3), answer.length)));
  });
  expose(native, "askWords", 3, (self, args) => newUint32Array(host.askForProgram(args).subarray(0, index(args.at(2), 0) * 4)));
  expose(native, "scopes", 3, (self, args) => scopes.make(args));
  expose(native, "globalVariable", 2, (self, args) => scopes.globalVariable(args.at(0), args.at(1)));
  expose(native, "addLibVariables", 0, (self, args) => void scopes.addLibVariablesTo(args.at(0)));
  expose(native, "usedVariables", 0, () => scopes.usedVariables());
  expose(native, "setScopeManager", 1, (self, args) => {
    const manager = args.at(0);
    if (manager instanceof JSObject) scopes.manager = manager;
    return undefined;
  });
  return native;
}

export function exposeLinting(binding: JSObject): void {
  expose(binding, "deferRequires", 0, () => void deferRequires());
  expose(binding, "newLintHost", 1, (self, args) => newLintHost(E.objectOr("Expected an object", args.at(0))));
}
