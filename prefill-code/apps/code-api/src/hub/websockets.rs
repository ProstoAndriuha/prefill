use super::*;

pub(super) async fn handle_browser_ws(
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

pub(super) async fn handle_runner_ws(state: AppState, thread_id: Uuid, socket: WebSocket) {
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
