import { createServer, connect, type AddressInfo, type Server, type Socket } from "node:net";
import postgres from "postgres";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DbTimeoutError, closeDb, heavyRead, isReadQuery, sql } from "@/lib/db";
import { closeDbAfterAll, describeDb } from "./helpers";

closeDbAfterAll();

describeDb("database pool", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reuses the pool while it is in use", () => {
    expect(sql()).toBe(sql());
  });

  it("replaces a pool left idle long enough to hold dead connections, and the new one works", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const before = sql();
    await before`select 1`;

    vi.setSystemTime(Date.now() + 19_000);
    expect(sql()).toBe(before);

    vi.setSystemTime(Date.now() + 21_000);
    const after = sql();
    expect(after).not.toBe(before);
    const [row] = await after`select 1 as ok`;
    expect(row.ok).toBe(1);
  });
});

// ---------- Dead connections (the agent page hanging until Vercel's 300 s limit) ----------

/**
 * A TCP relay in front of the test database. `silence()` stops relaying on the connections open now
 * while keeping their sockets open, which is what a connection looks like after Vercel paused the
 * function holding it: nothing answers, and nothing errors. New connections still go through.
 */
async function deadConnectionRelay(target: URL) {
  const pairs: { client: Socket; server: Socket; silenced: boolean }[] = [];
  const relay: Server = createServer((client) => {
    const server = connect(Number(target.port || 5432), target.hostname);
    const pair = { client, server, silenced: false };
    pairs.push(pair);
    client.on("data", (d) => {
      if (!pair.silenced) server.write(d);
    });
    server.on("data", (d) => {
      if (!pair.silenced) client.write(d);
    });
    for (const s of [client, server]) s.on("error", () => {});
    client.on("close", () => server.destroy());
    server.on("close", () => client.destroy());
  });
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
  const { port } = relay.address() as AddressInfo;
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String(port);
  return {
    url: url.toString(),
    silence: () => pairs.forEach((p) => (p.silenced = true)),
    close: async () => {
      for (const p of pairs) {
        p.client.destroy();
        p.server.destroy();
      }
      await new Promise<void>((resolve) => relay.close(() => resolve()));
    },
  };
}

describeDb("queries on dead connections", () => {
  const LIMIT_MS = 400;
  const originalUrl = process.env.DATABASE_URL!;
  let relay: Awaited<ReturnType<typeof deadConnectionRelay>>;

  beforeEach(async () => {
    await closeDb();
    relay = await deadConnectionRelay(new URL(originalUrl));
    process.env.DATABASE_URL = relay.url;
    process.env.DATABASE_QUERY_TIMEOUT_MS = String(LIMIT_MS);
  });

  afterEach(async () => {
    await closeDb();
    await relay.close();
    process.env.DATABASE_URL = originalUrl;
    delete process.env.DATABASE_QUERY_TIMEOUT_MS;
  });

  it("the simulation is real: without a limit, a query on a silenced connection never answers", async () => {
    const raw = postgres(relay.url, { max: 1, prepare: false, onnotice: () => {} });
    await raw`select 1`;
    relay.silence();
    const outcome = await Promise.race([
      raw`select 1`.then(() => "answered"),
      new Promise((r) => setTimeout(() => r("still waiting"), 1500)),
    ]);
    expect(outcome).toBe("still waiting");
    await raw.end({ timeout: 0 }).catch(() => {});
  });

  /** What a Vercel pause looks like to the pool: a quiet spell, after which the open sockets are dead. */
  function pause() {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2_000);
    relay.silence();
  }

  it("a read on a dead connection is retried on a fresh one within the limit", async () => {
    await sql()`select 1`;
    pause();
    const started = performance.now();
    const [row] = await sql()`select 2 as ok`;
    const took = performance.now() - started;
    expect(row.ok).toBe(2);
    expect(took).toBeGreaterThanOrEqual(LIMIT_MS - 20);
    expect(took).toBeLessThan(LIMIT_MS + 2000);
  });

  it("the same holds for sql().unsafe reads, which most repository functions use", async () => {
    await sql().unsafe("select 1");
    pause();
    const rows = await sql().unsafe("select $1::int as ok", [3]);
    expect(rows[0].ok).toBe(3);
  });

  it("a write on a dead connection fails fast instead of hanging, and is not retried", async () => {
    await sql()`select 1`;
    pause();
    const started = performance.now();
    // Matches no rows, so it changes nothing even if it did reach the database.
    await expect(
      sql()`update agents set name = name where false`.then(() => "done"),
    ).rejects.toBeInstanceOf(DbTimeoutError);
    expect(performance.now() - started).toBeLessThan(LIMIT_MS * 3 + 1000);
    // The dead pool was dropped: the next query gets a working connection straight away.
    const [row] = await sql()`select 4 as ok`;
    expect(row.ok).toBe(4);
  });
});

