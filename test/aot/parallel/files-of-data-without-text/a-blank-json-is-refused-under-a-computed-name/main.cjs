// require() puts the path in front of the message, however a computed name spells the file.
const names = ["nothing.json", "nothing", "./nothing.json", "/nothing.json", "../data/nothing.json"];
// Behind decodeURIComponent() the build doesn't know the names.
for (const name of decodeURIComponent(names.join("%2C")).split(",")) {
  try {
    console.log("SAID", name, require("./data/" + name));
  } catch (error) {
    console.log("SAID", name, "threw", error.name + ":", error.message.replace(/^.*[\\/]/, ""));
  }
}
