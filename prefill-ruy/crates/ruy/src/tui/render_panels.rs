use ratatui::Frame;
use ratatui::layout::Rect;
use ratatui::style::{Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Clear, Paragraph};

use crate::engine::permissions::RiskLevel;
use crate::tui::app::{AppState, PendingApproval};
use crate::tui::commands::SlashCommand;
use crate::tui::mouse::{HitMap, HitTarget};
use crate::tui::render_feed_helpers::wrap_plain_lines;
use crate::tui::theme::{active_theme, keycap};
mod panels;
pub(super) use panels::*;
mod composer;
pub(super) use composer::*;
