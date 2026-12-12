//! On Windows: `bun run rust:test`

use core::cell::{Cell, RefCell};
use core::ptr::{self, NonNull};
use core::sync::atomic::{AtomicBool, Ordering};
use core::time::Duration;
use std::io::{Read as _, Write as _};
use std::net::{Shutdown, TcpListener, TcpStream, UdpSocket};
use std::os::windows::io::{AsHandle as _, AsRawHandle as _, AsRawSocket, OwnedHandle};
use std::rc::{Rc, Weak};
use std::sync::{Arc, Barrier, OnceLock, mpsc};
use std::time::Instant;

use bun_sys::windows::{self as w, InterruptibleIo, NTSTATUS, PipeDirection, PipeMode};
use bun_sys::{E, Fd, IoVecMut};

use crate::blocking::{self, CancelToken, ConcurrencyGate};
use crate::faults::{self, Call, fail, intercept};
use crate::port::key;
use crate::sys;
use crate::{
    Completer, Completion, Event, ExitHandler, ExitRegistration, Handle, LoopRef, OverlappedFile,
    Port, Readiness, ReadinessHandler, Request, SocketRegistration,
};

thread_local! {
    static CLOCK_OFFSET: Cell<Duration> = const { Cell::new(Duration::from_secs(1)) };
    /// Added to `CLOCK_OFFSET` on every clock read.
    static CLOCK_STEP: Cell<Duration> = const { Cell::new(Duration::ZERO) };
}

#[unsafe(no_mangle)]
extern "C" fn clock_gettime_monotonic(sec: &mut i64, nsec: &mut i64) {
    static START: OnceLock<Instant> = OnceLock::new();
    advance_clock(CLOCK_STEP.get());
    let start = *START.get_or_init(Instant::now);
    let elapsed = start.elapsed() + CLOCK_OFFSET.get();
    *sec = elapsed.as_secs() as i64;
    *nsec = elapsed.subsec_nanos().into();
}

fn advance_clock(duration: Duration) {
    CLOCK_OFFSET.set(CLOCK_OFFSET.get() + duration);
}

/// Returns the number of `Event::Wake` events.
fn run_iteration(port: &Port, timeout: Duration) -> usize {
    let wake_count = Cell::new(0);
    port.prepare();
    port.wait(Some(timeout.as_nanos() as u64), None);
    port.dispatch(|event| match event {
        Event::Wake => wake_count.update(|count| count + 1),
        Event::Socket(..) => unreachable!(),
    });
    wake_count.get()
}

fn run_until(port: &Port, is_done: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !is_done() {
        assert!(Instant::now() < deadline);
        run_iteration(port, Duration::from_millis(100));
    }
}

fn file_constructors() -> Vec<fn(&Rc<Port>, Arc<Handle>) -> OverlappedFile> {
    let mut constructors: Vec<fn(&_, _) -> _> =
        vec![OverlappedFile::new_exclusive, OverlappedFile::new_shared];
    if has_wait_packets() {
        constructors.push(OverlappedFile::new_serial);
    }
    constructors
}

fn create_pipe(
    port: &Rc<Port>,
    new_file: fn(&Rc<Port>, Arc<Handle>) -> OverlappedFile,
) -> (OverlappedFile, bun_sys::File) {
    let ours = PipeMode::Overlapped;
    let theirs = PipeMode::Synchronous;
    let pair = w::create_pipe_pair(ours, theirs, PipeDirection::Duplex).unwrap();
    let handle = Handle::from_owned(pair.ours);
    (new_file(port, handle), pair.theirs.into())
}

fn store_completion(result: &Rc<RefCell<Option<Completion>>>) -> impl FnOnce(Completion) + 'static {
    let result = Rc::clone(result);
    move |completion| assert!(result.replace(Some(completion)).is_none())
}

fn start_read(file: &OverlappedFile, result: &Rc<RefCell<Option<Completion>>>) -> Request {
    file.read(Vec::with_capacity(16), 16, store_completion(result))
        .unwrap_or_else(|_| panic!("failed to start"))
}

#[test]
fn wait_blocks_for_full_timeout() {
    let port = Port::new().unwrap();
    for timeout_ms in [30, 2, 10] {
        let start = Instant::now();
        run_iteration(&port, Duration::from_millis(timeout_ms));
        assert!(start.elapsed() >= Duration::from_millis(timeout_ms));
    }
}

#[test]
fn stale_timer_does_not_end_next_wait() {
    let port = Port::new().unwrap();
    port.waker().wake();
    assert_eq!(run_iteration(&port, Duration::from_millis(5)), 1);
    let start = Instant::now();
    run_iteration(&port, Duration::from_millis(40));
    assert!(start.elapsed() >= Duration::from_millis(40));
}

#[test]
fn wakes_are_coalesced() {
    let port = Port::new().unwrap();
    let waker = port.waker();
    for _ in 0..2 {
        waker.wake();
        waker.wake();
        assert_eq!(run_iteration(&port, Duration::from_secs(10)), 1);
        assert_eq!(run_iteration(&port, Duration::ZERO), 0);
    }
}

#[test]
fn pipe_reads_and_writes_complete() {
    let port = Port::new().unwrap();
    for new_file in file_constructors() {
        let (file, peer) = create_pipe(&port, new_file);
        for is_data_first in [true, false] {
            let read_result = Rc::default();
            if is_data_first {
                peer.write_all(b"abc").unwrap();
            }
            let _request = start_read(&file, &read_result);
            assert_eq!(port.prepare(), is_data_first);
            if !is_data_first {
                peer.write_all(b"abc").unwrap();
            }
            assert!(read_result.borrow().is_none());
            run_until(&port, || read_result.borrow().is_some());
            assert_eq!(read_result.take().unwrap().buffer, b"abc");
        }

        let write = file.try_write(b"now".to_vec(), |_| unreachable!());
        assert_eq!(write.err().unwrap().transferred, 3);
        assert!(!port.prepare());
        assert_eq!(peer.read(&mut [0; 8]).unwrap(), 3);

        let write_result = Rc::default();
        let _write = file.write(vec![7; 200_000], 50_000, store_completion(&write_result));
        run_iteration(&port, Duration::ZERO);
        assert!(write_result.borrow().is_none());
        let mut received = vec![0; 150_000];
        assert_eq!(peer.read_all(&mut received).unwrap(), 150_000);
        run_until(&port, || write_result.borrow().is_some());
        assert_eq!(write_result.take().unwrap().transferred, 150_000);

        let read_result = Rc::default();
        let _read = start_read(&file, &read_result);
        drop(peer);
        run_until(&port, || read_result.borrow().is_some());
        assert_eq!(read_result.take().unwrap().status, NTSTATUS::PIPE_BROKEN);
        let failed_read = file.read(Vec::with_capacity(1), 1, |_| unreachable!());
        assert_eq!(failed_read.err().unwrap().status, NTSTATUS::PIPE_BROKEN);
        assert_eq!(port.callback_count(), 0);
    }
}

#[test]
fn pipe_flush_completes_once_peer_has_read() {
    let port = Port::new().unwrap();
    for new_file in file_constructors() {
        let (file, peer) = create_pipe(&port, new_file);
        let result = Rc::default();
        let write_and_flush = |bytes: &[u8]| {
            assert!(file.try_write(bytes.to_vec(), |_| unreachable!()).is_err());
            file.flush_pipe(store_completion(&result))
                .unwrap_or_else(|_| panic!("failed to start"))
        };

        let flush = write_and_flush(b"abc");
        assert!(flush.is_pending_io());
        assert_eq!(peer.read(&mut [0; 2]).unwrap(), 2);
        run_iteration(&port, Duration::ZERO);
        assert!(result.borrow().is_none());
        assert_eq!(peer.read(&mut [0; 8]).unwrap(), 1);
        run_until(&port, || result.borrow().is_some());
        assert_eq!(result.take().unwrap().status, NTSTATUS::SUCCESS);

        drop(write_and_flush(b"def"));
        drop(file);
        assert_eq!(peer.read(&mut [0; 8]).unwrap(), 3);
        assert_eq!(peer.read(&mut [0; 8]).unwrap(), 0);
        run_until(&port, || !port.has_abandoned_requests());
        assert!(result.borrow().is_none());
    }
}

