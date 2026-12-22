const { jest, mock, test, vi } = require("bun:test");
const said = [];
const tell = it =>
  it === null || typeof it !== "object"
    ? String(it)
    : Object.keys(it)
        .sort()
        .map(name => name + "=" + String(it[name]))
        .join("+");
test("one", async () => {
  const form = async (tag, deed) => {
    let got;
    try {
      got = deed();
    } catch (error) {
      said.push(tag + " threw at the call " + error.name);
      return;
    }
    const kind = got instanceof Promise ? " a promise " : " a value ";
    let came;
    try {
      came = await got;
    } catch (error) {
      said.push(tag + kind + "rejected " + error.name);
      return;
    }
    try {
      said.push(tag + kind + "came " + tell(came));
    } catch (error) {
      said.push(tag + kind + "came, and its listing threw " + error.name);
    }
  };
  try {
    jest.mock("./lib.mjs", () => ({ a: "mocked" }));
  } catch (error) {
    said.push("the call threw " + error.name + " " + error.message);
  }
  try {
    said.push("under the mock " + tell(await import("./lib.mjs")));
  } catch (error) {
    said.push("under the mock threw " + error.name);
  }
  let heard = "nothing";
  try {
    await vi.importActual("./lib.mjs").catch(error => {
      heard = "catch heard " + error.name;
    });
  } catch (error) {
    heard = "thrown past the catch " + error.name;
  }
  said.push(heard);
  let late;
  try {
    late = "came " + tell(await import("./lib.mjs"));
  } catch (error) {
    late = "threw " + error.name + " " + error.message;
  }
  said.push("late " + late);
  for (const line of said) console.log("SAID", line);
});
