import { describe, expect, it } from 'vitest';
import { Db, isUniqueViolation, safeNumber, sslConfig, sslModeOf, toPositional } from '../src/db/client.js';
import { createTestDatabase, track, appUrl } from './support/pg.js';

describe('placeholders', () => {
  it('converts ? to $1, $2, … and leaves quotes, comments and dollar-quoted bodies alone', () => {
    expect(toPositional('SELECT * FROM t WHERE a = ? AND b IN (?, ?)')).toBe('SELECT * FROM t WHERE a = $1 AND b IN ($2, $3)');
    expect(toPositional('SELECT \'?\' AS q, "a?b" FROM t WHERE x = ? -- is it? \n AND y = ?')).toBe(
      'SELECT \'?\' AS q, "a?b" FROM t WHERE x = $1 -- is it? \n AND y = $2',
    );
    expect(toPositional("SELECT 'it''s ?', ?")).toBe("SELECT 'it''s ?', $1");
    expect(toPositional('SELECT /* what? */ ?')).toBe('SELECT /* what? */ $1');
    expect(toPositional('SELECT $$ ? $$, $tag$ ? $tag$, ?')).toBe('SELECT $$ ? $$, $tag$ ? $tag$, $1');
    expect(toPositional("LIKE ? ESCAPE '\\'")).toBe("LIKE $1 ESCAPE '\\'");
    expect(toPositional('SELECT $1')).toBe('SELECT $1'); // native placeholders pass through
  });
});

describe('numbers', () => {
  it('turns int8 / numeric into JS numbers and fails loudly on a value that does not fit', async () => {
    const d = await createTestDatabase();
    expect(
      await d.app.one('SELECT 9007199254740991::bigint AS a, 12.5::numeric AS b, SUM(x)::numeric AS c FROM (VALUES (1),(2)) v(x)'),
    ).toEqual({
      a: 9007199254740991,
      b: 12.5,
      c: 3,
    });
    await expect(d.app.one('SELECT 9007199254740993::bigint AS a')).rejects.toThrow(/Unsafe int8/);
    await expect(d.app.one('SELECT 90071992547409930000::numeric AS a')).rejects.toThrow(/Unsafe numeric/);
    expect(() => safeNumber('1.5', 'x')).not.toThrow();
  });
});

