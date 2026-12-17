import { AsyncLocalStorage } from "node:async_hooks";
import postgres from "postgres";

/**
 * Postgres client for the app role `trappetarn_app` (DATABASE_URL). That role has SELECT/INSERT on
 * every table, UPDATE only on agents and instruction_reviews, DELETE only on agent_connectors and
 * scheduled_tasks. Append-only tables (evidence, events, raw_events, exceptions, policy_settings)
 * are never updated or deleted from here (SC-P9). All SQL lives in lib/repository.ts.
 */
export type Sql = postgres.Sql;

/** Seconds an unused connection stays open before the driver closes it. */
const IDLE_TIMEOUT_S = 20;

/**
 * If the pool hasn't been touched for longer than this, its connections are treated as dead and a
 * fresh pool is made. Vercel suspends idle function instances; sockets open at suspension are
 * usually gone on the pooler's side when the instance wakes, and the driver's idle timer hasn't
 * had a chance to close them. A query sent on one of them hangs until the request times out, which
 * left the dashboard on its loading skeleton after a refresh.
 */
const STALE_AFTER_MS = IDLE_TIMEOUT_S * 1000;

/**
 * How long a query may go without an answer before its connection is presumed dead. A socket that
 * died while Vercel had the function paused never answers, and without a limit the request hangs
 * until Vercel kills it at 300 s. Reads are retried once on fresh connections. Writes are not
 * retried, so a hung write can't be recorded twice; they fail fast.
 *
 * This limit only applies to a pool that went quiet (see QUIET_GAP_MS), because only then can the
 * function have been paused with sockets open. On connections opened during the current burst of
 * work (every cold start, and every retry) a slow answer is a slow query, not a dead socket: those
 * reads get FRESH_READ_TIMEOUT_MS and are not retried, since running a slow query again only doubles
 * the load. With 1,300 agents the inventory's usage summaries take 0.5-0.9 s each on the Supabase
 * Micro instance, and several seconds when a few cold requests run them at once; the 5 s limit
 * misread that as dead sockets, retried, timed out again and answered 500 after about 10 s.
 */
const READ_TIMEOUT_MS = 5_000;
const FRESH_READ_TIMEOUT_MS = 10_000;
const WRITE_TIMEOUT_MS = 15_000;

/**
 * Vercel only pauses a function when no request is running, so a pause shows up as a gap with no
 * query in flight. A pool that has been busy without such a gap since it was opened can't hold
 * sockets that died in a pause.
 */
const QUIET_GAP_MS = 1_000;

/** Raised when the database doesn't answer within the time limit. */
export class DbTimeoutError extends Error {
  constructor(ms: number) {
    super(`The database didn't answer within ${ms} ms`);
    this.name = "DbTimeoutError";
  }
}

type QueryKind = "read" | "write";

/** `fresh`: the pool has had no quiet gap since it was opened, so its sockets can't be dead. */
type Freshness = "fresh" | "may_hold_dead_sockets";

/**
 * Longer limits for one piece of work, e.g. loading sample data: many agents load at once, so a query
 * can wait seconds for a free connection, and the dashboard's fast-fail limits would cut it off.
 */
const longLimits = new AsyncLocalStorage<{ readMs: number; writeMs: number }>();

export function withLongQueryLimits<T>(
  limits: { readMs: number; writeMs: number },
  run: () => Promise<T>,
): Promise<T> {
  return longLimits.run(limits, run);
}

function timeoutMs(kind: QueryKind, freshness: Freshness): number {
  const long = longLimits.getStore();
  if (long) return kind === "read" ? long.readMs : long.writeMs;
  const fresh = freshness === "fresh";
  // Tests shorten the limits; production uses the defaults above.
  const override = Number(process.env.DATABASE_QUERY_TIMEOUT_MS);
  if (override > 0) return kind === "write" ? override * 3 : fresh ? override * 2 : override;
  if (kind === "write") return WRITE_TIMEOUT_MS;
  return fresh ? FRESH_READ_TIMEOUT_MS : READ_TIMEOUT_MS;
}

/** A plain SELECT (or WITH … SELECT) changes nothing, so it is safe to run again. */
export function isReadQuery(text: string): boolean {
  return /^\s*(select|with)\b/i.test(text) && !/\b(insert|update|delete|merge)\b/i.test(text);
}

/** Driver errors that mean the connection itself is gone (postgres.js codes, plus socket errors). */
const CONNECTION_ERRORS = new Set([
  "CONNECTION_DESTROYED",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);

function isConnectionError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_ERRORS.has(code);
}

