const word = n => atob(["cHJvdG90eXBl", "bmFtZQ=="][n]);
function Base() {}
Base.prototype.name = () => "base";
function Heir() {}
if (process.argv.length) Heir[word(0)] = new Base();
console.log(new Heir()[word(1)]());