describe('transactions', () => {
  it('commits together and rolls back together, on one dedicated connection', async () => {
    const d = await createTestDatabase();
    const db = d.app;
    await db.tx(async () => {
      await db.run("INSERT INTO accounts (id, created_at) VALUES ('a1', 'x')");
      await db.run("INSERT INTO accounts (id, created_at) VALUES ('a2', 'x')");
      // not visible to other connections before COMMIT
      expect(await d.admin.one("SELECT 1 FROM accounts WHERE id = 'a1'")).toBeUndefined();
      expect(db.inTx).toBe(true);
    });
    expect(db.inTx).toBe(false);
    expect((await d.admin.all('SELECT id FROM accounts ORDER BY id')).map((r) => r.id)).toEqual(['a1', 'a2']);

    await expect(
      db.tx(async () => {
        await db.run("INSERT INTO accounts (id, created_at) VALUES ('a3', 'x')");
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await d.admin.one("SELECT 1 FROM accounts WHERE id = 'a3'")).toBeUndefined();
  });

  it('returns the value of the callback and a nested tx is a savepoint: the inner failure undoes only the inner work', async () => {
    const d = await createTestDatabase();
    const db = d.app;
    const r = await db.tx(async () => {
      await db.run("INSERT INTO accounts (id, created_at) VALUES ('outer', 'x')");
      await expect(
        db.tx(async () => {
          await db.run("INSERT INTO accounts (id, created_at) VALUES ('inner', 'x')");
          throw new Error('inner failed');
        }),
      ).rejects.toThrow('inner failed');
      // a constraint violation inside a nested tx does not poison the outer one either
      await expect(
        db.tx(async () => {
          await db.run("INSERT INTO accounts (id, created_at) VALUES ('outer', 'x')");
        }),
      ).rejects.toSatisfy(isUniqueViolation);
      await db.tx(async () => {
        await db.run("INSERT INTO accounts (id, created_at) VALUES ('inner2', 'x')");
      });
      return 42;
    });
    expect(r).toBe(42);
    expect((await d.admin.all('SELECT id FROM accounts ORDER BY id')).map((x) => x.id)).toEqual(['inner2', 'outer']);
  });

  it('two transactions at once use two connections and do not see each other until commit', async () => {
    const d = await createTestDatabase();
    const db = d.app;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = db.tx(async () => {
      await db.run("INSERT INTO accounts (id, created_at) VALUES ('t1', 'x')");
      await gate;
      return (await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM accounts WHERE id = 't2'"))!.n;
    });
    const second = db.tx(async () => {
      await db.run("INSERT INTO accounts (id, created_at) VALUES ('t2', 'x')");
      return (await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM accounts WHERE id = 't1'"))!.n;
    });
    expect(await second).toBe(0); // t1 is still uncommitted
    release();
    expect(await first).toBe(1); // t2 committed meanwhile (READ COMMITTED)
  });

  it('runs deferred writes right before COMMIT, in order, and drops them when the transaction rolls back', async () => {
    const d = await createTestDatabase();
    const db = d.app;
    const order: string[] = [];
    await db.tx(async () => {
      await db.beforeCommit(async () => void order.push('hook-1'));
      await db.beforeCommit(async () => {
        order.push('hook-2');
        await db.run("INSERT INTO accounts (id, created_at) VALUES ('deferred', 'x')");
      });
      order.push('body');
    });
    expect(order).toEqual(['body', 'hook-1', 'hook-2']);
    expect(await d.admin.one("SELECT 1 FROM accounts WHERE id = 'deferred'")).toBeTruthy();
    await expect(
      db.tx(async () => {
        await db.beforeCommit(async () => {
          await db.run("INSERT INTO accounts (id, created_at) VALUES ('never', 'x')");
        });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await d.admin.one("SELECT 1 FROM accounts WHERE id = 'never'")).toBeUndefined();
  });

  it('retries a transaction that lost a deadlock (the whole body runs again) and gives up after 3 attempts', async () => {
    const d = await createTestDatabase();
    const db = d.app;
    await d.admin.run("INSERT INTO accounts (id, created_at) VALUES ('r1', 'x'), ('r2', 'x')");
    let attempts = 0;
    let bothLocked!: () => void;
    const ready = Promise.all([new Promise<void>((r) => (bothLocked = r)), Promise.resolve()]);
    void ready;
    // Classic deadlock: A locks r1 then r2, B locks r2 then r1. One of them is aborted by PostgreSQL and transparently re-run.
    const arrived: Promise<void>[] = [];
    const meet = () => {
      let done!: () => void;
      arrived.push(new Promise<void>((r) => (done = r)));
      return { done, all: () => Promise.all(arrived) };
    };
    const a = meet();
    const b = meet();
    const run = (first: string, second: string, me: { done: () => void }) =>
      db.tx(async () => {
        attempts++;
        await db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', first);
        if (attempts <= 2) {
          me.done();
          await Promise.all(arrived);
        }
        await db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', second);
        return first;
      });
    const results = await Promise.all([run('r1', 'r2', a), run('r2', 'r1', b)]);
    expect(results.sort()).toEqual(['r1', 'r2']);
    expect(attempts).toBeGreaterThan(2); // at least one body ran twice
    void bothLocked;
    // retry can be switched off
    await expect(
      db.tx(
        async () => {
          throw Object.assign(new Error('forced'), { code: '40P01' });
        },
        { retry: false },
      ),
    ).rejects.toThrow('forced');
    let n = 0;
    await expect(
      db.tx(async () => {
        n++;
        throw Object.assign(new Error('always'), { code: '40001' });
      }),
    ).rejects.toThrow('always');
    expect(n).toBe(3);
  });

  it('a query that runs after the transaction ended goes back to the pool (a leaked reference cannot use a released connection)', async () => {
    const d = await createTestDatabase();
    const db = d.app;
    let later!: Promise<unknown>;
    await db.tx(async () => {
      later = new Promise((r) =>
        setTimeout(async () => {
          r(await db.one("SELECT current_setting('statement_timeout') AS s").catch((e) => e));
        }, 50),
      );
    });
    const r = (await later) as { s: string } | Error;
    expect('s' in r).toBe(true); // it ran, on a pooled connection, outside any transaction
  });
});

describe('limits and health', () => {
  it('ping works; statements inside a transaction are cut off by the statement timeout', async () => {
    const d = await createTestDatabase();
    await d.app.ping();
    const quick = track(new Db({ url: appUrl(d.name), statementTimeoutMs: 400, poolMax: 2 }));
    await expect(quick.tx(async () => void (await quick.run('SELECT pg_sleep(3)')))).rejects.toMatchObject({ code: '57014' }); // query_canceled
    await quick.ping(); // the pool is fine afterwards
  });

  it('the application role carries its own timeouts, also outside transactions (role-level settings survive a pooler)', async () => {
    const d = await createTestDatabase();
    const s = await d.app.one<{ st: string; lt: string; it: string }>(
      "SELECT current_setting('statement_timeout') AS st, current_setting('lock_timeout') AS lt, current_setting('idle_in_transaction_session_timeout') AS it",
    );
    expect(s).toEqual({ st: '15s', lt: '10s', it: '30s' });
  });

  it('refuses queries after close()', async () => {
    const d = await createTestDatabase();
    const extra = d.connectApp();
    await extra.close();
    await expect(extra.one('SELECT 1')).rejects.toThrow(/closed/);
    await expect(extra.tx(async () => undefined)).rejects.toThrow(/closed/);
  });

  it('builds strict TLS settings: anything that asks for TLS verifies the certificate', () => {
    expect(sslModeOf('postgres://u:p@h:5432/db?sslmode=require')).toBe('require');
    expect(sslModeOf('postgres://u:p@h:5432/db')).toBeNull();
    expect(sslConfig(null)).toBe(false);
    expect(sslConfig('disable')).toBe(false);
    expect(sslConfig('require')).toEqual({ rejectUnauthorized: true });
    expect(sslConfig('verify-full', '-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----')).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
    });
  });
});
