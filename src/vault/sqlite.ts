// src/vault/sqlite.ts — WAL-safe, read-only SQLite access (no new native
// dependency). See: design.md D3, D13, D14 (superseded on snapshotting by
// snapshot-a-live-store-atomically design.md D1-D3),
// specs/agent-session-index/spec.md (WAL-safe read-only SQLite access),
// docs/research/20260528-cmux-vault-mechanism.md §4,§7.
//
// ENGINE (D14): PREFER the in-process `node:sqlite` built-in (native row values);
// fall back to the host `sqlite3` CLI only when it is unavailable. The CLI's
// `-json` output formatter is pathologically slow (30s+ of CPU) for sessions with
// large message blobs (e.g. embedded diffs), which blew past the query timeout
// and surfaced as "Session not found" for big sessions; `node:sqlite` reads the
// same rows in ~20ms. The static query is passed as a single argv element to
// `execFile` (CLI path) — no shell, no interpolation, no injection.
//
// SNAPSHOT: the ENGINE takes the snapshot — SQLite's Online Backup API in process,
// a read-only `VACUUM INTO` on the CLI — into a temp dir we then query. Both run
// inside a read transaction, so a concurrent write, checkpoint or vacuum is
// included or excluded as a unit. We do NOT read the live store in place, and we
// do NOT assemble a snapshot from separately-timed copies of the base file and its
// `-wal`/`-shm` sidecars: no ordering of those copies is safe, because the store
// can checkpoint and vacuum between any two of them, yielding a snapshot that
// passes `integrity_check` while missing a row that was there the whole time.
// A snapshot that cannot be taken reports `db-unreachable`/`query-error`; it is
// never an empty result, which is the failure this mechanism exists to remove.
//
// PERF: a backup copies only the store's LIVE pages and `VACUUM INTO` writes a
// compacted copy, so neither pays for free space — which matters for a multi-GB
// store (OpenCode's exceeds 1 GB). The copy-on-write clone that used to make the
// file copy cheap is gone with it — nothing in this module copies a store now.

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { type FsPresence, presenceFromAccessError } from "../utils/fsPresence";
import { messageOf } from "../worktree/errorMessage";
import { type BorrowOptions, type SnapshotLease, SnapshotPool } from "./snapshotPool";

const execFileAsync = promisify(execFile);

/** Capability probe — short, since a missing/old `sqlite3` should fail fast. */
const PROBE_TIMEOUT_MS = 2000;
/** Per-query cap so a hung `sqlite3` can't stall the vault list. */
const QUERY_TIMEOUT_MS = 5000;
/** Cap for the snapshot step — a backup of a multi-GB store needs headroom. */
const SNAPSHOT_TIMEOUT_MS = 30000;
/** Pages per backup step — small enough that the deadline is checked often, large
 *  enough that stepping does not dominate the copy. */
const SNAPSHOT_PAGES_PER_STEP = 256;
/** `sqlite3 -json` output is bounded by the readers' LIMITs; keep headroom. */
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

/** `no-db` means the database file is CONFIRMED not there. A path that could not
 *  be reached at all — a directory denying access, an I/O error, a dead mount —
 *  is `db-unreachable`, because "I could not look" is not "it is not there"
 *  (tell-an-absent-session-from-an-unknown-one D6). */
export type SqliteStatus = "ok" | "no-db" | "db-unreachable" | "no-sqlite3" | "query-error";

/** What a presence check could establish about the database file. The scanners in
 *  the readers ask the same question, so the answer has one owner. */
export type SqlitePresence = FsPresence;
export { presenceFromAccessError };

export interface SqliteResult {
  rows: Record<string, unknown>[];
  status: SqliteStatus;
  /** Populated only for `query-error`. */
  error?: string;
}

export interface SqliteSnapshot {
  /** Run one static query against the same disposable WAL-aware snapshot. */
  query(sql: string): Promise<SqliteResult>;
}

export type SqliteSnapshotResult<T> =
  | { status: "ok"; value: T }
  | { status: Exclude<SqliteStatus, "ok">; error?: string };

