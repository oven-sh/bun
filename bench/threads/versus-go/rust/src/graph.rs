use crate::*;
use std::{cmp::Reverse, collections::BinaryHeap};

fn queries<'a>(size: usize, count: usize, edges_of: impl Fn(usize) -> &'a [u32] + Sync) {
    let entry = |distance: u32, id: usize| Reverse(u64::from(distance) << 32 | id as u64);
    let work = |queries: &mut dyn Iterator<Item = usize>| {
        let (mut distances, mut heap, mut seen, mut total) =
            (vec![0; count], BinaryHeap::new(), vec![], 0);
        for from in queries.map(|query| query * 7919 % count) {
            heap.push(entry(1, from));
            seen.push(from);
            distances[from] = 1;
            while let Some(Reverse(top)) = heap.pop() {
                let (so_far, id) = ((top >> 32) as u32, top as u32 as usize);
                if so_far > distances[id] {
                    continue;
                }
                total += i64::from(so_far);
                for edge in edges_of(id).chunks_exact(2) {
                    let (to, distance) = (edge[0] as usize, so_far + edge[1]);
                    if distances[to] == 0 {
                        seen.push(to);
                    } else if distances[to] <= distance {
                        continue;
                    }
                    distances[to] = distance;
                    heap.push(entry(distance, to));
                }
            }
            seen.drain(..).for_each(|id| distances[id] = 0);
        }
        total
    };
    measure(|| on_every_core(size, work), |totals| totals.iter().sum());
}

pub fn run(size: usize, is_flat: bool) {
    let ints: Vec<_> = input("graph.bin")
        .chunks_exact(4)
        .map(|bytes| u32::from_le_bytes(bytes.try_into().unwrap()))
        .collect();
    let count = ints[0] as usize;
    let edges_of = |id: usize| &ints[count + 2..][ints[id + 1] as usize..ints[id + 2] as usize];
    if is_flat {
        queries(size, count, edges_of);
    } else {
        let nodes: Vec<_> = (0..count).map(|id| edges_of(id).to_vec()).collect();
        queries(size, count, |id| &nodes[id]);
    }
}
