use ratatui::Frame;
use ratatui::style::{Modifier, Style};
use ratatui::text::{Line, Span};

use crate::engine::permissions::PermissionMode;
use crate::engine::state::UserCommand;
use crate::skills::SkillMeta;
use crate::tui::app::{AppState, FeedItem, UiAction};
use crate::tui::mouse::HitMap;
use crate::tui::render_modal_extra::{modal_footer, modal_search_header, rail, render_list_box};
use crate::tui::setup::ActiveModal;
use crate::tui::theme::active_theme;
use crate::types::ReasoningEffort;
mod options;
pub use options::*;
mod modals;
pub(super) use modals::*;
