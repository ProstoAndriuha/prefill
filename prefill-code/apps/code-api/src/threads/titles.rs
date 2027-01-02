use super::*;

#[derive(Deserialize)]
pub struct RenameThreadBody {
    pub(super) title: String,
}

pub(super) fn valid_title(title: &str) -> bool {
    let title = title.trim();
    !title.is_empty() && title.chars().count() <= 100 && !title.chars().any(char::is_control)
}

pub async fn rename(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<RenameThreadBody>,
) -> Result<StatusCode, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !valid_title(&body.title) {
        return Err(ApiError::BAD_REQUEST);
    }
    let result = sqlx::query("UPDATE threads SET title = $1 WHERE id = $2 AND user_id = $3")
        .bind(body.title.trim())
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::NOT_FOUND);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[test]
pub(super) fn rename_requires_a_short_single_line_title() {
    assert!(valid_title("  Review API changes  "));
    assert!(valid_title(&"界".repeat(100)));
    assert!(!valid_title("  "));
    assert!(!valid_title("first\nsecond"));
    assert!(!valid_title(&"x".repeat(101)));
}

// An empty stored title opts into automatic naming. Read only the first sealed
// prompt so a later rename always wins and no prompt excerpt is stored in clear.
impl ThreadRow {
    pub(super) fn resolve_title(&mut self, vault: &crate::vault::VaultKey, user_id: Uuid) {
        if !self.title.is_empty() {
            return;
        }
        self.title = self.first_prompt.take()
            .and_then(|payload| crate::hub::open_prompt(vault, user_id, self.id, &payload).ok())
            .and_then(|prompt| prompt.get("text")?.as_str().map(prompt_title))
            .unwrap_or_else(|| "New thread".to_owned());
    }
}

pub(super) fn prompt_title(text: &str) -> String {
    let mut line = text.lines().map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("```"))
        .unwrap_or_default()
        .trim_start_matches(['#', '-', '*', ' ']);
    for prefix in ["hey, ", "hi, ", "please ", "can you ", "could you ", "can we ",
                   "let's ", "lets ", "i want you to ", "i need you to ", "please "] {
        if line.get(..prefix.len()).is_some_and(|start| start.eq_ignore_ascii_case(prefix)) {
            line = line[prefix.len()..].trim_start();
        }
    }
    let mut title = String::new();
    for word in line.split_whitespace() {
        if word.contains("://") || word.contains('@') || word.contains('=')
            || word.starts_with("sk-") || word.starts_with("ghp_")
            || word.chars().count() > 40 {
            continue;
        }
        let clean = word.trim_matches(['`', '*']).trim_end_matches(['.', '?', '!', ',', ':']);
        if clean.is_empty() { continue; }
        if title.chars().count() + clean.chars().count() + 1 > 54 { break; }
        if !title.is_empty() { title.push(' '); }
        title.push_str(clean);
        if word.ends_with(['.', '?', '!']) { break; }
    }
    if title.is_empty() { return "Coding task".to_owned(); }
    if let Some(first) = title.get_mut(..1) { first.make_ascii_uppercase(); }
    title
}

#[test]
pub(super) fn automatic_titles_describe_the_opening_task() {
    assert_eq!(prompt_title("Can you please fix the login flow? Then deploy."), "Fix the login flow");
    assert_eq!(prompt_title("## Add sidebar search\nDetails here"), "Add sidebar search");
    assert_eq!(prompt_title("review https://example.com/private auth.rs"), "Review auth.rs");
    assert_eq!(prompt_title("修复加载问题"), "修复加载问题");
    assert_eq!(prompt_title("TOKEN=private"), "Coding task");
    assert!(prompt_title(&"word ".repeat(40)).chars().count() <= 54);
}
