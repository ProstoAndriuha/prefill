use super::*;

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

pub(super) struct ThreadEntry {
    pub(super) events_tx: broadcast::Sender<BroadcastEvent>,
    pub(super) runner_tx: Option<mpsc::Sender<Value>>,
    pub(super) pending_rpc: HashMap<String, oneshot::Sender<RpcReply>>,
}

impl ThreadEntry {
    pub(super) fn new() -> Self {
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
    pub(super) inner: Arc<RwLock<HashMap<Uuid, ThreadEntry>>>,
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

    pub(super) async fn runner_sender(&self, thread_id: Uuid) -> Option<mpsc::Sender<Value>> {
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
