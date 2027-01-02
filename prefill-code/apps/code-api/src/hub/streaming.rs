use super::*;

#[derive(Debug, Deserialize)]
pub struct StreamQuery {
    pub(super) after_seq: Option<i64>,
}

pub(super) struct EventStream {
    pub(super) state: AppState,
    pub(super) user_id: Uuid,
    pub(super) thread_id: Uuid,
    pub(super) cursor: i64,
    pub(super) live: broadcast::Receiver<BroadcastEvent>,
    pub(super) pending: VecDeque<BroadcastEvent>,
    pub(super) replay_needed: bool,
}

pub(super) fn stream_cursor(query: Option<i64>, last_event_id: Option<&str>) -> i64 {
    last_event_id.and_then(|s| s.parse::<i64>().ok()).or(query).unwrap_or(0).max(0)
}

pub(super) fn sse_event(event: BroadcastEvent) -> Option<Event> {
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

pub(super) const REPLAY_PAGE_ROWS: usize = 500;

pub(super) const REPLAY_FRAME_BYTES: usize = 256 * 1024;

/// Accumulate serialized events without repeatedly serializing the whole array.
#[derive(Default)]
pub(super) struct ReplayBatch {
    pub(super) text: String,
    pub(super) count: usize,
}

impl ReplayBatch {
    pub(super) fn would_overflow(&self, event: &str) -> bool {
        self.count > 0 && (self.count >= REPLAY_PAGE_ROWS
            || self.text.len() + 1 + event.len() + 1 > REPLAY_FRAME_BYTES)
    }

    pub(super) fn push(&mut self, event: &str) {
        if self.count == 0 {
            self.text.push('[');
        } else {
            self.text.push(',');
        }
        self.text.push_str(event);
        self.count += 1;
    }

    pub(super) fn take(&mut self) -> Option<String> {
        if self.count == 0 { return None; }
        self.text.push(']');
        self.count = 0;
        Some(std::mem::take(&mut self.text))
    }
}

pub(super) async fn flush_batch(
    batch: &mut ReplayBatch,
    sink: &mut futures_util::stream::SplitSink<WebSocket, Message>,
) -> Result<(), ()> {
    if let Some(text) = batch.take() {
        sink.feed(Message::Text(text.into())).await.map_err(|_| ())?;
    }
    Ok(())
}

pub(super) async fn replay_events(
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
