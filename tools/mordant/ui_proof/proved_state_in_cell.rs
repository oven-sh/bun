// The state is used before the foreign call.

use core::cell::Cell;

unsafe extern "C" {
    safe fn call_script(callback: u64);
}

pub struct Client {
    connected: Cell<bool>,
    sent: Cell<u32>,
    on_close: u64,
}

#[mordant::requires(client.connected.get())]
#[mordant::ensures(!client.connected.get())]
#[mordant::ensures(client.sent.get() == old(client.sent.get()))]
fn disconnect(client: &Client) {
    client.connected.set(false);
}

pub fn close(client: &Client) {
    if client.connected.get() {
        disconnect(client);
        call_script(client.on_close);
    }
}
//~ note: `proved_state_in_cell`: proved 1 function(s), and checked 1 caller(s)
//~ assumed: cells are written by one thread, and not by unsafe code or an allocator, and unsafe code doesn't cast a struct with cells to another one
//~ assumed: code that isn't analyzed preserves type invariants, and writes only to cells and through the `&mut` references passed to it
