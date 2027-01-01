use ratatui::style::Style;
use ratatui::text::{Line, Span};

use crate::tui::markdown::parse_inline_spans;
use crate::tui::theme::active_theme;

#[cfg(test)]
mod tests {
    use ratatui::style::Modifier;

    use crate::tui::markdown::render_markdown;
    use crate::tui::theme::active_theme;

    #[test]
    fn renders_fenced_code_blocks_with_syntax_highlighting() {
        let t = active_theme();
        let lines = render_markdown("```rust\nlet x = 1;\n```", 80);
        assert_eq!(lines.len(), 3);
        assert!(lines[0].to_string().contains("rust"));
        assert_eq!(lines[1].spans[0].content, "│ ");
        assert!(
            lines[1]
                .spans
                .iter()
                .any(|s| s.content == "let" && s.style.fg == Some(t.syn_keyword))
        );
        assert_eq!(lines[2].to_string(), "╵");

        let unclosed = render_markdown("```\nfn main() {}", 80);
        assert_eq!(unclosed.len(), 3);
        assert_eq!(unclosed[2].to_string(), "╵");
    }

    #[test]
    fn renders_tables_wrapped_to_width_and_latex_math_cleanly() {
        let md = "| Metric | Value |\n| --- | ---: |\n| Loss | $x^2 + \\alpha$ |\n\n$$\\frac{a}{b} \\le \\infty$$";
        let lines = render_markdown(md, 80);
        let joined: String = lines
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        assert!(joined.contains("Metric │  Value"));
        assert!(joined.contains("───────┼───────"));
        assert!(joined.contains("x² + α"));
        assert!(joined.contains("a/b ≤ ∞"));

        let wide = "| App | What it does |\n| --- | --- |\n| Drive | One encrypted library for all attachments and view-only share links |";
        let wrapped = render_markdown(wide, 40);
        assert!(wrapped.iter().all(|l| l.width() <= 40));
        assert!(wrapped.len() > 3);
    }

    #[test]
    fn renders_headings_bullets_numbered_quotes_and_inline_spans() {
        let t = active_theme();
        let lines = render_markdown(
            "# Title\n## Sub\n- one\n1. first\n> note\nUse `cargo test` for **fast** *clean* checks.",
            80,
        );
        assert!(
            lines[0].spans[0]
                .style
                .add_modifier
                .contains(Modifier::BOLD)
        );
        assert_eq!(lines[2].to_string(), "• one");
        assert_eq!(lines[3].to_string(), "1. first");
        assert_eq!(lines[4].to_string(), "│ note");
        assert_eq!(lines[5].spans[1].content, "cargo test");
        assert_eq!(lines[5].spans[1].style.fg, Some(t.inline_code_fg));
    }

    #[test]
    fn highlights_rust_and_diff_lines() {
        use crate::tui::syntax::highlight_code_line;

        let t = active_theme();
        let spans = highlight_code_line("let x = 42; // ok", "rust");
        assert!(
            spans
                .iter()
                .any(|s| s.content == "42" && s.style.fg == Some(t.syn_number))
        );
        assert!(
            spans
                .iter()
                .any(|s| s.content == "// ok" && s.style.fg == Some(t.syn_comment))
        );
        let s2 = highlight_code_line("let s = \"hi\";", "rust");
        assert!(
            s2.iter()
                .any(|s| s.content == "\"hi\"" && s.style.fg == Some(t.syn_string))
        );
        assert_eq!(
            highlight_code_line("+a", "diff")[0].style.fg,
            Some(t.status_ok)
        );
        assert_eq!(
            highlight_code_line("-b", "diff")[0].style.fg,
            Some(t.status_err)
        );
    }
}
mod rendering;
pub(crate) use rendering::*;
mod parsing;
use parsing::*;
