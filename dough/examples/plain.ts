"use dough";

type Listener<T> = (value: T) => void;

class Signal<T> {
  private listeners: Listener<T>[] = [];
  on(listener: Listener<T>) {
    this.listeners.push(listener);
    return () => this.listeners.splice(this.listeners.indexOf(listener), 1);
  }
  emit(value: T) {
    for (const listener of [...this.listeners]) listener(value);
  }
}

const path = [1, 2, 3].map(x => ({ x, y: x * x }));
const moved = new Signal<{ x: number; y: number }>();
const walker = {
  steps: 0,
  seen: {} as Record<string, number>,
  note(at: { x: number; y: number }) {
    this.seen[`${at.x},${at.y}`] = ++this.steps;
  },
};

const stop = moved.on(walker.note.bind(walker));
moved.emit(path[0]);
moved.emit(path[2]);
stop();
moved.emit(path[1]);
console.log(walker.seen);
