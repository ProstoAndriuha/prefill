const CONTEXT_LINES: usize = 3;
const MAX_LCS_CELLS: usize = 250_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DiffOp {
    Equal(usize, usize),
    Delete(usize),
    Insert(usize),
}

/// Generates a unified diff string with 3 lines of context.
/// Returns an empty string when `old == new`.
pub fn unified_diff(path: &str, old: &str, new: &str) -> String {
    if old == new {
        return String::new();
    }

    let old_lines: Vec<&str> = old.lines().collect();
    let new_lines: Vec<&str> = new.lines().collect();

    if old_lines == new_lines {
        return String::new();
    }

    let ops = diff_ops(&old_lines, &new_lines);
    let change_indices: Vec<usize> = ops
        .iter()
        .enumerate()
        .filter_map(|(idx, op)| (!matches!(op, DiffOp::Equal(_, _))).then_some(idx))
        .collect();

    if change_indices.is_empty() {
        return String::new();
    }

    // Build merged hunk ranges expanded by CONTEXT_LINES.
    let mut hunks: Vec<(usize, usize)> = Vec::new();
    for idx in change_indices {
        let start = idx.saturating_sub(CONTEXT_LINES);
        let end = (idx + CONTEXT_LINES + 1).min(ops.len());
        if let Some((_, prev_end)) = hunks.last_mut()
            && start <= *prev_end
        {
            *prev_end = (*prev_end).max(end);
        } else {
            hunks.push((start, end));
        }
    }

    let mut out = String::new();
    out.push_str(&format!("--- a/{path}\n"));
    out.push_str(&format!("+++ b/{path}\n"));

    for (start, end) in hunks {
        let slice = &ops[start..end];
        let old_count = slice
            .iter()
            .filter(|op| matches!(op, DiffOp::Equal(_, _) | DiffOp::Delete(_)))
            .count();
        let new_count = slice
            .iter()
            .filter(|op| matches!(op, DiffOp::Equal(_, _) | DiffOp::Insert(_)))
            .count();

        let old_start = if old_count == 0 {
            0
        } else {
            slice
                .iter()
                .find_map(|op| match *op {
                    DiffOp::Equal(oi, _) | DiffOp::Delete(oi) => Some(oi + 1),
                    DiffOp::Insert(_) => None,
                })
                .unwrap_or(0)
        };

        let new_start = if new_count == 0 {
            0
        } else {
            slice
                .iter()
                .find_map(|op| match *op {
                    DiffOp::Equal(_, ni) | DiffOp::Insert(ni) => Some(ni + 1),
                    DiffOp::Delete(_) => None,
                })
                .unwrap_or(0)
        };

        out.push_str(&format!(
            "@@ -{old_start},{old_count} +{new_start},{new_count} @@\n"
        ));

        for op in slice {
            match *op {
                DiffOp::Equal(oi, _) => {
                    out.push(' ');
                    out.push_str(old_lines[oi]);
                    out.push('\n');
                }
                DiffOp::Delete(oi) => {
                    out.push('-');
                    out.push_str(old_lines[oi]);
                    out.push('\n');
                }
                DiffOp::Insert(ni) => {
                    out.push('+');
                    out.push_str(new_lines[ni]);
                    out.push('\n');
                }
            }
        }
    }

    if out.ends_with('\n') {
        out.pop();
    }
    out
}

