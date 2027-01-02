use ratatui::style::{Modifier, Style};
use ratatui::text::Span;

use crate::tui::theme::active_theme;
mod highlight;
pub use highlight::*;
mod tokens;
use tokens::*;
