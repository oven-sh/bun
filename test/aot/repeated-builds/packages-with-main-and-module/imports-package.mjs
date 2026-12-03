import text from "./package";
(globalThis.seen ??= []).push(text === "text\n" ? "text" : "not text");