#[test]
fn sync_write_completes_in_port_order() {
    let port = Port::new().unwrap();
    let mode = PipeMode::Overlapped;
    let pair = w::create_pipe_pair(mode, mode, PipeDirection::Duplex).unwrap();
    let [ours, theirs] = [pair.ours, pair.theirs]
        .map(|end| OverlappedFile::new_exclusive(&port, Handle::from_owned(end)));
    let order = Rc::new(RefCell::new(Vec::new()));
    let record = |name| {
        let order = Rc::clone(&order);
        move |_| order.borrow_mut().push(name)
    };

    let _read = theirs.read(Vec::with_capacity(1), 1, record("read"));
    let _reply = ours.read(Vec::with_capacity(1), 1, record("reply"));
    let _write = ours.write(b"x".to_vec(), 0, record("write"));
    assert!(theirs.try_write(b"y".to_vec(), record("")).is_err());
    run_until(&port, || order.borrow().len() == 3);
    assert_eq!(order.take(), ["read", "write", "reply"]);
}

#[test]
fn cancel_runs_callback_and_drop_does_not() {
    let port = Port::new().unwrap();
    for new_file in file_constructors() {
        let (file, peer) = create_pipe(&port, new_file);
        let result = Rc::default();
        let request = start_read(&file, &result);
        request.cancel();
        run_until(&port, || result.borrow().is_some());
        assert_eq!(result.take().unwrap().status, NTSTATUS::CANCELLED);

        drop(start_read(&file, &result));
        assert_eq!(port.callback_count(), 0);
        drop(file);
        assert_eq!(peer.read(&mut [0; 1]).unwrap(), 0);
        assert!(port.has_abandoned_requests());
        run_until(&port, || !port.has_abandoned_requests());
        assert!(result.borrow().is_none());
    }
}

#[test]
fn try_take_completion_returns_completion_without_callback() {
    let port = Port::new().unwrap();
    for new_file in file_constructors() {
        let (file, peer) = create_pipe(&port, new_file);
        let result = Rc::default();
        port.waker().wake();
        let request = start_read(&file, &result);
        let request = request.try_take_completion().err().unwrap();
        assert!(request.is_pending_io());

        peer.write_all(b"abc").unwrap();
        assert_eq!(request.try_take_completion().ok().unwrap().buffer, b"abc");
        assert_eq!(run_iteration(&port, Duration::from_secs(10)), 1);
        assert!(result.borrow().is_none() && port.callback_count() == 0);
    }
}

