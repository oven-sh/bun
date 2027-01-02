// The engine makes its copies with its own classes, whatever the program has put in their place.
const holder = new Bun.Transpiler();
let made = 0;
const counted = Base =>
  class extends Base {
    constructor(...args) {
      if (++made > 5) throw new Error("it makes itself");
      super(...args);
    }
  };
const crosses = o => (holder.o = o) === holder.o;
function show(f) {
  made = 0;
  try {
    console.log(f(), made);
  } catch (error) {
    console.log(error.message, made);
  }
}

globalThis.Date = counted(Date);
show(() => crosses(new Date(1e12)));
show(() => new Date(1e12).toLocaleString());
globalThis.URL = counted(URL);
show(() => crosses(new URL("http://localhost/")));
globalThis.URLSearchParams = counted(URLSearchParams);
show(() => crosses(new URLSearchParams("a=1")));
globalThis.TextDecoder = counted(TextDecoder);
show(() => crosses(new TextDecoder()));
globalThis.TextEncoder = counted(TextEncoder);
show(() => crosses(new TextEncoder()));
globalThis.DataView = counted(DataView);
show(() => crosses(new DataView(new ArrayBuffer(1))));
globalThis.WeakRef = counted(WeakRef);
show(() => new WeakRef(holder).deref() === holder);
Intl.NumberFormat = counted(Intl.NumberFormat);
show(() => new Intl.NumberFormat("en-US").formatToParts(1).length);
