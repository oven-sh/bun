const { readdir } = await import("node:fs/promises");
const Dirent = (await readdir(import.meta.dir, { withFileTypes: true }))[0].constructor;
delete Dirent.name;
const fs = await import("node:fs");
console.log(fs.Dirent === Dirent ? "same" : "other", Object.hasOwn(Dirent, "name"), Dirent.name);