#[test]
fn request_dropped_before_dispatch_skips_callback() {
    let port = Port::new().unwrap();
    let (first, first_peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    let (second, second_peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    let second_read = Rc::new(Cell::new(None));
    let second_read_clone = Rc::clone(&second_read);
    let _first = first.read(Vec::with_capacity(1), 1, move |_| {
        drop(second_read_clone.take())
    });
    second_read.set(
        second
            .read(Vec::with_capacity(1), 1, |_| unreachable!())
            .ok(),
    );
    first_peer.write_all(b"1").unwrap();
    second_peer.write_all(b"2").unwrap();
    run_until(&port, || port.requests.used_slot_count() == 0);
}

#[test]
fn dispatch_returns_despite_endless_deferral() {
    fn defer_repeatedly(
        port: &Rc<Port>,
        request: Rc<Cell<Option<Request>>>,
        round_count: Rc<Cell<usize>>,
    ) {
        let port_clone = Rc::clone(port);
        let request_clone = Rc::clone(&request);
        request.set(Some(Request::defer(port, move || {
            round_count.update(|count| count + 1);
            defer_repeatedly(&port_clone, request_clone, round_count)
        })));
    }
    let port = Port::new().unwrap();
    let request = Rc::default();
    let round_count = Rc::default();
    defer_repeatedly(&port, Rc::clone(&request), Rc::clone(&round_count));
    run_iteration(&port, Duration::from_secs(10));
    assert_eq!(round_count.get(), 9);
    assert!(port.prepare());
    request.take();
}

#[test]
fn iteration_reads_until_pipe_is_empty() {
    for (len, expected_len) in [(100, 100), (3000, 1025)] {
        let port = Port::new().unwrap();
        let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
        peer.write_all(&vec![b'x'; len]).unwrap();
        let log = Rc::<RefCell<String>>::default();
        start_read_loop(Rc::new(file), Rc::clone(&log), Rc::new(|| {}));
        run_iteration(&port, Duration::ZERO);
        assert_eq!(log.borrow().len(), expected_len);
        port.shutdown();
    }
}

#[test]
fn callback_deferred_after_many_reads_runs_in_same_iteration() {
    let port = Port::new().unwrap();
    let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    peer.write_all(&[b'x'; 100]).unwrap();
    let log = Rc::<RefCell<String>>::default();
    let log_clone = Rc::clone(&log);
    let port_clone = Rc::clone(&port);
    let on_byte = move || {
        if log_clone.borrow().len() == 100 {
            let log = Rc::clone(&log_clone);
            let on_end = move || log.borrow_mut().push('E');
            core::mem::forget(Request::defer(&port_clone, on_end));
        }
    };
    start_read_loop(Rc::new(file), Rc::clone(&log), Rc::new(on_byte));
    run_iteration(&port, Duration::ZERO);
    assert!(log.borrow().ends_with('E'));
    port.shutdown();
}

/// Reads one byte at a time until a read returns no data.
fn start_read_loop(file: Rc<OverlappedFile>, log: Rc<RefCell<String>>, on_byte: Rc<dyn Fn()>) {
    let file_clone = Rc::clone(&file);
    let log_clone = Rc::clone(&log);
    let request = file.read(Vec::with_capacity(1), 1, move |completion| {
        if let [byte] = completion.buffer[..] {
            log_clone.borrow_mut().push(byte.into());
            on_byte();
            start_read_loop(file_clone, log_clone, on_byte);
        }
    });
    core::mem::forget(request);
}

#[test]
fn hangup_is_dispatched_after_buffered_data() {
    if !has_wait_packets() {
        return;
    }
    for (new_file, is_endless) in file_constructors()
        .into_iter()
        .flat_map(|new_file| [(new_file, false), (new_file, true)])
    {
        let port = Port::new().unwrap();
        let log = Rc::new(RefCell::new(String::new()));
        let record = |tag| {
            let log = Rc::clone(&log);
            move || log.borrow_mut().push(tag)
        };
        let (input, writer) = create_pipe(&port, new_file);
        let (output, reader) = create_pipe(&port, new_file);
        let writer = Rc::new(writer);
        let writer_clone = Rc::clone(&writer);
        let refill = move || {
            if is_endless {
                writer_clone.write_all(b".").unwrap();
            }
        };
        start_read_loop(Rc::new(input), Rc::clone(&log), Rc::new(refill));
        let on_write_failure = record('F');
        let _write = output.write(vec![0; 1 << 20], 0, move |_| on_write_failure());
        let event = w::CreateEventW().unwrap();
        let _hangup =
            Request::wait(&port, event.as_handle(), record('S')).map(Request::mark_hangup);
        let _plain_wait = Request::wait(&port, event.as_handle(), record('o'));
        writer.write_all(b"abc").unwrap();
        drop(reader);
        w::set_event(&event);
        run_until(&port, || log.borrow().contains('S'));
        let expected = if is_endless { "aobc...FS" } else { "aobcFS" };
        assert!(log.borrow().starts_with(expected), "{}", log.borrow());
    }
}

#[test]
fn sync_read_can_be_deferred_to_next_iteration() {
    let port = Port::new().unwrap();
    let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    let result = Rc::default();
    let read = Rc::new(Cell::new(None));
    let result_clone = Rc::clone(&result);
    let read_clone = Rc::clone(&read);
    peer.write_all(b"x").unwrap();
    let _deferred = Request::defer(&port, move || {
        let request = start_read(&file, &result_clone);
        request.defer_to_next_iteration();
        read_clone.set(Some((request, file)));
    });
    run_iteration(&port, Duration::from_secs(10));
    assert!(result.borrow().is_none());
    run_iteration(&port, Duration::from_secs(10));
    assert!(result.borrow().is_some());
}

#[test]
fn wait_delay_and_completer_requests_complete() {
    let port = Port::new().unwrap();
    let log = Rc::new(RefCell::new(Vec::new()));
    let record = |name: &'static str| {
        let log = Rc::clone(&log);
        move || log.borrow_mut().push(name)
    };
    let event = w::CreateEventW().unwrap();
    drop(Request::wait(&port, event.as_handle(), record("dropped")).unwrap());
    drop(Request::delay(&port, Duration::ZERO, record("dropped")));
    let _signal = Request::wait(&port, event.as_handle(), record("signal")).unwrap();
    let on_result = record("result");
    let (_request, completer) = Request::with_completer(&port, move |value: u8| {
        assert_eq!(value, 7);
        on_result();
    });
    let (dropped_request, orphaned_completer) = Request::with_completer(&port, |()| unreachable!());
    drop(dropped_request);
    w::set_event(&event);
    run_until(&port, || log.borrow().len() == 1);
    let _long_delay = Request::delay(&port, Duration::from_millis(60), record("long delay"));
    let _short_delay = Request::delay(&port, Duration::from_millis(30), record("short delay"));
    blocking::spawn(move || {
        orphaned_completer.complete(());
        completer.complete(7);
    });
    while port.callback_count() > 0 {
        port.wait(None, None);
        port.dispatch(|_| {});
    }
    log.borrow_mut().retain(|name| *name != "result");
    assert_eq!(*log.borrow(), ["signal", "short delay", "long delay"]);
}

fn read_byte(token: &CancelToken, fd: Fd) -> Result<usize, E> {
    let io = InterruptibleIo(token.interrupt());
    let mut byte = 0;
    // SAFETY: `byte` is not used otherwise.
    let vecs = [unsafe { IoVecMut::from_raw(&raw mut byte, 1) }];
    io.readv(fd, &vecs, None).map_err(|err| err.get_errno())
}

#[test]
fn cancel_interrupts_blocking_read() {
    let port = Port::new().unwrap();
    for mode in [PipeMode::Synchronous, PipeMode::Overlapped] {
        let pair = w::create_pipe_pair(mode, mode, PipeDirection::Inbound).unwrap();
        let file = bun_sys::File::from(pair.ours);
        for round in 0..200 {
            let result = Rc::new(Cell::new(None));
            let token = CancelToken::default();
            let result_clone = Rc::clone(&result);
            let (_request, completer) =
                Request::with_completer(&port, move |value| result_clone.set(Some(value)));
            let fd = file.fd();
            let token_clone = token.clone();
            blocking::spawn(move || {
                completer.complete(token_clone.run(|| read_byte(&token_clone, fd)));
            });
            for _ in 0..round * 50 {
                core::hint::spin_loop();
            }
            token.cancel();
            run_until(&port, || result.get().is_some());
            let result = result.get().unwrap();
            assert!(result.is_none_or(|read| read == Err(E::ECANCELED)));
        }
    }
}

#[test]
fn read_after_cancel_fails_with_ecanceled() {
    let mode = PipeMode::Synchronous;
    let direction = PipeDirection::Inbound;
    let pair = w::create_pipe_pair(mode, mode, direction).unwrap();
    let ours = bun_sys::File::from(pair.ours);
    let theirs = bun_sys::File::from(pair.theirs);
    bun_sys::write(theirs.fd(), b"ab").unwrap();
    let token = CancelToken::default();
    let read = || read_byte(&token, ours.fd());
    let results = token.run(|| {
        let first = read();
        let token_clone = token.clone();
        std::thread::spawn(move || token_clone.cancel())
            .join()
            .unwrap();
        (first, read())
    });
    assert_eq!(results, Some((Ok(1), Err(E::ECANCELED))));
}

#[test]
fn concurrency_gate_opens_only_after_poster_blocks() {
    fn post_and_spin(gate: &ConcurrencyGate) {
        let event = w::CreateEventW().unwrap();
        gate.post();
        gate.post_on_signal(event.as_handle());
        w::set_event(&event);
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(30) {}
    }
    if !has_wait_packets() {
        return;
    }
    let gate = Arc::new(ConcurrencyGate::new().unwrap());
    // The pool reuses its thread, which leaves the gate between the jobs.
    for _ in 0..3 {
        let is_running = Arc::new(AtomicBool::new(true));
        let (poster_gate, is_poster_running) = (Arc::clone(&gate), Arc::clone(&is_running));
        let (proceed_tx, proceed_rx) = mpsc::channel();
        blocking::spawn(move || {
            // Fault the code in first: waiting on a page fault also counts as blocking.
            post_and_spin(&ConcurrencyGate::new().unwrap());
            post_and_spin(&poster_gate);
            is_poster_running.store(false, Ordering::SeqCst);
            proceed_rx.recv().unwrap();
        });
        for _ in 0..2 {
            gate.wait();
            assert!(!is_running.load(Ordering::SeqCst));
        }
        proceed_tx.send(()).unwrap();
    }
}

fn create_socket_pair() -> (TcpStream, TcpStream) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    (listener.accept().unwrap().0, client)
}

fn register_socket(
    port: &Rc<Port>,
    socket: &impl AsRawSocket,
) -> (SocketRegistration, Rc<RefCell<Vec<Readiness>>>) {
    let events = Rc::new(RefCell::new(Vec::new()));
    let events_clone = Rc::clone(&events);
    let handler =
        ReadinessHandler::Callback(Rc::new(move |ready| events_clone.borrow_mut().push(ready)));
    let registration = SocketRegistration::new(port, socket.as_raw_socket() as usize, handler);
    (registration.unwrap(), events)
}

#[test]
fn readiness_is_level_triggered_and_filtered_by_interest() {
    let port = Port::new().unwrap();
    let (mut ours, mut peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &ours);
    registration.set_interest(Readiness::RECEIVE);
    run_iteration(&port, Duration::ZERO);
    assert_eq!(events.take(), []);

    registration.set_interest(Readiness::RECEIVE | Readiness::SEND);
    run_iteration(&port, Duration::ZERO);
    assert_eq!(events.take(), [Readiness::SEND]);

    registration.set_interest(Readiness::RECEIVE);
    peer.write_all(b"x").unwrap();
    for _ in 0..2 {
        run_until(&port, || !events.borrow().is_empty());
        assert_eq!(events.take(), [Readiness::RECEIVE]);
    }
    ours.read_exact(&mut [0]).unwrap();

    registration.set_interest(Readiness::DISCONNECT);
    run_iteration(&port, Duration::ZERO);
    registration.set_interest(Readiness::empty());
    peer.shutdown(Shutdown::Write).unwrap();
    run_iteration(&port, Duration::from_millis(50));
    assert_eq!(events.take(), []);
    registration.set_interest(Readiness::DISCONNECT);
    run_iteration(&port, Duration::from_secs(10));
    assert_eq!(events.take()[0], Readiness::DISCONNECT);
}

#[test]
fn disconnect_after_receive_is_reported_in_same_iteration() {
    let port = Port::new().unwrap();
    let (ours, peer) = create_socket_pair();
    let events = Rc::new(RefCell::new(Vec::new()));
    let events_clone = Rc::clone(&events);
    let socket = ours.as_raw_socket() as usize;
    (&peer).write_all(b"x").unwrap();
    let handler = ReadinessHandler::Callback(Rc::new(move |ready| {
        if events_clone.borrow().is_empty() {
            (&ours).read_exact(&mut [0]).unwrap();
            peer.shutdown(Shutdown::Write).unwrap();
            assert_eq!(ours.peek(&mut [0]).unwrap(), 0);
        }
        events_clone.borrow_mut().push(ready);
    }));
    let registration = SocketRegistration::new(&port, socket, handler).unwrap();
    registration.set_interest(Readiness::RECEIVE | Readiness::DISCONNECT);
    run_until(&port, || !events.borrow().is_empty());
    assert_eq!(events.take(), [Readiness::RECEIVE, Readiness::DISCONNECT]);
}

