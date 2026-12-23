// One field changes and the others don't.

#[derive(PartialEq)]
pub struct Client {
    connected: bool,
    sent: u32,
}

#[mordant::requires(client.connected)]
#[mordant::ensures(*client == Client { connected: false, ..old(*client) })]
fn disconnect(client: &mut Client) {
    client.connected = false;
}

pub fn close(client: &mut Client) {
    if client.connected {
        disconnect(client);
    }
}
//~ note: `proved_state_in_place`: proved 1 function(s), and checked 1 caller(s)