const globalForDb = globalThis as unknown as {
  trappetarnSql?: Sql;
  trappetarnSqlUsedAt?: number;
  trappetarnGuarded?: Sql;
  /** When the last query on the pool started or finished. */
  trappetarnSqlActiveAt?: number;
  /** Set once the pool has gone quiet for QUIET_GAP_MS: from then on its sockets may be dead. */
  trappetarnSqlQuietSeen?: boolean;
};

/** Connections per pool, and so the number of queries in flight at once (see `slot`). */
const POOL_MAX = Number(process.env.DATABASE_POOL_MAX ?? 5);

function createPool(url: string): Sql {
  return postgres(url, {
    max: POOL_MAX,
    idle_timeout: IDLE_TIMEOUT_S,
    // Recycle connections regularly so none outlives a pooler restart for long.
    max_lifetime: 5 * 60,
    connect_timeout: 10,
    // Supabase's transaction pooler doesn't support prepared statements.
    prepare: false,
    onnotice: () => {},
  });
}

/** The current pool, replaced first if it sat idle long enough to hold dead connections. */
function pool(): Sql {
  const now = Date.now();
  const current = globalForDb.trappetarnSql;
  const usedAt = globalForDb.trappetarnSqlUsedAt ?? now;
  if (current && now - usedAt > STALE_AFTER_MS) {
    // Let any query still running finish (up to 5 s); idle, possibly dead sockets are dropped.
    void current.end({ timeout: 5 }).catch(() => {});
    globalForDb.trappetarnSql = undefined;
  }
  if (!globalForDb.trappetarnSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.trappetarnSql = createPool(url);
    globalForDb.trappetarnGuarded = guard(globalForDb.trappetarnSql);
    globalForDb.trappetarnSqlActiveAt = now;
    globalForDb.trappetarnSqlQuietSeen = false;
  }
  globalForDb.trappetarnSqlUsedAt = now;
  return globalForDb.trappetarnSql;
}

/** Throws a pool away at once: its sockets are destroyed and the next query gets a fresh pool. */
/**
 * Whether the pool can hold sockets that died in a pause. Called as a query starts, with that query
 * already counted in `inFlight`.
 */
function freshness(): Freshness {
  const now = Date.now();
  const quiet = inFlight <= 1 && now - (globalForDb.trappetarnSqlActiveAt ?? now) > QUIET_GAP_MS;
  if (quiet) globalForDb.trappetarnSqlQuietSeen = true;
  globalForDb.trappetarnSqlActiveAt = now;
  return globalForDb.trappetarnSqlQuietSeen ? "may_hold_dead_sockets" : "fresh";
}

function dropPool(dead: Sql) {
  if (globalForDb.trappetarnSql === dead) {
    globalForDb.trappetarnSql = undefined;
    globalForDb.trappetarnGuarded = undefined;
  }
  void dead.end({ timeout: 0 }).catch(() => {});
}

function warn(message: string) {
  if (process.env.TRAPPETARN_QUIET_LOGS !== "1") console.warn(`[db] ${message}`);
}

async function attempt<T>(db: Sql, run: (db: Sql) => PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DbTimeoutError(ms)), ms);
  });
  try {
    // A postgres.js query only starts when awaited, so resolving it here sends it.
    return await Promise.race([Promise.resolve(run(db)), limit]);
  } catch (err) {
    if (err instanceof DbTimeoutError || isConnectionError(err)) dropPool(db);
    throw err;
  } finally {
    clearTimeout(timer);
    if (globalForDb.trappetarnSql === db) globalForDb.trappetarnSqlActiveAt = Date.now();
  }
}

/**
 * At most POOL_MAX queries (or transactions) in flight; the rest wait here in order. When every
 * connection is busy, postgres.js otherwise pipelines the next query onto a busy connection, and
 * through Supabase's transaction pooler a pipelined query never got an answer: the agent page (about
 * 11 queries at once against 5 connections) hung until the 5 s read limit on every other load, then
 * succeeded on the retry. A query resolves only once its connection is idle again, so with this
 * limit every query finds a free connection. The wait doesn't count towards the time limit.
 * (The driver's `max_pipeline: 0` would do the same but breaks `sql.begin`.)
 */
let inFlight = 0;
const waiting: (() => void)[] = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (inFlight < POOL_MAX) inFlight += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await work();
  } finally {
    // Hand the slot straight to the next waiting query, or give it back.
    const next = waiting.shift();
    if (next) next();
    else inFlight -= 1;
  }
}

function guarded<T>(run: (db: Sql) => PromiseLike<T>, kind: QueryKind): Promise<T> {
  return slot(() => guardedNow(run, kind));
}