#[test]
fn take_sync_completion_keeps_deferred_socket_packet() {
    let port = Port::new().unwrap();
    let (file, theirs) = create_pipe(&port, OverlappedFile::new_exclusive);
    theirs.write_all(b"x").unwrap();
    let read = start_read(&file, &Rc::default());

    let (ours, peer) = create_socket_pair();
    peer.shutdown(Shutdown::Write).unwrap();
    assert_eq!(ours.peek(&mut [0]).unwrap(), 0);
    let (registration, events) = register_socket(&port, &ours);
    registration.set_interest(Readiness::DISCONNECT);
    port.prepare();

    assert!(
        read.take_sync_completion()
            .is_ok_and(|read| read.buffer == b"x")
    );
    run_until(&port, || !events.borrow().is_empty());
}

#[test]
fn dropped_registration_skips_queued_update() {
    let port = Port::new().unwrap();
    let (ours, peer) = create_socket_pair();
    let (registration, _) = register_socket(&port, &ours);
    registration.set_interest(Readiness::RECEIVE);
    assert!(!port.prepare());
    peer.shutdown(Shutdown::Write).unwrap();
    assert_eq!(ours.peek(&mut [0]).unwrap(), 0);
    registration.set_interest(Readiness::RECEIVE | Readiness::DISCONNECT);
    drop(registration);
    assert!(!port.prepare());
}

#[test]
fn interest_can_grow_while_both_poll_requests_are_in_flight() {
    let port = Port::new().unwrap();
    let (ours, _peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &ours);
    let mut interest = Readiness::empty();
    for flag in [
        Readiness::ABORT,
        Readiness::RECEIVE,
        Readiness::DISCONNECT,
        Readiness::SEND,
    ] {
        interest |= flag;
        registration.set_interest(interest);
        port.prepare();
    }
    run_until(&port, || !events.borrow().is_empty());
    assert_eq!(events.take(), [Readiness::SEND]);
}

#[test]
fn socket_registered_on_two_ports_is_reported_by_both() {
    let ports = [Port::new().unwrap(), Port::new().unwrap()];
    let (ours, mut peer) = create_socket_pair();
    let registrations = ports.each_ref().map(|port| register_socket(port, &ours));
    for _ in 0..3 {
        for (port, (registration, _)) in ports.iter().zip(&registrations) {
            registration.set_interest(Readiness::RECEIVE);
            run_iteration(port, Duration::ZERO);
        }
    }
    peer.write_all(b"x").unwrap();
    for (port, (_, events)) in ports.iter().zip(&registrations) {
        run_until(port, || !events.borrow().is_empty());
    }
}

#[test]
fn shared_listener_is_polled_once_and_reported_to_every_holder() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let duplicates = [listener.try_clone().unwrap(), listener.try_clone().unwrap()];
    let holders = [&duplicates[0], &listener, &duplicates[1]].map(|socket| {
        let port = Port::new().unwrap();
        let (registration, events) = register_socket(&port, socket);
        if !ptr::eq(socket, &listener) {
            registration.set_shared();
        }
        registration.set_interest(Readiness::ACCEPT);
        (port, registration, events)
    });
    let (_guard, poll_count) = count_calls(Call::NtDeviceIoControlFile);
    for (port, ..) in holders.iter().cycle().take(9) {
        run_iteration(port, Duration::from_millis(5));
    }
    assert_eq!(poll_count.get(), holders.len());
    let _client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    for (port, _, events) in &holders {
        run_until(port, || !events.borrow().is_empty());
    }
}

#[test]
fn registration_rejects_non_socket_handle() {
    let port = Port::new().unwrap();
    let event: OwnedHandle = w::CreateEventW().unwrap();
    let handle = event.as_raw_handle().addr();
    let handler = ReadinessHandler::Callback(Rc::new(|_| unreachable!()));
    assert!(SocketRegistration::new(&port, handle, handler).is_err());
    assert_eq!(port.callback_count(), 0);
}

#[test]
fn registrations_spanning_poll_groups_are_released() {
    let port = Port::new().unwrap();
    let sockets: Vec<_> = (0..70).map(|_| create_socket_pair()).collect();
    for _ in 0..3 {
        let registrations: Vec<_> = sockets
            .iter()
            .map(|(ours, _)| register_socket(&port, ours))
            .collect();
        for (registration, _) in &registrations {
            registration.set_interest(Readiness::RECEIVE);
        }
        run_iteration(&port, Duration::ZERO);
        drop(registrations);
        run_until(&port, || !port.sockets.has_polls_in_flight());
    }
}

#[test]
fn each_provider_has_its_own_peer_socket() {
    let port = Port::new().unwrap();
    let (tcp, _peer) = create_socket_pair();
    let [udp, udp6] = ["127.0.0.1:0", "[::1]:0"].map(|address| UdpSocket::bind(address).unwrap());
    let (_guard, created_count) = count_calls(Call::WSASocketW);
    let registrations = [
        register_socket(&port, &tcp),
        register_socket(&port, &udp),
        register_socket(&port, &udp6),
    ];
    assert_eq!(created_count.get(), 2);
    for (registration, events) in &registrations {
        registration.set_interest(Readiness::SEND);
        run_until(&port, || !events.borrow().is_empty());
    }
}

#[test]
fn shutdown_returns_once_polls_complete() {
    let port = Port::new().unwrap();
    let (socket, _peer) = create_socket_pair();
    let (registration, _) = register_socket(&port, &socket);
    registration.set_interest(Readiness::RECEIVE);
    run_iteration(&port, Duration::ZERO);
    let start = Instant::now();
    port.shutdown();
    assert!(start.elapsed() < Duration::from_secs(5));
}

#[test]
fn shutdown_cancels_requests_and_polls() {
    let port = Port::new().unwrap();
    let (socket, _peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &socket);
    registration.set_interest(Readiness::RECEIVE);
    let pipes = file_constructors().into_iter();
    let pipes: Vec<_> = pipes.map(|new_file| create_pipe(&port, new_file)).collect();
    let result = Rc::default();
    let reads = pipes.iter().map(|(file, _)| start_read(file, &result));
    let _reads: Vec<_> = reads.collect();
    run_iteration(&port, Duration::ZERO);

    port.shutdown();
    assert!(!port.has_abandoned_requests() && !port.sockets.has_polls_in_flight());
    assert!(result.borrow().is_none() && events.borrow().is_empty());
    registration.set_interest(Readiness::SEND);
    let failed_read = pipes[0].0.read(Vec::new(), 0, |_| unreachable!());
    assert_eq!(failed_read.err().unwrap().status, NTSTATUS::CANCELLED);
}

const fn to_return_value(status: NTSTATUS) -> usize {
    status.0 as usize
}

/// `NULL` or `FALSE`.
const WIN32_FAILURE: usize = 0;
const NO_RESOURCES: usize = to_return_value(NTSTATUS::INSUFFICIENT_RESOURCES);

fn has_wait_packets() -> bool {
    matches!(sys::WaitPacket::new(), Ok(Some(_)))
}

fn count_calls(call: Call) -> (faults::InterceptGuard, Rc<Cell<usize>>) {
    let call_count = Rc::new(Cell::new(0));
    let call_count_clone = Rc::clone(&call_count);
    let interceptor = move |_: &[usize]| {
        call_count_clone.update(|count| count + 1);
        None
    };
    (intercept(call, interceptor), call_count)
}

