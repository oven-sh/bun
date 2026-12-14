import { show, step } from "./tools";
await step("warm", async () => show(await import("rate-kit")));
export {};
