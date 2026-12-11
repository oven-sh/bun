//! Tasks that only compute are Rayon's, and tasks that wait are Tokio's.
use crate::*;
use rayon::prelude::*;
use tokio::sync::{Notify, mpsc, oneshot};

pub fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(cores())
        .enable_io()
        .build()
        .unwrap()
}

fn measure_async(work: impl Future<Output = i64> + Send + 'static) {
    let runtime = runtime();
    measure(
        || runtime.block_on(runtime.spawn(work)).unwrap(),
        |&total| total,
    );
}

async fn sum_of(tasks: Vec<tokio::task::JoinHandle<i32>>) -> i64 {
    let mut total = 0;
    for task in tasks {
        total += i64::from(task.await.unwrap());
    }
    total
}

pub fn http() {
    let words = lines("words.txt");
    let symbols = words
        .iter()
        .enumerate()
        .map(|(index, &word)| (word, (index, AtomicUsize::new(0))));
    let symbols: &foldhash::HashMap<_, _> = Box::leak(Box::new(symbols.collect()));
    let service = hyper::service::service_fn(
        move |request: hyper::Request<hyper::body::Incoming>| async move {
            let (index, hits) = &symbols[&request.uri().path()[1..]];
            let ((at, distance), hits) = (
                text::suggest(words, *index, 20),
                hits.fetch_add(1, Relaxed) + 1,
            );
            let body = format!(
                r#"{{"suggestion":"{}","distance":{distance},"hits":{hits}}}"#,
                words[at]
            );
            hyper::Response::builder()
                .header("content-type", "application/json;charset=utf-8")
                .body(body)
        },
    );
    let runtime = runtime();
    let _context = runtime.enter();
    let socket = tokio::net::TcpSocket::new_v4().unwrap();
    socket.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let listener = socket.listen(1024).unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    runtime.spawn(async move {
        loop {
            let stream = hyper_util::rt::TokioIo::new(listener.accept().await.unwrap().0);
            tokio::spawn(
                hyper::server::conn::http1::Builder::new().serve_connection(stream, service),
            );
        }
    });
    let mut load = std::process::Command::new("taskset");
    load.args(["-c", &env("LOAD_CPUS"), &env("LOAD"), "load", &port]);
    measure_with(
        || load.output().unwrap(),
        |output| {
            assert!(output.status.success(), "{output:?}");
            String::from_utf8_lossy(&output.stdout)
                .trim_matches(['{', '}', '\n'])
                .into()
        },
    );
}

pub fn blocked(size: usize) {
    static STARTED: AtomicUsize = AtomicUsize::new(0);
    static ALL_STARTED: Notify = Notify::const_new();
    let start = move |id: usize| {
        let (sender, inbox) = oneshot::channel();
        let task = tokio::spawn(async move {
            if STARTED.fetch_add(1, Relaxed) == size - 1 {
                ALL_STARTED.notify_one();
            }
            mix(id as i32, inbox.await.unwrap())
        });
        (sender, task)
    };
    measure_async(async move {
        let (senders, tasks): (Vec<_>, _) = (0..size).map(start).unzip();
        ALL_STARTED.notified().await;
        for (id, sender) in senders.into_iter().enumerate() {
            sender.send((size - id) as i32).unwrap();
        }
        sum_of(tasks).await
    });
}

struct Tree(Option<(Box<Tree>, Box<Tree>)>);

fn build(depth: usize) -> Box<Tree> {
    Box::new(Tree(
        (depth > 0).then(|| (build(depth - 1), build(depth - 1))),
    ))
}

fn count(tree: &Tree) -> i64 {
    tree.0
        .as_ref()
        .map_or(1, |(left, right)| 1 + count(left) + count(right))
}

pub fn trees(depth: usize) {
    let work = || {
        let trees: Vec<_> = (0..16)
            .into_par_iter()
            .with_max_len(1)
            .map(|_| build(depth))
            .collect();
        (trees.iter().map(|tree| count(tree)).sum(), trees)
    };
    measure(work, |result| result.0);
}

fn task_per_item<const COUNT: usize>(task: &(impl Fn(i32) -> i32 + Sync)) -> [i32; COUNT] {
    let mut results = [0; COUNT];
    rayon::scope(|scope| {
        results
            .iter_mut()
            .zip(0..)
            .for_each(|(result, i)| scope.spawn(move |_| *result = task(i)))
    });
    results
}

pub fn spawn(size: usize) {
    measure(
        || {
            (0..size / 16)
                .flat_map(|_| task_per_item::<16>(&|i| i + 1))
                .map(i64::from)
                .sum()
        },
        |&total| total,
    );
}

pub fn churn(seed: i32, steps: usize) -> i32 {
    (0..steps).fold(seed, |value, _| mix(value, value >> 15) ^ 1)
}

fn fork_tree(seed: i32, leaves: i32) -> i32 {
    if leaves == 1 {
        return churn(seed, 1200);
    }
    let (left, right) = rayon::join(
        || fork_tree(seed, leaves / 2),
        || fork_tree(seed ^ leaves, leaves / 2),
    );
    mix(left, right >> 1)
}

pub fn fanout(size: usize, option: &str) {
    let work = || match option {
        "tree" => (0..size / 1024).fold(1, |seed, _| fork_tree(seed, 1024)),
        _ => (0..size / 64).fold(1, |seed, _| {
            task_per_item::<64>(&|i| churn(seed ^ i, 6000))
                .into_iter()
                .fold(seed, mix)
        }),
    };
    measure(work, |&seed| seed.into());
}

pub fn ping(size: usize) {
    measure_async(async move {
        let ((there, mut inbox), (reply, mut back)) = (mpsc::channel::<i64>(1), mpsc::channel(1));
        tokio::spawn(async move {
            while let Some(value) = inbox.recv().await {
                reply.send(value + 1).await.unwrap();
            }
        });
        let mut value = 0;
        for _ in 0..size {
            there.send(value + 1).await.unwrap();
            value = back.recv().await.unwrap();
        }
        value
    });
}

pub fn handoff(size: usize, option: &str) {
    let (count, steps) = option.split_once(',').unwrap();
    let (count, steps): (usize, usize) = (count.parse().unwrap(), steps.parse().unwrap());
    measure_async(async move {
        let (mut senders, inboxes): (Vec<_>, Vec<_>) =
            (0..count).map(|_| mpsc::channel::<i32>(1)).unzip();
        senders.rotate_left(1);
        let mut tasks = vec![];
        for ((neighbor, mut inbox), mut value) in senders.into_iter().zip(inboxes).zip(0..) {
            tasks.push(tokio::spawn(async move {
                for _ in 0..size / count {
                    neighbor.send(value).await.unwrap();
                    value = churn(mix(value, inbox.recv().await.unwrap() >> 1), steps);
                }
                value
            }));
        }
        sum_of(tasks).await
    });
}
