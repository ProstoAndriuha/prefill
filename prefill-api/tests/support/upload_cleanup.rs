//! Run the same interleavings against each service's own router, Postgres
//! schema, object-store client and account ledger. No sleep-based ordering.
use super::{cookie, serve, usage_out, Harness};
use crate::{blobs, s3::ObjectStore};
use axum::{extract::State, http::StatusCode, routing::head, Router};
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst},
    Arc,
};
use tokio::{
    sync::Notify,
    time::{timeout, Duration},
};
use uuid::Uuid;

#[derive(Default)]
struct Bucket {
    deleted: AtomicBool,
    deletes: AtomicUsize,
    fail: AtomicBool,
    pause_head: AtomicBool,
    pause_delete: AtomicBool,
    entered: Notify,
    resume: Notify,
}

impl Bucket {
    async fn pause(&self, flag: &AtomicBool) {
        if flag.swap(false, SeqCst) {
            self.entered.notify_one();
            self.resume.notified().await;
        }
    }
}

async fn size(State(b): State<Arc<Bucket>>) -> (StatusCode, &'static str) {
    b.pause(&b.pause_head).await;
    if b.deleted.load(SeqCst) {
        (StatusCode::NOT_FOUND, "")
    } else {
        (StatusCode::OK, "data")
    }
}

async fn delete(State(b): State<Arc<Bucket>>) -> StatusCode {
    b.deletes.fetch_add(1, SeqCst);
    b.pause(&b.pause_delete).await;
    if b.fail.load(SeqCst) {
        return StatusCode::SERVICE_UNAVAILABLE;
    }
    b.deleted.store(true, SeqCst);
    StatusCode::NO_CONTENT
}

struct Upload {
    h: Harness,
    bucket: Arc<Bucket>,
    id: Uuid,
}

impl Upload {
    async fn expired() -> Option<Self> {
        let bucket = Arc::new(Bucket::default());
        let addr = serve(
            Router::new()
                .route("/{*key}", head(size).delete(delete))
                .with_state(bucket.clone()),
        )
        .await;
        let store = Arc::new(ObjectStore::at(&format!("http://{addr}")));
        let h = Harness::with_store(1000, 0, Some(store)).await?;
        let u = Self {
            h,
            bucket,
            id: Uuid::new_v4(),
        };
        u.reserve().await;
        let n = sqlx::query("UPDATE blobs SET created_at=now()-interval '61 minutes' WHERE id=$1")
            .bind(u.id)
            .execute(&u.h.state.db)
            .await
            .unwrap();
        assert_eq!(n.rows_affected(), 1);
        Some(u)
    }

    async fn reserve(&self) {
        let res = self
            .h
            .http
            .post(format!("{}/api/blobs", self.h.api))
            .header("cookie", cookie())
            .json(&serde_json::json!({"id":self.id,"size":4}))
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
    }

    async fn commit(&self) -> reqwest::Response {
        self.h
            .http
            .post(format!("{}/api/blobs/{}/commit", self.h.api, self.id))
            .header("cookie", cookie())
            .send()
            .await
            .unwrap()
    }

    async fn reap(&self) -> u64 {
        blobs::reap_pending(&self.h.state, self.h.state.store.as_ref().unwrap())
            .await
            .unwrap()
    }

    // Wait until the competing handler is actually queued on this schema's
    // upload or owner row, not just scheduled on the Tokio runtime.
    async fn unblock_when_contended(&self) {
        loop {
            let waiting: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM pg_locks
                WHERE relation IN ('blobs'::regclass, 'members'::regclass) AND cardinality(pg_blocking_pids(pid)) > 0)",
            )
            .fetch_one(&self.h.state.db)
            .await
            .unwrap();
            if waiting {
                break;
            }
            tokio::task::yield_now().await;
        }
        self.bucket.resume.notify_one();
    }

    async fn check(&self, deleted: bool, attempts: usize) {
        assert_eq!(self.bucket.deleted.load(SeqCst), deleted);
        assert_eq!(self.bucket.deletes.load(SeqCst), attempts);
        assert_eq!(self.h.stored().await, if deleted { 0 } else { 4 });
        let ledger = self.h.ledger.lock().unwrap();
        assert_eq!(usage_out(&ledger)["app_used"], if deleted { 0 } else { 4 });
        assert_eq!(
            ledger.calls.iter().filter(|s| *s == "release 4").count(),
            usize::from(deleted)
        );
    }
}

#[tokio::test]
async fn confirmation_wins_while_worker_has_stale_candidate() {
    let Some(u) = Upload::expired().await else {
        return;
    };
    u.bucket.pause_head.store(true, SeqCst);
    timeout(Duration::from_secs(8), async {
        let (res, n, ()) = tokio::join!(
            u.commit(),
            async {
                u.bucket.entered.notified().await;
                u.reap().await
            },
            u.unblock_when_contended()
        );
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(n, 0);
    })
    .await
    .unwrap();
    assert_eq!(u.commit().await.status(), StatusCode::OK);
    u.check(false, 0).await;
}

#[tokio::test]
async fn cleanup_wins_and_late_confirmation_must_retry() {
    let Some(u) = Upload::expired().await else {
        return;
    };
    u.bucket.pause_delete.store(true, SeqCst);
    timeout(Duration::from_secs(8), async {
        let (n, res, ()) = tokio::join!(
            u.reap(),
            async {
                u.bucket.entered.notified().await;
                u.commit().await
            },
            u.unblock_when_contended()
        );
        assert_eq!(n, 1);
        assert_eq!(res.status(), StatusCode::CONFLICT);
        assert_eq!(
            res.json::<serde_json::Value>().await.unwrap()["error"],
            "upload_missing"
        );
    })
    .await
    .unwrap();
    assert_eq!(u.reap().await, 0);
    u.check(true, 1).await;
    u.reserve().await;
}

#[tokio::test]
async fn renewal_invalidates_an_already_scanned_candidate() {
    let Some(u) = Upload::expired().await else {
        return;
    };
    let state = &u.h.state;
    // Pause between the candidate scan and the worker's claim.
    let (user, id): (Uuid, Uuid) = sqlx::query_as(
        "SELECT user_id, id FROM blobs WHERE NOT committed AND created_at < now() - interval '60 minutes'",
    )
    .fetch_one(&state.db)
    .await
    .unwrap();
    u.reserve().await;
    assert!(
        !blobs::reap_candidate(state, state.store.as_ref().unwrap(), user, id)
            .await
            .unwrap()
    );
    u.check(false, 0).await;
    assert_eq!(u.commit().await.status(), StatusCode::OK);
}

#[tokio::test]
async fn abandoned_upload_retains_quota_until_delete_succeeds() {
    let Some(u) = Upload::expired().await else {
        return;
    };
    u.bucket.fail.store(true, SeqCst);
    assert_eq!(u.reap().await, 0);
    u.check(false, 1).await;
    u.bucket.fail.store(false, SeqCst);
    assert_eq!(u.reap().await, 1);
    assert_eq!(u.reap().await, 0);
    u.check(true, 2).await;
}

#[tokio::test]
async fn two_workers_only_delete_and_release_once() {
    let Some(u) = Upload::expired().await else {
        return;
    };
    u.bucket.pause_delete.store(true, SeqCst);
    timeout(Duration::from_secs(8), async {
        let (first, second, ()) = tokio::join!(
            u.reap(),
            async {
                u.bucket.entered.notified().await;
                u.reap().await
            },
            u.unblock_when_contended()
        );
        assert_eq!((first, second), (1, 0));
    })
    .await
    .unwrap();
    u.check(true, 1).await;
}
