// BUN_JSC_useExplicitResourceManagement=0 takes DisposableStack and AsyncDisposableStack away, and BUN_JSC_useJSPI=0 takes WebAssembly.Suspending and WebAssembly.SuspendError away.
// The program asks first whether each class is there, as code does that runs on several runtimes, and names nothing below a class. The test of an instance is never made.
// Env: BUN_JSC_useExplicitResourceManagement=0
// Env: BUN_JSC_useJSPI=0
const stack = globalThis.DisposableStack;
const asyncStack = globalThis.AsyncDisposableStack;
const suspending = globalThis.WebAssembly?.Suspending;
const suspendError = globalThis.WebAssembly?.SuspendError;
function stacks(values) {
  let hits = 0;
  for (let i = 0; i < values.length; i++) {
    if (stack !== undefined && values[i] instanceof stack) hits++;
  }
  return hits;
}
function asyncStacks(values) {
  let hits = 0;
  for (let i = 0; i < values.length; i++) {
    if (asyncStack !== undefined && values[i] instanceof asyncStack) hits++;
  }
  return hits;
}
function suspendings(values) {
  let hits = 0;
  for (let i = 0; i < values.length; i++) {
    if (suspending !== undefined && values[i] instanceof suspending) hits++;
  }
  return hits;
}
function suspendErrors(values) {
  let hits = 0;
  for (let i = 0; i < values.length; i++) {
    if (suspendError !== undefined && values[i] instanceof suspendError) hits++;
  }
  return hits;
}
const values = [new Date(0), {}, 1, null];
console.log(typeof stack, stacks(values), typeof asyncStack, asyncStacks(values));
console.log(typeof suspending, suspendings(values), typeof suspendError, suspendErrors(values));
