use ratatui::Frame;
use ratatui::layout::Rect;
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Clear, Paragraph};

use crate::session::SessionSummary;
use crate::tui::mouse::{HitMap, HitTarget};
use crate::tui::setup::filtered_sessions;
use crate::tui::theme::{active_theme, filtered_themes, keycap};
mod modals;
pub(super) use modals::*;
mod widgets;
pub(super) use widgets::*;
