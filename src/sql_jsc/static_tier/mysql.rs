//! The half of `JSMySQLConnection.rs` and `JSMySQLQuery.rs` that runs no JS. The other half is `sql-mysql.js`.

use std::borrow::Cow;
use std::collections::VecDeque;

use bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING;
use bun_core::ffi::FfiSlice;
use bun_core::fmt::parse_decimal;
use bun_ptr::RefPtr;
use bun_sql::mysql::auth_method::Transport;
use bun_sql::mysql::mysql_request;
use bun_sql::mysql::mysql_types::FieldType;
use bun_sql::mysql::protocol::any_mysql_error::Error;
use bun_sql::mysql::protocol::error_packet::ErrorPacket;
use bun_sql::mysql::protocol::packet_reader::PacketReader;
use bun_sql::mysql::protocol::packet_writer::PacketWriter;
use bun_sql::mysql::protocol::prepared_statement::{Execute, ExecuteParam, set_statement_id};
use bun_sql::mysql::session::{self, Command, Failure, Login, Packet, ReplyEvent, State};

use super::{List, NONE, Protocol, RowSink, Session, Wire, add_name};
use crate::mysql::js_my_sql_connection::MAX_PIPELINE_SIZE;
use crate::mysql::my_sql_statement::{MySQLStatement, StatementCache};
use crate::mysql::my_sql_value::{DateTime, Value};
use crate::mysql::protocol::any_mysql_error_jsc::code_of;
use crate::mysql::protocol::{error_packet_jsc, result_set};
use crate::shared::connection_ctor_args::SSL_MODES;

pub(super) struct MySQL {
    session: session::Session,
    statements: StatementCache,
    /// What the server has to answer, in order.
    written: VecDeque<Written>,
    /// The statement of the latest event.
    latest: Option<RefPtr<MySQLStatement>>,
    /// That event was a result of a simple query. The next one describes all of its columns afresh.
    drops_columns: bool,
    /// Those of the request that is written next.
    parameters: Vec<Parameter<'static>>,
    /// The COM_STMT_EXECUTE that waits for the id of its statement.
    waiting: Option<(RefPtr<MySQLStatement>, Vec<u8>)>,
    /// The first row that a read has found.
    row: Vec<u8>,
    bad_row: Option<Error>,
    /// What has ended the rows, and ends the connection.
    bad_packet: Option<Error>,
}

struct Written {
    command: Command,
    statement: RefPtr<MySQLStatement>,
    protocol: result_set::Protocol,
}

enum Parameter<'a> {
    Plain(Value<'static>),
    Bytes(FieldType, Cow<'a, [u8]>),
}

impl ExecuteParam for Parameter<'_> {
    fn field_type(&self) -> FieldType {
        match self {
            Parameter::Plain(value) => value.field_type(),
            Parameter::Bytes(field_type, _) => *field_type,
        }
    }

    fn is_unsigned(&self) -> bool {
        matches!(self, Parameter::Plain(value) if value.is_unsigned())
    }

    fn write(&self, writer: &mut PacketWriter<'_>) {
        match self {
            Parameter::Plain(value) => value.write(writer),
            Parameter::Bytes(_, bytes) => writer.write_length_encoded_string(bytes),
        }
    }
}

/// The last item of what a read gives.
enum Event {
    Failed,
    Output,
    StartTls,
    Connected,
    Rows,
    Undecodable,
    Columns,
    Renamed,
    Result,
    Prepared,
    Refused,
}

/// Where JS has what it knows of a statement.
fn key_of(statement: &RefPtr<MySQLStatement>) -> f64 {
    statement.as_ptr().addr() as f64
}

/// An error without a code stands for a lack of memory.
fn failed(out: &List, message: &str, err: Error) -> Event {
    out.text(message.as_bytes())
        .text(code_of(err).unwrap_or_default())
        .group(2);
    Event::Failed
}

fn add_error(out: &List, err: &ErrorPacket<'_>) {
    let (message, code) = error_packet_jsc::message_and_code(err);
    out.text(message)
        .text(code)
        .text(b"errno")
        .number(err.error_code);
    match &err.sql_state {
        Some(state) => out.text(b"sqlState").text(state).group(6),
        None => out.group(4),
    };
}

