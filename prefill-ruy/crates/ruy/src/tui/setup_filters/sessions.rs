use super::*;

pub fn filtered_sessions<'a>(
    query: &str,
    sessions: &'a [SessionSummary],
) -> Vec<&'a SessionSummary> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return sessions.iter().collect();
    }
    sessions
        .iter()
        .filter(|s| {
            s.id.to_ascii_lowercase().contains(&q)
                || s.model.to_ascii_lowercase().contains(&q)
                || s.workspace.to_ascii_lowercase().contains(&q)
        })
        .collect()
}

pub(crate) fn restore_feed_from_messages(app: &mut AppState, messages: &[Message]) {
    for msg in messages {
        let text: String = msg
            .content
            .iter()
            .filter_map(|b| match b {
                ContentBlock::Text { text } => Some(text.as_str()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n");
        if text.trim().is_empty() {
            continue;
        }
        match msg.role {
            Role::User => app.feed.push(FeedItem::User(text)),
            Role::Assistant => app.feed.push(FeedItem::Assistant(text)),
        }
    }
}

/// Applies search-list navigation/editing; returns `true` when `Enter` confirms selection.
pub(crate) fn step_search_list(
    code: KeyCode,
    ctrl: bool,
    alt: bool,
    query: &mut String,
    selected: &mut usize,
    len: usize,
) -> bool {
    match code {
        KeyCode::Up => *selected = selected.saturating_sub(1),
        KeyCode::Down => *selected = (*selected + 1).min(len.saturating_sub(1)),
        KeyCode::Backspace => {
            query.pop();
            *selected = 0;
        }
        KeyCode::Char(ch) if !ctrl && !alt => {
            query.push(ch);
            *selected = 0;
        }
        KeyCode::Enter => return true,
        _ => {}
    }
    false
}