// ---------- Slow reads on fresh connections (/v1/directory answering 500 after a cold start) ----------

describeDb("slow reads on fresh connections", () => {
  const LIMIT_MS = 400;

  beforeEach(async () => {
    await closeDb();
    process.env.DATABASE_QUERY_TIMEOUT_MS = String(LIMIT_MS);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await closeDb();
    delete process.env.DATABASE_QUERY_TIMEOUT_MS;
  });

  it("a cold start's slow read is not taken for a dead connection", async () => {
    // Slower than the dead-socket limit: before the fix this timed out, was retried, timed out
    // again and the request answered 500.
    const started = performance.now();
    const [row] = await sql()`select pg_sleep(${(LIMIT_MS * 1.5) / 1000}), 5 as ok`;
    expect(row.ok).toBe(5);
    expect(performance.now() - started).toBeGreaterThanOrEqual(LIMIT_MS * 1.5 - 20);
  });

  it("the pool stays fresh through a burst of sequential and parallel reads", async () => {
    await sql()`select 1`;
    const sleep = (LIMIT_MS * 1.5) / 1000;
    const rows = await Promise.all(
      [1, 2, 3].map((n) => sql()`select pg_sleep(${sleep}), ${n}::int as n`),
    );
    expect(rows.map(([r]) => r.n)).toEqual([1, 2, 3]);
    const [after] = await sql()`select pg_sleep(${sleep}), 4 as n`;
    expect(after.n).toBe(4);
  });

  it("a fresh read slower than its own limit fails once, without a second run", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const started = performance.now();
    await expect(sql()`select pg_sleep(${(LIMIT_MS * 4) / 1000})`).rejects.toBeInstanceOf(
      DbTimeoutError,
    );
    const took = performance.now() - started;
    expect(took).toBeGreaterThanOrEqual(LIMIT_MS * 2 - 20);
    expect(took).toBeLessThan(LIMIT_MS * 3);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("after a quiet spell, a slow read gets the short limit once, then succeeds on fresh connections", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.TRAPPETARN_QUIET_LOGS = "0";
    await sql()`select 1`;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2_000);
    const [row] = await sql()`select pg_sleep(${(LIMIT_MS * 1.5) / 1000}), 6 as ok`;
    expect(row.ok).toBe(6);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    process.env.TRAPPETARN_QUIET_LOGS = "1";
  });
});

describe("isReadQuery", () => {
  it("retries only statements that change nothing", () => {
    expect(isReadQuery("select 1")).toBe(true);
    expect(isReadQuery("  SELECT distinct on (agent_id) * from evidence")).toBe(true);
    expect(isReadQuery("with x as (select 1) select * from x")).toBe(true);
    expect(isReadQuery("with x as (insert into t values (1) returning *) select * from x")).toBe(
      false,
    );
    expect(isReadQuery("insert into events (a) values ($1)")).toBe(false);
    expect(isReadQuery("update agents set name = $1")).toBe(false);
  });
});

