// querystring.parse() is handed a sum, which may be a number, and no separator: the program never reaches the function that takes a separator apart.
import { parse } from "node:querystring";

const given = JSON.parse('["a=1&b", 5, "a&a&c=%20", null]');
for (const value of given) console.log(JSON.stringify(parse(value + 1)));
