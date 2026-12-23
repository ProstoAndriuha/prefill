export type ShareRevision = {
  id: string;
  owner_key: string;
  token: string;
  revision: number;
};

export type PublishShareResult<T extends ShareRevision> =
  | { ok: true; share: T }
  | { ok: false; conflict: boolean; error: unknown };

export function isShareConflictError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const err = e as { status?: number; code?: string };
  return err.status === 409 && err.code === "share_conflict";
}

/**
 * Publish an updated encrypted snapshot with an optimistic `expected_revision` precondition so
 * an older in-flight update cannot silently overwrite a newer published snapshot.
 */
export async function publishShareSnapshot<T extends ShareRevision>(opts: {
  share: T;
  encryptSnapshot: (share: T) => Promise<string>;
  updateShare: (id: string, body: { ciphertext: string; expected_revision: number }) => Promise<T>;
}): Promise<PublishShareResult<T>> {
  try {
    const ciphertext = await opts.encryptSnapshot(opts.share);
    const updated = await opts.updateShare(opts.share.id, {
      ciphertext,
      expected_revision: opts.share.revision,
    });
    return { ok: true, share: updated };
  } catch (error) {
    return { ok: false, conflict: isShareConflictError(error), error };
  }
}