/** Injectable IO surface — tests stub this to avoid real fs / child_process. */
export interface SqliteDeps {
  exec(file: string, args: string[], options: { timeout: number }): Promise<{ stdout: string; stderr: string }>;
  exists(p: string): Promise<boolean>;
  /**
   * Presence WITH the reason a check failed, which `exists` collapses. Optional:
   * a dep set that supplies only `exists` keeps today's behaviour, where anything
   * other than "present" reads as absent (D6).
   */
  access?(p: string): Promise<SqlitePresence>;
  mkdtemp(): Promise<string>;
  rmrf(dir: string): Promise<void>;
  /**
   * Whether the in-process `node:sqlite` engine is usable. Defaults to a
   * memoized real probe. Used only as a fallback when the `sqlite3` CLI is
   * absent (typically Windows). Tests stub it to isolate the CLI path.
   */
  hasNodeSqlite?(): Promise<boolean>;
  /**
   * Query the copied DB with `node:sqlite` instead of the CLI. Defaults to the
   * real engine. Tests stub it to avoid touching a real sqlite file.
   */
  runNodeQuery?(dbCopy: string, sql: string): Promise<SqliteResult>;
  /**
   * Query the LIVE store read-only with `node:sqlite` (`queryLiveSqlite`).
   * Defaults to the real engine on a worker; tests stub it to observe the call.
   */
  runLiveQuery?(dbPath: string, sql: string): Promise<SqliteResult>;
  /**
   * Produce a point-in-time snapshot of the live store at `dest`. Defaults to the
   * real engine. Throws on any failure — a snapshot that could not be taken must
   * never be mistaken for a store that is empty (D2).
   */
  snapshot?(dbPath: string, dest: string): Promise<void>;
  /** Wall clock for the snapshot, in ms. Defaults to `SNAPSHOT_TIMEOUT_MS`; tests
   *  lower it to drive the real deadline through the real progress callback. */
  snapshotTimeoutMs?: number;
  /** Called between real backup steps, with the step number. Production omits it;
   *  it exists so a test can act while a snapshot is genuinely in flight, which
   *  is the only way to prove the atomicity claim rather than assume it. */
  onSnapshotProgress?(step: number): void;
  /**
   * Where snapshots are borrowed from. Defaults to one pool per dep set, which in
   * production means one process-wide pool: the same store is snapshotted once and
   * reused while its stamp holds (reuse-a-snapshot-while-the-store-is-unchanged D5).
   */
  pool?: SnapshotPool;
}

/** One pool per dep set. Production always passes `defaultDeps`, so it gets exactly
 *  one; a test that brings its own `mkdtemp`/`rmrf` gets a pool that honours them. */
const poolsByDeps = new WeakMap<SqliteDeps, SnapshotPool>();

function poolFor(deps: SqliteDeps): SnapshotPool {
  if (deps.pool) {
    return deps.pool;
  }
  let pool = poolsByDeps.get(deps);
  if (!pool) {
    pool = new SnapshotPool({ mkdtemp: () => deps.mkdtemp(), rmrf: (dir) => deps.rmrf(dir) });
    poolsByDeps.set(deps, pool);
  }
  return pool;
}

/** Extension shutdown: no retained snapshot outlives the host that made it. */
export async function disposeSnapshotPool(): Promise<void> {
  await poolFor(defaultDeps).dispose();
}

async function defaultAccess(p: string): Promise<SqlitePresence> {
  try {
    await fs.access(p);
    return "present";
  } catch (err) {
    return presenceFromAccessError(err);
  }
}

const defaultDeps: SqliteDeps = {
  exec: (file, args, options) =>
    execFileAsync(file, args, { timeout: options.timeout, maxBuffer: MAX_BUFFER_BYTES }).then(({ stdout, stderr }) => ({
      stdout: stdout.toString(),
      stderr: stderr.toString(),
    })),
  exists: async (p) => (await defaultAccess(p)) === "present",
  access: defaultAccess,
  mkdtemp: () => fs.mkdtemp(path.join(os.tmpdir(), "at-vault-")),
  rmrf: (dir) => fs.rm(dir, { recursive: true, force: true }),
};

let probePromise: Promise<boolean> | undefined;
let nodeProbePromise: Promise<boolean> | undefined;

/** Reset the memoized capability probes — tests only. */
export function __resetSqliteProbeCache(): void {
  probePromise = undefined;
  nodeProbePromise = undefined;
}

/**
 * Probe once whether `sqlite3` exists AND supports `-json` (older builds don't).
 * `:memory:` avoids touching any file. Memoized: the first caller's `deps.exec`
 * decides the cached result for the process lifetime.
 */
function probeSqlite(deps: SqliteDeps): Promise<boolean> {
  if (!probePromise) {
    probePromise = (async () => {
      try {
        await deps.exec("sqlite3", ["-readonly", "-json", ":memory:", "select 1"], { timeout: PROBE_TIMEOUT_MS });
        return true;
      } catch {
        return false;
      }
    })();
  }
  return probePromise;
}

/**
 * Probe once whether the built-in `node:sqlite` module is importable (Node
 * 22.5+). VS Code's Electron host ships a recent enough Node, but the dynamic
 * import is guarded so an older/locked-down runtime degrades to `no-sqlite3`
 * rather than throwing. Memoized.
 */
