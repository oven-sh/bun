export function push(heap, entry) {
  let i = heap.push(entry) - 1;
  for (; i > 0 && heap[(i - 1) >> 1].distance > entry.distance; i = (i - 1) >> 1) heap[i] = heap[(i - 1) >> 1];
  heap[i] = entry;
}

export function pop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length === 0) return top;
  let i = 0;
  for (let child; (child = 2 * i + 1) < heap.length; i = child) {
    if (child + 1 < heap.length && heap[child + 1].distance < heap[child].distance) child++;
    if (heap[child].distance >= last.distance) break;
    heap[i] = heap[child];
  }
  heap[i] = last;
  return top;
}
