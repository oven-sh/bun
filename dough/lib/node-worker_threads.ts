import { me } from "./common.ts";

export const isMainThread: boolean = me() === 1;
