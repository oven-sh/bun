let value: string | number = "text";
const read = () => typeof value;
export = ((value = 1), read);
console.log("above the last store", read());
