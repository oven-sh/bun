"use dough";
const controller = AbortController, signal = AbortSignal;
for (const [name, value] of Object.entries({ AbortSignal: signal, AbortController: controller, default: controller })) Object.defineProperty(controller, name, { value, writable: true, enumerable: true });
export default controller;
export { controller as AbortController, signal as AbortSignal };
