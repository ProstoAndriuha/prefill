use ratatui::style::{Modifier, Style};
use ratatui::text::{Line, Span};

use crate::tui::markdown_table::{is_table_row, is_table_separator, render_table};
use crate::tui::math::render_latex_math;
use crate::tui::syntax::highlight_code_line;
use crate::tui::theme::active_theme;
mod blocks;
pub use blocks::*;
mod inline;
pub(crate) use inline::*;
