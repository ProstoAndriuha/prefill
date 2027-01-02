use super::*;

impl TabManager {
    pub fn new(spec: TabSpawnSpec) -> Self {
        Self {
            tabs: Vec::new(),
            active: 0,
            next_num: 1,
            spec,
        }
    }

    pub fn active_tab(&self) -> &TabContext {
        &self.tabs[self.active]
    }

    pub fn active_tab_mut(&mut self) -> &mut TabContext {
        &mut self.tabs[self.active]
    }

    pub fn any_busy(&self) -> bool {
        self.tabs.iter().any(|t| t.app.is_busy())
    }

    /// Spawns a new concurrent tab (optionally resuming `resume_path`) and activates it.
    pub fn spawn_tab(
        &mut self,
        runtime: &Runtime,
        resume_path: Option<PathBuf>,
        explicit_session: Option<PathBuf>,
    ) -> Result<(), RuyError> {
        if self.tabs.len() >= MAX_TABS {
            self.active_tab_mut()
                .app
                .set_toast(format!("Max {MAX_TABS} concurrent tabs reached"));
            return Ok(());
        }

        let s = &self.spec;
        let ws = WorkspaceRoot::new(&s.cwd).map_err(RuyError::Config)?;
        let web_cfg = WebSearchConfig::from_env_map(&s.env_map);
        let web_name = web_cfg.as_ref().map(|w| w.provider_name.clone());
        let tools = ToolRunner::new(ws)
            .with_web_search(web_cfg)
            .with_sandbox_bash(s.sandbox_bash);
        let provider = s.config.as_ref().map(Provider::from_config).transpose()?;
        let (provider_name, model_name) = match &s.config {
            Some(cfg) => (cfg.provider_name.clone(), cfg.model.clone()),
            None => ("unconfigured".to_string(), "select-model".to_string()),
        };
        let engine_config = EngineConfig {
            max_turns: u32::try_from(s.args.max_turns).unwrap_or(u32::MAX),
            reasoning: s.args.reasoning,
            permission_mode: s.permission_mode,
            context_limit_tokens: context_limit_for(&model_name),
            ..EngineConfig::default()
        };
        let mut engine =
            AgentEngine::with_optional_provider(provider, tools, &s.cwd, engine_config);
        if !s.args.no_instructions {
            let inst = load_project_instructions(&s.cwd);
            engine = engine.with_system_prompt(build_system_prompt(
                &s.cwd,
                Some(&inst),
                Some(&s.skills),
            ));
        }

        let mut resumed_messages: Vec<Message> = Vec::new();
        let active_session_path: Option<PathBuf>;
        if let Some(ref path) = resume_path {
            resumed_messages = SessionStore::load_messages(path).map_err(RuyError::Config)?;
            engine = engine.with_initial_messages(resumed_messages.clone());
            let store = SessionStore::open(path).map_err(RuyError::Config)?;
            engine = engine.with_session(store);
            active_session_path = Some(path.clone());
        } else {
            let session_path = explicit_session.or_else(new_auto_session_path);
            active_session_path = session_path.clone();
            if let Some(path) = session_path
                && let Ok(store) = SessionStore::open(&path)
            {
                let _ = store.append(&SessionRecord::Header {
                    version: 2,
                    model: model_name.clone(),
                    workspace: s.cwd.display().to_string(),
                });
                engine = engine.with_session(store);
            }
        }

        let (cmd_tx, cmd_rx) = mpsc::channel::<UserCommand>(32);
        let (event_tx, event_rx) = mpsc::channel::<AgentEvent>(256);
        let engine_task = runtime.spawn(async move {
            engine.run_loop(cmd_rx, event_tx).await;
        });

        let mut app = AppState::new(
            provider_name,
            model_name,
            s.workspace_name.clone(),
            s.args.reasoning,
        );
        app.web_provider = web_name;
        app.workspace_root = s.cwd.clone();
        app.workspace_files = s.workspace_files.clone();
        app.skills = s.skills.clone();
        app.permission_mode = s.permission_mode;
        app.history = load_prompt_history();
        if !resumed_messages.is_empty() {
            restore_feed_from_messages(&mut app, &resumed_messages);
            app.set_toast(format!(
                "Resumed session ({} messages)",
                resumed_messages.len()
            ));
        }
        if s.config.is_none() {
            app.configured = false;
            app.open_provider_modal();
            app.set_toast("No API key found · select a provider to get started");
        }

        let title = format!("tab {}", self.next_num);
        self.next_num += 1;
        self.tabs.push(TabContext {
            title,
            custom_title: false,
            session_path: active_session_path,
            app,
            cmd_tx,
            event_rx,
            engine_task,
        });
        self.active = self.tabs.len() - 1;
        if self.tabs.len() > 1 {
            let num = self.active + 1;
            self.active_tab_mut()
                .app
                .set_toast(format!("Opened tab {num} · Alt+1..9 switch"));
        }
        self.sync_tab_badges();
        self.save_state();
        Ok(())
    }