fn diff_ops(old: &[&str], new: &[&str]) -> Vec<DiffOp> {
    let mut prefix = 0usize;
    while prefix < old.len() && prefix < new.len() && old[prefix] == new[prefix] {
        prefix += 1;
    }

    let mut suffix = 0usize;
    while suffix < old.len() - prefix
        && suffix < new.len() - prefix
        && old[old.len() - 1 - suffix] == new[new.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let mut ops = Vec::with_capacity(old.len() + new.len());
    for i in 0..prefix {
        ops.push(DiffOp::Equal(i, i));
    }

    let old_mid_start = prefix;
    let old_mid_end = old.len() - suffix;
    let new_mid_start = prefix;
    let new_mid_end = new.len() - suffix;

    let m = old_mid_end - old_mid_start;
    let n = new_mid_end - new_mid_start;

    if m == 0 {
        for ni in new_mid_start..new_mid_end {
            ops.push(DiffOp::Insert(ni));
        }
    } else if n == 0 {
        for oi in old_mid_start..old_mid_end {
            ops.push(DiffOp::Delete(oi));
        }
    } else if m.saturating_mul(n) > MAX_LCS_CELLS {
        // Guard memory usage for huge changed regions.
        for oi in old_mid_start..old_mid_end {
            ops.push(DiffOp::Delete(oi));
        }
        for ni in new_mid_start..new_mid_end {
            ops.push(DiffOp::Insert(ni));
        }
    } else {
        let width = n + 1;
        let mut dp = vec![0u32; (m + 1) * width];
        for i in (0..m).rev() {
            for j in (0..n).rev() {
                dp[i * width + j] = if old[old_mid_start + i] == new[new_mid_start + j] {
                    dp[(i + 1) * width + (j + 1)] + 1
                } else {
                    dp[(i + 1) * width + j].max(dp[i * width + (j + 1)])
                };
            }
        }

        let mut i = 0;
        let mut j = 0;
        while i < m && j < n {
            if old[old_mid_start + i] == new[new_mid_start + j] {
                ops.push(DiffOp::Equal(old_mid_start + i, new_mid_start + j));
                i += 1;
                j += 1;
            } else if dp[(i + 1) * width + j] >= dp[i * width + (j + 1)] {
                ops.push(DiffOp::Delete(old_mid_start + i));
                i += 1;
            } else {
                ops.push(DiffOp::Insert(new_mid_start + j));
                j += 1;
            }
        }
        while i < m {
            ops.push(DiffOp::Delete(old_mid_start + i));
            i += 1;
        }
        while j < n {
            ops.push(DiffOp::Insert(new_mid_start + j));
            j += 1;
        }
    }

    for k in 0..suffix {
        ops.push(DiffOp::Equal(old_mid_end + k, new_mid_end + k));
    }

    ops
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identical_inputs_return_empty_diff() {
        assert_eq!(unified_diff("a.rs", "fn main() {}\n", "fn main() {}\n"), "");
        assert_eq!(unified_diff("a.rs", "", ""), "");
    }

    #[test]
    fn single_line_edit_includes_context() {
        let old = "1\n2\n3\n4\nold\n6\n7\n8\n9\n10\n";
        let new = "1\n2\n3\n4\nnew\n6\n7\n8\n9\n10\n";

        let diff = unified_diff("nums.txt", old, new);
        let expected = "\
--- a/nums.txt
+++ b/nums.txt
@@ -2,7 +2,7 @@
 2
 3
 4
-old
+new
 6
 7
 8";
        assert_eq!(diff, expected);
    }

    #[test]
    fn multi_hunk_edit_splits_distant_changes() {
        let mut old_lines: Vec<String> = (1..=20).map(|i| format!("line {i}")).collect();
        let mut new_lines = old_lines.clone();
        old_lines[0] = "old start".into();
        new_lines[0] = "new start".into();
        old_lines[19] = "old end".into();
        new_lines[19] = "new end".into();

        let diff = unified_diff("doc.txt", &old_lines.join("\n"), &new_lines.join("\n"));
        assert!(diff.starts_with("--- a/doc.txt\n+++ b/doc.txt\n"));
        assert_eq!(diff.matches("@@ ").count(), 2);
        assert!(diff.contains("-old start\n+new start"));
        assert!(diff.contains("-old end\n+new end"));
    }

    #[test]
    fn new_file_creation_diff() {
        let diff = unified_diff("new.rs", "", "fn main() {\n    println!(\"hi\");\n}\n");
        let expected = "\
--- a/new.rs
+++ b/new.rs
@@ -0,0 +1,3 @@
+fn main() {
+    println!(\"hi\");
+}";
        assert_eq!(diff, expected);
    }
}
