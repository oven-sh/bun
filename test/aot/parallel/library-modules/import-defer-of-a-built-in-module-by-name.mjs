const named = text => process.env.NO_SUCH_VARIABLE ?? JSON.parse(text);
for (const text of ['"node:process"', '"node:module"', '"node:os"']) {
  const loaded = await import.defer(named(text));
  console.log(text, Object.keys(loaded).length > 9);
}
