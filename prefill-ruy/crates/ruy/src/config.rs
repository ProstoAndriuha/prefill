use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use anyhow::{anyhow, Context, Result};

pub const API_KEY_ENV: &str = "AI_GATEWAY_API_KEY";
pub const MODEL_ENV: &str = "RUY_MODEL";
pub const PROVIDER_ENV: &str = "RUY_PROVIDER";
pub const REASONING_ENV: &str = "RUY_REASONING";

/// Loads environment variables from `./.env` first, then `~/.config/ruy/.env`.
///
/// Variables already set in the process environment are never overwritten.
pub fn load_dotenv() {
    let cwd_env = PathBuf::from(".env");
    load_dotenv_file(&cwd_env);

    if let Ok(config_env) = config_env_path() {
        load_dotenv_file(&config_env);
    }
}

/// Returns the user config `.env` path (`~/.config/ruy/.env`).
pub fn config_env_path() -> Result<PathBuf> {
    let home = std::env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .ok_or_else(|| anyhow!("HOME environment variable is not set"))?;

    Ok(PathBuf::from(home).join(".config").join("ruy").join(".env"))
}

/// Saves `AI_GATEWAY_API_KEY` to `~/.config/ruy/.env` with `0o600` permissions
/// on Unix and updates the current process environment.
pub fn save_api_key(api_key: &str) -> Result<PathBuf> {
    save_provider_api_key(API_KEY_ENV, api_key)
}

/// Saves a provider API key env var to `~/.config/ruy/.env` with `0o600` permissions
/// on Unix and updates the current process environment.
pub fn save_provider_api_key(env_var: &str, api_key: &str) -> Result<PathBuf> {
    let trimmed_key = validate_env_value(env_var, "API key environment variable")?;
    let trimmed = validate_env_value(api_key, "API key")?;

    let path = config_env_path()?;
    save_env_var_to_path(&path, trimmed_key, trimmed)?;

    // SAFETY: called interactively from the TUI event handler (single writer)
    // to immediately expose the newly saved key to provider builders.
    unsafe {
        std::env::set_var(trimmed_key, trimmed);
    }

    Ok(path)
}

/// Saves `RUY_PROVIDER` to `~/.config/ruy/.env` with `0o600` permissions
/// on Unix and updates the current process environment.
pub fn save_provider(provider_id: &str) -> Result<PathBuf> {
    let trimmed = validate_env_value(provider_id, "Provider ID")?;

    let path = config_env_path()?;
    save_env_var_to_path(&path, PROVIDER_ENV, trimmed)?;

    // SAFETY: called interactively from the TUI event handler (single writer).
    unsafe {
        std::env::set_var(PROVIDER_ENV, trimmed);
    }

    Ok(path)
}

/// Saves `RUY_REASONING` to `~/.config/ruy/.env` with `0o600` permissions
/// on Unix and updates the current process environment.
pub fn save_reasoning_effort(effort: &str) -> Result<PathBuf> {
    let trimmed = validate_env_value(effort, "Reasoning effort")?;

    let path = config_env_path()?;
    save_env_var_to_path(&path, REASONING_ENV, trimmed)?;

    // SAFETY: called interactively from the TUI event handler (single writer).
    unsafe {
        std::env::set_var(REASONING_ENV, trimmed);
    }

    Ok(path)
}

/// Saves `RUY_MODEL` to `~/.config/ruy/.env` with `0o600` permissions
/// on Unix and updates the current process environment.
pub fn save_model(model: &str) -> Result<PathBuf> {
    let trimmed = validate_env_value(model, "Model ID")?;

    let path = config_env_path()?;
    save_env_var_to_path(&path, MODEL_ENV, trimmed)?;

    // SAFETY: called interactively from the TUI event handler (single writer)
    // to immediately expose the newly saved model to `VercelGatewayProvider::from_env()`.
    unsafe {
        std::env::set_var(MODEL_ENV, trimmed);
    }

    Ok(path)
}

fn validate_env_value<'a>(value: &'a str, label: &str) -> Result<&'a str> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(anyhow!("{label} cannot be empty"));
    }
    if trimmed.contains('\n') || trimmed.contains('\r') {
        return Err(anyhow!("{label} must not contain newline characters"));
    }
    Ok(trimmed)
}

