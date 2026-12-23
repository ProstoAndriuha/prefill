FROM rust:1-slim AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY apps/notes-api apps/notes-api
RUN cargo build --release -p notes-api

FROM debian:stable-slim
# CA certificates support HTTPS and Python runs the embedded Gutenberg catalog parser.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates python3 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 app
COPY --from=build /src/target/release/notes-api /usr/local/bin/notes-api
USER app
EXPOSE 8080
CMD ["notes-api"]
