let value: string | number | undefined = "text";
let list = [1];
export = [typeof value, value, typeof value === "string" ? value.length : -1, list.length];
value = process.argv.length > 99 ? undefined : 7;
list.push(2);
