export let count = 0;
export let isDone = false;
export const list: number[] = [];
export const step = () => void count++;
export const finish = () => void (isDone = true);
