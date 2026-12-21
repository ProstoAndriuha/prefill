use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// A reusable skill loaded from a markdown file with optional YAML frontmatter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub body: String,
    pub path: PathBuf,
}

/// Parses a skill markdown file with optional `---\nkey: value\n---` YAML frontmatter.
///
/// Supported frontmatter keys are `name` and `description` (matching surrounding quotes
/// are stripped). When `name` is omitted, falls back to the parent directory name for
/// `SKILL.md` files, or the file stem otherwise.
pub fn parse_skill_markdown(content: &str, path: PathBuf) -> Skill {
    let mut name: Option<String> = None;
    let mut description = String::new();
    let mut body = content.trim().to_string();

    if let Some((frontmatter, rest)) = split_frontmatter(content) {
        for line in frontmatter.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let Some((raw_key, raw_val)) = trimmed.split_once(':') else {
                continue;
            };
            let key = raw_key.trim();
            let val = strip_matching_quotes(raw_val.trim()).trim();
            match key {
                "name" if !val.is_empty() => name = Some(val.to_string()),
                "description" => description = val.to_string(),
                _ => {}
            }
        }
        body = rest.trim().to_string();
    }

    let resolved_name = name.unwrap_or_else(|| fallback_skill_name(&path));

    Skill {
        name: resolved_name,
        description,
        body,
        path,
    }
}

/// Scans the provided directories for `<subdir>/SKILL.md` and top-level `*.md` files.
///
/// Deduplicates by `skill.name`, with earlier directories in `dirs` taking precedence
/// (e.g., workspace `.ruy/skills` overrides `~/.config/ruy/skills`). Results are sorted
/// by `name`.
pub fn load_skills_from_dirs(dirs: &[PathBuf]) -> Vec<Skill> {
    let mut skills: BTreeMap<String, Skill> = BTreeMap::new();

    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };

        let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        paths.sort();

        for entry_path in paths {
            let skill_path = if entry_path.is_dir() {
                let candidate = entry_path.join("SKILL.md");
                if candidate.is_file() {
                    candidate
                } else {
                    continue;
                }
            } else if entry_path.is_file()
                && entry_path.extension().and_then(|e| e.to_str()) == Some("md")
            {
                entry_path
            } else {
                continue;
            };

            let Ok(content) = fs::read_to_string(&skill_path) else {
                continue;
            };
            let skill = parse_skill_markdown(&content, skill_path);
            skills.entry(skill.name.clone()).or_insert(skill);
        }
    }

    skills.into_values().collect()
}

/// Returns the default skill search directories: `<workspace_root>/.ruy/skills`
/// followed by `~/.config/ruy/skills` (when `HOME` is set).
pub fn default_skill_dirs(workspace_root: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![workspace_root.join(".ruy").join("skills")];
    if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
        dirs.push(PathBuf::from(home).join(".config").join("ruy").join("skills"));
    }
    dirs
}

/// Formats loaded skills into a concise `<available_skills>` section for the system prompt.
/// Returns `None` when `skills` is empty.
pub fn format_skills_for_system_prompt(skills: &[Skill]) -> Option<String> {
    if skills.is_empty() {
        return None;
    }

    let mut out = String::from("<available_skills>\n");
    for skill in skills {
        if skill.description.is_empty() {
            out.push_str(&format!("<skill name=\"{}\">\n", skill.name));
        } else {
            out.push_str(&format!(
                "<skill name=\"{}\" description=\"{}\">\n",
                skill.name, skill.description
            ));
        }
        if !skill.body.is_empty() {
            out.push_str(&skill.body);
            out.push('\n');
        }
        out.push_str("</skill>\n");
    }
    out.push_str("</available_skills>");
    Some(out)
}