// ---------- Pipelining (the agent page taking 5 s on every other load) ----------

/**
 * A TCP relay that reads the Postgres wire protocol and acts like a transaction pooler that can't
 * take pipelined queries: if a client starts a query (Parse or simple Query) before the server
 * finished the previous one (ReadyForQuery), the relay counts it and stops answering on that
 * connection. That is the hang seen through Supabase's pooler.
 */
async function noPipeliningRelay(target: URL) {
  let pipelined = 0;
  const sockets: Socket[] = [];
  const relay: Server = createServer((client) => {
    const server = connect(Number(target.port || 5432), target.hostname);
    sockets.push(client, server);
    let stalled = false;
    let startupDone = false;
    let queryOpen = false; // a query was started and its ReadyForQuery hasn't come back yet
    let fromClient = Buffer.alloc(0);
    let fromServer = Buffer.alloc(0);

    client.on("data", (d) => {
      fromClient = Buffer.concat([fromClient, d]);
      for (;;) {
        if (!startupDone) {
          if (fromClient.length < 4) break;
          const len = fromClient.readInt32BE(0);
          if (fromClient.length < len) break;
          fromClient = fromClient.subarray(len);
          startupDone = true;
          continue;
        }
        if (fromClient.length < 5) break;
        const type = String.fromCharCode(fromClient[0]);
        const len = fromClient.readInt32BE(1);
        if (fromClient.length < len + 1) break;
        fromClient = fromClient.subarray(len + 1);
        if (type === "P" || type === "Q") {
          if (queryOpen) {
            pipelined += 1;
            stalled = true;
          }
          queryOpen = true;
        }
      }
      if (!stalled) server.write(d);
    });
    server.on("data", (d) => {
      fromServer = Buffer.concat([fromServer, d]);
      while (fromServer.length >= 5) {
        const len = fromServer.readInt32BE(1);
        if (fromServer.length < len + 1) break;
        if (fromServer[0] === "Z".charCodeAt(0)) queryOpen = false;
        fromServer = fromServer.subarray(len + 1);
      }
      if (!stalled) client.write(d);
    });
    for (const s of [client, server]) s.on("error", () => {});
    client.on("close", () => server.destroy());
    server.on("close", () => client.destroy());
  });
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
  const { port } = relay.address() as AddressInfo;
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String(port);
  return {
    url: url.toString(),
    pipelined: () => pipelined,
    close: async () => {
      sockets.forEach((s) => s.destroy());
      await new Promise<void>((resolve) => relay.close(() => resolve()));
    },
  };
}

describeDb("more queries at once than the pool has connections", () => {
  const LIMIT_MS = 1500;
  const originalUrl = process.env.DATABASE_URL!;
  let relay: Awaited<ReturnType<typeof noPipeliningRelay>>;

  beforeEach(async () => {
    await closeDb();
    relay = await noPipeliningRelay(new URL(originalUrl));
    process.env.DATABASE_URL = relay.url;
    process.env.DATABASE_QUERY_TIMEOUT_MS = String(LIMIT_MS);
  });

  afterEach(async () => {
    await closeDb();
    await relay.close();
    process.env.DATABASE_URL = originalUrl;
    delete process.env.DATABASE_QUERY_TIMEOUT_MS;
  });

  it("the simulation is real: a pipelining client stalls behind this relay", async () => {
    const raw = postgres(relay.url, { max: 1, prepare: false, onnotice: () => {} });
    await raw`select 1`;
    const outcome = await Promise.race([
      Promise.all([raw`select 1`, raw`select ${2}::int`]).then(() => "answered"),
      new Promise((r) => setTimeout(() => r("still waiting"), 1000)),
    ]);
    expect(outcome).toBe("still waiting");
    expect(relay.pipelined()).toBeGreaterThan(0);
    await raw.end({ timeout: 0 }).catch(() => {});
  });

  it("never pipelines, so a burst like the agent page's is answered at once on a warm pool", async () => {
    // The agent page's mix: parameterised and plain reads, plus a transaction, more than the pool's 5.
    const burst = () =>
      Promise.all([
        ...Array.from({ length: 12 }, (_, i) =>
          i % 3 === 0
            ? sql()`select ${i}::int as n`
            : i % 3 === 1
              ? sql()`select 1 as n`
              : sql().unsafe("select $1::int as n", [i]),
        ),
        sql().begin(async (tx) => {
          await tx`select ${1}::int as n`;
          return tx`select 2 as n`;
        }),
      ]);
    await burst(); // opens the pool's connections
    for (let round = 0; round < 3; round++) {
      const started = performance.now();
      const results = await burst();
      expect(results).toHaveLength(13);
      // Well under the read limit: nothing waited for a timeout and a retry.
      expect(performance.now() - started).toBeLessThan(LIMIT_MS / 2);
    }
    expect(relay.pipelined()).toBe(0);
  });
});