function probeNodeSqlite(deps: SqliteDeps): Promise<boolean> {
  if (deps.hasNodeSqlite) {
    return deps.hasNodeSqlite();
  }
  if (!nodeProbePromise) {
    nodeProbePromise = (async () => {
      try {
        const mod = await import("node:sqlite");
        return typeof mod.DatabaseSync === "function";
      } catch {
        return false;
      }
    })();
  }
  return nodeProbePromise;
}

/**
 * How long a worker's connection waits on a lock. One snapshot is read by
 * several workers at once (a detail read fans out its queries), and the first
 * to open a WAL-mode copy briefly holds it exclusively to set up its shared
 * memory; without a busy timeout the others failed with "database is locked".
 */
const QUERY_BUSY_TIMEOUT_MS = 5000;

const QUERY_WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
let DatabaseSync;
try {
  DatabaseSync = require("node:sqlite").DatabaseSync;
} catch (err) {
  parentPort.postMessage({ ok: false, unavailable: true, error: String(err && err.message ? err.message : err) });
}
if (DatabaseSync) {
  let db;
  try {
    db = new DatabaseSync(workerData.file, workerData.readOnly ? { readOnly: true } : {});
    db.exec("PRAGMA busy_timeout = " + workerData.busyTimeoutMs);
    parentPort.postMessage({ ok: true, rows: db.prepare(workerData.sql).all() });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    try { if (db) db.close(); } catch {}
  }
}
`;

type QueryWorkerData = { file: string; sql: string; busyTimeoutMs: number; readOnly: boolean };

export interface OffThreadQueryOptions {
  /**
   * Answer `query-error` after this many ms. Off by default: `node:sqlite`
   * has no interrupt, so a deadline cannot stop the statement — the thread
   * runs it to its end regardless, holding the snapshot file open — and the
   * in-process read this replaced had none either.
   */
  timeoutMs?: number;
  /**
   * Open the file read-only. A snapshot is a disposable copy and is opened
   * read-write so SQLite can replay its WAL; the LIVE store a running agent owns
   * must never be opened for writing (D3), so `queryLiveSqlite` sets this.
   */
  readOnly?: boolean;
  /** Start the worker. Tests replace it to model a runtime without workers. */
  createWorker?: (source: string, workerData: QueryWorkerData) => Worker;
}

/** Set once a worker fails to start, so later reads stop trying. */
let workersUnavailable = false;

/** Reset the worker-availability memo — tests only. */
export function __resetQueryWorkerCache(): void {
  workersUnavailable = false;
}

/** Whether reads fell back to in-process — tests only (the host lane asks it). */
export function __queryWorkersUnavailable(): boolean {
  return workersUnavailable;
}

const defaultCreateWorker = (source: string, workerData: QueryWorkerData): Worker =>
  new Worker(source, { eval: true, workerData });

/**
 * Run `sql` against the snapshot at `file` with `node:sqlite`, on a worker
 * thread.
 *
 * `DatabaseSync` is synchronous: run on the extension host's thread, a query
 * over a large store (OpenCode's passes 1 GB; its session list is correlated
 * subqueries and a LIKE scan) froze every PTY relay and webview message until
 * it returned. The worker owns the connection, and only the rows cross back.
 *
 * A runtime that cannot START a worker gets the old in-process read rather
 * than none, and stops trying; a worker that started and then failed (a query
 * that ran out of memory, say) fails that query only.
 * Never throws.
 */
export function runNodeQueryOffThread(
  file: string,
  sql: string,
  options: OffThreadQueryOptions = {},
): Promise<SqliteResult> {
  const readOnly = options.readOnly === true;
  if (workersUnavailable) {
    return runNodeQueryInProcess(file, sql, readOnly);
  }
  let worker: Worker;
  try {
    worker = (options.createWorker ?? defaultCreateWorker)(QUERY_WORKER_SOURCE, {
      file,
      sql,
      busyTimeoutMs: QUERY_BUSY_TIMEOUT_MS,
      readOnly,
    });
  } catch {
    workersUnavailable = true;
    return runNodeQueryInProcess(file, sql, readOnly);
  }
  const timeoutMs = options.timeoutMs;
  return new Promise<SqliteResult>((resolve) => {
    let settled = false;
    let online = false;
    const finish = (result: SqliteResult | Promise<SqliteResult>): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      void worker.terminate().catch(() => {});
      resolve(result);
    };
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(
            () => finish({ rows: [], status: "query-error", error: `query exceeded ${timeoutMs}ms` }),
            timeoutMs,
          );
    worker.once("online", () => {
      online = true;
    });
    worker.once(
      "message",
      (msg: { ok: true; rows: Record<string, unknown>[] } | { ok: false; error: string; unavailable?: boolean }) => {
        if (msg.ok) {
          finish({ rows: msg.rows.map(normalizeRow), status: "ok" });
        } else if (msg.unavailable) {
          // The engine does not load in a worker on this runtime.
          workersUnavailable = true;
          finish(runNodeQueryInProcess(file, sql, readOnly));
        } else {
          finish({ rows: [], status: "query-error", error: msg.error });
        }
      },
    );
    // The script catches everything a query can throw, and reports an engine
    // that will not load as `unavailable`. An `error` before the worker came
    // online is the runtime refusing workers: read in process, and stop
    // starting them. After it, the worker itself died (out of memory, say) and
    // that is this query's failure — rerunning it on the host thread would
    // bring back the freeze, and could exhaust the host's heap instead.
    worker.once("error", (err) => {
      if (!online) {
        workersUnavailable = true;
        finish(runNodeQueryInProcess(file, sql, readOnly));
        return;
      }
      finish({ rows: [], status: "query-error", error: messageOf(err) });
    });
    worker.once("exit", (code) => {
      finish({ rows: [], status: "query-error", error: `query worker exited with code ${code}` });
    });
  });
}

/** The default `runNodeQuery`: off the extension host's thread. */
function defaultRunNodeQuery(dbCopy: string, sql: string): Promise<SqliteResult> {
  return runNodeQueryOffThread(dbCopy, sql);
}

/**
 * Run `sql` against the copied DB using `node:sqlite`, in process — the
 * fallback where no worker can be started. The copy is a disposable
 * temp file, so we open it read-WRITE: that lets SQLite replay the copied
 * `-wal` sidecar (read-only opens can fail when the `-shm` can't be created)
 * without ever touching the user's live store. `readOnly` is for the one
 * caller that does query the live store (`queryLiveSqlite`). Never throws.
 */
async function runNodeQueryInProcess(dbCopy: string, sql: string, readOnly = false): Promise<SqliteResult> {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbCopy, readOnly ? { readOnly: true } : {});
    try {
      const rows = db.prepare(sql).all() as Record<string, unknown>[];
      return { rows: rows.map(normalizeRow), status: "ok" };
    } finally {
      db.close();
    }
  } catch (err) {
    return { rows: [], status: "query-error", error: messageOf(err) };
  }
}

/**
 * Coerce a `node:sqlite` row into the JSON-ish shapes the readers expect
 * (matching the CLI's `-json` output): BIGINT columns can come back as
 * `bigint`, blobs as `Uint8Array`. The readers only consume text + ms
 * timestamps (well within Number range), so a `bigint → number` coercion is
 * safe; blobs are left as-is (readers ignore them).
 */
function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = typeof value === "bigint" ? Number(value) : value;
  }
  return out;
}

/** One `sqlite3 -readonly -json` attempt against `dbFile` (live or copy). */
async function attemptQuery(deps: SqliteDeps, dbFile: string, sql: string): Promise<SqliteResult> {
  try {
    const { stdout } = await deps.exec("sqlite3", ["-readonly", "-json", dbFile, sql], { timeout: QUERY_TIMEOUT_MS });
    const trimmed = stdout.trim();
    // `sqlite3 -json` prints nothing for a zero-row result.
    if (trimmed === "") {
      return { rows: [], status: "ok" };
    }
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      return { rows: [], status: "query-error", error: "sqlite3 did not return a JSON array" };
    }
    return { rows: parsed as Record<string, unknown>[], status: "ok" };
  } catch (err) {
    return { rows: [], status: "query-error", error: messageOf(err) };
  }
}

async function runQuery(deps: SqliteDeps, dbCopy: string, sql: string): Promise<SqliteResult> {
  // One retry: a transient exec failure or a torn JSON read shouldn't drop the
  // whole agent.
  let last: SqliteResult = { rows: [], status: "query-error", error: "no attempt" };
  for (let attempt = 0; attempt < 2; attempt++) {
    last = await attemptQuery(deps, dbCopy, sql);
    if (last.status === "ok") {
      return last;
    }
  }
  return last;
}

/**
 * Read `sql` (a STATIC query) from the SQLite store at `dbPath`, WAL-safe and
 * read-only. Never throws — every failure mode maps to a discriminated status:
 * - `no-sqlite3` — host has no usable `sqlite3 -json`
 * - `no-db`      — the store file is absent
 * - `query-error`— copy/exec/parse failed (the `error` field carries detail)
 * - `ok`         — `rows` holds the parsed result (possibly empty)
 */
/** One presence answer for both entry points, honouring `access` when the dep set
 *  supplies it and degrading to `exists` when it does not. */
async function presence(deps: SqliteDeps, dbPath: string): Promise<SqlitePresence> {
  try {
    return deps.access ? await deps.access(dbPath) : (await deps.exists(dbPath)) ? "present" : "absent";
  } catch {
    return "unreachable";
  }
}

/**
 * Snapshot a live store using SQLite's Online Backup API, opening the source
 * READ-ONLY (D3 — the store belongs to a running agent; a read must never take a
 * write lock on it). The backup runs inside a read transaction, so writers,
 * checkpoints and vacuums during it are included or excluded as a unit. That
 * atomicity is the point: assembling a snapshot from separately-timed copies of
 * the base file and its sidecars cannot be made correct by ordering them, because
 * the store can checkpoint and vacuum between any two of those copies.
 */
/** One snapshot, whichever engine is in play: the Online Backup API in process,
 *  a read-only `VACUUM INTO` on the CLI. Both are atomic against a concurrent
 *  writer, checkpoint or vacuum; neither copies files. */
async function takeSnapshot(deps: SqliteDeps, dbPath: string, dest: string, useCli: boolean): Promise<void> {
  if (deps.snapshot) {
    await deps.snapshot(dbPath, dest);
    return;
  }
  const budget = deps.snapshotTimeoutMs ?? SNAPSHOT_TIMEOUT_MS;
  await (useCli ? cliSnapshot(deps, budget) : defaultSnapshot)(dbPath, dest, budget, deps.onSnapshotProgress);
}

/** The CLI engine's snapshot: `VACUUM INTO` under `-readonly`. VACUUM INTO runs
 *  inside a read transaction, so it is atomic against a concurrent checkpoint or
 *  vacuum the same way the Online Backup API is. `.backup` would do as well but
 *  opens the source read-WRITE, which D3 forbids for a store a live agent owns.
 *  The destination is quoted as a SQL string literal — it is a path we minted
 *  under `mkdtemp`, never caller input. */
function cliSnapshot(deps: SqliteDeps, budget: number): (dbPath: string, dest: string) => Promise<void> {
  return async (dbPath, dest) => {
    try {
      await deps.exec("sqlite3", ["-readonly", dbPath, `VACUUM INTO '${dest.replaceAll("'", "''")}'`], {
        timeout: budget,
      });
    } catch (err) {
      if (!isOpenClass(err)) {
        throw err;
      }
      // `VACUUM INTO` raises the same CANTOPEN for a source it cannot read and a
      // destination it cannot create, so ask the source to prove itself before
      // blaming it (W1) — the same proof the in-process path makes.
      throw (await cliSourceReads(deps, dbPath, budget)) ? err : new SnapshotOpenError(messageOf(err));
    }
  };
}

