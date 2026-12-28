use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{AUTHORIZATION, HeaderValue};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

use crate::cloud::protocol::{RunnerToServer, ServerToRunner};
use crate::error::RuyError;

pub type WsStream = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Connects outbound to `code-api` WebSocket with a Bearer token.
pub async fn connect_ws(url: &str, token: &str) -> Result<WsStream, RuyError> {
    let mut req = url
        .into_client_request()
        .map_err(|e| RuyError::Config(format!("invalid websocket URL '{url}': {e}")))?;
    if !token.is_empty() {
        let val = HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|e| RuyError::Config(format!("invalid runner token header: {e}")))?;
        req.headers_mut().insert(AUTHORIZATION, val);
    }
    let (stream, _) = connect_async(req)
        .await
        .map_err(|e| RuyError::Provider(format!("websocket connect failed: {e}")))?;
    Ok(stream)
}

/// Serializes and sends a `RunnerToServer` frame as JSON text.
pub async fn send_frame<S>(sink: &mut S, frame: &RunnerToServer) -> Result<(), RuyError>
where
    S: SinkExt<Message, Error = tokio_tungstenite::tungstenite::Error> + Unpin,
{
    let text = serde_json::to_string(frame)
        .map_err(|e| RuyError::Provider(format!("serialize frame failed: {e}")))?;
    sink.send(Message::Text(text.into()))
        .await
        .map_err(|e| RuyError::Provider(format!("websocket send failed: {e}")))
}

/// Receives the next `ServerToRunner` JSON frame, skipping pings/pongs.
/// Returns `Ok(None)` when the peer closes the connection cleanly.
pub async fn recv_frame<S>(stream: &mut S) -> Result<Option<ServerToRunner>, RuyError>
where
    S: StreamExt<Item = Result<Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
{
    while let Some(item) = stream.next().await {
        let msg = item.map_err(|e| RuyError::Provider(format!("websocket recv failed: {e}")))?;
        match msg {
            Message::Text(text) => {
                let parsed: ServerToRunner = serde_json::from_str(&text)
                    .map_err(|e| RuyError::Provider(format!("invalid server frame: {e}")))?;
                return Ok(Some(parsed));
            }
            Message::Close(_) => return Ok(None),
            Message::Ping(_) | Message::Pong(_) | Message::Binary(_) | Message::Frame(_) => {}
        }
    }
    Ok(None)
}
