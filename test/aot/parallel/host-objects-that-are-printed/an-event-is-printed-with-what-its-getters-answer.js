// The formatter runs every getter of native code above the event, though the program names none.
const print = value => console.log(Bun.inspect(value).replace(/(Stamp: )[\d.]+/g, "$1a time"));
print(new CustomEvent("made up", { detail: { held: [1, 2] } }));
print([[new MessageEvent("made up", { data: "text" })].length, { held: new ErrorEvent("made up", { message: "text" }) }]);
