const pathOf = (name: string) => {
  try {
    return Bun.resolveSync(name, "/");
  } catch (error) {
    return (error as { code: string }).code;
  }
};
console.log(import.meta.resolve("node:fs"), pathOf("node:path"), pathOf("./no-such-file"));
