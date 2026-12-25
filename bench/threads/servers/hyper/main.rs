use std::sync::LazyLock;

use dashmap::DashMap;
use http_body_util::{BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{CONTENT_TYPE, HeaderValue};
use hyper::{Method, Request, Response, server::conn::http1, service::service_fn};
use hyper_util::rt::TokioIo;

#[derive(serde::Serialize, serde::Deserialize)]
struct User {
    #[serde(default)]
    id: u32,
    name: String,
    email: String,
    score: u32,
    tags: Vec<String>,
}

static CACHE: LazyLock<DashMap<u32, User>> = LazyLock::new(|| {
    let user = |id| User {
        id,
        name: format!("User {id}"),
        email: format!("user{id}@example.com"),
        score: id * 7,
        tags: vec!["reader".into(), "beta".into()],
    };
    (0..10_000).map(|id| (id, user(id))).collect()
});

fn work(seed: u32) -> u32 {
    (0..100_000).fold(seed, |x, i| (x ^ (x >> 15)).wrapping_mul(0x2c1b3c6d) ^ i) >> 8
}

async fn answer(request: Request<Incoming>) -> Option<Vec<u8>> {
    if request.uri().path() == "/spawn" {
        let parts = [1, 2, 3, 4].map(|seed| {
            let (sender, receiver) = tokio::sync::oneshot::channel();
            rayon::spawn(move || _ = sender.send(work(seed)));
            receiver
        });
        let mut results = Vec::new();
        for part in parts {
            results.push(part.await.ok()?);
        }
        return serde_json::to_vec(&results).ok();
    }
    let id = request.uri().path().strip_prefix("/users/")?.parse().ok()?;
    if request.method() == Method::GET {
        return serde_json::to_vec(&*CACHE.get(&id)?).ok();
    }
    let body = request.into_body().collect().await.ok()?.to_bytes();
    let user = User {
        id,
        ..serde_json::from_slice(&body).ok()?
    };
    let json = serde_json::to_vec(&user).ok();
    CACHE.insert(id, user);
    json
}

async fn handle(request: Request<Incoming>) -> hyper::http::Result<Response<Full<Bytes>>> {
    const JSON: HeaderValue = HeaderValue::from_static("application/json;charset=utf-8");
    match answer(request).await {
        Some(json) => Response::builder()
            .header(CONTENT_TYPE, JSON)
            .body(json.into()),
        None => Response::builder().status(404).body(Full::default()),
    }
}

async fn serve(port: u16) -> std::io::Result<()> {
    let socket = tokio::net::TcpSocket::new_v4()?;
    socket.set_reuseport(true)?;
    socket.set_nodelay(true)?;
    socket.bind(([127, 0, 0, 1], port).into())?;
    let listener = socket.listen(4096)?;
    println!("listening");
    loop {
        let stream = TokioIo::new(listener.accept().await?.0);
        tokio::spawn(
            http1::Builder::new()
                .writev(false)
                .serve_connection(stream, service_fn(handle)),
        );
    }
}

fn main() {
    let number = |name| std::env::var(name).unwrap().parse::<u16>().unwrap();
    std::thread::scope(|scope| {
        for _ in 0..number("CORES") {
            scope.spawn(|| {
                let runtime = tokio::runtime::Builder::new_current_thread()
                    .enable_io()
                    .build();
                runtime.unwrap().block_on(serve(number("PORT"))).unwrap();
            });
        }
    });
}