fn assert_pending_read_completes(port: &Port, file: &OverlappedFile, peer: &bun_sys::File) {
    let result = Rc::default();
    let _read = start_read(file, &result);
    run_iteration(port, Duration::ZERO);
    peer.write_all(b"some").unwrap();
    run_until(port, || result.borrow().is_some());
    assert_eq!(result.take().unwrap().buffer, b"some");
    run_iteration(port, Duration::from_millis(1));
    assert_eq!(port.callback_count(), 0);
}

#[test]
fn all_tests_pass_without_wait_packets() {
    if !has_wait_packets() {
        return;
    }
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .env(faults::NO_WAIT_PACKETS_ENV, "1")
        .output()
        .unwrap();
    let stdout = bun_core::fmt::s(&output.stdout);
    assert!(output.status.success(), "{stdout}");
}

#[test]
fn iteration_dispatches_one_batch() {
    let port = Port::new().unwrap();
    let mut writes = Vec::new();
    let completed_count = Rc::new(Cell::new(0));
    let (file, _peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    for _ in 0..300 {
        let completed_count = Rc::clone(&completed_count);
        let write = file.write(vec![0], 0, move |_| {
            completed_count.update(|count| count + 1)
        });
        writes.push(write.unwrap_or_else(|_| panic!("failed to start")));
    }
    let counts = [(); 3].map(|()| {
        run_iteration(&port, Duration::from_secs(10));
        completed_count.take()
    });
    assert_eq!(counts, [128, 128, 44]);
}

#[test]
fn port_creation_failure_is_returned() {
    let _failure = fail(Call::CreateIoCompletionPort, usize::MAX, WIN32_FAILURE);
    assert!(Port::new().is_err());
    let ours = PipeMode::Overlapped;
    let theirs = PipeMode::Synchronous;
    let pair = w::create_pipe_pair(ours, theirs, PipeDirection::Inbound).unwrap();
    assert!(crate::read_to_end([Some(pair.ours)]).is_err());
    assert!(crate::read_to_end([None, None]).is_ok());
}

#[test]
#[should_panic = "NtSetIoCompletion failed"]
fn wake_panics_when_post_fails() {
    let port = Port::new().unwrap();
    let _failure = fail(Call::NtSetIoCompletion, 1, NO_RESOURCES);
    port.waker().wake();
}

fn new_counted_request(
    port: &Rc<Port>,
    completed_count: &Rc<Cell<usize>>,
) -> (Request, Completer<()>) {
    let completed_count = Rc::clone(completed_count);
    Request::with_completer(port, move |()| completed_count.update(|count| count + 1))
}

#[test]
fn concurrent_wakes_and_completions_are_not_lost() {
    let port = Port::new().unwrap();
    let completed_count = Rc::default();
    let spin = |count| (0..count % 4000).for_each(|_| core::hint::spin_loop());
    for round in 0..300 {
        let has_wake = round % 3 != 0;
        let has_completion = round % 3 != 1;
        let _request = has_completion.then(|| {
            let (request, completer) = new_counted_request(&port, &completed_count);
            blocking::spawn(move || {
                spin(round * 7);
                completer.complete(());
            });
            request
        });
        if has_wake {
            let waker = port.waker();
            blocking::spawn(move || {
                spin(round * 13);
                waker.wake();
            });
        }
        let start = Instant::now();
        let mut wake_count = 0;
        while (wake_count, completed_count.get()) != (has_wake.into(), has_completion.into()) {
            wake_count += run_iteration(&port, Duration::from_secs(10));
            assert!(start.elapsed() < Duration::from_secs(9));
        }
        completed_count.set(0);
    }
}

#[test]
fn wait_times_out_without_high_resolution_timer() {
    for (call, result) in [
        (Call::NtCreateWaitCompletionPacket, NO_RESOURCES),
        (Call::CreateWaitableTimerExW, WIN32_FAILURE),
        (Call::SetWaitableTimer, WIN32_FAILURE),
        (Call::NtAssociateWaitCompletionPacket, NO_RESOURCES),
    ] {
        let port = Port::new().unwrap();
        let _failure = fail(call, usize::MAX, result);
        let start = Instant::now();
        run_iteration(&port, Duration::from_millis(20));
        let range = Duration::from_millis(20)..Duration::from_secs(5);
        assert!(range.contains(&start.elapsed()), "{call:?}");
    }
}

#[test]
fn failed_wait_request_releases_slot() {
    let failures = if has_wait_packets() {
        [
            (Call::NtCreateWaitCompletionPacket, NO_RESOURCES),
            (Call::NtAssociateWaitCompletionPacket, NO_RESOURCES),
        ]
    } else {
        [
            (Call::DuplicateHandle, WIN32_FAILURE),
            (Call::CreateEventW, WIN32_FAILURE),
        ]
    };
    for (call, result) in failures {
        let port = Port::new().unwrap();
        let event = w::CreateEventW().unwrap();
        w::set_event(&event);
        let _failure = fail(call, 1, result);
        let failed_wait = Request::wait(&port, event.as_handle(), || unreachable!());
        assert_eq!(failed_wait.err(), Some(NTSTATUS::INSUFFICIENT_RESOURCES));
        assert_eq!(port.callback_count(), 0);
        assert_eq!(port.requests.used_slot_count(), 0);

        let _wait = Request::wait(&port, event.as_handle(), || {}).unwrap();
        run_until(&port, || port.callback_count() == 0);
    }
}

#[test]
fn dropped_wait_keeps_slot_until_packet_arrives() {
    if !has_wait_packets() {
        return;
    }
    let port = Port::new().unwrap();
    let first_event = w::CreateEventW().unwrap();
    let second_event = w::CreateEventW().unwrap();
    let first_wait = Request::wait(&port, first_event.as_handle(), || unreachable!()).unwrap();
    let pending = to_return_value(NTSTATUS::PENDING);
    let _failure = fail(Call::NtCancelWaitCompletionPacket, 1, pending);
    drop(first_wait);
    let _second_wait = Request::wait(&port, second_event.as_handle(), || {}).unwrap();
    w::set_event(&first_event);
    run_iteration(&port, Duration::from_secs(10));
    assert_eq!(port.callback_count(), 1);
    w::set_event(&second_event);
    run_until(&port, || port.callback_count() == 0);
}

#[test]
fn read_falls_back_to_event_when_bind_fails() {
    for (call, result) in [
        (Call::CreateIoCompletionPort, WIN32_FAILURE),
        (Call::NtSetInformationFile, NO_RESOURCES),
    ] {
        let port = Port::new().unwrap();
        let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
        let _failure = fail(call, 1, result);
        assert_pending_read_completes(&port, &file, &peer);
        assert_pending_read_completes(&port, &file, &peer);
    }
}

#[test]
fn read_completes_on_file_bound_to_other_port() {
    let port = Port::new().unwrap();
    let other_port = Port::new().unwrap();
    let (first, peer) = create_pipe(&other_port, OverlappedFile::new_exclusive);
    assert_pending_read_completes(&other_port, &first, &peer);
    let second = OverlappedFile::new_exclusive(&port, Arc::clone(first.handle()));
    assert_pending_read_completes(&port, &second, &peer);
}

#[test]
fn request_that_fails_to_start_returns_buffer() {
    let mut failures = vec![(Call::CreateEventW, WIN32_FAILURE)];
    if has_wait_packets() {
        failures.push((Call::NtCreateWaitCompletionPacket, NO_RESOURCES));
    }
    for (call, result) in failures {
        let port = Port::new().unwrap();
        let (file, peer) = create_pipe(&port, OverlappedFile::new_shared);
        let _failure = fail(call, 1, result);
        let failed_write = file.write(b"kept".to_vec(), 0, |_| unreachable!());
        let completion = failed_write.err().unwrap();
        assert_eq!(completion.status, NTSTATUS::INSUFFICIENT_RESOURCES);
        assert_eq!(
            (completion.transferred, &*completion.buffer),
            (0, &b"kept"[..])
        );
        assert_eq!(port.callback_count(), 0);
        assert_pending_read_completes(&port, &file, &peer);
    }
}

#[test]
fn request_is_cancelled_when_notifier_association_fails() {
    let (call, result) = if has_wait_packets() {
        (Call::NtAssociateWaitCompletionPacket, NO_RESOURCES)
    } else {
        (Call::DuplicateHandle, WIN32_FAILURE)
    };
    let port = Port::new().unwrap();
    for &new_file in &file_constructors()[1..] {
        let (file, peer) = create_pipe(&port, new_file);
        let read_result = Rc::default();
        let _failure = fail(call, 1, result);
        let read = start_read(&file, &read_result);
        assert!(port.prepare() && read_result.borrow().is_none());
        run_until(&port, || read_result.borrow().is_some());
        assert_eq!(read_result.take().unwrap().status, NTSTATUS::CANCELLED);
        read.cancel();
        assert_pending_read_completes(&port, &file, &peer);
    }
}

#[test]
fn serial_request_needs_wait_packets() {
    let port = Port::new().unwrap();
    let (file, _peer) = create_pipe(&port, OverlappedFile::new_serial);
    let read = file.read(Vec::with_capacity(1), 1, |_| unreachable!());
    let expected = (!has_wait_packets()).then_some(NTSTATUS::NOT_IMPLEMENTED);
    assert_eq!(read.err().map(|completion| completion.status), expected);
}

#[test]
fn try_take_completion_leaves_pending_read_in_flight() {
    let port = Port::new().unwrap();
    for new_file in file_constructors() {
        let (file, peer) = create_pipe(&port, new_file);
        let result = Rc::default();
        let _read = start_read(&file, &result)
            .try_take_completion()
            .err()
            .unwrap();
        peer.write_all(b"late").unwrap();
        run_until(&port, || result.borrow().is_some());
        assert_eq!(result.take().unwrap().buffer, b"late");
    }
}

#[test]
fn try_take_completion_drains_unrelated_packets() {
    let port = Port::new().unwrap();
    let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    let read = start_read(&file, &Rc::default());
    for _ in 0..300 {
        sys::post_packet(&port.shared.handle, key::TIMER, 0);
    }
    peer.write_all(b"last").unwrap();
    assert_eq!(read.try_take_completion().ok().unwrap().buffer, b"last");
}

#[test]
fn shutdown_times_out_when_cancel_is_ignored() {
    let port = Port::new().unwrap();
    let (socket, mut socket_peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &socket);
    registration.set_interest(Readiness::RECEIVE);
    let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    let result = Rc::default();
    let read = start_read(&file, &result);
    run_iteration(&port, Duration::ZERO);

    let success = to_return_value(NTSTATUS::SUCCESS);
    let _ignored_cancel = fail(Call::NtCancelIoFileEx, 2, success);
    CLOCK_STEP.set(Duration::from_secs(11));
    port.shutdown();
    assert!(port.has_abandoned_requests() && port.sockets.has_polls_in_flight());
    let handle = Arc::clone(file.handle());
    drop((registration, read, file, port));
    peer.write_all(b"late").unwrap();
    socket_peer.write_all(b"late").unwrap();
    drop(handle);
    assert!(result.borrow().is_none() && events.borrow().is_empty());
}

#[test]
fn hookable_notification_modes_function_is_not_called() {
    let port = Port::new().unwrap();
    let (_guard, call_count) = count_calls(Call::SetFileCompletionNotificationModes);

    let (file, pipe_peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    assert_pending_read_completes(&port, &file, &pipe_peer);

    let (socket, mut peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &socket);
    registration.set_interest(Readiness::RECEIVE);
    peer.write_all(b"x").unwrap();
    run_until(&port, || !events.borrow().is_empty());
    assert_eq!(events.borrow()[0], Readiness::RECEIVE);

    assert_eq!(call_count.get(), 0);
}

#[test]
fn failed_registration_can_be_retried_until_shutdown() {
    let (socket, mut peer) = create_socket_pair();
    peer.write_all(b"x").unwrap();
    for (call, result) in [
        (Call::getsockopt, usize::MAX),
        (Call::WSASocketW, usize::MAX),
        (Call::CreateIoCompletionPort, WIN32_FAILURE),
        (Call::NtSetInformationFile, NO_RESOURCES),
    ] {
        let port = Port::new().unwrap();
        let _failure = fail(call, 1, result);
        let handler = ReadinessHandler::Callback(Rc::new(|_| unreachable!()));
        assert!(SocketRegistration::new(&port, socket.as_raw_socket() as usize, handler).is_err());
        assert_eq!(port.callback_count(), 0);

        let (registration, events) = register_socket(&port, &socket);
        registration.set_interest(Readiness::RECEIVE);
        run_until(&port, || !events.borrow().is_empty());

        port.shutdown();
        let handler = ReadinessHandler::Callback(Rc::new(|_| unreachable!()));
        assert!(SocketRegistration::new(&port, socket.as_raw_socket() as usize, handler).is_err());
    }
}

#[test]
fn failed_poll_is_reported_and_retried() {
    let port = Port::new().unwrap();
    let (socket, mut peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &socket);
    peer.write_all(b"x").unwrap();
    for interest in [
        Readiness::RECEIVE,
        Readiness::SEND,
        Readiness::RECEIVE | Readiness::DISCONNECT,
    ] {
        let invalid_handle = to_return_value(NTSTATUS::INVALID_HANDLE);
        let _failure = fail(Call::NtDeviceIoControlFile, 1, invalid_handle);
        registration.set_interest(interest);
        for _ in 0..3 {
            run_iteration(&port, Duration::from_millis(1));
        }
        assert_eq!(events.take(), [Readiness::POLL_FAILED]);

        advance_clock(Duration::from_secs(1));
        run_until(&port, || !events.borrow().is_empty());
        registration.set_interest(Readiness::empty());
        run_iteration(&port, Duration::ZERO);
        assert!(events.take().iter().all(|ready| interest.contains(*ready)));
    }
}

#[test]
fn poll_is_retried_silently_on_insufficient_resources() {
    let port = Port::new().unwrap();
    let (socket, mut peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &socket);
    peer.write_all(b"x").unwrap();
    let _failure = fail(Call::NtDeviceIoControlFile, 3, NO_RESOURCES);
    registration.set_interest(Readiness::RECEIVE);
    run_until(&port, || !events.borrow().is_empty());
    assert_eq!(events.borrow()[0], Readiness::RECEIVE);
}

#[test]
fn closed_socket_is_not_polled_again() {
    let port = Port::new().unwrap();
    let (socket, _peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &socket);
    registration.set_interest(Readiness::RECEIVE);
    run_iteration(&port, Duration::ZERO);
    drop(socket);
    let (_guard, poll_count) = count_calls(Call::NtDeviceIoControlFile);
    for _ in 0..3 {
        run_iteration(&port, Duration::from_millis(20));
    }
    assert_eq!((poll_count.get(), events.take()), (0, Vec::new()));
}

#[test]
fn set_user_data_applies_to_pending_poll() {
    let port = Port::new().unwrap();
    let (socket, _peer) = create_socket_pair();
    let [old_data, new_data] =
        [8, 16].map(|address| NonNull::new(ptr::without_provenance_mut(address)).unwrap());
    let handler = ReadinessHandler::UserData(old_data);
    let registration =
        SocketRegistration::new(&port, socket.as_raw_socket() as usize, handler).unwrap();
    registration.set_interest(Readiness::SEND);
    port.prepare();
    registration.set_user_data(new_data);
    let reported_data = Cell::new(None);
    port.wait(Some(10_000_000_000), None);
    port.dispatch(|event| match event {
        Event::Socket(user_data, _) => reported_data.set(Some(user_data)),
        Event::Wake => unreachable!(),
    });
    assert_eq!(reported_data.get(), Some(new_data));
    port.shutdown();
    registration.set_user_data(old_data);
}

#[test]
fn base_socket_lookup_falls_back_to_bsp_handle_poll() {
    const SIO_BASE_HANDLE: u32 = 0x4800_0022;
    const SOCKET_ERROR: usize = usize::MAX;
    let (socket, _peer) = create_socket_pair();
    let base = socket.as_raw_socket() as usize;
    let simulate_lsp = |next_layer: fn(usize, usize) -> Option<usize>| {
        intercept(Call::WSAIoctl, move |args| {
            if args[1] as u32 == SIO_BASE_HANDLE {
                return Some(SOCKET_ERROR);
            }
            let Some(bsp_socket) = next_layer(args[0], base) else {
                return Some(SOCKET_ERROR);
            };
            // SAFETY: `args[4]` is `lpvOutBuffer`, which is large enough for a socket.
            unsafe { ptr::with_exposed_provenance_mut::<usize>(args[4]).write(bsp_socket) };
            Some(0)
        })
    };
    let two_layers = simulate_lsp(|socket, base| Some((socket - 4).max(base)));
    assert_eq!(sys::find_base_socket(base + 8), Ok(base));
    drop(two_layers);
    let unsupported = simulate_lsp(|_, _| None);
    assert_eq!(sys::find_base_socket(base), Ok(base));
    drop(unsupported);
    let _cyclic = simulate_lsp(|socket, _| Some(socket ^ 4));
    assert!(sys::find_base_socket(base).is_ok());
}

#[test]
fn base_socket_lookup_tries_every_bsp_handle() {
    const SIO_BASE_HANDLE: u32 = 0x4800_0022;
    const SOCKET_ERROR: usize = usize::MAX;
    let (socket, _peer) = create_socket_pair();
    let base = socket.as_raw_socket() as usize;
    for passed_through in [0x4800_001B, 0x4800_001C, 0x4800_001D] {
        let _lsp = intercept(Call::WSAIoctl, move |args| {
            let bsp_socket = match args[1] as u32 {
                SIO_BASE_HANDLE => return Some(SOCKET_ERROR),
                control_code if control_code == passed_through => base,
                _ => args[0],
            };
            // SAFETY: `args[4]` is `lpvOutBuffer`, which is large enough for a socket.
            unsafe { ptr::with_exposed_provenance_mut::<usize>(args[4]).write(bsp_socket) };
            Some(0)
        });
        assert_eq!(sys::find_base_socket(base + 4), Ok(base));
    }
}

#[test]
fn cancel_is_retried_when_thread_cannot_be_opened() {
    let mode = PipeMode::Synchronous;
    let pair = w::create_pipe_pair(mode, mode, PipeDirection::Inbound).unwrap();
    let file = bun_sys::File::from(pair.ours);
    let fd = file.fd();
    let token = CancelToken::default();
    let token_clone = token.clone();
    let reader = std::thread::spawn(move || token_clone.run(|| read_byte(&token_clone, fd)));
    while w::named_pipe::is_idle(fd.native()) {
        assert!(!reader.is_finished());
        std::thread::yield_now();
    }
    let _failure = fail(Call::OpenThread, usize::MAX, WIN32_FAILURE);
    token.cancel();
    assert_eq!(reader.join().unwrap(), Some(Err(E::ECANCELED)));
}

#[test]
fn read_fails_when_event_cannot_be_created() {
    let mode = PipeMode::Overlapped;
    let pair = w::create_pipe_pair(mode, mode, PipeDirection::Inbound).unwrap();
    let file = bun_sys::File::from(pair.ours);
    // A new thread has no spare event.
    let reader = std::thread::spawn(move || {
        let _failure = fail(Call::CreateEventW, 1, WIN32_FAILURE);
        read_byte(&CancelToken::default(), file.fd())
    });
    assert!(reader.join().unwrap().is_err());
}

#[test]
fn cancel_is_retried_until_call_returns() {
    let pair = w::create_pipe_pair(
        PipeMode::Synchronous,
        PipeMode::Synchronous,
        PipeDirection::Inbound,
    );
    let pair = pair.unwrap();
    let file = bun_sys::File::from(pair.ours);
    let fd = file.fd();
    let token = CancelToken::default();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (proceed_tx, proceed_rx) = mpsc::channel();
    let token_clone = token.clone();
    let reader = std::thread::spawn(move || {
        token_clone.run(|| {
            entered_tx.send(()).unwrap();
            proceed_rx.recv().unwrap();
            read_byte(&token_clone, fd)
        })
    });
    entered_rx.recv().unwrap();
    token.cancel();
    token.cancel();
    proceed_tx.send(()).unwrap();
    assert_eq!(reader.join().unwrap(), Some(Err(E::ECANCELED)));
}

#[test]
fn blocked_jobs_do_not_hold_up_later_jobs() {
    const JOB_COUNT: usize = 200;
    static BARRIER: Barrier = Barrier::new(JOB_COUNT + 1);
    let start = Instant::now();
    for _ in 0..JOB_COUNT {
        blocking::spawn(|| _ = BARRIER.wait());
    }
    BARRIER.wait();
    assert!(start.elapsed() < Duration::from_secs(5));
}

#[test]
fn exit_handlers_are_stopped_once() {
    struct Handler {
        tag: char,
        log: Rc<RefCell<String>>,
        on_stop: Cell<Option<Box<dyn FnOnce()>>>,
        _registration: ExitRegistration,
    }
    impl ExitHandler for Handler {
        fn stop(self: Rc<Self>) {
            self.log.borrow_mut().push(self.tag);
            self.on_stop.take().into_iter().for_each(|f| f());
        }
    }
    fn register(port: &Rc<Port>, log: &Rc<RefCell<String>>, tag: char) -> Rc<Handler> {
        Rc::new_cyclic(|this: &Weak<Handler>| Handler {
            tag,
            log: Rc::clone(log),
            on_stop: Cell::new(None),
            _registration: ExitRegistration::new(port, Weak::clone(this) as _),
        })
    }
    let [port, other_port] = [(); 2].map(|()| Port::new().unwrap());
    let log = Rc::default();
    let [first, dropped, _last] = ['a', 'b', 'c'].map(|tag| register(&port, &log, tag));
    let _other = register(&other_port, &log, 'x');
    drop(dropped);
    let port_clone = Rc::clone(&port);
    let log_clone = Rc::clone(&log);
    let register_late = move || core::mem::forget(register(&port_clone, &log_clone, 'd'));
    first.on_stop.set(Some(Box::new(register_late)));
    port.stop_exit_handlers();
    port.stop_exit_handlers();
    assert_eq!(*log.borrow(), "cad");
}

#[test]
fn shutdown_waits_for_a_detached_request_without_a_limit() {
    let port = Port::new().unwrap();
    let (request, completer) = Request::with_completer(&port, |()| unreachable!());
    let (late_request, _late_completer) = Request::with_completer(&port, |()| unreachable!());
    assert!(request.detach());
    let is_complete = Arc::new(AtomicBool::new(false));
    let worker_is_complete = Arc::clone(&is_complete);
    blocking::spawn(move || {
        std::thread::sleep(Duration::from_millis(20));
        worker_is_complete.store(true, Ordering::SeqCst);
        completer.complete(());
    });
    CLOCK_STEP.set(Duration::from_secs(60));
    port.shutdown();
    assert!(is_complete.load(Ordering::SeqCst));
    assert!(!late_request.detach());
}

#[test]
fn shutdown_waits_for_a_detached_write_without_a_limit() {
    let port = Port::new().unwrap();
    let (file, peer) = create_pipe(&port, OverlappedFile::new_shared);
    let write = file.write(vec![0; 200_000], 0, |_| unreachable!());
    assert!(write.is_ok_and(Request::detach));
    let reader = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(20));
        peer.read(&mut vec![0; 200_000]).unwrap()
    });
    CLOCK_STEP.set(Duration::from_secs(60));
    port.shutdown();
    assert_eq!(port.requests.used_slot_count(), 0);
    assert!(!port.has_abandoned_requests());
    assert_eq!(reader.join().unwrap(), 200_000);
}

