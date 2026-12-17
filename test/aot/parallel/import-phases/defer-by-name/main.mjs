// import.defer() of a name that is made at run time.
const hidden = value => JSON.parse(JSON.stringify(value));
const locale = await import.defer(`./locales/${hidden("fr")}.mjs`);
const other = await import.defer(hidden("./other.mjs"));
console.log("loaded");
console.log(locale.default, other.value, (await import("./other.mjs")).value);
