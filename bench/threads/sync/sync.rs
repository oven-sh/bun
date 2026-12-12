// The Rust side of run.mjs, with the standard library alone: sync FAMILY VARIANT ROW TASKS TURNS
use std::collections::{HashMap, VecDeque};
use std::hash::{BuildHasher, BuildHasherDefault, Hash, Hasher};
use std::sync::atomic::{AtomicI64, Ordering::SeqCst};
use std::sync::{Condvar, Mutex};
use std::time::Instant;

#[derive(Default)]
#[repr(align(128))]
struct Padded<T>(T);

fn next(mut x: u32) -> u32 {
    x ^= x << 13;
    x ^= x >> 17;
    x ^ (x << 5)
}

fn work(x: u32, steps: u32) -> u32 {
    (0..steps).fold(x, |x, _| next(x))
}

fn seed(task: usize) -> u32 {
    (task as u32 + 1).wrapping_mul(0x3779b1) | 1
}

fn randoms(task: usize, turns: usize) -> impl Iterator<Item = u32> {
    std::iter::successors(Some(next(seed(task))), |&x| Some(next(x))).take(turns)
}

fn measure(tasks: usize, body: impl Fn(usize) -> i64 + Sync, afterwards: impl Fn() -> i64) {
    let start = Instant::now();
    let body = &body;
    let sum: i64 = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..tasks)
            .map(|task| scope.spawn(move || body(task)))
            .collect();
        threads
            .into_iter()
            .map(|thread| thread.join().unwrap())
            .sum()
    });
    let check = sum + afterwards();
    println!("{} {check}", start.elapsed().as_nanos());
}

fn locks(row: &str, tasks: usize, turns: usize) {
    let count = if row == "bank" { 4096 } else { tasks };
    let accounts: Vec<Padded<Mutex<i64>>> = (0..count).map(|_| Padded::default()).collect();
    let lock = |index: usize| accounts[index].0.lock().unwrap();
    let body = |task| {
        match row {
            "own" => (0..turns).for_each(|_| *lock(task) += 1),
            "hot" => (0..turns).for_each(|_| *lock(0) += 1),
            "work" => {
                let last = (0..turns).fold(seed(task), |x, _| {
                    *lock(0) += 1;
                    work(x, 100)
                });
                return (last & 1) as i64;
            }
            _ => {
                for x in randoms(task, turns) {
                    let (a, b) = (x as usize & 4095, x as usize >> 12 & 4095);
                    if a != b {
                        let (mut from, mut to) = (lock(a.min(b)), lock(a.max(b)));
                        *from -= 1;
                        *to += 1;
                    }
                }
            }
        }
        0
    };
    measure(tasks, body, || {
        (0..count).map(|i| *lock(i) * (i as i64 + 1)).sum()
    });
}

fn atomics(row: &str, tasks: usize, turns: usize) {
    let counters: Vec<_> = (0..tasks).map(|_| Padded(AtomicI64::new(1))).collect();
    let body = |task: usize| {
        let counter = &counters[if row.ends_with("own") { task } else { 0 }].0;
        match row {
            "load" => return (0..turns).filter(|_| counter.load(SeqCst) == 1).count() as i64,
            "store-own" => (0..turns).for_each(|i| counter.store(i as i64, SeqCst)),
            "cas-hot" => (0..turns).for_each(|_| {
                let mut old = counter.load(SeqCst);
                while let Err(found) = counter.compare_exchange(old, old + 1, SeqCst, SeqCst) {
                    old = found;
                }
            }),
            _ => (0..turns).for_each(|_| _ = counter.fetch_add(1, SeqCst)),
        }
        0
    };
    // A lock-free stack needs a way to reclaim memory.
    if row != "stack" {
        measure(tasks, body, || {
            counters.iter().map(|counter| counter.0.load(SeqCst)).sum()
        });
    }
}

fn queues(row: &str, tasks: usize, turns: usize) {
    let count = if row == "pairs" { tasks / 2 } else { 1 };
    let capacity = if row == "short" { 4 } else { 128 };
    let steps = if row == "work" { 500 } else { 0 };
    let all: Vec<Padded<(Mutex<VecDeque<u32>>, Condvar, Condvar)>> =
        (0..count).map(|_| Padded::default()).collect();
    let body = |task: usize| {
        let (items, not_empty, not_full) = &all[task / 2 % count].0;
        let mut sum = 0;
        for i in 0..turns {
            if task & 1 == 1 {
                let item = not_empty
                    .wait_while(items.lock().unwrap(), |items| items.is_empty())
                    .unwrap()
                    .pop_front();
                not_full.notify_one();
                sum += (work(item.unwrap(), steps) & 7) as i64;
            } else {
                let item = work(i as u32, steps);
                not_full
                    .wait_while(items.lock().unwrap(), |items| items.len() == capacity)
                    .unwrap()
                    .push_back(item);
                not_empty.notify_one();
            }
        }
        sum
    };
    measure(tasks, body, || 0);
}

