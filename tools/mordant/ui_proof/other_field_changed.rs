// The body writes a field that the `ensures` says is unchanged.

#[derive(PartialEq)]
pub struct Client {
    connected: bool,
    sent: u32,
}

#[mordant::ensures(*client == Client { connected: false, ..old(*client) })] //~ not proved
pub fn disconnect(client: &mut Client) { //~ `ensures` may not hold //~ counterexample
    client.connected = false;
    client.sent = 0;
}
