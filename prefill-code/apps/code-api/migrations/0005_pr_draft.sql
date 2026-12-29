ALTER TABLE threads
    ADD COLUMN pr_draft_ciphertext BYTEA,
    ADD COLUMN pr_draft_nonce BYTEA,
    ADD COLUMN pr_snapshot_ciphertext BYTEA,
    ADD COLUMN pr_snapshot_nonce BYTEA,
    ADD CONSTRAINT pr_draft_encryption_pair CHECK ((pr_draft_ciphertext IS NULL) = (pr_draft_nonce IS NULL)),
    ADD CONSTRAINT pr_snapshot_encryption_pair CHECK ((pr_snapshot_ciphertext IS NULL) = (pr_snapshot_nonce IS NULL));