fn split_frontmatter(content: &str) -> Option<(&str, &str)> {
    let after_open = if let Some(rest) = content.strip_prefix("---\r\n") {
        rest
    } else {
        content.strip_prefix("---\n")?
    };

    let mut offset = 0;
    for line in after_open.split_inclusive('\n') {
        let stripped = line.trim_end_matches(['\r', '\n']);
        if stripped == "---" {
            let frontmatter = &after_open[..offset];
            let body = &after_open[offset + line.len()..];
            return Some((frontmatter, body));
        }
        offset += line.len();
    }

    // Handle a closing `---` on the final line without a trailing newline.
    let tail = &after_open[offset..];
    if tail.trim_end_matches('\r') == "---" {
        return Some((&after_open[..offset], ""));
    }

    None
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

fn fallback_skill_name(path: &Path) -> String {
    let is_skill_md = path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.eq_ignore_ascii_case("SKILL.md"));

    if is_skill_md
        && let Some(parent) = path.parent().and_then(|p| p.file_name()).and_then(|n| n.to_str())
    {
        return parent.to_string();
    }

    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("unnamed")
        .to_string()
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
        std::env::temp_dir().join(format!("ruy-skills-test-{label}-{nanos}"))
    }

    #[test]
    fn parses_yaml_frontmatter_and_strips_matching_quotes() {
        let content = "\
---
name: \"rust-testing\"
description: 'Run targeted cargo tests'
---

Always prefer targeted unit tests first.
";
        let skill = parse_skill_markdown(content, PathBuf::from("/tmp/ignored.md"));
        assert_eq!(skill.name, "rust-testing");
        assert_eq!(skill.description, "Run targeted cargo tests");
        assert_eq!(skill.body, "Always prefer targeted unit tests first.");
        assert_eq!(skill.path, PathBuf::from("/tmp/ignored.md"));
    }

    #[test]
    fn falls_back_to_parent_dir_for_skill_md_and_stem_otherwise() {
        let skill_md = parse_skill_markdown("Body A", PathBuf::from("/ws/.ruy/skills/deploy/SKILL.md"));
        assert_eq!(skill_md.name, "deploy");
        assert_eq!(skill_md.description, "");
        assert_eq!(skill_md.body, "Body A");

        let flat_md = parse_skill_markdown("Body B", PathBuf::from("/ws/.ruy/skills/lint-rules.md"));
        assert_eq!(flat_md.name, "lint-rules");
        assert_eq!(flat_md.body, "Body B");
    }

    #[test]
    fn workspace_dir_overrides_global_dir_and_results_are_sorted() {
        let root = unique_temp_dir("dedup");
        let ws_dir = root.join("workspace");
        let global_dir = root.join("global");
        fs::create_dir_all(ws_dir.join("alpha")).unwrap();
        fs::create_dir_all(global_dir.join("alpha")).unwrap();
        fs::create_dir_all(&global_dir).unwrap();

        fs::write(
            ws_dir.join("alpha/SKILL.md"),
            "---\nname: alpha\ndescription: workspace alpha\n---\nWS body",
        )
        .unwrap();
        fs::write(
            global_dir.join("alpha/SKILL.md"),
            "---\nname: alpha\ndescription: global alpha\n---\nGlobal body",
        )
        .unwrap();
        fs::write(
            global_dir.join("zeta.md"),
            "---\ndescription: global zeta\n---\nZeta body",
        )
        .unwrap();

        let skills = load_skills_from_dirs(&[ws_dir, global_dir]);
        assert_eq!(skills.len(), 2);
        assert_eq!(skills[0].name, "alpha");
        assert_eq!(skills[0].description, "workspace alpha");
        assert_eq!(skills[0].body, "WS body");
        assert_eq!(skills[1].name, "zeta");
        assert_eq!(skills[1].description, "global zeta");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn formats_skills_section_for_system_prompt() {
        assert_eq!(format_skills_for_system_prompt(&[]), None);

        let skills = vec![Skill {
            name: "review".into(),
            description: "Code review checklist".into(),
            body: "Check edge cases and tests.".into(),
            path: PathBuf::from("review.md"),
        }];
        let formatted = format_skills_for_system_prompt(&skills).expect("should format");
        assert!(formatted.starts_with("<available_skills>\n"));
        assert!(formatted.ends_with("</available_skills>"));
        assert!(formatted.contains("name=\"review\""));
        assert!(formatted.contains("description=\"Code review checklist\""));
        assert!(formatted.contains("Check edge cases and tests."));
    }
}
