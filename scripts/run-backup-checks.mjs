#!/usr/bin/env node

/**
 * Breaks backups and restores of the production stack in the ways that they
 * break on real servers, and checks that nothing is lost and nothing is hidden.
 * Needs the images `:local`, as `pnpm test:production` builds them.
 */

import assert from "node:assert/strict";
import { chmod, mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { createEvidence, rootDir } from "./lib/isolated-stack.mjs";
import { check, httpsGet, productionStack } from "./lib/production-stack.mjs";

const evidence = await createEvidence("backup");
const stack = await productionStack(evidence);
const { compose, settings, sql } = stack;

/** `petakeu-backup …` in a container of its own, with more options for Docker. */
const tool = async (args, options = []) => (await compose(["run", "--rm", "--no-deps", "-T", ...options, "backup", ...args], { capture: true })).output.replace(/^ Container .*\n/gm, "");
const inside = async (...args) => (await compose(["exec", "-T", "backup", ...args], { capture: true })).output;
const restore = (args, options = {}) => stack.script("restore.sh", args, { capture: true, ...options }).then(({ output }) => output);
const refused = (promise) => promise.then((output) => assert.fail(`did not fail: ${output}`), (error) => error.message);
const figures = () => sql("SELECT COUNT(*) || ' ' || SUM(gross_amount) FROM payments");
const id = (output) => /Backup finished: ([0-9a-f]{8})/.exec(output)[1];
const goodRuns = async () => Number(await sql("SELECT COUNT(*) FROM backup_runs WHERE ok"));
/** When `api` was started, to see whether anybody stopped it. */
const startedAt = async () => {
  const { stdout } = await compose(["ps", "--quiet", "api"], { capture: true });
  return (await evidence.run("docker", ["inspect", "--format", "{{.State.StartedAt}} {{.State.Health.Status}}", stdout.trim()], { capture: true })).stdout.trim();
};

let exitCode = 0;
try {
  await stack.setUp();
  await stack.up("up.log");
  await compose(["cp", "web:/data/caddy/pki/authorities/local/root.crt", path.join(evidence.dir, "root.crt")], { logFile: "cp.log" });
  const ca = await readFile(path.join(evidence.dir, "root.crt"));
  const answers = async () => (await httpsGet(`${stack.origin}/healthz`, ca)).body;
  await sql("INSERT INTO users(email, name, role) VALUES ('ada@contoh.go.id', 'Ada', 'admin')");
  await sql("INSERT INTO payments(id, region_id, period, amount, source, meta, gross_amount, share_amount, net_amount, revenue_type) SELECT gen_random_uuid(), id, '2026-01-01', 1000000, 'uji', '{}', 1000000, 150000, 850000, 'pkb' FROM regions WHERE level = 2");
  const right = await figures();
  const good = id(await inside("petakeu-backup", "run"));

  await check("a restore without an ID takes the backup that it showed, also after backing up spoiled figures", async () => {
    await sql("UPDATE payments SET gross_amount = 1");
    const output = await restore(["--yes"]);
    assert.match(output, new RegExp(`runs with the data of the backup ${good}`));
    assert.equal(await figures(), right);
    // The spoiled state was kept as well, for whoever wants something out of it.
    assert.match(await tool(["show"]), /payments 514 514\.00/);
    assert.match(await answers(), /"healthy"/);
  });

  await check("it asks first, and changes nothing for any other answer", async () => {
    const before = await startedAt();
    assert.match(await refused(evidence.run("sh", ["-c", `echo yes | scripts/restore.sh ${good}`], { env: stack.env, capture: true })), /Nothing was changed/);
    assert.equal(await startedAt(), before);
  });

  await check("a backup that does not exist, or is damaged, never stops Petakeu", async () => {
    const before = await startedAt();
    assert.match(await refused(restore(["--yes", "0000aaaa"])), /There is no such backup[\s\S]*Petakeu was not stopped/);
    // Half a dump, as they were made before the check at the end of the dump.
    await inside("sh", "-c", "mkdir -p /work/data && head -c 20000 /dev/urandom > /work/data/petakeu.dump && echo 'users 1' > /work/data/manifest && RESTIC_REPOSITORY=/backups RESTIC_PASSWORD_FILE=/run/secrets/backup_password RESTIC_CACHE_DIR=/tmp/restic restic backup --quiet --host $SERVER_ID --tag petakeu /work/data /storage; rm -r /work/data");
    assert.match(await refused(restore(["--yes"])), /Petakeu was not stopped/);
    assert.equal(await startedAt(), before);
    assert.equal(await sql("SELECT COUNT(*) FROM pg_database WHERE datname = 'petakeu_restored'"), "0");
    assert.equal(await figures(), right);
  });

  const broken = path.join(evidence.dir, "broken");
  await mkdir(broken);
  const fake = async (after) => {
    await writeFile(path.join(broken, "pg_dump"), `#!/bin/sh\n/usr/lib/postgresql/16/bin/pg_dump "$@"\ntruncate -s 100000 /work/data/petakeu.dump\n${after}\n`);
    await chmod(path.join(broken, "pg_dump"), 0o755);
  };
  const withFake = ["--volume", `${broken}:/broken:ro`, "--env", "PATH=/broken:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"];

  await check("a restore that fails after Petakeu was stopped starts it again with the data it had", async () => {
    await fake("exit 1");
    const override = path.join(evidence.dir, "override.yml");
    await writeFile(override, `services:\n  backup:\n    environment: { PATH: "/broken:/usr/bin:/bin:/usr/local/bin" }\n    volumes: ["${broken}:/broken:ro"]\n`);
    const env = { ...stack.env, COMPOSE_FILE: `${path.join(rootDir, "docker-compose.prod.yml")}:${override}` };
    await sql("UPDATE payments SET gross_amount = 2000000");
    assert.match(await refused(restore(["--yes", good], { env })), /The dump of the database broke off[\s\S]*Nothing was replaced. Starting Petakeu again/);
    assert.equal(await figures(), "514 1028000000.00");
    assert.match(await answers(), /"healthy"/);
    await sql("UPDATE payments SET gross_amount = 1000000");
    await compose(["up", "--detach", "--force-recreate", "--no-deps", "backup"], { logFile: "up-backup-again.log" });
  });

  await check("a dump that breaks off halfway is no good backup, whether it says so or not", async () => {
    const [runs, list] = [await goodRuns(), await tool(["list"])];
    for (const [after, reason] of [["exit 1", /The dump of the database broke off[\s\S]*Backup FAILED/], ["exit 0", /end of file[\s\S]*Backup FAILED/]]) {
      await fake(after);
      assert.match(await refused(tool(["run"], withFake)), reason);
    }
    assert.equal(await goodRuns(), runs);
    assert.equal(await sql("SELECT COUNT(*) FROM backup_runs WHERE NOT ok"), "3");
    assert.equal(await tool(["list"]), list);
  });

  await check("nor is one with a wrong password", async () => {
    const wrong = path.join(evidence.dir, "wrong-password");
    await writeFile(wrong, "not-the-password", { mode: 0o444 });
    assert.match(await refused(tool(["run"], ["--volume", `${wrong}:/run/secrets/backup_password:ro`])), /wrong password[\s\S]*Backup FAILED/);
  });

  // The files belong to the user of the container, and only that one may read them.
  const shell = (script) => tool(["-c", script], ["--entrypoint", "sh"]);
  const names = (list) => list.split("\n").filter((line) => /^[0-9a-f]{64}$/.test(line.trim()));
  const locks = async () => names(await shell("ls /backups/locks"));

  await check("a backup disk that is not mounted is noticed, instead of beginning anew below it", async () => {
    const away = `${settings.BACKUP_DIR}-away`;
    await compose(["stop", "backup"], { logFile: "stop-backup.log" });
    await rename(settings.BACKUP_DIR, away);
    await mkdir(settings.BACKUP_DIR);
    await chmod(settings.BACKUP_DIR, 0o777);
    assert.match(await refused(tool(["run"])), /is empty, although there have been backups. Is the disk mounted\?[\s\S]*Backup FAILED/);
    // Whoever wants to begin anew can.
    await tool(["init"]);
    id(await tool(["run"]));
    await shell("rm -rf /backups/*");
    await rmdir(settings.BACKUP_DIR);
    await rename(away, settings.BACKUP_DIR);
  });

  await check("a backup that is cut off, politely or not, does not hold up the next one", async () => {
    // Enough to be caught in the middle of it.
    await compose(["exec", "-T", "storage", "sh", "-c", "head -c 400000000 /dev/urandom > /data/uploads/large.bin"], { logFile: "large.log" });
    const busy = async () => {
      await shell("rm -f /work/last-success");
      await compose(["up", "--detach", "--no-deps", "backup"], { logFile: "up-busy.log" });
      let before = [];
      for (let tries = 0; tries < 100; tries += 1) {
        const now = names((await compose(["exec", "-T", "backup", "ls", "/backups/locks"], { capture: true })).stdout);
        // The one of the backup itself: the short steps before it have theirs for a moment only.
        if (now.some((lock) => before.includes(lock))) return;
        before = now;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      throw new Error("no backup began");
    };
    await busy();
    await compose(["stop", "backup"], { logFile: "stop-busy.log" });
    assert.deepEqual(await locks(), []);
    await busy();
    await compose(["kill", "backup"], { logFile: "kill-busy.log" });
    assert.equal((await locks()).length, 1);
    await compose(["rm", "--force", "backup"], { logFile: "rm-busy.log" });
    id(await tool(["run"]));
    assert.deepEqual(await locks(), []);
  });

  await check("servers that share a repository keep their own backups, and older ones go only when they are due", async () => {
    const old = "for hour in 1 2 3; do RESTIC_REPOSITORY=/backups RESTIC_PASSWORD_FILE=/run/secrets/backup_password RESTIC_CACHE_DIR=/tmp/restic restic backup --quiet --host $SERVER_ID --tag petakeu --time \"2020-01-01 0$hour:00:00\" /etc/hostname; done";
    await shell(old);
    const [mine] = [id(await tool(["run", "--keep-all"]))];
    const theirs = id(await tool(["run", "--keep-all"], ["--env", "SERVER_ID=other"]));
    assert.equal((await tool(["list"])).match(/2020-01-01/g).length, 3);
    assert.equal((await tool(["find"])).trim().split("\n").at(-1), mine);
    assert.equal((await tool(["find"], ["--env", "SERVER_ID=other"])).trim().split("\n").at(-1), theirs);
    // One that is new takes the latest of all.
    assert.equal((await tool(["find"], ["--env", "SERVER_ID=new"])).trim().split("\n").at(-1), theirs);
    await tool(["run"]);
    const list = await tool(["list"]);
    // The last of that day, and the oldest there is, which restic keeps while the numbers are not reached.
    assert.equal(list.match(/2020-01-01/g).length, 2);
    assert.ok(list.includes(theirs));
  });

  await check("the password of the backups can be replaced", async () => {
    const present = path.join(settings.SECRETS_DIR, "backup_password");
    const next = path.join(evidence.dir, "next-password");
    await writeFile(next, "the-next-password-of-the-backups", { mode: 0o444 });
    const change = () => tool(["new-password"], ["--volume", `${next}:/run/secrets/backup_password_new:ro`]);
    assert.match(await change(), /open with the new password/);
    // The file still holds the one before, which opens nothing any more.
    await refused(tool(["list"]));
    await refused(change());
    await rename(next, present);
    await compose(["up", "--detach", "--force-recreate", "--no-deps", "backup"], { logFile: "up-password.log" });
    id(await tool(["run"]));
  });
  console.log(`Backups and restores hold; evidence: ${evidence.dir}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.stack : String(error));
  console.error(`Evidence: ${evidence.dir}`);
} finally {
  await stack.remove().catch((error) => {
    exitCode = 1;
    console.error(`Unable to remove the stack: ${error.message}`);
  });
}

process.exitCode = exitCode;
