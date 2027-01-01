// edition:2024
#![allow(mordant_duplication)]

use std::collections::VecDeque;
use std::rc::Rc;

struct Failure;
struct Promise(Rc<u32>);

impl Promise {
    fn pending() -> Promise {
        Promise(Rc::new(0))
    }
    fn settle(&self) -> Result<(), Failure> {
        self.0.checked_add(1).map(drop).ok_or(Failure)
    }
    fn mark_handled(&self) {}
    fn then(&self) {}
}

struct Task(Promise, u32);

impl Task {
    fn cancel(&mut self) -> Result<(), Failure> {
        self.0.settle()
    }
}

// Flagged.
fn cancel_all(queue: &mut VecDeque<Task>) -> Result<(), Failure> {
    let mut taken = std::mem::take(queue);
    while let Some(mut task) = taken.pop_front() {
        task.cancel()?;
    }
    Ok(())
}

// Fine: the rest stays in the queue.
fn cancel_in_place(queue: &mut VecDeque<Task>) -> Result<(), Failure> {
    while let Some(mut task) = queue.pop_front() {
        task.cancel()?;
    }
    Ok(())
}

// Fine: the rest goes back.
fn cancel_and_restore(queue: &mut VecDeque<Task>) -> Result<(), Failure> {
    let mut taken = std::mem::take(queue);
    while let Some(mut task) = taken.pop_front() {
        task.cancel().inspect_err(|_| queue.append(&mut taken))?;
    }
    Ok(())
}

// Fine: the error comes between two collections.
fn cancel_in_rounds(mut next: impl FnMut() -> Result<Vec<Task>, Failure>) -> Result<(), Failure> {
    loop {
        for mut task in next()? {
            let _ = task.cancel();
        }
    }
}

fn connect() -> Promise {
    Promise::pending()
}

fn connect_silently() -> Promise {
    let promise = Promise::pending();
    hush(&promise);
    promise
}

fn hush(promise: &Promise) {
    promise.mark_handled();
}

fn given_or_new(given: Option<Promise>) -> Promise {
    given.unwrap_or_else(Promise::pending)
}

fn callers(kept: &mut Vec<Promise>) {
    // Flagged.
    connect();
    // Fine.
    connect_silently();
    connect().mark_handled();
    connect().then();
    given_or_new(kept.pop());
    kept.push(connect());
}

fn main() {}