/// Writes or updates `<key>=<value>` in `path`, preserving all other lines.
pub(crate) fn save_env_var_to_path(path: &Path, key: &str, value: &str) -> Result<()> {
    let trimmed_key = validate_env_value(key, "Environment variable name")?;
    let trimmed = validate_env_value(value, trimmed_key)?;

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .with_context(|| format!("failed to create directory {}", parent.display()))?;
    }

    let existing = match fs::read_to_string(path) {
        Ok(content) => content,
        Err(err) if err.kind() == io::ErrorKind::NotFound => String::new(),
        Err(err) => {
            return Err(err).with_context(|| format!("failed to read {}", path.display()));
        }
    };

    let new_line = format!("{trimmed_key}={trimmed}");
    let mut updated_lines: Vec<String> = Vec::new();
    let mut replaced = false;

    for line in existing.lines() {
        if extract_key(line) == Some(trimmed_key) {
            if !replaced {
                updated_lines.push(new_line.clone());
                replaced = true;
            }
        } else {
            updated_lines.push(line.to_string());
        }
    }

    if !replaced {
        updated_lines.push(new_line);
    }

    let mut content = updated_lines.join("\n");
    content.push('\n');

    fs::write(path, content).with_context(|| format!("failed to write {}", path.display()))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .with_context(|| format!("failed to set permissions on {}", path.display()))?;
    }

    Ok(())
}

/// Parses `.env` content into `(key, value)` pairs.
pub fn parse_dotenv(content: &str) -> Vec<(String, String)> {
    let mut entries = Vec::new();

    for line in content.lines() {
        if let Some((key, value)) = parse_dotenv_line(line) {
            entries.push((key, value));
        }
    }

    entries
}

fn load_dotenv_file(path: &Path) {
    let Ok(content) = fs::read_to_string(path) else {
        return;
    };

    for (key, value) in parse_dotenv(&content) {
        if std::env::var_os(&key).is_none() {
            // SAFETY: invoked at startup before spawning background threads.
            unsafe {
                std::env::set_var(&key, &value);
            }
        }
    }
}

fn parse_dotenv_line(line: &str) -> Option<(String, String)> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }

    let without_export = strip_export_prefix(trimmed);
    let (raw_key, raw_value) = without_export.split_once('=')?;

    let key = raw_key.trim();
    if key.is_empty() {
        return None;
    }

    let value = strip_matching_quotes(raw_value.trim());
    Some((key.to_string(), value.to_string()))
}

fn extract_key(line: &str) -> Option<&str> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let without_export = strip_export_prefix(trimmed);
    let (raw_key, _) = without_export.split_once('=')?;
    let key = raw_key.trim();
    if key.is_empty() {
        None
    } else {
        Some(key)
    }
}

fn strip_export_prefix(s: &str) -> &str {
    s.strip_prefix("export ")
        .map(str::trim_start)
        .unwrap_or(s)
}

