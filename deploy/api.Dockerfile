FROM rust:1-slim AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY prefill-api prefill-api
COPY service-config service-config
COPY prefill-accounts/crates prefill-accounts/crates
COPY prefill-compute prefill-compute
COPY prefill-backend prefill-backend
COPY prefill-object-store prefill-object-store
COPY prefill-accounts/apps/accounts-api prefill-accounts/apps/accounts-api
COPY prefill-notes/apps/notes-api prefill-notes/apps/notes-api
COPY prefill-drive/apps/drive-api prefill-drive/apps/drive-api
COPY prefill-journal/apps/journal-api prefill-journal/apps/journal-api
COPY prefill-tasks/apps/tasks-api prefill-tasks/apps/tasks-api
COPY prefill-code/apps/code-api prefill-code/apps/code-api
RUN cargo build --locked --release -p prefill-api

FROM debian:stable-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/prefill-api /usr/local/bin/
USER 10001:10001
ENTRYPOINT ["prefill-api"]
CMD ["/config/accounts.env", "/config/notes.env", "/config/drive.env", "/config/journal.env", "/config/tasks.env", "/config/code.env"]
