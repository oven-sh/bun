// The foreign call may re-enter and change the state that was tested.

use core::cell::Cell;

unsafe extern "C" {
    safe fn call_script(callback: u64);
}

pub struct Client {
    connected: Cell<bool>,
    sent: Cell<u32>,
    on_close: u64,
}

#[mordant::requires(client.connected.get())] //~ not proved
#[mordant::ensures(!client.connected.get())]
#[mordant::ensures(client.sent.get() == old(client.sent.get()))]
fn disconnect(client: &Client) {
    client.connected.set(false);
}

pub fn close(client: &Client) {
    if client.connected.get() {
        call_script(client.on_close);
        disconnect(client); //~ `requires` of `disconnect` may not hold, because an earlier call may write any cell (`call_script`) //~ counterexample
    }
}
