use super::*;

/// Lightweight zero-dep LaTeX/KaTeX to Unicode math renderer for terminal output.
pub fn render_latex_math(expr: &str) -> String {
    let mut out = String::with_capacity(expr.len());
    let chars: Vec<char> = expr.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        match chars[i] {
            '\\' => {
                i += 1;
                if i >= chars.len() {
                    break;
                }
                if !chars[i].is_ascii_alphabetic() {
                    match chars[i] {
                        ',' | ';' | ':' | ' ' | '!' => out.push(' '),
                        '{' | '}' | '%' | '$' | '&' | '_' | '#' => out.push(chars[i]),
                        '\\' => out.push_str("  "),
                        other => out.push(other),
                    }
                    i += 1;
                    continue;
                }
                let start = i;
                while i < chars.len() && chars[i].is_ascii_alphabetic() {
                    i += 1;
                }
                let cmd: String = chars[start..i].iter().collect();
                render_command(&cmd, &chars, &mut i, &mut out);
            }
            '^' => {
                i += 1;
                let arg = take_arg(&chars, &mut i);
                let rendered = render_latex_math(&arg);
                if let Some(sup) = to_superscript(&rendered) {
                    out.push_str(&sup);
                } else {
                    out.push('^');
                    wrap_if_needed(&mut out, &rendered);
                }
            }
            '_' => {
                i += 1;
                let arg = take_arg(&chars, &mut i);
                let rendered = render_latex_math(&arg);
                if let Some(sub) = to_subscript(&rendered) {
                    out.push_str(&sub);
                } else {
                    out.push('_');
                    wrap_if_needed(&mut out, &rendered);
                }
            }
            '{' | '}' => {
                i += 1;
            }
            ch => {
                out.push(ch);
                i += 1;
            }
        }
    }

    collapse_spaces(&out)
}

pub(super) fn render_command(cmd: &str, chars: &[char], i: &mut usize, out: &mut String) {
    match cmd {
        "frac" | "dfrac" | "tfrac" => {
            let num = render_latex_math(&take_arg(chars, i));
            let den = render_latex_math(&take_arg(chars, i));
            wrap_if_needed(out, &num);
            out.push('/');
            wrap_if_needed(out, &den);
        }
        "sqrt" => {
            let arg = render_latex_math(&take_arg(chars, i));
            out.push('√');
            wrap_if_needed(out, &arg);
        }
        "text" | "mathrm" | "mathbf" | "mathit" | "mathcal" | "mathbb" | "operatorname" => {
            let arg = take_arg(chars, i);
            out.push_str(&render_latex_math(&arg));
        }
        "left" | "right" | "big" | "Big" | "bigg" | "Bigg" | "displaystyle" => {}
        "quad" | "qquad" => out.push_str("  "),
        _ => {
            if let Some(sym) = latex_symbol(cmd) {
                out.push_str(sym);
            } else {
                out.push_str(cmd);
            }
        }
    }
}

pub(super) fn take_arg(chars: &[char], i: &mut usize) -> String {
    while *i < chars.len() && chars[*i].is_whitespace() {
        *i += 1;
    }
    if *i >= chars.len() {
        return String::new();
    }
    if chars[*i] == '{' {
        *i += 1;
        let mut depth = 1usize;
        let mut out = String::new();
        while *i < chars.len() && depth > 0 {
            match chars[*i] {
                '{' => {
                    depth += 1;
                    out.push('{');
                }
                '}' => {
                    depth -= 1;
                    if depth > 0 {
                        out.push('}');
                    }
                }
                ch => out.push(ch),
            }
            *i += 1;
        }
        out
    } else {
        let ch = chars[*i];
        *i += 1;
        ch.to_string()
    }
}

pub(super) fn wrap_if_needed(out: &mut String, s: &str) {
    let simple = s.chars().count() <= 2 && !s.contains(' ') && !s.contains('+');
    if simple {
        out.push_str(s);
    } else {
        out.push('(');
        out.push_str(s);
        out.push(')');
    }
}

pub(super) fn collapse_spaces(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_space = false;
    for ch in s.trim().chars() {
        if ch == ' ' {
            if !prev_space {
                out.push(' ');
            }
            prev_space = true;
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out
}
