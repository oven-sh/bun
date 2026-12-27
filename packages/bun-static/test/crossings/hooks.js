// Static methods that the engine calls, or whose objects are the engine's.
import v8 from "node:v8";

const theirs = v8.deserialize(v8.serialize({ rows: [{ id: 1 }, { id: 2 }, 3, 4, 5] }));
const show = () => console.log(JSON.stringify(theirs), JSON.stringify(theirs.rows));
show();
Object.prototype.toJSON = function (key) {
  return key === "0" ? "first" : this;
};
show();
delete Object.prototype.toJSON;
show();

const init = { method: "PUT" };
class Input extends Uint8Array {
  get url() {
    return ((init.method = "POST"), "http://localhost/");
  }
}
console.log(new Request(new Input(1), init).method);

// The engine's copy of a static date may be out of date.
const date = (theirs.rows = new Date(1));
date.setTime(2);
show();
date.toJSON = () => "own";
show();
