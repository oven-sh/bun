// One field changes and the others don't, with the value passed and returned.

#[derive(PartialEq)]
pub struct Client {
    connected: bool,
    sent: u32,
}

#[mordant::requires(client.connected)]
#[mordant::ensures(result == Client { connected: false, ..client })]
fn disconnect(client: Client) -> Client {
    Client {
        connected: false,
        ..client
    }
}

pub fn close(client: Client) -> Client {
    if client.connected {
        disconnect(client)
    } else {
        client
    }
}
//~ note: `proved_state_by_value`: proved 1 function(s), and checked 1 caller(s)
