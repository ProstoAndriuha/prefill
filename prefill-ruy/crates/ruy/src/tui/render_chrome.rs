use ratatui::Frame;
use ratatui::layout::Rect;
use ratatui::style::{Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::Paragraph;

use crate::engine::state::AgentState;
use crate::pricing::{estimate_cost_usd, format_cost};
use crate::tui::app::AppState;
use crate::tui::mouse::{HitMap, HitTarget};
use crate::tui::theme::{active_theme, format_duration, format_tokens, pixel_spinner};
use crate::types::ReasoningEffort;
mod chrome;
pub(super) use chrome::*;
mod footer;
pub(super) use footer::*;
