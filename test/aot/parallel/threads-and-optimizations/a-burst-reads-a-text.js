// A loop over the code units of a string and a shared view is a burst, also if the string is a rope. Only a burst pauses.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=ShareEverything
// COUNTER: operationAOTPauseBurst >= 10
function copy(text, bytes) {
  for (let j = 0; j < text.length; j++) bytes[j] = text.charCodeAt(j);
}
const long = Buffer.alloc(18000, "ab").toString();
const bytes = new Uint8Array(20000);
new Thread(() => copy("abc", bytes)).join();
for (let n = 0; n < 10; n++) copy(`${n}${long}`, bytes);
console.log(bytes[0], bytes[18000], bytes[18001]);
