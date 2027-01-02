globalThis.$store ??= { count: 1 };
globalThis.__data ??= 2;
console.log(process.argv.length > 0, $store.count, __data);
