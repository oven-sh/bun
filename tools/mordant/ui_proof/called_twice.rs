// After the first call, the `requires` of the second is false.

pub struct Client {
    connected: bool,
}

#[mordant::requires(client.connected)] //~ not proved
#[mordant::ensures(!client.connected)]
fn disconnect(client: &mut Client) {
    client.connected = false;
}

pub fn close(client: &mut Client) {
    if client.connected {
        disconnect(client);
        disconnect(client); //~ `requires` of `disconnect` may not hold //~ counterexample
    }
}