fn strip_matching_quotes(value: &str) -> &str {
    if value.len() >= 2
        && ((value.starts_with('"') && value.ends_with('"'))
            || (value.starts_with('\'') && value.ends_with('\'')))
    {
        &value[1..value.len() - 1]
    } else {
        value
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("ruy-config-test-{label}-{nanos}"))
    }

    #[test]
    fn parses_dotenv_entries() {
        let input = r#"
# Full line comment
   # Indented comment

PLAIN=value
  SPACED =  hello world  
DOUBLE="quoted value"
SINGLE='single value'
MISMATCH="not closed'
export EXPORTED="from_export"
export   MULTI_SPACE = 'trimmed'
WITH_EQUALS=a=b=c
EMPTY=
=missing_key
not_a_pair
"#;

        assert_eq!(
            parse_dotenv(input),
            vec![
                ("PLAIN".into(), "value".into()),
                ("SPACED".into(), "hello world".into()),
                ("DOUBLE".into(), "quoted value".into()),
                ("SINGLE".into(), "single value".into()),
                ("MISMATCH".into(), "\"not closed'".into()),
                ("EXPORTED".into(), "from_export".into()),
                ("MULTI_SPACE".into(), "trimmed".into()),
                ("WITH_EQUALS".into(), "a=b=c".into()),
                ("EMPTY".into(), "".into()),
            ]
        );
    }

    #[test]
    fn save_api_key_creates_file_with_private_permissions() {
        let dir = unique_temp_dir("create");
        let path = dir.join("nested").join(".env");

        save_env_var_to_path(&path, API_KEY_ENV, "sk-test-123").unwrap();
        let written = fs::read_to_string(&path).unwrap();
        assert_eq!(written, "AI_GATEWAY_API_KEY=sk-test-123\n");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_api_key_updates_and_preserves_other_lines() {
        let dir = unique_temp_dir("update");
        let path = dir.join(".env");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            &path,
            "# ruy config\nRUY_MODEL=anthropic/claude-sonnet-4\nexport AI_GATEWAY_API_KEY=old-key\n\nOTHER=keep\n",
        )
        .unwrap();

        save_env_var_to_path(&path, API_KEY_ENV, "new-key-456").unwrap();
        let written = fs::read_to_string(&path).unwrap();
        assert_eq!(
            written,
            "# ruy config\nRUY_MODEL=anthropic/claude-sonnet-4\nAI_GATEWAY_API_KEY=new-key-456\n\nOTHER=keep\n"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_api_key_appends_when_missing() {
        let dir = unique_temp_dir("append");
        let path = dir.join(".env");
        fs::create_dir_all(&dir).unwrap();
        fs::write(&path, "RUY_MODEL=openai/gpt-4o\n").unwrap();

        save_env_var_to_path(&path, API_KEY_ENV, "appended-key").unwrap();
        let written = fs::read_to_string(&path).unwrap();
        assert_eq!(
            written,
            "RUY_MODEL=openai/gpt-4o\nAI_GATEWAY_API_KEY=appended-key\n"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_api_key_rejects_empty_and_multiline() {
        let dir = unique_temp_dir("invalid");
        let path = dir.join(".env");

        assert!(save_env_var_to_path(&path, API_KEY_ENV, "   ").is_err());
        assert!(save_env_var_to_path(&path, API_KEY_ENV, "bad\nkey").is_err());
        assert!(save_env_var_to_path(&path, MODEL_ENV, "   ").is_err());
        assert!(save_env_var_to_path(&path, MODEL_ENV, "bad\nmodel").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_model_preserves_api_key_and_other_lines() {
        let dir = unique_temp_dir("model");
        let path = dir.join(".env");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            &path,
            "# ruy config\nAI_GATEWAY_API_KEY=sk-keep-me\nCUSTOM_FLAG=true\n",
        )
        .unwrap();

        save_env_var_to_path(&path, MODEL_ENV, "openai/gpt-4.1").unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "# ruy config\nAI_GATEWAY_API_KEY=sk-keep-me\nCUSTOM_FLAG=true\nRUY_MODEL=openai/gpt-4.1\n"
        );

        save_env_var_to_path(&path, MODEL_ENV, "google/gemini-2.5-pro").unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "# ruy config\nAI_GATEWAY_API_KEY=sk-keep-me\nCUSTOM_FLAG=true\nRUY_MODEL=google/gemini-2.5-pro\n"
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_provider_and_reasoning_vars_preserve_existing_entries() {
        let dir = unique_temp_dir("provider-reasoning");
        let path = dir.join(".env");
        fs::create_dir_all(&dir).unwrap();
        fs::write(&path, "ANTHROPIC_API_KEY=sk-ant-123\n").unwrap();

        save_env_var_to_path(&path, PROVIDER_ENV, "anthropic").unwrap();
        save_env_var_to_path(&path, REASONING_ENV, "high").unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "ANTHROPIC_API_KEY=sk-ant-123\nRUY_PROVIDER=anthropic\nRUY_REASONING=high\n"
        );

        save_env_var_to_path(&path, REASONING_ENV, "off").unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "ANTHROPIC_API_KEY=sk-ant-123\nRUY_PROVIDER=anthropic\nRUY_REASONING=off\n"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
