//! The counterpart of main.go. On one core, a program is its own serial version.
mod dag;
mod graph;
mod parse;
mod tasks;
mod text;

use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::time::Instant;

#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() {
    let size = env("SIZE").parse().unwrap();
    let option = env("OPTION");
    let pool = rayon::ThreadPoolBuilder::new()
        .num_threads(cores())
        .use_current_thread();
    pool.build_global().unwrap();
    match std::env::args().nth(1).unwrap().as_str() {
        "sort" => text::sort(size),
        "tasks" => text::suggestions(size, &option),
        "pipeline" => text::pipeline(size),
        "wordcount" => text::wordcount(size),
        "cache" => text::cache(size),
        "parse" => parse::run(size),
        "graph" => graph::run(size, false),
        "graph-flat" => graph::run(size, true),
        "dag" => dag::run(size),
        "http" => tasks::http(),
        "blocked" => tasks::blocked(size),
        "trees" => tasks::trees(size),
        "spawn" => tasks::spawn(size),
        "fanout" => tasks::fanout(size, &option),
        "ping" => tasks::ping(size),
        "handoff" => tasks::handoff(size, &option),
        name => panic!("there is no program {name}"),
    }
}

fn env(name: &str) -> String {
    std::env::var(name).expect(name)
}

fn cores() -> usize {
    env("CORES").parse().unwrap()
}

fn read(path: &str) -> Vec<u8> {
    std::fs::read(path).expect(path)
}

fn input(name: &str) -> Vec<u8> {
    read(&format!("{}/{name}", env("INPUTS")))
}

fn lines(name: &str) -> &'static [&'static str] {
    String::from_utf8(input(name))
        .unwrap()
        .leak()
        .split('\n')
        .collect::<Vec<_>>()
        .leak()
}

fn megabytes(field: &str) -> f64 {
    let status = std::fs::read_to_string("/proc/self/status").unwrap();
    status
        .split_once(field)
        .unwrap()
        .1
        .split_whitespace()
        .next()
        .unwrap()
        .parse::<f64>()
        .unwrap()
        / 1024.0
}

fn usage() -> libc::rusage {
    // SAFETY: rusage is plain integers, and the pointer is to one.
    unsafe {
        let mut usage = std::mem::zeroed();
        libc::getrusage(libc::RUSAGE_SELF, &mut usage);
        usage
    }
}

/// `members` returns the rest of the JSON object, which can replace "ms".
fn measure_with<T>(work: impl FnOnce() -> T, members: impl FnOnce(&T) -> String) {
    let (before, start) = (usage(), Instant::now());
    let result = work();
    let (ms, after) = (start.elapsed().as_secs_f64() * 1e3, usage());
    let time = |t: libc::timeval| t.tv_sec as f64 * 1e3 + t.tv_usec as f64 / 1e3;
    println!(
        r#"{{"ms":{ms},"user":{},"system":{},"faults":{},"sleeps":{},"rss":{},"rssFile":{},{}}}"#,
        time(after.ru_utime) - time(before.ru_utime),
        time(after.ru_stime) - time(before.ru_stime),
        after.ru_minflt - before.ru_minflt,
        after.ru_nvcsw - before.ru_nvcsw,
        megabytes("VmHWM:"),
        megabytes("RssFile:"),
        members(&result),
    );
    std::process::exit(0);
}

fn measure<T>(work: impl FnOnce() -> T, checksum: impl FnOnce(&T) -> i64) {
    measure_with(work, |result| format!(r#""checksum":{}"#, checksum(result)));
}

/// Calls `work` once on each core. Together, their iterators yield every index below `count` once.
fn on_every_core<T: Send>(
    count: usize,
    work: impl Fn(&mut dyn Iterator<Item = usize>) -> T + Sync,
) -> Vec<T> {
    let next = AtomicUsize::new(0);
    rayon::broadcast(|_| {
        work(&mut std::iter::from_fn(|| {
            Some(next.fetch_add(1, Relaxed)).filter(|&i| i < count)
        }))
    })
}

fn is_word_part(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_' || c == b'$'
}

fn mix(hash: i32, value: i32) -> i32 {
    (hash ^ value).wrapping_mul(16777619)
}

fn hash_of(text: &[u8]) -> i32 {
    text.iter().fold(17, |hash, &c| mix(hash, c.into()))
}
