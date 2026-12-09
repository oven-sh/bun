"use dough";

type Sample = { at: number; values: number[] };
type Span = { from: number; to: number };
type Task = { name: string; done: boolean };

const samples: Sample[] = [{ at: 0, values: [1, 2] }];
samples[0].values.push(3);

const spans: Span[] = [{ from: 0, to: 4 }];
const widest = [spans[0]];

const tasks: Task[] = [{ name: "knead", done: false }];
const open = [tasks[0]];
open[0].done = true;

console.log(samples[0].values.length, widest[0].to - spans[0].from, tasks[0].done);
