"use on demand";
import { spinBeforeSleeping } from "../../threading/mutex.ts";

export function expectManyThreads(): void {
  spinBeforeSleeping();
}
