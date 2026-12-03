# KhanehYar 0.21.0 installer r3

Installer-only continuation of KY-032 after the owner-observed successful
restored-copy rehearsal on 2026-12-03 at 10:25:12Z. Application, API, migrations,
management web and the approved preview build remain byte-for-byte unchanged:
`KY032-v0.21.0-4e2e4a2d84d2`, PWA 0.21.0 and management web 0.4.4.

The server's current supported starting point is PWA 0.19.0, management web
0.4.3, exact API BASELINE and schema 0042, with the retained notification 0.20.0
`failed-before-activation` journal and its protected backup. R3 requires the
private successful `r2-rehearsal-20261203T102512Z-*.json` report: exact original
release hashes, baseline, MIGRATED result and successful temporary database and
override cleanup must all match. It refuses incomplete or unexpected evidence.

The real pg_dump/pg_restore round trip compacts the dropped-column ordinal gaps
in inventory_items and otp_codes. R3 reconstructs only those two positions in
the temporary restore's in-memory verification metadata. It retains both
original full schema pins and the exact legacy-name profile from r2. Live
verification and migration never receive the ordinal overlay; no schema or
data conversion is performed to accommodate that representation difference.

Under the canonical release/management locks, R3 runs every original fresh
notification preflight check in a separate private attempt state. The failed
canonical journal stays in place until those checks pass. The new protected
backup receives the exact previous journal, successful report and hash-bound
transition provenance before the canonical journal is atomically replaced.
Old backups, diagnostics, stage trees and private settings are retained.
The new stage suffix is unique and recorded for same-release resume.

The unchanged official notification lifecycle then builds offline using the
installed dependencies, pauses services, takes a fresh protected backup,
restores and rehearses 0043 again, verifies the live baseline, and only then
applies that additive migration and activates the prerequisite. The unchanged
official visual lifecycle then installs PWA 0.21.0 / management web 0.4.4.
No automatic production database restore or downgrade is attempted.

An interrupted r3 preflight may make a new fully checked attempt with another
protected backup, preserving the entire journal chain. An activated r3 attempt
uses its original native resume path and persisted stage suffix. Unexpected
phases or a live schema change stop for review; no retained state is deleted.

Validation evidence is in verification.json. It distinguishes the real native
PostgreSQL archive/migration tests, isolated native Linux locks and local
filesystem/preflight tests from stubbed Docker/systemd transport. No production
Docker/systemd installation is claimed by these checks. The initial test-harness
SQLite cleanup and temporary-filesystem capacity errors were corrected and the
affected suites rerun successfully. Frontend/copy/build results are inherited
from the immutable application release; no application source or preview changed.

The desktop/mobile test handoff and owner's installation authorization remain
in the shared KY-032 handoff. The same two self-contained HTML previews are
included in this revision for Chrome/Edge on a computer and a JavaScript-capable
browser on a real phone. Their data stays in memory and production API access
is blocked. Preview delivery is not a claim of physical-phone or screen-reader
acceptance. No material application candidate changes require new approval.

Download install.sh from the exact r3 tag and verify SHA256SUMS before execution.
The bootstrap verifies the archive SHA-256 before extraction and execution.
Use only the measured commands delivered with the verified release. Each full
VNC command is at most 400 characters. A successful run ends with:

`RECOVERY COMPLETE r3: PWA 0.21.0 / management web 0.4.4; API/schema and protected identity verified.`

Retain all protected backup/log paths. On failure send the final console output;
do not delete journals or restore/downgrade the production database. Publication
is separate from owner VNC execution and confirmed installed verification.