/** Whether the CLI can still read the source at all. Runs only on the failure
 *  path, so a healthy snapshot pays nothing for it. */
async function cliSourceReads(deps: SqliteDeps, dbPath: string, budget: number): Promise<boolean> {
  try {
    await deps.exec("sqlite3", ["-readonly", dbPath, "SELECT 1"], { timeout: budget });
    return true;
  } catch {
    return false;
  }
}

async function defaultSnapshot(
  dbPath: string,
  dest: string,
  budget: number,
  onStep?: (step: number) => void,
): Promise<void> {
  const { DatabaseSync, backup } = await import("node:sqlite");
  // node:sqlite opens lazily, so a refusal can surface at the constructor OR at
  // the backup. Classify by the error, not by where it was thrown — and only
  // after proving the SOURCE is the one refusing (W1): the same SQLITE_CANTOPEN
  // can come from the destination, and blaming the user's store for our own temp
  // directory is the misattribution D2 exists to prevent.
  let source: InstanceType<typeof DatabaseSync> | undefined;
  const deadline = Date.now() + budget;
  let steps = 0;
  try {
    source = new DatabaseSync(dbPath, { readOnly: true });
    // SQLite RESTARTS an incremental backup whenever the source is written, so a
    // busy store can starve it indefinitely. Stepping with a progress callback
    // gives a place to enforce a wall clock, and throwing from it aborts the
    // backup for real rather than leaving it running behind a settled promise.
    await backup(source, dest, {
      rate: SNAPSHOT_PAGES_PER_STEP,
      progress: () => {
        onStep?.(++steps);
        if (Date.now() > deadline) {
          throw new Error(`snapshot exceeded ${budget}ms`);
        }
      },
    });
  } catch (err) {
    throw isSourceRefusal(err, source) ? new SnapshotOpenError(messageOf(err)) : err;
  } finally {
    source?.close();
  }
}

