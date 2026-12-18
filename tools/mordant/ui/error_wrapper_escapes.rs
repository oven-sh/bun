// edition:2024
#![allow(dead_code, mordant_state, mordant_checks)]
include!("auxiliary/host.in");

fn report(host: &Host, handler: Item, error: Item) {
    if host.run(handler, error).is_err() {
        host.clear_fault();
    }
}

fn shown(host: &Host, f: Item) {
    if host.run(f, f).is_err() {
        report(host, f, host.take_wrapper());
    }
}

// Quiet from here on.

fn opened(host: &Host, f: Item) {
    if host.run(f, f).is_err() {
        let wrapper = host.take_wrapper();
        report(host, f, wrapper.open().unwrap_or(wrapper));
    }
}

fn raised_again(host: &Host, f: Item) -> Result<Item, Fault> {
    host.run(f, f).map_err(|_| host.raise(host.take_wrapper()))
}

fn overwritten(host: &Host, f: Item) {
    let mut error = host.take_wrapper();
    if !error.is_plain() || error.is_plain() {
        error = f;
        report(host, f, error);
    }
}

fn main() {}
