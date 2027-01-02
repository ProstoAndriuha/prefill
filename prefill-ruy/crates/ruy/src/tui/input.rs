use std::time::Instant;

use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};

use crate::engine::state::UserCommand;
use crate::tui::app::{AppState, FeedItem, UiAction};
use crate::tui::commands::{execute_slash_command, matching_commands};
use crate::tui::composer::{
    move_cursor_vertical, next_char_boundary, next_word_boundary, prev_char_boundary,
    prev_word_boundary,
};
use crate::tui::files_picker::{build_prompt_blocks, handle_file_popup_key, run_inline_shell};
mod key_dispatch;

mod composer;
