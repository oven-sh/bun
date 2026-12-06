import { who } from "./two";
import "./second-requires.mjs";
(globalThis.seen ??= []).push(who);