/** Whether SQLite refused to open the SOURCE, as opposed to failing anywhere else.
 *  An open-class result code is necessary but not sufficient — the destination
 *  raises the same codes — so the source is asked to prove it is readable. */
function isSourceRefusal(err: unknown, source: { prepare(sql: string): { get(): unknown } } | undefined): boolean {
  if (!isOpenClass(err)) {
    return false;
  }
  if (!source) {
    return true; // never got a connection at all
  }
  try {
    source.prepare("SELECT 1").get();
    return false; // the source reads fine — something else refused
  } catch {
    return true;
  }
}

/** Whether SQLite refused to OPEN the store rather than failing to read it.
 *  Classified by primary result code where the engine gives one — the extended
 *  code's low byte — because the message varies by sub-case: a missing `-shm`
 *  that cannot be created reports SQLITE_READONLY ("attempt to write a readonly
 *  database", errcode 1544 = SQLITE_READONLY_DIRECTORY) while a sidecar in an
 *  unreadable directory reports SQLITE_CANTOPEN. The CLI gives no code, so its
 *  message is matched instead. */
const OPEN_REFUSAL_CODES = new Set([3, 8, 14, 23]); // PERM, READONLY, CANTOPEN, AUTH
function isOpenClass(err: unknown): boolean {
  const errcode = (err as { errcode?: unknown } | undefined)?.errcode;
  if (typeof errcode === "number") {
    return OPEN_REFUSAL_CODES.has(errcode & 0xff);
  }
  return /unable to open|readonly database|SQLITE_CANTOPEN|SQLITE_READONLY|SQLITE_PERM/i.test(messageOf(err));
}

