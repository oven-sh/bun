let mode = "strict";
try {
  // @ts-ignore
  undeclared = 1;
  mode = "sloppy";
} catch {}
((globalThis as any).seen ??= []).push("plain-" + mode);
