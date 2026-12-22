// The language itself calls `then`, `toString` and `toJSON`, also where a prototype gets them under a computed name.
// Env: LANGUAGE_NAMES=en String JSON
class Thenable {}
class Text {}
class Json {
  constructor() {
    this.x = 1;
  }
}
const [then, text, json] = process.env.LANGUAGE_NAMES.split(" ");
Thenable.prototype["th" + then] = function (resolve) {
  resolve("from then");
};
Text.prototype["to" + text] = () => "from toString";
Json.prototype["to" + json] = () => "from toJSON";
console.log(await new Thenable(), String(new Text()), new Text() + "!", JSON.stringify([new Json()]));