/** A snapshot that failed at the OPEN, which the entry points report as
 *  `db-unreachable` rather than `query-error`. Marked by a field rather than by
 *  `instanceof` so it survives bundling. */
class SnapshotOpenError extends Error {
  readonly snapshotOpenFailure = true;
}

function isOpenFailure(err: unknown): boolean {
  return (err as SnapshotOpenError | undefined)?.snapshotOpenFailure === true;
}

export async function readSqlite(
  dbPath: string,
  sql: string,
  deps: SqliteDeps = defaultDeps,
  options: BorrowOptions = {},
): Promise<SqliteResult> {
  // Pick an engine: PREFER the in-process `node:sqlite` built-in (returns native
  // row values) over the `sqlite3` CLI. The CLI's `-json` output formatter is
  // pathologically slow (30s+ of CPU for a session with large message blobs —
  // e.g. embedded diffs), which blew past the query timeout and surfaced as
  // "Session not found" for big sessions (D14). The CLI remains the fallback for
  // runtimes without `node:sqlite`. Neither → `no-sqlite3` (graceful empty).
  const useNode = await probeNodeSqlite(deps);
  const useCli = useNode ? false : await probeSqlite(deps);
  if (!useNode && !useCli) {
    return { rows: [], status: "no-sqlite3" };
  }

  const found = await presence(deps, dbPath);
  if (found !== "present") {
    return { rows: [], status: found === "absent" ? "no-db" : "db-unreachable" };
  }

  return readSqliteViaSnapshot(deps, dbPath, sql, useCli, options);
}

/**
 * `readSqlite` for a store an agent keeps exactly ONE of — Codex's `state_5.sqlite`,
 * OpenCode's `opencode.db`, Cursor IDE's `state.vscdb`. Only these ask the pool to
 * retain, which is what keeps the retained set bounded by a fixed key space rather
 * than by an eviction policy (D3). A per-chat store uses plain `readSqlite`.
 */
export function readPrimarySqlite(dbPath: string, sql: string, deps: SqliteDeps = defaultDeps): Promise<SqliteResult> {
  return readSqlite(dbPath, sql, deps, { retain: true });
}

/**
 * Borrow one pooled snapshot, use it, and release it — the lifecycle both entry
 * points share. Each caller keeps its own result shape and status mapping; only the
 * borrow/release discipline is written once, so a future change to it cannot land on
 * one entry point and miss the other.
 */
async function withPooledSnapshot<T>(
  deps: SqliteDeps,
  dbPath: string,
  useCli: boolean,
  use: (dbCopy: string) => Promise<T>,
  fail: (status: "db-unreachable" | "query-error", error: string) => T,
  options: BorrowOptions,
): Promise<T> {
  let lease: SnapshotLease | undefined;
  try {
    lease = await poolFor(deps).borrow(dbPath, (dest) => takeSnapshot(deps, dbPath, dest, useCli), options);
    return await use(lease.file);
  } catch (err) {
    return fail(isOpenFailure(err) ? "db-unreachable" : "query-error", messageOf(err));
  } finally {
    await lease?.release();
  }
}

/**
 * Borrow one engine-taken snapshot of a live database, then run bounded static
 * queries against it. The callback cannot access the live path, and the lease ends
 * before this function returns.
 *
 * The snapshot FILE may outlive the lease: the pool retains it while the store is
 * provably unchanged, so the next read costs nothing. It is deleted when superseded,
 * evicted, idle, or disposed at shutdown — never while a reader holds it.
 */
