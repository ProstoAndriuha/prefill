-- Prefill Code initial schema (executed with search_path = prefill_code)

CREATE TABLE IF NOT EXISTS github_installations (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL,
    installation_id   BIGINT NOT NULL UNIQUE,
    account_login     TEXT NOT NULL,
    account_type      TEXT NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gh_install_user ON github_installations(user_id);

CREATE TABLE IF NOT EXISTS repos (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL,
    installation_id   BIGINT REFERENCES github_installations(installation_id) ON DELETE SET NULL,
    github_repo_id    BIGINT NOT NULL,
    full_name         TEXT NOT NULL,
    default_branch    TEXT NOT NULL DEFAULT 'main',
    private           BOOLEAN NOT NULL DEFAULT true,
    setup_script      TEXT,
    env_ciphertext    BYTEA,
    env_nonce         BYTEA,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, github_repo_id)
);

CREATE TABLE IF NOT EXISTS user_providers (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL,
    provider          TEXT NOT NULL,
    label             TEXT NOT NULL DEFAULT 'default',
    key_ciphertext    BYTEA NOT NULL,
    key_nonce         BYTEA NOT NULL,
    base_url          TEXT,
    default_model     TEXT,
    is_default        BOOLEAN NOT NULL DEFAULT false,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, provider, label)
);

CREATE TABLE IF NOT EXISTS runners (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL,
    name              TEXT NOT NULL,
    token_hash        BYTEA NOT NULL UNIQUE,
    status            TEXT NOT NULL DEFAULT 'offline',
    os_arch           TEXT,
    ruy_version       TEXT,
    last_seen_at      TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_runners_user ON runners(user_id);

CREATE TABLE IF NOT EXISTS threads (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL,
    repo_id           UUID REFERENCES repos(id) ON DELETE SET NULL,
    title             TEXT NOT NULL DEFAULT 'New thread',
    base_branch       TEXT NOT NULL DEFAULT 'main',
    branch_name       TEXT,
    runner_mode       TEXT NOT NULL DEFAULT 'agent37',
    sandbox_provider  TEXT,
    sandbox_id        TEXT,
    sandbox_state     TEXT NOT NULL DEFAULT 'none',
    runner_id         UUID REFERENCES runners(id) ON DELETE SET NULL,
    agent_state       TEXT NOT NULL DEFAULT 'idle',
    provider          TEXT NOT NULL DEFAULT 'anthropic',
    model             TEXT NOT NULL DEFAULT 'claude-sonnet-4-5',
    reasoning_effort  TEXT NOT NULL DEFAULT 'low',
    permission_mode   TEXT NOT NULL DEFAULT 'auto_approve',
    pr_url            TEXT,
    pr_number         INT,
    total_input_tok   BIGINT NOT NULL DEFAULT 0,
    total_output_tok  BIGINT NOT NULL DEFAULT 0,
    total_cache_tok   BIGINT NOT NULL DEFAULT 0,
    sandbox_active_s  BIGINT NOT NULL DEFAULT 0,
    last_active_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_threads_user_updated ON threads(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_idle_reap ON threads(sandbox_state, last_active_at)
    WHERE sandbox_state = 'running';

CREATE TABLE IF NOT EXISTS thread_events (
    id                BIGSERIAL PRIMARY KEY,
    thread_id         UUID NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    seq               BIGINT NOT NULL,
    kind              TEXT NOT NULL,
    payload           JSONB NOT NULL,
    r2_key            TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (thread_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_thread_events_replay ON thread_events(thread_id, seq);

CREATE TABLE IF NOT EXISTS credit_ledger (
    id                BIGSERIAL PRIMARY KEY,
    user_id           UUID NOT NULL,
    thread_id         UUID REFERENCES threads(id) ON DELETE SET NULL,
    entry_type        TEXT NOT NULL,
    amount_micros     BIGINT NOT NULL,
    metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON credit_ledger(user_id, created_at DESC);