async function guardedNow<T>(run: (db: Sql) => PromiseLike<T>, kind: QueryKind): Promise<T> {
  const db = pool();
  const fresh = freshness();
  try {
    return await attempt(db, run, timeoutMs(kind, fresh));
  } catch (err) {
    if (kind !== "read") throw err;
    // A slow read on fresh connections is slow, not dead: running it again would only add load.
    if (err instanceof DbTimeoutError && fresh === "fresh") throw err;
    if (!(err instanceof DbTimeoutError) && !isConnectionError(err)) throw err;
    warn(`${(err as Error).message}; retrying the read on a fresh connection`);
    // `attempt` dropped the pool, so this one is new and fresh.
    const retry = pool();
    return attempt(retry, run, timeoutMs(kind, freshness()));
  }
}

/**
 * The database's own limit for a heavy read (a full scan of the events table). When the app gives up
 * on a query, Postgres doesn't know: it runs it to the end. On 2026-11-22 the dashboard polled every
 * 2 s from open tabs, each poll that timed out left its scans running, and they piled up (five copies
 * of one scan, running 5-59 s each) until nothing on the Micro instance answered in time. With this
 * limit Postgres stops the scan itself. It sits below the app's own limits for fresh connections.
 */
const SERVER_READ_LIMIT_MS = 8_000;

function serverReadLimitMs(): number {
  const long = longLimits.getStore();
  if (long) return long.readMs;
  // Tests shorten the limits (see timeoutMs); keep the server's limit just under the app's.
  const override = Number(process.env.DATABASE_QUERY_TIMEOUT_MS);
  if (override > 0) return Math.max(50, override * 2 - 100);
  return SERVER_READ_LIMIT_MS;
}

/**
 * Runs a heavy read so the database itself stops it after a few seconds, without parallel workers
 * (they only fight over the instance's 2 vCPUs). `run` gets a transaction; only SELECTs belong in it.
 * Guarded like any read: a time limit, and a retry if the connection was dead.
 */
export function heavyRead<T>(run: (tx: Sql) => Promise<T>): Promise<T> {
  const ms = Math.floor(serverReadLimitMs());
  return guarded(
    (db) =>
      db.begin(async (tx) => {
        await tx.unsafe(`set local statement_timeout = ${ms}`);
        await tx.unsafe("set local max_parallel_workers_per_gather = 0");
        return run(tx as unknown as Sql);
      }) as PromiseLike<T>,
    "read",
  );
}

function isTemplate(value: unknown): value is TemplateStringsArray {
  return Array.isArray(value) && "raw" in value;
}

/**
 * Wraps the pool so every query has a time limit (above). Tagged-template queries, `unsafe` and
 * `begin` are guarded; helpers such as `json` and non-template calls pass straight through.
 */
function guard(target: Sql): Sql {
  return new Proxy(target, {
    apply(fn, _this, args: unknown[]) {
      if (!isTemplate(args[0])) return Reflect.apply(fn, target, args);
      const kind: QueryKind = isReadQuery(args[0].join("?")) ? "read" : "write";
      return guarded(
        (db) => (db as unknown as (...a: unknown[]) => PromiseLike<unknown>)(...args),
        kind,
      );
    },
    get(obj, prop) {
      if (prop === "unsafe") {
        return (query: string, ...rest: unknown[]) =>
          guarded(
            (db) => (db.unsafe as (...a: unknown[]) => PromiseLike<unknown>)(query, ...rest),
            isReadQuery(query) ? "read" : "write",
          );
      }
      if (prop === "begin") {
        return (...rest: unknown[]) =>
          guarded(
            (db) => (db.begin as (...a: unknown[]) => PromiseLike<unknown>)(...rest),
            "write",
          );
      }
      const value = Reflect.get(obj, prop, obj);
      return typeof value === "function" ? value.bind(obj) : value;
    },
  });
}

/** The app's database client. Queries through it never hang: see the time limits above. */
export function sql(): Sql {
  pool();
  return globalForDb.trappetarnGuarded!;
}

/** Closes the pool (tests). */
export async function closeDb(): Promise<void> {
  const current = globalForDb.trappetarnSql;
  globalForDb.trappetarnSql = undefined;
  globalForDb.trappetarnGuarded = undefined;
  globalForDb.trappetarnSqlUsedAt = undefined;
  globalForDb.trappetarnSqlActiveAt = undefined;
  globalForDb.trappetarnSqlQuietSeen = undefined;
  if (current) await current.end({ timeout: 5 });
}