export async function withSqliteSnapshot<T>(
  dbPath: string,
  callback: (snapshot: SqliteSnapshot) => Promise<T>,
  deps: SqliteDeps = defaultDeps,
  options: BorrowOptions = {},
): Promise<SqliteSnapshotResult<T>> {
  const useNode = await probeNodeSqlite(deps);
  const useCli = useNode ? false : await probeSqlite(deps);
  if (!useNode && !useCli) {
    return { status: "no-sqlite3" };
  }

  const found = await presence(deps, dbPath);
  if (found !== "present") {
    return { status: found === "absent" ? "no-db" : "db-unreachable" };
  }

  return withPooledSnapshot<SqliteSnapshotResult<T>>(
    deps,
    dbPath,
    useCli,
    async (dbCopy) => {
      const snapshot: SqliteSnapshot = {
        query: (sql) =>
          useCli ? runQuery(deps, dbCopy, sql) : (deps.runNodeQuery ?? defaultRunNodeQuery)(dbCopy, sql),
      };
      return { status: "ok", value: await callback(snapshot) };
    },
    (status, error) => ({ status, error }),
    options,
  );
}

/** `withSqliteSnapshot` for an agent's one primary store — see `readPrimarySqlite`.
 *  Deliberately NOT typed as `typeof withSqliteSnapshot`: that would give it a fourth
 *  parameter it discards, so a caller writing `{ retain: false }` here would type-check
 *  and retain anyway. Three parameters make opting out a compile error (round-5 S1). */
export function withPrimarySqliteSnapshot<T>(
  dbPath: string,
  callback: (snapshot: SqliteSnapshot) => Promise<T>,
  deps: SqliteDeps = defaultDeps,
): Promise<SqliteSnapshotResult<T>> {
  return withSqliteSnapshot(dbPath, callback, deps, { retain: true });
}

/**
 * Run ONE static query against the LIVE store, read-only — for change detection
 * and nothing else (agent-session-index spec, "WAL-safe read-only SQLite access").
 *
 * A caller may compare this answer with one it computed from a snapshot, to learn
 * that the snapshot it already holds is still current; it must never hand these
 * rows to anyone as data. That split is what keeps the old failure harmless: a
 * read-only open of a live WAL store has been seen to answer an EMPTY result
 * instead of failing, and an answer that differs from the snapshot's only costs a
 * fresh snapshot. The connection is read-only on both engines, so it never takes
 * a write lock on a store a running agent owns (D3), and it is bounded by a
 * deadline so a stalled store cannot hold a refresh. Never throws.
 */
export async function queryLiveSqlite(
  dbPath: string,
  sql: string,
  deps: SqliteDeps = defaultDeps,
): Promise<SqliteResult> {
  const useNode = await probeNodeSqlite(deps);
  const useCli = useNode ? false : await probeSqlite(deps);
  if (!useNode && !useCli) {
    return { rows: [], status: "no-sqlite3" };
  }
  const found = await presence(deps, dbPath);
  if (found !== "present") {
    return { rows: [], status: found === "absent" ? "no-db" : "db-unreachable" };
  }
  if (useCli) {
    return attemptQuery(deps, dbPath, sql); // `-readonly`, under QUERY_TIMEOUT_MS
  }
  if (deps.runLiveQuery) {
    return deps.runLiveQuery(dbPath, sql);
  }
  return runNodeQueryOffThread(dbPath, sql, { readOnly: true, timeoutMs: QUERY_TIMEOUT_MS });
}

/**
 * Take one engine snapshot into a temp dir, query it, then delete it. Never reads
 * the live store in place and never assembles the snapshot from file copies.
 * Never throws — a failed open maps to `db-unreachable`, anything else to
 * `query-error`, and neither is ever an empty `ok`.
 */
async function readSqliteViaSnapshot(
  deps: SqliteDeps,
  dbPath: string,
  sql: string,
  useCli: boolean,
  options: BorrowOptions,
): Promise<SqliteResult> {
  return withPooledSnapshot<SqliteResult>(
    deps,
    dbPath,
    useCli,
    (dbCopy) => (useCli ? runQuery(deps, dbCopy, sql) : (deps.runNodeQuery ?? defaultRunNodeQuery)(dbCopy, sql)),
    (status, error) => ({ rows: [], status, error }),
    options,
  );
}

// ── WRITE PATH (write-vault-rename-to-store D2) ──────────────────────────────
// The read path above queries a TEMP COPY on purpose, so a write there would be
// discarded. A rename must instead mutate the LIVE store: open it read-write via
// `node:sqlite` with a short `busy_timeout` (so a running agent's WAL lock doesn't
// fail the write) and run ONE parameterized UPDATE in autocommit — the name is a
// BOUND parameter, never interpolated. `node:sqlite`-only: the `sqlite3` CLI's
// parameter binding is clunky/injection-prone, and the host Node 22 runtime
// (engines.vscode ^1.105) guarantees the built-in. When it's unavailable the write
// is a no-op (`no-sqlite3`) and the caller falls back to the sidecar overlay,
// preserving the read-only guarantee. Never throws.

