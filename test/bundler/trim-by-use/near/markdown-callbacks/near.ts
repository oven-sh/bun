// As in Node.js, text() of a Blob rejects what it is called on in place of throwing.
process.on("unhandledRejection", error => console.log("rejected", (error as Error).name, (error as Error).message));
console.log(typeof Bun.markdown.render("a", new Blob([]) as any));
