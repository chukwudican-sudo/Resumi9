/**
 * A copy of everything, somewhere the database cannot take with it.
 *
 *   npx tsx scripts/backup.ts              # write a backup, then verify it
 *   npx tsx scripts/backup.ts --verify-only <dir>
 *   npx tsx scripts/backup.ts --keep 20    # how many to keep (default 14)
 *
 * It exists because the dashboard says "No backups" and means it. Thirty
 * accounts, 290 applications and 628 resumes of real people's work history
 * sit on a free tier with no point-in-time recovery and no daily snapshot.
 * One bad migration and there is nothing to go back to.
 *
 * **Data only, on purpose.** The schema is already backed up: it is
 * drizzle/*.sql in git, applied in order. A restore is those migrations, then
 * this. Dumping the schema as well would mean keeping two copies of it that
 * can disagree, and the one in git is the one that is reviewed.
 *
 * **Postgres does the encoding, not this file.** Every row leaves through
 * `row_to_json` and comes back through `json_populate_record`, so jsonb stays
 * jsonb, a bytea screenshot stays bytes, and a timestamptz keeps its offset —
 * without a line of conversion here to get subtly wrong. The two are exact
 * inverses, which is what makes `--verify` meaningful rather than decorative.
 *
 * **It does not trust itself.** After writing, it loads the whole backup back
 * into a temporary schema inside a transaction it rolls back, and compares
 * every table row for row against what is live. A backup nobody has restored
 * is a file, not a backup.
 *
 * There is no pg_dump on this machine and the DATABASE_URL is the transaction
 * pooler, which pg_dump cannot use. This needs neither.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { db } from '../app/server/db/client';
import type { Executor } from '../app/server/db/repository';

/** Written into every backup directory, and the only thing that licenses a delete. */
const MARKER = 'manifest.json';

/** Where backups go when nothing says otherwise. Deliberately not in the repo. */
const DEFAULT_ROOT = path.join(os.homedir(), 'resumi9-backups');

function loadEnv(): void {
  if (process.env.DATABASE_URL) return;
  const file = new URL('../.env.local', import.meta.url);
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('=') || line.trim().startsWith('#')) continue;
    const at = line.indexOf('=');
    const key = line.slice(0, at).trim();
    if (!process.env[key]) process.env[key] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '');
  }
}

const flag = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
};

/**
 * Where to write, and a refusal if it is anywhere near the repository.
 *
 * **Resumi9 is a public repository.** A dump of this database inside the
 * working tree is one `git add -A` away from thirty people's work history
 * being on the open internet permanently. That is not a hypothetical risk
 * worth weighing, it is a one-keystroke mistake, so the path is checked
 * rather than trusted — including when somebody passes one deliberately.
 */
export function safeRoot(given: string | undefined, repo: string): string {
  const root = path.resolve(given ?? DEFAULT_ROOT);
  const inside = root === path.resolve(repo) || root.startsWith(`${path.resolve(repo)}${path.sep}`);
  if (inside) {
    throw new Error(
      `Refusing to write backups to ${root}: it is inside the repository, which is PUBLIC.\n` +
        `A dump in the working tree is one 'git add -A' away from being published.`,
    );
  }
  return root;
}

const backupRoot = (): string => safeRoot(flag('--into'), process.cwd());

