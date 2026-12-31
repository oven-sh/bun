// The callback may change the state that was tested.

use core::cell::Cell;

pub struct Client {
    connected: Cell<bool>,
    sent: Cell<u32>,
    on_close: fn(),
}

#[mordant::requires(client.connected.get())] //~ not proved
#[mordant::ensures(!client.connected.get())]
#[mordant::ensures(client.sent.get() == old(client.sent.get()))]
fn disconnect(client: &Client) {
    client.connected.set(false);
}

pub fn close(client: &Client) {
    if client.connected.get() {
        (client.on_close)();
        disconnect(client); //~ `requires` of `disconnect` may not hold, because a call through a pointer may write any cell //~ counterexample
    }
}