    /// Closes the active tab; returns `true` if it was the last tab (caller should exit).
    pub fn close_active(&mut self) -> bool {
        self.close_at(self.active)
    }

    /// Closes the tab at `idx`; returns `true` if it was the last tab (caller should exit).
    pub fn close_at(&mut self, idx: usize) -> bool {
        if self.tabs.len() <= 1 || idx >= self.tabs.len() {
            return self.tabs.len() <= 1;
        }
        let removed = self.tabs.remove(idx);
        drop(removed.cmd_tx);
        removed.engine_task.abort();
        if self.active > idx || self.active >= self.tabs.len() {
            self.active = self.active.saturating_sub(1).min(self.tabs.len() - 1);
        }
        self.sync_tab_badges();
        self.save_state();
        let remaining = self.tabs.len();
        self.active_tab_mut()
            .app
            .set_toast(format!("Closed tab ({remaining} remaining)"));
        false
    }

    pub fn rename_tab(&mut self, idx: usize, title: String) {
        if let Some(tab) = self.tabs.get_mut(idx) {
            tab.title = title.clone();
            tab.custom_title = true;
            self.sync_tab_badges();
            self.save_state();
            self.active_tab_mut()
                .app
                .set_toast(format!("Renamed tab {} to '{title}'", idx + 1));
        }
    }

    pub fn switch_to(&mut self, idx: usize) {
        if idx < self.tabs.len() && idx != self.active {
            self.active = idx;
            self.tabs[self.active].app.needs_clear = true;
            self.sync_tab_badges();
            self.save_state();
        }
    }

    pub fn next_tab(&mut self) {
        if self.tabs.len() > 1 {
            self.active = (self.active + 1) % self.tabs.len();
            self.tabs[self.active].app.needs_clear = true;
            self.sync_tab_badges();
            self.save_state();
        }
    }

    pub fn prev_tab(&mut self) {
        if self.tabs.len() > 1 {
            self.active = (self.active + self.tabs.len() - 1) % self.tabs.len();
            self.tabs[self.active].app.needs_clear = true;
            self.sync_tab_badges();
            self.save_state();
        }
    }

    /// Drains engine events & queued prompts across ALL tabs concurrently.
    pub fn poll_all(&mut self) -> bool {
        let mut dirty = false;
        for tab in &mut self.tabs {
            while let Ok(ev) = tab.event_rx.try_recv() {
                tab.app.handle_agent_event(ev);
                dirty = true;
            }
            if let Some(cmd) = tab.app.pop_next_queued() {
                let _ = tab.cmd_tx.try_send(cmd);
                dirty = true;
            }
            if !tab.custom_title
                && let Some(FeedItem::User(first)) =
                    tab.app.feed.iter().find(|i| matches!(i, FeedItem::User(_)))
            {
                let short: String = first
                    .split_whitespace()
                    .take(3)
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(18)
                    .collect();
                if !short.is_empty() {
                    tab.title = short;
                    tab.custom_title = true;
                    dirty = true;
                }
            }
        }
        if dirty {
            self.sync_tab_badges();
            self.save_state();
        }
        dirty
    }

    pub fn sync_tab_badges(&mut self) {
        let badges: Vec<TabBadge> = self
            .tabs
            .iter()
            .enumerate()
            .map(|(i, t)| TabBadge {
                index: i + 1,
                title: t.title.clone(),
                active: i == self.active,
                busy: t.app.is_busy(),
                needs_approval: t.app.pending_approval.is_some(),
            })
            .collect();
        if let Some(active) = self.tabs.get_mut(self.active) {
            active.app.tab_badges = badges;
        }
    }

    pub fn shutdown_all(self) {
        self.save_state();
        for tab in self.tabs {
            drop(tab.cmd_tx);
            tab.engine_task.abort();
        }
    }
}