// ---------- Heavy reads are stopped by the database itself (abandoned scans piling up) ----------

describeDb("heavy reads", () => {
  const LIMIT_MS = 400;

  beforeEach(async () => {
    await closeDb();
    process.env.DATABASE_QUERY_TIMEOUT_MS = String(LIMIT_MS);
  });

  afterEach(async () => {
    await closeDb();
    delete process.env.DATABASE_QUERY_TIMEOUT_MS;
  });

  it("answer like any read", async () => {
    const [row] = await heavyRead((tx) => tx`select 7 as ok`);
    expect(row.ok).toBe(7);
  });

  it("are cancelled on the database when too slow, so nothing keeps running after the app gives up", async () => {
    const marker = `heavy-read-${Date.now()}`;
    await expect(
      heavyRead((tx) => tx.unsafe(`select pg_sleep(3), '${marker}'`)),
    ).rejects.toMatchObject({ code: "57014" });
    const [left] = await sql().unsafe(
      `select count(*)::int as n from pg_stat_activity where query like '%${marker}%' and state = 'active' and pid <> pg_backend_pid()`,
    );
    expect(left.n).toBe(0);
  });

  it("run without parallel workers", async () => {
    const [row] = await heavyRead(
      (tx) => tx`select current_setting('max_parallel_workers_per_gather') as w`,
    );
    expect(row.w).toBe("0");
  });
});

// ---------- A query that fails after sending rows (patches/postgres@3.4.9.patch) ----------

describeDb("a query that fails part-way through its rows", () => {
  afterEach(async () => {
    await closeDb();
  });

  it("doesn't leave holes at the start of the next result on the connection", async () => {
    // One connection, so the second query is sure to reuse it. Production hit this when the database
    // cancelled the agent list mid-stream: the next inventory query got `{,,,"uuid",...}` and failed.
    const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, onnotice: () => {} });
    try {
      // Rows 1-4 reach the client before row 5 divides by zero.
      await expect(
        db.unsafe(`select 10 / (g - 5) as v from generate_series(1, 10) g`),
      ).rejects.toMatchObject({ code: "22012" });
      const rows = await db.unsafe(`select 'a' as v union all select 'b'`);
      expect([...rows]).toEqual([{ v: "a" }, { v: "b" }]);
      const ids = ["03238d86-6c03-4dc6-9479-b53b8e7de4dc"];
      await expect(
        db.unsafe(`select 10 / (g - 5) as v from generate_series(1, 10) g`),
      ).rejects.toMatchObject({ code: "22012" });
      const [row] = await db.unsafe(`select array_length($1::uuid[], 1) as n`, [
        [...(await db.unsafe(`select $1::uuid as id`, ids))].map((r) => r.id) as never,
      ]);
      expect(row.n).toBe(1);
    } finally {
      await db.end();
    }
  });
});
