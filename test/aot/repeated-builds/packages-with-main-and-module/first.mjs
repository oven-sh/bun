import { who } from "./one";
import "./first-requires.mjs";
(globalThis.seen ??= []).push(who);