impl MySQL {
    fn read(&mut self, input: &mut &[u8], output: &mut Vec<u8>, out: &List) -> Option<Event> {
        if let Some(err) = self.bad_packet {
            return Some(failed(out, &err.to_string(), err));
        }
        if let Some(err) = self.bad_row.take() {
            failed(out, &err.to_string(), err);
            return Some(Event::Undecodable);
        }
        loop {
            let packet = match self.session.next_packet(input) {
                Ok(packet) => packet?,
                Err(err) => return Some(failed(out, &err.to_string(), err)),
            };
            return Some(match self.on_packet(&packet, output, out) {
                Ok(None) => continue,
                Ok(Some(event)) => event,
                Err(Failure::Protocol(err)) => failed(out, &err.to_string(), err),
                Err(Failure::Server(err)) => {
                    add_error(out, &err);
                    Event::Failed
                }
                Err(Failure::UnsupportedPlugin(name)) => {
                    let err = Error::UnsupportedAuthPlugin;
                    failed(out, &format!("{err}: {}", bstr::BStr::new(name)), err)
                }
            });
        }
    }

    fn on_packet<'p>(
        &mut self,
        packet: &'p Packet<'_>,
        output: &mut Vec<u8>,
        out: &List,
    ) -> Result<Option<Event>, Failure<'p>> {
        let Some(head) = self.written.front() else {
            return Ok(match self.session.on_packet(packet, output)? {
                session::Event::None => None,
                session::Event::Connected => Some(Event::Connected),
                session::Event::Flush => Some(match self.session.state() {
                    State::TlsHandshake(_) => Event::StartTls,
                    _ => Event::Output,
                }),
            });
        };
        let (command, protocol) = (head.command, head.protocol);
        let statement = &*self.latest.insert(head.statement.clone());
        let event = statement
            .wire
            .with_mut(|wire| self.session.on_reply(packet, command, wire))?;
        Ok(Some(match event {
            ReplyEvent::None => return Ok(None),
            ReplyEvent::Row(reader) => {
                self.row = reader.peek().to_vec();
                Event::Rows
            }
            ReplyEvent::ColumnsReplaced | ReplyEvent::ColumnRedescribed => Event::Columns,
            ReplyEvent::ColumnRenamed(index) => {
                add_name(
                    out.number(index as f64),
                    &statement.wire.get().columns[index].name_or_index,
                );
                Event::Renamed
            }
            ReplyEvent::Result(result) => {
                if result.is_last_result {
                    self.written.pop_front();
                }
                self.drops_columns = result.has_columns && protocol == result_set::Protocol::Text;
                out.number(result.result_count as f64)
                    .number(result.is_last_result);
                match result.last_insert_id {
                    id if id <= bun_jsc::MAX_SAFE_INTEGER as u64 => out.number(id as f64),
                    id => out.text(id.to_string().as_bytes()),
                };
                out.number(result.affected_rows as f64)
                    .number(result.has_columns);
                Event::Result
            }
            ReplyEvent::Prepared => {
                self.written.pop_front();
                if !statement.parameter_count_matches() {
                    self.statements.remove(statement);
                    mysql_request::close_statement(statement.wire.get().id, output);
                }
                out.number(statement.parameter_count_matches());
                Event::Prepared
            }
            ReplyEvent::Refused(err) => {
                self.written.pop_front();
                if command == Command::Prepare {
                    self.statements.remove(statement);
                    self.waiting = None;
                }
                add_error(out, &err);
                out.number(err.ends_session());
                Event::Refused
            }
        }))
    }

    pub(super) fn read_rows(&mut self, wire: &mut Wire, sink: &RowSink) {
        let Some(head) = self.written.front() else {
            return;
        };
        let mut add = |reader: PacketReader<'_>| {
            let row = result_set::Row {
                columns: &head.statement.wire.get().columns,
                protocol: head.protocol,
                raw: sink.is_raw,
                bigint: sink.has_bigints,
            };
            let cells = row
                .decode(reader)
                .inspect_err(|&err| self.bad_row = Some(err));
            cells.is_ok_and(|cells| sink.add(&cells))
        };
        let mut wants_more = add(PacketReader::new(
            &core::mem::take(&mut self.row),
            &0.into(),
        ));
        let mut input = wire.input.remaining();
        // Behind a row, only the end of the result and an error begin with a greater byte.
        while wants_more && matches!(*input, [a, b, c, _, ..0xfe, ..] if a | b | c != 0) {
            let next = self.session.next_packet(&mut input);
            let Ok(Some(packet)) = next.inspect_err(|&err| self.bad_packet = Some(err)) else {
                break;
            };
            let on_reply = |wire: &mut _| self.session.on_reply(&packet, head.command, wire);
            let Ok(ReplyEvent::Row(reader)) = head.statement.wire.with_mut(on_reply) else {
                self.bad_packet = Some(Error::UnexpectedPacket);
                break;
            };
            wants_more = add(reader);
        }
        wire.consume(wire.input.len() - input.len());
    }

    fn wrote(&mut self, command: Command, statement: RefPtr<MySQLStatement>) {
        let protocol = result_set::Protocol::Binary;
        self.written.push_back(Written {
            command,
            statement,
            protocol,
        });
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlOpen(
    texts: &[FfiSlice<'_>; 3],
    ssl_mode: u32,
    allow_public_key_retrieval: bool,
    found_rows: bool,
    has_path: bool,
) -> Box<Session> {
    let [user, password, database] = texts.each_ref().map(|it| it.as_slice().into());
    let ssl_mode = SSL_MODES[ssl_mode as usize];
    let login = Login {
        user,
        password,
        database,
        ssl_mode,
        allow_public_key_retrieval,
        found_rows,
    };
    let transport = if has_path {
        Transport::UnixSocket
    } else {
        Transport::Tcp
    };
    let mut session = session::Session::new(login, transport);
    session.on_open();
    Session::new(Protocol::MySQL(Box::new(MySQL {
        session,
        statements: StatementCache::default(),
        written: VecDeque::new(),
        latest: None,
        drops_columns: false,
        parameters: Vec::new(),
        waiting: None,
        row: Vec::new(),
        bad_row: None,
        bad_packet: None,
    })))
}

/// Takes more input, and gives the next event.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlRead(
    session: &mut Session,
    out: List,
    more: FfiSlice<'_>,
) -> i32 {
    let (this, wire) = session.mysql();
    if let Some(statement) = this.latest.take() {
        statement.take_columns(core::mem::take(&mut this.drops_columns));
    }
    this.row = Vec::new();
    wire.input.byte_list.extend_from_slice(more.as_slice());
    let mut input = wire.input.remaining();
    if let Some(event) = this.read(&mut input, &mut wire.output, &out) {
        out.number(event as u8);
    }
    wire.consume(wire.input.len() - input.len());
    NONE
}

/// Once TLS is set up. Gives an error if it cannot.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlLogIn(session: &mut Session, out: List) -> i32 {
    let (this, wire) = session.mysql();
    if let Err(err) = this.session.on_identity_accepted(&mut wire.output) {
        failed(&out, "Failed to send handshake response", err);
    }
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlStatus(session: &mut Session, _: List) -> i32 {
    let session = &session.mysql().0.session;
    i32::from(matches!(session.state(), State::SessionSetup)) * 2
        + i32::from(session.is_in_transaction())
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlHasRoom(session: &mut Session, _: List) -> i32 {
    let (this, wire) = session.mysql();
    let pipelines = BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING.get() != Some(true);
    i32::from(wire.output.len() < MAX_PIPELINE_SIZE && (pipelines || this.written.is_empty()))
}

/// Gives one of the errors that JS finds itself.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlMessage(out: List, which: u32) -> i32 {
    let err = [
        Error::ConnectionClosed,
        Error::QueryCancelled,
        Error::WrongNumberOfParametersProvided,
    ][which as usize];
    failed(&out, &err.to_string(), err);
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlQuery(
    session: &mut Session,
    _: List,
    query: FfiSlice<'_>,
) -> i32 {
    let (this, wire) = session.mysql();
    mysql_request::execute_query(query.as_slice(), &mut wire.output);
    this.written.push_back(Written {
        command: Command::Execute,
        statement: RefPtr::new(MySQLStatement::unprepared()),
        protocol: result_set::Protocol::Text,
    });
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlQuit(session: &mut Session, _: List) -> i32 {
    mysql_request::quit(&mut session.wire.output);
    0
}

/// Adds a parameter for the next execution. `kind` is as in `sql-mysql.js`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlBind(
    session: &mut Session,
    _: List,
    kind: u32,
    number: f64,
    data: FfiSlice<'_>,
) -> i32 {
    let data = data.as_slice();
    session.mysql().0.parameters.push(match kind {
        0 => Parameter::Plain(Value::Null),
        1 => Parameter::Bytes(FieldType::MYSQL_TYPE_STRING, data.to_vec().into()),
        2 => Parameter::Bytes(FieldType::MYSQL_TYPE_BLOB, data.to_vec().into()),
        3 => Parameter::Plain(Value::Bool(number != 0.0)),
        4 => Parameter::Plain(Value::from_number(number)),
        5 => Parameter::Plain(match parse_decimal(data) {
            Some(signed) => Value::Long(signed),
            None => Value::Ulong(parse_decimal(data).unwrap_or_default()),
        }),
        _ => Parameter::Plain(Value::Date(DateTime::from_text(data).unwrap_or_default())),
    });
    0
}

/// Gives the key of the statement, whether it is being prepared first, and the key of one that has made room for it.
/// The longest parameter only comes now, which saves a copy.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlExecute(
    session: &mut Session,
    out: List,
    query: FfiSlice<'_>,
    at: i32,
    longest: FfiSlice<'_>,
) -> i32 {
    let ((this, Wire { output, .. }), query) = (session.mysql(), query.as_slice());
    let mut params = core::mem::take(&mut this.parameters);
    if let Some(Parameter::Bytes(_, bytes)) = params.get_mut(at as usize) {
        *bytes = longest.as_slice().into();
    }
    let params = &params[..];
    if let Some(statement) = this.statements.get(query, params) {
        Execute {
            statement_id: statement.wire.get().id,
            params,
        }
        .write(output);
        out.number(key_of(&statement)).number(false).number(NONE);
        this.wrote(Command::Execute, statement);
        return 0;
    }
    let mut execute = Vec::new();
    if params.len() <= usize::from(u16::MAX) {
        Execute {
            statement_id: 0,
            params,
        }
        .write(&mut execute);
    }
    let statement = this.statements.insert(query, params);
    this.waiting = Some((statement.clone(), execute));
    let evicted = this.statements.evict(StatementCache::MAX_STATEMENTS);
    out.number(key_of(&statement)).number(true);
    out.number(evicted.as_ref().map_or(NONE as f64, key_of));
    if let Some(evicted) = evicted {
        mysql_request::close_statement(evicted.wire.get().id, output);
    }
    mysql_request::prepare_request(query, output);
    this.wrote(Command::Prepare, statement);
    0
}

/// Once the statement is prepared. Returns whether it takes the parameters.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlResume(session: &mut Session, _: List) -> i32 {
    let (this, wire) = session.mysql();
    let Some((statement, mut execute)) = this.waiting.take() else {
        return 0;
    };
    if !statement.parameter_count_matches()
        || set_statement_id(&mut execute, statement.wire.get().id).is_none()
    {
        return 0;
    }
    if wire.output.is_empty() {
        wire.output = execute;
    } else {
        wire.output.extend_from_slice(&execute);
    }
    this.wrote(Command::Execute, statement);
    1
}

/// Gives the types of the parameters and the columns of the latest statement.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlDescribe(session: &mut Session, out: List) -> i32 {
    let Some(statement) = &session.mysql().0.latest else {
        return 0;
    };
    let wire = statement.wire.get();
    for &parameter in &wire.params {
        out.number(parameter as u32);
    }
    out.group(wire.params.len());
    for column in &wire.columns {
        add_name(&out, &column.name_or_index)
            .number(column.column_type as u32)
            .text(&column.table);
        out.number(column.column_length).number(column.flags.bits());
    }
    out.group(wire.columns.len() * 5);
    0
}

/// Names a column of the latest statement as the program wants, or has it asked again the next time.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__mysqlRename(
    session: &mut Session,
    _: List,
    index: u32,
    has_name: bool,
    name: FfiSlice<'_>,
) -> i32 {
    if let Some(statement) = &session.mysql().0.latest {
        statement.with_column(index as usize, |column| match has_name {
            true => column.name_or_index = super::ColumnIdentifier::init(name.as_slice().into()),
            false => column.forget_name(),
        });
    }
    0
}
