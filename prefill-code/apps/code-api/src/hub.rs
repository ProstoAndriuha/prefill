use std::{collections::{HashMap, VecDeque}, convert::Infallible, sync::Arc, time::Duration};

use axum::{
    extract::{
        ws::{Message, WebSocket},
        Path, Query, State, WebSocketUpgrade,
    },
    http::{header, HeaderMap, StatusCode},
    response::{sse::{Event, KeepAlive, Sse}, IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc, oneshot, RwLock};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BroadcastEvent {
    pub seq: i64,
    pub kind: String,
    pub payload: Value,
}

#[derive(Debug)]
pub struct RpcReply {
    pub ok: bool,
    pub data: Option<Value>,
    pub error: Option<String>,
}

struct ThreadEntry {
    events_tx: broadcast::Sender<BroadcastEvent>,
    runner_tx: Option<mpsc::Sender<Value>>,
    pending_rpc: HashMap<String, oneshot::Sender<RpcReply>>,
}

impl ThreadEntry {
    fn new() -> Self {
        let (events_tx, _) = broadcast::channel(512);
        Self {
            events_tx,
            runner_tx: None,
            pending_rpc: HashMap::new(),
        }
    }
}

/// In-process coordinator routing live WebSocket frames between browsers and `ruy` runners.
#[derive(Clone, Default)]
pub struct ThreadHub {
    inner: Arc<RwLock<HashMap<Uuid, ThreadEntry>>>,
}

impl ThreadHub {
    pub async fn subscribe(&self, thread_id: Uuid) -> broadcast::Receiver<BroadcastEvent> {
        let mut map = self.inner.write().await;
        map.entry(thread_id)
            .or_insert_with(ThreadEntry::new)
            .events_tx
            .subscribe()
    }

    pub async fn attach_runner(&self, thread_id: Uuid, tx: mpsc::Sender<Value>) {
        let mut map = self.inner.write().await;
        map.entry(thread_id)
            .or_insert_with(ThreadEntry::new)
            .runner_tx = Some(tx);
    }

    pub async fn runner_ready(&self, thread_id: Uuid) -> bool {
        let map = self.inner.read().await;
        map.get(&thread_id)
            .and_then(|entry| entry.runner_tx.as_ref())
            .is_some_and(|tx| !tx.is_closed())
    }

    async fn runner_sender(&self, thread_id: Uuid) -> Option<mpsc::Sender<Value>> {
        let map = self.inner.read().await;
        map.get(&thread_id).and_then(|entry| entry.runner_tx.clone())
    }

    pub async fn detach_runner(&self, thread_id: Uuid) {
        let mut map = self.inner.write().await;
        if let Some(entry) = map.get_mut(&thread_id) {
            entry.runner_tx = None;
            for (_, waiter) in entry.pending_rpc.drain() {
                let _ = waiter.send(RpcReply {
                    ok: false,
                    data: None,
                    error: Some("runner disconnected".into()),
                });
            }
        }
    }

    pub async fn publish(&self, thread_id: Uuid, ev: BroadcastEvent) {
        let map = self.inner.read().await;
        if let Some(entry) = map.get(&thread_id) {
            let _ = entry.events_tx.send(ev);
        }
    }

    pub async fn send_to_runner(&self, thread_id: Uuid, frame: Value) -> Result<(), ApiError> {
        let tx = {
            let map = self.inner.read().await;
            map.get(&thread_id).and_then(|e| e.runner_tx.clone())
        };
        let Some(tx) = tx else {
            return Err(ApiError(StatusCode::CONFLICT, "runner_offline"));
        };
        tx.send(frame)
            .await
            .map_err(|_| ApiError(StatusCode::CONFLICT, "runner_offline"))
    }

    pub async fn call_rpc(
        &self,
        thread_id: Uuid,
        method: &str,
        params: Value,
    ) -> Result<Value, ApiError> {
        let req_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        let runner_tx = {
            let mut map = self.inner.write().await;
            let entry = map.entry(thread_id).or_insert_with(ThreadEntry::new);
            let Some(rtx) = entry.runner_tx.clone() else {
                return Err(ApiError(StatusCode::CONFLICT, "runner_offline"));
            };
            entry.pending_rpc.insert(req_id.clone(), tx);
            rtx
        };

        let frame = json!({
            "type": "rpc_request",
            "req_id": req_id,
            "method": method,
            "params": params,
        });
        if runner_tx.send(frame).await.is_err() {
            return Err(ApiError(StatusCode::CONFLICT, "runner_offline"));
        }

        let reply = tokio::time::timeout(Duration::from_secs(30), rx)
            .await
            .map_err(|_| ApiError(StatusCode::GATEWAY_TIMEOUT, "rpc_timeout"))?
            .map_err(|_| ApiError(StatusCode::BAD_GATEWAY, "rpc_cancelled"))?;

        if reply.ok {
            Ok(reply.data.unwrap_or(Value::Null))
        } else {
            tracing::warn!(method, err = ?reply.error, "runner rpc returned error");
            Err(ApiError(StatusCode::BAD_GATEWAY, "runner_rpc_failed"))
        }
    }

    pub async fn resolve_rpc(&self, thread_id: Uuid, req_id: &str, reply: RpcReply) {
        let mut map = self.inner.write().await;
        if let Some(entry) = map.get_mut(&thread_id) {
            if let Some(waiter) = entry.pending_rpc.remove(req_id) {
                let _ = waiter.send(reply);
            }
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct ReplayQuery {
    pub after_seq: Option<i64>,
    #[serde(default)]
    pub batch_replay: bool,
}

#[derive(sqlx::FromRow)]
struct PersistedEvent {
    seq: i64,
    kind: String,
    payload: Value,
}

/// Browser client WebSocket (`GET /code/api/ws/threads/{id}?after_seq=0`).
pub async fn ws_thread(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Query(q): Query<ReplayQuery>,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, ApiError> {
    let user = session_user(&state, &headers).await?;
    let owned: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)",
    )
    .bind(thread_id)
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;
    if !owned {
        return Err(ApiError::NOT_FOUND);
    }

    let after_seq = q.after_seq.unwrap_or(0);
    Ok(ws.on_upgrade(move |socket| handle_browser_ws(state, user.id, thread_id, after_seq, q.batch_replay, socket)))
}

// Keep raw provider reasoning out of durable history and browser streams.
// Unknown event kinds are excluded so future reasoning event formats cannot
// silently become visible or persisted.
fn browser_safe_event_kind(kind: &str) -> bool {
    BROWSER_SAFE_KINDS.contains(&kind)
}

const BROWSER_SAFE_KINDS: &[&str] = &[
    "user_prompt", "state_changed", "text_delta", "tool_start",
    "tool_output_delta", "approval_required", "tool_finished", "turn_finished",
    "compacted", "rewound", "steer_applied", "error", "done",
];

fn browser_event(
    state: &AppState,
    user_id: Uuid,
    thread_id: Uuid,
    row: PersistedEvent,
) -> Result<Option<BroadcastEvent>, ApiError> {
    if !browser_safe_event_kind(&row.kind) {
        return Ok(None);
    }
    let payload = if row.kind == "user_prompt" {
        open_prompt(&state.vault, user_id, thread_id, &row.payload)?
    } else {
        row.payload
    };
    Ok(Some(BroadcastEvent { seq: row.seq, kind: row.kind, payload }))
}

async fn require_thread_owner(state: &AppState, headers: &HeaderMap, thread_id: Uuid) -> Result<Uuid, ApiError> {
    let user = session_user(state, headers).await?;
    let owned: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)",
    )
    .bind(thread_id).bind(user.id)
    .fetch_one(&state.db).await.map_err(db_error)?;
    if !owned { return Err(ApiError::NOT_FOUND); }
    Ok(user.id)
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    before_seq: Option<i64>,
    limit: Option<u32>,
}

#[derive(Serialize)]
struct HistoryPage {
    events: Vec<BroadcastEvent>,
    has_more: bool,
    next_before_seq: Option<i64>,
    last_seq: i64,
}

/// Return a chronological page ending before the exclusive cursor.
pub async fn thread_events(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Query(query): Query<HistoryQuery>,
) -> Result<Response, ApiError> {
    let started = std::time::Instant::now();
    let user = session_user(&state, &headers).await?;
    let auth_done = std::time::Instant::now();
    let user_id = user.id;
    let limit = query.limit.unwrap_or(100).clamp(1, 500) as usize;
    // Verify ownership and capture the high-water mark in one statement.
    let last_seq: i64 = sqlx::query_scalar(
        "SELECT COALESCE((SELECT MAX(seq) FROM thread_events WHERE thread_id = threads.id), 0)
         FROM threads WHERE id = $1 AND user_id = $2",
    ).bind(thread_id).bind(user_id).fetch_optional(&state.db).await.map_err(db_error)?
        .ok_or(ApiError::NOT_FOUND)?;
    // A single upper bound lets PostgreSQL use the (thread_id, seq) index
    // for both initial and older pages.
    let upper_seq = query.before_seq.map_or(last_seq, |before| last_seq.min(before.saturating_sub(1)));
    let mut rows = sqlx::query_as::<_, PersistedEvent>(
        "SELECT seq, kind, payload FROM thread_events
         WHERE thread_id = $1 AND seq <= $2 AND kind = ANY($3)
         ORDER BY seq DESC LIMIT $4",
    )
    .bind(thread_id).bind(upper_seq)
    .bind(BROWSER_SAFE_KINDS).bind((limit + 1) as i64)
    .fetch_all(&state.db).await.map_err(db_error)?;
    let db_done = std::time::Instant::now();
    let has_more = rows.len() > limit;
    rows.truncate(limit);
    rows.reverse();
    let next_before_seq = if has_more { rows.first().map(|row| row.seq) } else { None };
    let mut events = Vec::with_capacity(rows.len());
    for row in rows {
        if let Some(event) = browser_event(&state, user_id, thread_id, row).map_err(|_| ApiError::SERVER)? {
            events.push(event);
        }
    }
    let body = serde_json::to_vec(&HistoryPage {
        events, has_more, next_before_seq, last_seq,
    }).map_err(|_| ApiError::SERVER)?;
    let finished = std::time::Instant::now();
    let millis = |duration: Duration| duration.as_secs_f64() * 1000.0;
    let timing = format!("auth;dur={:.2}, db;dur={:.2}, process;dur={:.2}, app;dur={:.2}",
        millis(auth_done - started), millis(db_done - auth_done),
        millis(finished - db_done), millis(finished - started));
    Ok(([
        (header::CACHE_CONTROL, "no-store"),
        (header::CONTENT_TYPE, "application/json"),
        (header::HeaderName::from_static("server-timing"), timing.as_str()),
    ], body).into_response())
}

#[derive(Debug, Deserialize)]
pub struct StreamQuery {
    after_seq: Option<i64>,
}

struct EventStream {
    state: AppState,
    user_id: Uuid,
    thread_id: Uuid,
    cursor: i64,
    live: broadcast::Receiver<BroadcastEvent>,
    pending: VecDeque<BroadcastEvent>,
    replay_needed: bool,
}

fn stream_cursor(query: Option<i64>, last_event_id: Option<&str>) -> i64 {
    last_event_id.and_then(|s| s.parse::<i64>().ok()).or(query).unwrap_or(0).max(0)
}

fn sse_event(event: BroadcastEvent) -> Option<Event> {
    let data = serde_json::to_string(&event).ok()?;
    let frame = Event::default().data(data);
    Some(if event.seq > 0 { frame.id(event.seq.to_string()) } else { frame })
}

/// Subscribe before replay so commits during catch-up cannot be missed.
pub async fn thread_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Query(query): Query<StreamQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let user_id = require_thread_owner(&state, &headers, thread_id).await?;
    let cursor = stream_cursor(query.after_seq, headers.get("last-event-id").and_then(|v| v.to_str().ok()));
    let live = state.hub.subscribe(thread_id).await;
    let initial = EventStream {
        state, user_id, thread_id, cursor, live,
        pending: VecDeque::new(), replay_needed: true,
    };
    let stream = futures_util::stream::unfold(initial, |mut stream| async move {
        loop {
            if let Some(event) = stream.pending.pop_front() {
                if let Some(frame) = sse_event(event) {
                    return Some((Ok::<_, Infallible>(frame), stream));
                }
                return None;
            }
            if stream.replay_needed {
                let rows = sqlx::query_as::<_, PersistedEvent>(
                    "SELECT seq, kind, payload FROM thread_events
                     WHERE thread_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT 500",
                ).bind(stream.thread_id).bind(stream.cursor).fetch_all(&stream.state.db).await.ok()?;
                stream.replay_needed = rows.len() == REPLAY_PAGE_ROWS;
                for row in rows {
                    stream.cursor = row.seq;
                    if let Some(event) = browser_event(&stream.state, stream.user_id, stream.thread_id, row).ok()? {
                        stream.pending.push_back(event);
                    }
                }
                continue;
            }
            match stream.live.recv().await {
                Ok(event) if event.seq > stream.cursor => stream.replay_needed = true,
                Ok(event) if event.seq == 0 && browser_safe_event_kind(&event.kind) => {
                    stream.pending.push_back(event);
                }
                Ok(_) => {}
                Err(broadcast::error::RecvError::Lagged(_)) => stream.replay_needed = true,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    let connected = futures_util::stream::once(async {
        Ok::<_, Infallible>(Event::default().comment("connected"))
    });
    Ok(([(header::CACHE_CONTROL, "no-store, no-transform"), (header::HeaderName::from_static("x-accel-buffering"), "no")],
        Sse::new(connected.chain(stream)).keep_alive(KeepAlive::default())))
}

const REPLAY_PAGE_ROWS: usize = 500;
const REPLAY_FRAME_BYTES: usize = 256 * 1024;

/// Accumulate serialized events without repeatedly serializing the whole array.
#[derive(Default)]
struct ReplayBatch {
    text: String,
    count: usize,
}

impl ReplayBatch {
    fn would_overflow(&self, event: &str) -> bool {
        self.count > 0 && (self.count >= REPLAY_PAGE_ROWS
            || self.text.len() + 1 + event.len() + 1 > REPLAY_FRAME_BYTES)
    }

    fn push(&mut self, event: &str) {
        if self.count == 0 {
            self.text.push('[');
        } else {
            self.text.push(',');
        }
        self.text.push_str(event);
        self.count += 1;
    }

    fn take(&mut self) -> Option<String> {
        if self.count == 0 { return None; }
        self.text.push(']');
        self.count = 0;
        Some(std::mem::take(&mut self.text))
    }
}

async fn flush_batch(
    batch: &mut ReplayBatch,
    sink: &mut futures_util::stream::SplitSink<WebSocket, Message>,
) -> Result<(), ()> {
    if let Some(text) = batch.take() {
        sink.feed(Message::Text(text.into())).await.map_err(|_| ())?;
    }
    Ok(())
}

async fn replay_events(
    state: &AppState,
    user_id: Uuid,
    thread_id: Uuid,
    last_sent: &mut i64,
    batch_replay: bool,
    sink: &mut futures_util::stream::SplitSink<WebSocket, Message>,
) -> Result<(), ()> {
    loop {
        let rows = match sqlx::query_as::<_, PersistedEvent>(
            "SELECT seq, kind, payload FROM thread_events
             WHERE thread_id = $1 AND seq > $2
             ORDER BY seq ASC LIMIT 500",
        )
        .bind(thread_id)
        .bind(*last_sent)
        .fetch_all(&state.db)
        .await {
            Ok(rows) => rows,
            Err(_) => return Err(()),
        };
        let count = rows.len();
        let mut batch = ReplayBatch::default();
        for row in rows {
            *last_sent = row.seq;
            if !browser_safe_event_kind(&row.kind) {
                continue;
            }
            let payload = if row.kind == "user_prompt" {
                match open_prompt(&state.vault, user_id, thread_id, &row.payload) {
                    Ok(payload) => payload,
                    Err(_) => return Err(()),
                }
            } else {
                row.payload
            };
            let msg = json!({ "seq": row.seq, "kind": row.kind, "payload": payload });
            let text = msg.to_string();
            if batch_replay {
                if batch.would_overflow(&text) {
                    flush_batch(&mut batch, sink).await?;
                }
                batch.push(&text);
            } else {
                sink.feed(Message::Text(text.into())).await.map_err(|_| ())?;
            }
        }
        flush_batch(&mut batch, sink).await?;
        // Flush each replay page together. Live messages still use send.
        if sink.flush().await.is_err() {
            return Err(());
        }
        if count < REPLAY_PAGE_ROWS { break; }
    }

    Ok(())
}

async fn handle_browser_ws(
    state: AppState,
    user_id: Uuid,
    thread_id: Uuid,
    after_seq: i64,
    batch_replay: bool,
    socket: WebSocket,
) {
    let mut live_rx = state.hub.subscribe(thread_id).await;
    let (mut sink, mut stream) = socket.split();

    let mut last_sent = after_seq.max(0);
    if replay_events(&state, user_id, thread_id, &mut last_sent, batch_replay, &mut sink).await.is_err() {
        return;
    }

    loop {
        tokio::select! {
            ev = live_rx.recv() => {
                match ev {
                    Ok(item) => {
                        if item.seq > 0 {
                            // Read committed events in sequence order even if concurrent
                            // publishers happen to broadcast them out of order.
                            if item.seq > last_sent && replay_events(&state, user_id, thread_id, &mut last_sent, false, &mut sink).await.is_err() {
                                break;
                            }
                        } else {
                            let text = serde_json::to_string(&item).unwrap_or_default();
                            if sink.send(Message::Text(text.into())).await.is_err() { break; }
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        if replay_events(&state, user_id, thread_id, &mut last_sent, batch_replay, &mut sink).await.is_err() { break; }
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            incoming = stream.next() => {
                match incoming {
                    Some(Ok(Message::Text(raw))) => {
                        if let Ok(cmd) = serde_json::from_str::<Value>(&raw) {
                            match crate::commands::dispatch(&state, user_id, thread_id, &cmd).await {
                                Ok(Some(event)) => {
                                    if let Ok(text) = serde_json::to_string(&event) {
                                        let _ = sink.send(Message::Text(text.into())).await;
                                    }
                                }
                                Ok(None) => {}
                                Err(error) => {
                                    let err_ev = json!({
                                        "seq": 0, "kind": "error",
                                        "payload": { "message": error.1, "request_id": cmd.get("request_id") }
                                    });
                                    let _ = sink.send(Message::Text(err_ev.to_string().into())).await;
                                }
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }
}

/// Outbound runner/sandbox WebSocket (`GET /code/api/ws/runner`).
pub async fn ws_runner(
    State(state): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, ApiError> {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or(ApiError::UNAUTHORIZED)?;

    let claims = state.tokens.verify(bearer, "runner")?;

    Ok(ws.on_upgrade(move |socket| handle_runner_ws(state, claims.tid, socket)))
}

async fn handle_runner_ws(state: AppState, thread_id: Uuid, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let (out_tx, mut out_rx) = mpsc::channel::<Value>(64);
    let mut attached_thread: Option<Uuid> = None;

    loop {
        tokio::select! {
            outbound = out_rx.recv() => {
                let Some(val) = outbound else { break; };
                if sink.send(Message::Text(val.to_string().into())).await.is_err() {
                    break;
                }
            }
            incoming = stream.next() => {
                let Some(Ok(msg)) = incoming else { break; };
                let Message::Text(raw) = msg else {
                    if matches!(msg, Message::Close(_)) { break; }
                    continue;
                };
                let Ok(frame) = serde_json::from_str::<Value>(&raw) else { continue; };
                let frame_type = frame.get("type").and_then(Value::as_str).unwrap_or("");
                match frame_type {
                    "hello" => {
                        let tid_str = frame.get("thread_id").and_then(Value::as_str).unwrap_or("");
                        let Ok(tid) = Uuid::parse_str(tid_str) else { continue; };
                        if thread_id == tid {
                            attached_thread = Some(tid);
                            state.hub.attach_runner(tid, out_tx.clone()).await;
                        }
                    }
                    "event" => {
                        let Some(tid) = attached_thread else { continue; };
                        let Some(ev) = frame.get("event").cloned() else { continue; };
                        let kind = ev.get("kind").and_then(Value::as_str).unwrap_or("event").to_string();
                        // This event is produced only by the authenticated browser path.
                        if kind == "user_prompt" || !browser_safe_event_kind(&kind) { continue; }
                        if kind == "state_changed" {
                            if let Some(st) = ev.get("state").and_then(Value::as_str) {
                                let _ = sqlx::query(
                                    "UPDATE threads SET agent_state = $1, last_active_at = now(), updated_at = now() WHERE id = $2"
                                )
                                .bind(st)
                                .bind(tid)
                                .execute(&state.db)
                                .await;
                            }
                        }
                        let is_ephemeral_delta = matches!(
                            kind.as_str(),
                            "text_delta" | "tool_output_delta"
                        );
                        let seq = if is_ephemeral_delta {
                            0
                        } else {
                            let Ok(seq) = persist_event(&state.db, tid, &kind, &ev).await else { continue; };
                            seq
                        };
                        state.hub.publish(tid, BroadcastEvent { seq, kind, payload: ev }).await;
                    }
                    "rpc_response" => {
                        let Some(tid) = attached_thread else { continue; };
                        if let Some(req_id) = frame.get("req_id").and_then(Value::as_str) {
                            state.hub.resolve_rpc(tid, req_id, RpcReply {
                                ok: frame.get("ok").and_then(Value::as_bool).unwrap_or(false),
                                data: frame.get("data").cloned(),
                                error: frame.get("error").and_then(Value::as_str).map(ToOwned::to_owned),
                            }).await;
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    if let Some(tid) = attached_thread {
        state.hub.detach_runner(tid).await;
    }
}

#[derive(Serialize, Deserialize)]
struct PromptData {
    thread_id: Uuid,
    request_id: Uuid,
    text: String,
}

#[derive(Serialize, Deserialize)]
struct SealedPrompt {
    request_id: Uuid,
    ciphertext: String,
    nonce: String,
}

fn seal_prompt(
    vault: &crate::vault::VaultKey,
    user_id: Uuid,
    prompt: &PromptData,
) -> Result<Value, ApiError> {
    let bytes = serde_json::to_vec(prompt).map_err(|_| ApiError::SERVER)?;
    let (ciphertext, nonce) = vault.encrypt(user_id, &bytes)?;
    serde_json::to_value(SealedPrompt {
        request_id: prompt.request_id,
        ciphertext: STANDARD.encode(ciphertext),
        nonce: STANDARD.encode(nonce),
    })
    .map_err(|_| ApiError::SERVER)
}

pub(crate) fn open_prompt(
    vault: &crate::vault::VaultKey,
    user_id: Uuid,
    thread_id: Uuid,
    payload: &Value,
) -> Result<Value, ApiError> {
    let sealed: SealedPrompt = serde_json::from_value(payload.clone()).map_err(|_| ApiError::SERVER)?;
    let ciphertext = STANDARD.decode(sealed.ciphertext).map_err(|_| ApiError::SERVER)?;
    let nonce = STANDARD.decode(sealed.nonce).map_err(|_| ApiError::SERVER)?;
    let bytes = vault.decrypt(user_id, &ciphertext, &nonce)?;
    let prompt: PromptData = serde_json::from_slice(&bytes).map_err(|_| ApiError::SERVER)?;
    if prompt.thread_id != thread_id || prompt.request_id != sealed.request_id {
        return Err(ApiError::SERVER);
    }
    Ok(json!({ "request_id": prompt.request_id, "text": prompt.text }))
}

// All event writers lock the parent row, so sequence allocation is serialized
// across prompt submissions and runner events, including across API processes.
async fn lock_thread(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, thread_id: Uuid) -> Result<(), ApiError> {
    sqlx::query("SELECT id FROM threads WHERE id = $1 FOR UPDATE")
        .bind(thread_id)
        .fetch_one(&mut **tx)
        .await
        .map_err(db_error)?;
    Ok(())
}

async fn insert_event(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    thread_id: Uuid,
    kind: &str,
    payload: &Value,
) -> Result<i64, ApiError> {
    sqlx::query_scalar(
        "INSERT INTO thread_events (thread_id, seq, kind, payload)
         VALUES ($1, COALESCE((SELECT MAX(seq) FROM thread_events WHERE thread_id = $1), 0) + 1, $2, $3)
         RETURNING seq",
    )
    .bind(thread_id)
    .bind(kind)
    .bind(payload)
    .fetch_one(&mut **tx)
    .await
    .map_err(db_error)
}

/// Persist and dispatch a prompt once. A repeated request returns its original
/// acknowledgement. Only authenticated thread owners reach this socket.
pub(crate) async fn accept_prompt(
    state: &AppState,
    user_id: Uuid,
    thread_id: Uuid,
    cmd: &Value,
) -> Result<Option<BroadcastEvent>, ApiError> {
    // Older browser tabs do not supply an id. They still receive a durable
    // prompt event, though only clients with ids can retry idempotently.
    let request_id = match cmd.get("request_id") {
        None => Uuid::new_v4(),
        Some(value) => value.as_str().and_then(|s| Uuid::parse_str(s).ok())
            .ok_or(ApiError::BAD_REQUEST)?,
    };
    let text = cmd.get("text").and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty() && s.len() <= 128 * 1024)
        .ok_or(ApiError::BAD_REQUEST)?;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    lock_thread(&mut tx, thread_id).await?;
    let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)")
        .bind(thread_id).bind(user_id).fetch_one(&mut *tx).await.map_err(db_error)?;
    if !owned { return Err(ApiError::NOT_FOUND); }
    let existing: Option<(i64, Value)> = sqlx::query_as(
        "SELECT seq, payload FROM thread_events
         WHERE thread_id = $1 AND kind = 'user_prompt' AND payload->>'request_id' = $2",
    )
    .bind(thread_id)
    .bind(request_id.to_string())
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    if let Some((seq, stored)) = existing {
        let payload = open_prompt(&state.vault, user_id, thread_id, &stored)?;
        if payload.get("text").and_then(Value::as_str) != Some(text) {
            return Err(ApiError::BAD_REQUEST);
        }
        return Ok(Some(BroadcastEvent { seq, kind: "user_prompt".into(), payload }));
    }
    if let Some(selection) = cmd.get("selection") {
        let model = selection.get("model").and_then(Value::as_str)
            .filter(|m| crate::threads::valid_model_id(m)).ok_or(ApiError::BAD_REQUEST)?;
        let effort = selection.get("effort").and_then(Value::as_str)
            .filter(|e| crate::threads::valid_reasoning_effort(e)).ok_or(ApiError::BAD_REQUEST)?;
        let provider = selection.get("provider").and_then(Value::as_str).ok_or(ApiError::BAD_REQUEST)?;
        if matches!(effort, "max" | "xhigh")
            && !crate::model_catalog::supports_effort(provider, model, effort).await?
        {
            return Err(ApiError::BAD_REQUEST);
        }
        let changed = sqlx::query(
            "UPDATE threads SET model=$3, reasoning_effort=$4
             WHERE id=$1 AND user_id=$2 AND provider=$5 AND runner_mode='agent37'
             AND agent_state IN ('idle','failed')",
        )
        .bind(thread_id).bind(user_id).bind(model).bind(effort).bind(provider)
        .execute(&mut *tx).await.map_err(db_error)?;
        if changed.rows_affected() == 0 {
            return Err(ApiError(StatusCode::CONFLICT, "thread_settings_unavailable"));
        }
    }
    let sender = state.hub.runner_sender(thread_id).await
        .ok_or(ApiError(StatusCode::CONFLICT, "runner_offline"))?;
    let permit = sender.try_reserve_owned()
        .map_err(|_| ApiError(StatusCode::CONFLICT, "runner_offline"))?;
    let data = PromptData { thread_id, request_id, text: text.to_owned() };
    let sealed = seal_prompt(&state.vault, user_id, &data)?;
    let seq = insert_event(&mut tx, thread_id, "user_prompt", &sealed).await?;
    sqlx::query("UPDATE threads SET last_active_at=now() WHERE id=$1")
        .bind(thread_id).execute(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    let event = BroadcastEvent {
        seq,
        kind: "user_prompt".into(),
        payload: json!({ "request_id": request_id, "text": text }),
    };
    state.hub.publish(thread_id, event).await;
    permit.send(json!({
        "type": "cmd", "thread_id": thread_id,
        "cmd": { "kind": "prompt", "text": text }
    }));
    Ok(None)
}

async fn persist_event(
    db: &sqlx::PgPool,
    thread_id: Uuid,
    kind: &str,
    payload: &Value,
) -> Result<i64, ApiError> {
    let mut tx = db.begin().await.map_err(db_error)?;
    lock_thread(&mut tx, thread_id).await?;
    let seq = insert_event(&mut tx, thread_id, kind, payload).await?;
    tx.commit().await.map_err(db_error)?;
    Ok(seq)
}

/// Check whether the thread's runner command channel is connected.
pub async fn thread_ready(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let owned: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)")
            .bind(thread_id)
            .bind(user.id)
            .fetch_one(&state.db)
            .await
            .map_err(db_error)?;
    if !owned {
        return Err(ApiError::NOT_FOUND);
    }
    Ok(Json(json!({ "ready": state.hub.runner_ready(thread_id).await })))
}

/// Live `git.diff` RPC endpoint (`GET /code/api/threads/{id}/diff`).
pub async fn thread_diff(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let base_branch: Option<String> =
        sqlx::query_scalar("SELECT base_branch FROM threads WHERE id = $1 AND user_id = $2")
            .bind(thread_id)
            .bind(user.id)
            .fetch_optional(&state.db)
            .await
            .map_err(db_error)?;
    let Some(base) = base_branch else {
        return Err(ApiError::NOT_FOUND);
    };
    let data = state
        .hub
        .call_rpc(thread_id, "git.diff", json!({ "base": base }))
        .await?;
    Ok(Json(data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stream_resume_prefers_last_event_id() {
        assert_eq!(stream_cursor(Some(12), Some("45")), 45);
        assert_eq!(stream_cursor(Some(12), Some("invalid")), 12);
        assert_eq!(stream_cursor(None, None), 0);
        assert_eq!(stream_cursor(Some(-1), None), 0);
    }

    #[tokio::test]
    async fn stream_frames_identify_only_persisted_events() {
        for seq in [0, 42] {
            let event = BroadcastEvent { seq, kind: "text_delta".into(), payload: json!({"text":"hello"}) };
            let frame = sse_event(event).unwrap();
            let stream = futures_util::stream::once(async { Ok::<_, Infallible>(frame) });
            let response = Sse::new(stream).into_response();
            let bytes = axum::body::to_bytes(response.into_body(), 4096).await.unwrap();
            let text = std::str::from_utf8(&bytes).unwrap();
            assert_eq!(text.contains("id:"), seq > 0);
            assert!(text.contains("\"kind\":\"text_delta\""));
        }
    }

    #[test]
    fn replay_batch_respects_row_and_byte_limits() {
        let mut batch = ReplayBatch::default();
        assert!(batch.take().is_none());
        for _ in 0..REPLAY_PAGE_ROWS {
            assert!(!batch.would_overflow("{}"));
            batch.push("{}");
        }
        assert!(batch.would_overflow("{}"));
        let events: Vec<Value> = serde_json::from_str(&batch.take().unwrap()).unwrap();
        assert_eq!(events.len(), REPLAY_PAGE_ROWS);

        let small = format!(r#"{{"text":"{}"}}"#, "x".repeat(REPLAY_FRAME_BYTES - 13));
        batch.push(&small);
        assert!(batch.would_overflow("{}"));
        assert!(batch.take().unwrap().len() <= REPLAY_FRAME_BYTES);

        let large = format!(r#"{{"text":"{}"}}"#, "é".repeat(REPLAY_FRAME_BYTES));
        assert!(!batch.would_overflow(&large));
        batch.push(&large);
        assert!(batch.would_overflow("{}"));
        let events: Vec<Value> = serde_json::from_str(&batch.take().unwrap()).unwrap();
        assert_eq!(events.len(), 1);
    }

    #[test]
    fn replay_batch_preserves_event_objects() {
        let mut batch = ReplayBatch::default();
        let events = [
            json!({"seq": 1, "kind": "user_prompt", "payload": {"text": "hello"}}),
            json!({"seq": 3, "kind": "done", "payload": {}}),
        ];
        for event in &events {
            batch.push(&event.to_string());
        }
        assert_eq!(serde_json::from_str::<Value>(&batch.take().unwrap()).unwrap(), json!(events));
    }

    #[test]
    fn excludes_reasoning_events_from_stream_and_replay() {
        for kind in ["thinking_delta", "thinking", "reasoning_delta", "reasoning", "unknown"] {
            assert!(!browser_safe_event_kind(kind));
        }
        for kind in ["user_prompt", "text_delta", "state_changed", "tool_finished", "done"] {
            assert!(browser_safe_event_kind(kind));
        }
    }

    #[test]
    fn prompt_envelope_is_bound_to_owner_thread_and_request() {
        let vault = crate::vault::VaultKey::ephemeral();
        let owner = Uuid::new_v4();
        let thread = Uuid::new_v4();
        let request = Uuid::new_v4();
        let data = PromptData { thread_id: thread, request_id: request, text: "private prompt".into() };
        let sealed = seal_prompt(&vault, owner, &data).unwrap();
        assert!(!sealed.to_string().contains("private prompt"));
        assert_eq!(open_prompt(&vault, owner, thread, &sealed).unwrap()["text"], "private prompt");
        assert!(open_prompt(&vault, Uuid::new_v4(), thread, &sealed).is_err());
        assert!(open_prompt(&vault, owner, Uuid::new_v4(), &sealed).is_err());
        let mut altered = sealed;
        altered["request_id"] = json!(Uuid::new_v4());
        assert!(open_prompt(&vault, owner, thread, &altered).is_err());
    }

    #[tokio::test]
    async fn runner_ready_requires_an_open_channel() {
        let hub = ThreadHub::default();
        let tid = Uuid::new_v4();
        let other = Uuid::new_v4();
        assert!(!hub.runner_ready(tid).await);
        let (tx, rx) = mpsc::channel(1);
        hub.attach_runner(tid, tx).await;
        assert!(hub.runner_ready(tid).await);
        assert!(!hub.runner_ready(other).await);
        drop(rx);
        assert!(!hub.runner_ready(tid).await);
        let (tx, _rx) = mpsc::channel(1);
        hub.attach_runner(tid, tx).await;
        assert!(hub.runner_ready(tid).await);
        hub.detach_runner(tid).await;
        assert!(!hub.runner_ready(tid).await);
    }

    #[tokio::test]
    async fn hub_broadcasts_and_resolves_rpc() {
        let hub = ThreadHub::default();
        let tid = Uuid::new_v4();
        let mut rx = hub.subscribe(tid).await;
        let (rtx, mut rrx) = mpsc::channel(8);
        hub.attach_runner(tid, rtx).await;

        hub.publish(
            tid,
            BroadcastEvent {
                seq: 1,
                kind: "text_delta".into(),
                payload: json!({"text": "hi"}),
            },
        )
        .await;
        let got = rx.recv().await.unwrap();
        assert_eq!(got.seq, 1);

        let hub_clone = hub.clone();
        let rpc_task = tokio::spawn(async move {
            hub_clone.call_rpc(tid, "git.status", json!({})).await
        });
        let req = rrx.recv().await.unwrap();
        let req_id = req["req_id"].as_str().unwrap().to_string();
        hub.resolve_rpc(
            tid,
            &req_id,
            RpcReply {
                ok: true,
                data: Some(json!({"branch": "main"})),
                error: None,
            },
        )
        .await;
        let res = rpc_task.await.unwrap().unwrap();
        assert_eq!(res["branch"], json!("main"));
    }
}