#[derive(Default)]
struct Folding(u64);

impl Hasher for Folding {
    fn write_u64(&mut self, word: u64) {
        let product = (self.0 ^ word) as u128 * 0x9e3779b97f4a7c15;
        self.0 = product as u64 ^ (product >> 64) as u64;
    }

    fn write(&mut self, bytes: &[u8]) {
        let Some(last) = bytes.last_chunk() else {
            return bytes.iter().for_each(|&byte| self.write_u64(byte as u64));
        };
        for word in bytes.as_chunks().0.iter().chain([last]) {
            self.write_u64(u64::from_le_bytes(*word));
        }
    }

    fn finish(&self) -> u64 {
        self.0
    }
}

type Shard<K> = HashMap<K, usize, BuildHasherDefault<Folding>>;
struct Sharded<K>(Vec<Padded<Mutex<Shard<K>>>>);

impl<K: Hash> Sharded<K> {
    fn new() -> Self {
        Self((0..1024).map(|_| Padded::default()).collect())
    }

    fn of(&self, key: &K) -> std::sync::MutexGuard<'_, Shard<K>> {
        self.0[BuildHasherDefault::<Folding>::new().hash_one(key) as usize >> 40 & 1023]
            .0
            .lock()
            .unwrap()
    }

    fn sum(&self, of_shard: impl Fn(&Shard<K>) -> usize) -> i64 {
        self.0
            .iter()
            .map(|shard| of_shard(&shard.0.lock().unwrap()) as i64)
            .sum()
    }
}

const SIZE: usize = 1 << 16;

fn key_at(i: usize) -> u64 {
    (i as u64 * 0x3779b1) & 0x3fffffff
}

fn overwrite<K: Hash + Eq + Send>(
    row: &str,
    tasks: usize,
    turns: usize,
    stored: impl Fn(usize) -> K,
    asked: impl Fn(usize) -> K + Sync,
) {
    let writes = if row.starts_with("read") { 1 } else { 64 };
    let map = Sharded::new();
    for i in 0..SIZE {
        map.of(&asked(i)).insert(stored(i), i & 7);
    }
    let step = |(i, x): (usize, u32)| {
        let at = x as usize & (SIZE - 1);
        let key = asked(at);
        if x >> 25 >= writes {
            return map.of(&key)[&key] as i64 & 7;
        }
        map.of(&key).insert(key, i << 3 | at & 7);
        0
    };
    measure(
        tasks,
        |task| randoms(task, turns).enumerate().map(step).sum(),
        || map.sum(Shard::len),
    );
}

fn maps(row: &str, tasks: usize, turns: usize) {
    let map = Sharded::new();
    let insert = |i, value| _ = map.of(&key_at(i)).insert(key_at(i), value);
    if row.ends_with("strings") {
        let [stored, asked] = [(); 2].map(|_| {
            (0..SIZE)
                .map(|i| format!("user:{}", key_at(i)))
                .collect::<Vec<_>>()
        });
        overwrite(
            row,
            tasks,
            turns,
            |i| stored[i].as_str(),
            |i| asked[i].as_str(),
        );
    } else if row.ends_with("churn") {
        let writes = if row == "churn" { 64 } else { 2 };
        (0..SIZE)
            .filter(|i| i & 256 != 0)
            .for_each(|i| insert(i, i));
        let is_wrong = |task: usize, x: u32| {
            let at = x as usize & (SIZE - 1);
            let own = at & tasks.wrapping_neg() | task;
            if x >> 25 >= writes {
                return map
                    .of(&key_at(at))
                    .get(&key_at(at))
                    .is_some_and(|&value| value != at);
            } else if x as usize & SIZE != 0 {
                insert(own, own);
            } else {
                map.of(&key_at(own)).remove(&key_at(own));
            }
            false
        };
        measure(
            tasks,
            |task| randoms(task, turns).filter(|&x| is_wrong(task, x)).count() as i64,
            || map.sum(Shard::len),
        );
    } else if row.starts_with("grow") {
        let body = |task| {
            (0..turns).for_each(|i| insert(task * turns + i, i));
            0
        };
        measure(tasks, body, || {
            map.sum(|shard| {
                if row == "grow" {
                    shard.len()
                } else {
                    shard.values().map(|value| (value & 7) + 1).sum()
                }
            })
        });
    } else {
        overwrite(row, tasks, turns, key_at, key_at);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let run = match args[1].as_str() {
        "lock" => locks,
        "atomics" => atomics,
        "queue" => queues,
        _ => maps,
    };
    run(&args[3], args[4].parse().unwrap(), args[5].parse().unwrap());
}
