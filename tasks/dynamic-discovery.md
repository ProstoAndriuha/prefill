# Prefill Books dynamic discovery

## How access works

Books sends authenticated searches to `/drive/api/books/search`. The gateway asks the selected catalog for public metadata and returns a page of results. The browser never receives provider credentials. A book with `can_read` can be fetched through `/drive/api/books/file/{source}/{id}`. Borrowing-only and metadata-only results link to the source. Covers use `/drive/api/books/cover/{source}/{id}` where supported.

Read now and Add to library import the selected EPUB into the existing encrypted Drive storage. Reading progress, annotations and the saved cover are encrypted in a separate reading record. Reopening a saved edition uses Drive and its existing reading record. An explicitly downloaded book can also be opened offline. The public catalog gateway never stores private reading records.

## Cache and traffic

Drive instances share a PostgreSQL cache for public catalog results, EPUBs and covers. The cache holds up to 2,048 entries and 512 MiB of response data. EPUB responses are limited to 32 MiB, covers to 2 MiB and search pages to 1 MiB. Search pages are fresh for 15 minutes and can serve stale data for 24 hours after expiry during temporary failures. EPUBs and covers are fresh for 24 hours with a further 7 days of stale fallback.

Cache keys are SHA-256 digests of the request and provider configuration. Gutenberg search keys also include the catalog version. The cache stores no account identifiers or reading records. PostgreSQL leases let concurrent requests for the same key share one fetch across instances. Connections are released before contacting providers. A failed fetch can serve valid stale data during backoff. A missing result clears old bytes and is cached for five minutes. An expired lease discards old bytes when another worker takes over. Entries may be evicted earlier to enforce capacity.

Provider pacing and backoff are shared across instances. Uncached requests are spaced at least one second apart per provider and request type. Cover requests can reserve a slot up to 20 seconds ahead. GitHub search is limited to 10 requests per minute and file requests to 60 per hour. Each signed-in account is limited to 240 gateway requests per minute across instances. User limit keys are hashed. Responses carry `X-Prefill-Catalog-Cache` with `hit`, `miss` or `stale`. Rate-limit responses include `Retry-After`. Browser responses use `private, no-store` so the encrypted Drive copy remains the durable personal copy.

All Drive instances must use the same `DATABASE_URL` and `DATABASE_SCHEMA`. If the cache database is unavailable, the gateway returns an error without contacting providers. Restarting an instance preserves cached responses and shared limits. The database cache contains public material and does not count as a user's Drive storage.

## Gutenberg catalog operations

Gutenberg search uses a bundled snapshot of 77,728 EPUB records immediately, including when PostgreSQL has no published snapshot yet. The index includes only records marked public domain in the USA. Search stays local and makes no upstream requests. A selected EPUB and its cover are fetched from the ODU mirror on a cache miss. The Drive copy and its private reading record remain the durable personal copies.

Drive replicas poll PostgreSQL every 60 seconds for a published catalog version. A changed version is validated and swapped into memory. Search cache keys include the catalog version. Unchanged content retains its version, and the EPUB and cover caches remain reusable. Local catalog membership is checked before cached EPUBs and covers are served.

The first refresh is due seven days after migration. After each success the next refresh is due seven days later. A PostgreSQL lease permits one replica to download and build the catalog. The lease lasts 30 minutes and work times out after 25 minutes. The source is the [public RDF archive](https://mirror.cs.odu.edu/gutenberg-epub/feeds/rdf-files.tar.bz2). Downloads are bounded to 256 MiB, redirects are rejected, and the parser bounds archive expansion. The published snapshot includes the compressed index, source URL, archive SHA-256, record count and publication time. Publication is atomic. Failed downloads or validation retain the last good snapshot and retry with exponential backoff and jitter, beginning near five minutes and capped near six hours.

Set `PREFILL_GUTENBERG_REFRESH_ENABLED=false` in the Drive service configuration to stop downloads on that replica. It still loads published versions. Leave the setting enabled on at least one replica for automatic refresh. The container images include Python 3 for the embedded RDF parser. Non-container installations need Python 3 on the service's PATH and writable temporary space for the archive and generated index.

The database table `gutenberg_catalog` contains operational status. To request an earlier refresh, connect to the Drive database with its schema selected and run the following statement. An active lease remains protected.

```sql
UPDATE gutenberg_catalog SET next_refresh_at = now() WHERE singleton;
```

Inspect `published_at`, `next_refresh_at`, `records`, `source_sha256`, `failures` and `last_error` to verify operation. The next poll claims a due refresh. If a published snapshot fails validation, replicas retain their in-memory last good copy and a later successful refresh can replace the damaged snapshot. The bundled index remains available after a restart.

For an optional self-hosted Gutendex instance, set `GUTENDEX_BASE_URL` in the Drive service configuration. The gateway validates the URL at startup. Use HTTPS for remote hosts and keep provider access within the network egress policy. The local index remains the fallback during upstream failures.

Open Library searches and Standard Ebooks requests remain subject to their providers' availability and quotas. Results preserve borrowing restrictions. Standard Ebooks packaging checks repository identity and public-domain licensing. Verify rights in the reader's jurisdiction.

To rebuild the bundled fallback from a previously downloaded archive, run the following from the repository root.

```sh
python3 scripts/build-gutenberg-index.py /path/to/rdf-files.tar.bz2
cargo test --locked -p notes-api discovery
cargo build --locked
```

The script writes the compressed index and provenance file under `prefill-notes/apps/notes-api/src/discovery/`. Review both changes before shipping. The archive is not included in the repository. The same parser runs during scheduled refreshes without rebuilding the service.

## Verification

Run `cargo test --locked -p notes-api discovery` and `cargo build --locked` from the repository root. The gateway tests cover cache hits, expiry, coalescing, bounded entries, stale fallback, independent provider backoff, input validation and Retry-After. The local browser tests exercise discovery, saving and reopening through Drive.

The refresh integration test requires Python 3 and a disposable PostgreSQL database with permission to create and drop schemas. Set `PREFILL_DISCOVERY_TEST_DATABASE_URL` and run the following command.

```sh
cargo test --locked -p notes-api postgres_refresh_publish_and_propagate -- --ignored
```

The test exercises lease contention, publication, replica reload, failed refresh and recovery from a damaged snapshot. Set `PREFILL_GUTENBERG_TEST_ARCHIVE` to a local RDF archive to run the same test against the full export.

The shared cache integration test uses the same database variable and creates an isolated schema.

```sh
cargo test --locked -p notes-api discovery::shared::tests::postgres_shared_leases_stale_and_eviction -- --ignored
node scripts/check-books-shared-cache.mjs
```

The last command requires the preview database container.