#[test]
fn large_sync_read_completes_in_next_iteration() {
    let port = Port::new().unwrap();
    let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    peer.write_all(b"ab").unwrap();
    let file = Rc::new(file);
    let result = Rc::default();
    let read = Rc::new(Cell::new(None));
    let done = store_completion(&result);
    let read_clone = Rc::clone(&read);
    let _deferred = Request::defer(&port, move || read_clone.set(file.read_large(2, done).ok()));
    run_iteration(&port, Duration::ZERO);
    assert!(result.borrow().is_none());
    assert!(port.prepare());
    run_iteration(&port, Duration::ZERO);
    assert_eq!(result.take().unwrap().buffer, b"ab");
}

#[test]
fn write_is_capped_at_max_write_len() {
    let port = Port::new().unwrap();
    let (file, _peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    file.set_max_write_len(2);
    let write = file.try_write(b"abc".to_vec(), |_| unreachable!());
    assert_eq!(write.err().unwrap().transferred, 2);
}

#[test]
fn loop_ref_is_counted_once() {
    let port = Port::new().unwrap();
    let first = LoopRef::new(&port);
    let second = LoopRef::new(&port);
    first.set(true);
    first.set(true);
    second.set(true);
    first.set(false);
    assert!(port.has_loop_refs());
    drop(second);
    assert!(!port.has_loop_refs());
}

#[test]
fn read_to_end_reads_pipes_concurrently() {
    let ours = PipeMode::Overlapped;
    let theirs = PipeMode::Synchronous;
    let [first, second, broken] =
        [(); 3].map(|()| w::create_pipe_pair(ours, theirs, PipeDirection::Inbound).unwrap());
    drop(broken.theirs);
    let writer = std::thread::spawn(move || {
        let files = [second.theirs, first.theirs].map(bun_sys::File::from);
        for (file, byte) in files.iter().zip([2, 1]) {
            file.write_all(&vec![byte; 300_000]).unwrap();
        }
    });
    let pipes = [Some(first.ours), None, Some(second.ours), Some(broken.ours)];
    let contents = crate::read_to_end(pipes).unwrap();
    assert!(contents == [vec![1; 300_000], vec![], vec![2; 300_000], vec![]]);
    writer.join().unwrap();
}

#[test]
fn try_take_completion_keeps_slot_until_packet_arrives() {
    if !has_wait_packets() {
        return;
    }
    let port = Port::new().unwrap();
    let (file, peer) = create_pipe(&port, OverlappedFile::new_shared);
    let read = start_read(&file, &Rc::default());
    let pending = to_return_value(NTSTATUS::PENDING);
    let _failure = fail(Call::NtCancelWaitCompletionPacket, 1, pending);
    peer.write_all(b"data").unwrap();
    assert_eq!(read.try_take_completion().ok().unwrap().buffer, b"data");
    assert_pending_read_completes(&port, &file, &peer);
}

#[test]
fn take_sync_completion_requires_completed_read() {
    let port = Port::new().unwrap();
    let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    let pending_read = start_read(&file, &Rc::default());
    drop(pending_read.take_sync_completion().err().unwrap());
    let deferred = Request::defer(&port, || {}).try_take_completion();
    assert!(!deferred.err().unwrap().is_pending_io());
    run_until(&port, || !port.has_abandoned_requests());

    peer.write_all(b"here").unwrap();
    let completed_read = start_read(&file, &Rc::default());
    completed_read.cancel();
    assert_eq!(
        completed_read.try_take_completion().ok().unwrap().buffer,
        b"here"
    );
}

#[test]
fn backoff_expiry_skips_dropped_or_repolled_socket() {
    let port = Port::new().unwrap();
    let (socket, _peer) = create_socket_pair();
    for is_dropped in [true, false] {
        let (registration, events) = register_socket(&port, &socket);
        let failure = fail(Call::NtDeviceIoControlFile, 1, NO_RESOURCES);
        registration.set_interest(Readiness::DISCONNECT);
        run_iteration(&port, Duration::from_millis(1));
        let registration = (!is_dropped).then_some(registration);
        if let Some(registration) = &registration {
            registration.set_interest(Readiness::DISCONNECT | Readiness::RECEIVE);
        }
        run_iteration(&port, Duration::from_millis(1));

        drop(failure);
        let (_guard, poll_count) = count_calls(Call::NtDeviceIoControlFile);
        advance_clock(Duration::from_secs(1));
        run_iteration(&port, Duration::from_millis(1));
        run_iteration(&port, Duration::from_millis(1));
        assert_eq!((poll_count.get(), events.take()), (0, Vec::new()));
    }
}

fn start_watch(port: &Port) -> mpsc::Receiver<()> {
    let (sender, receiver) = mpsc::channel();
    assert!(port.try_watch(move || sender.send(()).unwrap()));
    receiver
}

fn assert_ends_watch<T>(port: &Port, action: impl FnOnce() -> T) {
    let notified = start_watch(port);
    assert!(notified.try_recv().is_err());
    let _result = action();
    notified.recv_timeout(Duration::from_secs(10)).unwrap();
    port.stop_watching();
}

#[test]
fn watch_keeps_the_packet_that_ends_it() {
    let port = Port::new().unwrap();
    assert_ends_watch(&port, || port.waker().wake());
    assert_eq!(run_iteration(&port, Duration::ZERO), 1);

    let (file, peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    let result = Rc::default();
    let _request = start_read(&file, &result);
    assert_ends_watch(&port, || peer.write_all(b"text").unwrap());
    run_iteration(&port, Duration::ZERO);
    assert_eq!(result.take().unwrap().buffer, b"text");
}

#[test]
fn watch_submits_the_polls_of_sockets() {
    let port = Port::new().unwrap();
    let (ours, mut peer) = create_socket_pair();
    let (registration, events) = register_socket(&port, &ours);
    registration.set_interest(Readiness::RECEIVE);
    assert_ends_watch(&port, || peer.write_all(b"x").unwrap());
    run_iteration(&port, Duration::ZERO);
    assert_eq!(events.take(), [Readiness::RECEIVE]);
}

#[test]
fn watch_ends_for_changes_that_queue_no_packet() {
    let port = Port::new().unwrap();
    assert_ends_watch(&port, || Request::defer(&port, || ()));

    let port = Port::new().unwrap();
    let delay = Duration::from_secs(1000);
    assert_ends_watch(&port, || Request::delay(&port, delay, || ()));
    assert!(port.next_due_ns().is_some());

    let port = Port::new().unwrap();
    let loop_ref = LoopRef::new(&port);
    loop_ref.set(true);
    assert_ends_watch(&port, || drop(loop_ref));

    let port = Port::new().unwrap();
    let (ours, _peer) = create_socket_pair();
    let (registration, _) = register_socket(&port, &ours);
    assert_ends_watch(&port, || registration.set_interest(Readiness::SEND));
}

#[test]
fn stopped_watch_loses_no_packet_and_does_not_notify_later() {
    let port = Port::new().unwrap();
    for round in 0..120 {
        let notified = start_watch(&port);
        (0..round % 4).for_each(|_| std::thread::yield_now());
        let wakes = round % 3 > 0;
        if wakes {
            port.waker().wake();
        }
        port.stop_watching();
        let _ = notified.try_recv();
        assert_eq!(notified.try_recv(), Err(mpsc::TryRecvError::Disconnected));
        assert_eq!(run_iteration(&port, Duration::ZERO), usize::from(wakes));
    }
}

#[test]
fn port_is_in_use_until_its_last_packet_has_come() {
    let port = Port::new().unwrap();
    assert!(!port.is_in_use());
    let (file, _peer) = create_pipe(&port, OverlappedFile::new_exclusive);
    assert!(port.is_in_use());
    drop((start_read(&file, &Rc::default()), file));
    assert!(port.is_in_use());
    run_until(&port, || !port.is_in_use());
}
