// Flags: --explain=trim
// Build prints: 1 x aot: trim: removed what compiled code calls for array literals, spread and lists: unused
console.log(await (await fetch("data:,x", { dispatcher: undefined })).text());
