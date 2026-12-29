# Shared cloud compute

All compute-producing services must connect to the same Postgres database and call
`initialize` at startup. Reserve before starting a provider resource, mark it running
after startup, and call `finish` only after the provider confirms it has stopped.
Local runners do not use this ledger. The caller must enforce the returned deadline
and reconcile failed provider operations. The advisory lock serializes reservations
and settlements per account across applications.

Reservations hold the entire allowed runtime, weighted by machine size. Settlement
charges elapsed seconds, releases unused capacity, and writes billable overage seconds
to the transactional outbox. Accounts delivers the outbox to Polar. Overages require
a live opt-in and a positive cap. A cent permits 900 weighted seconds at $0.04/hour.
The Code reaper rechecks entitlements, stops at deadlines or after five idle minutes,
and stops if entitlement checks fail. Provider stop failures are retried.

Disk slots include active and sleeping environments. Sleeping disks carry their
retention deadline. The current provider interface has no verified backup or snapshot
operation, so only temporary workspaces with explicit deletion consent are destroyed at expiry. Other disks remain available for recovery and continue to occupy a slot.
Users can explicitly delete a sleeping thread to destroy its disk. Automatic
destruction requires a verified backup or explicit deletion consent.

A provider create timeout may have created a VM without returning its ID. Such a
reservation remains held for operator reconciliation. Find the provider resource
using the thread's `prefill-<short-id>` name, stop or delete it, and settle the run
only after confirming its state. Do not release a reservation blindly.

Run the database integration test against an isolated database with
`COMPUTE_TEST_DATABASE_URL` set. Without it, the Postgres test is skipped.
