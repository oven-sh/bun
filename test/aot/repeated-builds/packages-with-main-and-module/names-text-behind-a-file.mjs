import path from "./package/text.txt" with { type: "file" };
(globalThis.seen ??= []).push(path === "text\n" ? "text" : "not text");