export type SqliteWriteStatus = "ok" | "no-sqlite3" | "no-db" | "not-found" | "write-error";
export type SqliteWriteParam = string | number;
/**
 * A static statement, or one chosen from the LIVE schema's table names inside the
 * same write transaction (undefined → no write, `not-found`), so the choice and
 * the write cannot see two versions of the database.
 */
export type SqliteWriteStatement = string | ((tables: ReadonlySet<string>) => string | undefined);

export interface SqliteWriteResult {
  status: SqliteWriteStatus;
  /** Rows modified by the UPDATE (0 → `not-found`). */
  changes: number;
  /** Populated only for `write-error`. */
  error?: string;
}

/** Injectable IO for the write path — tests stub this to avoid a real DB. */
export interface SqliteWriteDeps {
  exists(p: string): Promise<boolean>;
  /** Whether `node:sqlite` is usable; defaults to the memoized real probe. */
  hasNodeSqlite?(): Promise<boolean>;
  /** Run the parameterized UPDATE against the LIVE db; defaults to the real engine. */
  runNodeWrite?(dbPath: string, sql: SqliteWriteStatement, params: SqliteWriteParam[]): Promise<SqliteWriteResult>;
}

const defaultWriteDeps: SqliteWriteDeps = { exists: defaultDeps.exists };

/** Cap the synchronous write's WAL-lock wait. `node:sqlite` is synchronous, so
 *  this bounds how long a `run()` can block the extension-host event loop under
 *  lock contention. Kept short (2s, not the agents' own 5s) because a rename is
 *  best-effort — on timeout the write degrades to the sidecar overlay, which is far
 *  better than freezing the UI (review S3). Agent write-locks are sub-100ms, so
 *  this ceiling is essentially never reached in practice. */
const WRITE_BUSY_TIMEOUT_MS = 2000;

/**
 * Run a parameterized `UPDATE` against the LIVE db at `dbPath` via `node:sqlite`,
 * read-write, with a short `busy_timeout`. `changes === 0` maps to `not-found`
 * (the row/id isn't present); any throw (incl. `no such table` if the file was
 * created empty by a race) maps to `write-error`. Never throws.
 */
async function defaultRunNodeWrite(
  dbPath: string,
  sql: SqliteWriteStatement,
  params: SqliteWriteParam[],
): Promise<SqliteWriteResult> {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath); // read-write (default open mode)
    try {
      db.exec(`PRAGMA busy_timeout = ${WRITE_BUSY_TIMEOUT_MS}`);
      if (typeof sql === "string") {
        const info = db.prepare(sql).run(...params);
        const changes = Number(info.changes);
        return { status: changes > 0 ? "ok" : "not-found", changes };
      }
      // IMMEDIATE takes the write lock before the schema is read, so no other
      // writer can change it between the choice and the UPDATE.
      db.exec("BEGIN IMMEDIATE");
      try {
        const tables = new Set(
          db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all()
            .map((r) => String(r.name)),
        );
        const chosen = sql(tables);
        const changes = chosen ? Number(db.prepare(chosen).run(...params).changes) : 0;
        db.exec("COMMIT");
        return { status: changes > 0 ? "ok" : "not-found", changes };
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    } finally {
      db.close();
    }
  } catch (err) {
    return { status: "write-error", changes: 0, error: messageOf(err) };
  }
}

/**
 * Write `sql` (a STATIC parameterized statement, e.g.
 * `UPDATE session SET title = ? WHERE id = ?`) to the LIVE SQLite store at
 * `dbPath` with `params` bound positionally. Never throws — every failure maps to
 * a status:
 * - `no-sqlite3` — the `node:sqlite` engine is unavailable (→ overlay fallback)
 * - `no-db`      — the store file is absent
 * - `not-found`  — the statement matched no row (`changes === 0`)
 * - `write-error`— the write threw (the `error` field carries detail)
 * - `ok`         — the row was updated (`changes > 0`)
 */
export async function writeSqlite(
  dbPath: string,
  sql: SqliteWriteStatement,
  params: SqliteWriteParam[],
  deps: SqliteWriteDeps = defaultWriteDeps,
): Promise<SqliteWriteResult> {
  const hasNode = deps.hasNodeSqlite ? await deps.hasNodeSqlite() : await probeNodeSqlite(defaultDeps);
  if (!hasNode) {
    return { status: "no-sqlite3", changes: 0 };
  }
  let exists = false;
  try {
    exists = await deps.exists(dbPath);
  } catch {
    exists = false;
  }
  if (!exists) {
    return { status: "no-db", changes: 0 };
  }
  return (deps.runNodeWrite ?? defaultRunNodeWrite)(dbPath, sql, params);
}