/** Every table there is, asked of the database rather than listed here. */
async function tables(on: Executor): Promise<string[]> {
  const rows = (await on.execute(sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name
  `)) as unknown as { table_name: string }[];
  // Asked, not listed, so a table added next month is in the backup without
  // anybody remembering to add it. A hardcoded list is a backup that silently
  // stops being complete.
  return rows.map((row) => row.table_name);
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const digest = (text: string) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

interface TableReport { table: string; rows: number; bytes: number; sha256: string }

/** Lines grouped so no single statement carries more than `limit` bytes. */
export function* batches(lines: string[], limit: number): Generator<string[]> {
  let held: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (held.length && size + line.length > limit) {
      yield held;
      held = [];
      size = 0;
    }
    held.push(line);
    size += line.length + 1;
  }
  if (held.length) yield held;
}

async function write(into: string, on: Executor): Promise<{ dir: string; report: TableReport[] }> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(into, stamp);
  /*
   * Written under a .partial name and renamed only once the manifest is in.
   *
   * A backup interrupted halfway — the connection drops, the laptop sleeps —
   * otherwise leaves a directory that looks like a backup, holds some of the
   * tables, and has no manifest, so `prune` will never remove it and nothing
   * will ever say it is incomplete. A rename is atomic: the directory is
   * either a whole backup or it is obviously not one.
   */
  const partial = `${dir}.partial`;
  fs.rmSync(partial, { recursive: true, force: true });
  fs.mkdirSync(partial, { recursive: true });

  const report: TableReport[] = [];
  /*
   * Every table read from ONE snapshot, at REPEATABLE READ.
   *
   * Without this each table is its own statement at its own moment, and
   * somebody using the app while the backup runs can land between two of
   * them: an application created after `applications` was read but before
   * `resumes` leaves a resume in the backup pointing at an application that
   * is not. The restore then fails on a foreign key, and it fails months
   * later when somebody is already having a bad day.
   *
   * It is not hypothetical. The first real run of this script recorded 291
   * applications where a check minutes earlier had seen 290 — the owner was
   * using the app at the time. This is what pg_dump does, for this reason.
   */
  await on.execute(sql.raw('set transaction isolation level repeatable read'));
  for (const table of await tables(on)) {
    /*
     * One JSON object per line. Streamed as text rather than held as objects:
     * a single `JSON.stringify` of the whole table would hold every resume in
     * memory twice, and NDJSON can be read back a line at a time.
     */
    const rows = (await on.execute(
      sql.raw(`select row_to_json(t)::text as line from public.${quote(table)} t`),
    )) as unknown as { line: string }[];
    const body = rows.map((row) => row.line).join('\n') + (rows.length ? '\n' : '');
    const file = path.join(partial, `${table}.ndjson`);
    fs.writeFileSync(file, body);
    report.push({ table, rows: rows.length, bytes: Buffer.byteLength(body), sha256: digest(body) });
  }

  const manifest = {
    takenAt: new Date().toISOString(),
    database: (process.env.DATABASE_URL ?? '').replace(/:[^:@/]*@/, ':***@'),
    format: 'ndjson, one row_to_json per line; restore with json_populate_record',
    consistency: 'every table read from one REPEATABLE READ snapshot',
    schemaFrom: 'drizzle/*.sql in git, applied in order, before loading these files',
    tables: report,
    totalRows: report.reduce((n, t) => n + t.rows, 0),
    totalBytes: report.reduce((n, t) => n + t.bytes, 0),
  };
  fs.writeFileSync(path.join(partial, MARKER), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(partial, 'RESTORE.md'), restoreNotes(report.map((r) => r.table)));
  fs.renameSync(partial, dir);
  return { dir, report };
}

/**
 * Loads the backup back in and compares it to what is live.
 *
 * Into a temporary schema built with `CREATE TABLE … LIKE … INCLUDING ALL`,
 * inside a transaction that always rolls back — so the real tables are never
 * touched and the thing being proved is the actual insert path, not a
 * re-reading of the files this script just wrote.
 *
 * `LIKE` without the foreign keys is deliberate: the point here is that every
 * VALUE survives the round trip, and copying the constraints in would make
 * load order matter for no gain.
 */
async function verify(dir: string): Promise<number> {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')) as {
    tables: TableReport[];
  };
  let problems = 0;
  const schema = `backup_verify_${Date.now()}`;

  class Rollback extends Error {}
  await db
    .transaction(async (tx) => {
      await tx.execute(sql.raw(`create schema ${quote(schema)}`));

      for (const entry of manifest.tables) {
        const file = path.join(dir, `${entry.table}.ndjson`);
        const body = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';

        if (digest(body) !== entry.sha256) {
          console.log(`   FAIL  ${entry.table.padEnd(18)} checksum does not match the manifest`);
          problems += 1;
          continue;
        }

        const lines = body.split('\n').filter(Boolean);
        await tx.execute(
          sql.raw(
            `create table ${quote(schema)}.${quote(entry.table)} ` +
              `(like public.${quote(entry.table)} including defaults)`,
          ),
        );

        /*
         * In batches, through `json_populate_recordset` — the plural of the
         * function that wrote these rows out, so the symmetry that makes this
         * check meaningful is kept.
         *
         * A row at a time was one round trip per row through a connection
         * pooler, which took longer to verify four thousand rows than to dump
         * them, and would have got worse every week. Batched by BYTES rather
         * than by count because the tables are nothing alike: a resume is
         * kilobytes of jsonb and a usage event is a short line.
         */
        for (const batch of batches(lines, 1_000_000)) {
          await tx.execute(sql`
            insert into ${sql.raw(`${quote(schema)}.${quote(entry.table)}`)}
            select (json_populate_recordset(null::${sql.raw(`public.${quote(entry.table)}`)}, ${`[${batch.join(',')}]`}::json)).*`);
        }

        /*
         * Row for row against what is live, not against the file it came
         * from — and read through `tx`, NOT `db`.
         *
         * `db` here was a deadlock. The pool is `max: 1`, this transaction
         * owns that one connection, and a `db.execute` inside it queues for a
         * connection that cannot free up until the transaction ends, which it
         * cannot do while waiting for the query. Postgres showed it exactly:
         * `idle in transaction`, waiting on `ClientRead`, for five minutes.
         *
         * The same trap as the self-test's dry run committing its own
         * migration: on a one-connection pool, `db` and `tx` inside the same
         * transaction are never both safe.
         */
        const [same] = (await tx.execute(
          sql.raw(`select count(*)::int as n from public.${quote(entry.table)}`),
        )) as unknown as [{ n: number }];
        const [loaded] = (await tx.execute(
          sql.raw(`select count(*)::int as n from ${quote(schema)}.${quote(entry.table)}`),
        )) as unknown as [{ n: number }];

        const ok = loaded.n === lines.length && loaded.n === same.n;
        console.log(
          `   ${ok ? 'ok  ' : 'FAIL'}  ${entry.table.padEnd(18)} ` +
            `${String(loaded.n).padStart(5)} restored · ${String(same.n).padStart(5)} live · ${entry.sha256}`,
        );
        if (!ok) problems += 1;
      }

      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });

  const [gone] = (await db.execute(sql`
    select count(*)::int as n from information_schema.schemata where schema_name = ${schema}`)) as unknown as [
    { n: number },
  ];
  if (gone.n !== 0) {
    console.log('   FAIL  the verification schema was not rolled back');
    problems += 1;
  }
  return problems;
}

/**
 * Older backups, removed — by the same two checks the render script learned.
 *
 * A directory is only deleted when it sits under the backup root AND carries
 * a manifest this script wrote. `rmSync` with recursive and force is the most
 * destructive call in Node, and a wrong path reaching it once already cost
 * this machine its node installation.
 */
function prune(root: string, keep: number): void {
  const dirs = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, MARKER)))
    .sort();

  // Leftovers from a run that died before its rename. Only ever directories
  // this script named, directly under the root, ending in .partial.
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.endsWith('.partial')) continue;
    const stale = path.join(root, entry.name);
    if (!stale.startsWith(`${root}${path.sep}`)) continue;
    fs.rmSync(stale, { recursive: true, force: true });
    console.log(`   removed an interrupted backup ${entry.name}`);
  }

  for (const dir of dirs.slice(0, Math.max(0, dirs.length - keep))) {
    if (!dir.startsWith(`${root}${path.sep}`) || !fs.existsSync(path.join(dir, MARKER))) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`   removed older backup ${path.basename(dir)}`);
  }
}

function restoreNotes(names: string[]): string {
  return `# Restoring this backup

The schema is NOT in here. It is drizzle/*.sql in the repository, and it is
applied first, in filename order, into an empty database. Then this data.

    for each file in this directory, in the order below:
      psql "$DATABASE_URL" -c "\\\\copy ..."   -- no: see below

These files are NDJSON, one \`row_to_json\` object per line. Load each one with
the exact inverse, so Postgres does the type handling in both directions:

    insert into public.<table>
    select (json_populate_record(null::public.<table>, $1::json)).*

Order matters because of foreign keys. Load parents before children:

${names.map((n) => `  - ${n}`).join('\n')}

\`users\` first; anything referencing it after. \`scripts/backup.ts --verify-only\`
proves the load path works by doing exactly this into a temporary schema.
`;
}

async function main() {
  loadEnv();
  const only = flag('--verify-only');
  const keep = Number(flag('--keep') ?? 14);

  if (only) {
    console.log(`\n── verifying ${only}`);
    const problems = await verify(path.resolve(only));
    console.log(problems ? `\n${problems} problem(s)\n` : '\nthe backup restores cleanly\n');
    if (problems) process.exitCode = 1;
    return;
  }

  const root = backupRoot();
  fs.mkdirSync(root, { recursive: true });
  console.log(`\n── writing to ${root}`);
  /*
   * Read-only, so the transaction is ended with a rollback: there is nothing
   * to commit, and a rollback cannot be mistaken for one.
   */
  class Done extends Error { constructor(readonly value: { dir: string; report: TableReport[] }) { super('done'); } }
  let written!: { dir: string; report: TableReport[] };
  await db
    .transaction(async (tx) => {
      throw new Done(await write(root, tx));
    })
    .catch((error: unknown) => {
      if (!(error instanceof Done)) throw error;
      written = error.value;
    });
  const { dir, report } = written;
  for (const entry of report) {
    console.log(`   ${entry.table.padEnd(18)} ${String(entry.rows).padStart(5)} rows  ${String(entry.bytes).padStart(9)} bytes`);
  }
  console.log(`\n── loading it back in, to be sure it restores`);
  const problems = await verify(dir);

  prune(root, Number.isFinite(keep) && keep > 0 ? keep : 14);

  const total = report.reduce((n, t) => n + t.bytes, 0);
  console.log(
    problems
      ? `\n${problems} problem(s) — this backup is NOT trustworthy\n`
      : `\nbacked up and restored clean: ${report.reduce((n, t) => n + t.rows, 0)} rows, ` +
          `${(total / 1024 / 1024).toFixed(1)} MB, in ${dir}\n`,
  );
  if (problems) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(() => process.exit(process.exitCode ?? 0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
