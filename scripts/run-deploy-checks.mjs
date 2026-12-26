#!/usr/bin/env node

/**
 * Deploys, breaks and rolls back the production stack with scripts/deploy.sh,
 * from a clone of this repository with versions made up for the test. Needs the
 * images `:local`, as `pnpm test:production` builds them.
 */

import assert from "node:assert/strict";
import { appendFile, cp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { createEvidence, rootDir } from "./lib/isolated-stack.mjs";
import { check, httpsGet, productionStack } from "./lib/production-stack.mjs";

const IMAGES = ["server", "web", "browser", "backup", "postgres"].map((name) => `ghcr.io/sales-leadgeeks/petakeu-${name}`);
const VERSIONS = ["v0.0.1-test", "v0.0.2-test", "v0.0.3-test", "v0.0.4-test"];
const [first, second, broken, sick] = VERSIONS;

const evidence = await createEvidence("deploy");
const clone = path.join(evidence.dir, "clone");
const stack = await productionStack(evidence, { root: clone, version: first });
// The script itself writes the version into the settings.
delete stack.settings.PETAKEU_VERSION;
stack.env.DEPLOY_STATE_DIR = path.join(evidence.dir, "state");

const git = (...args) => evidence.run("git", ["-C", clone, "-c", "user.name=test", "-c", "user.email=test@localhost", ...args], { capture: true }).then(({ stdout }) => stdout.trim());
const deploy = (logFile, ...args) => stack.script("deploy.sh", args, { logFile });
const running = async () => {
  const { stdout } = await stack.compose(["ps", "--format", "{{.Service}} {{.Image}}"], { capture: true });
  return new Set(stdout.trim().split("\n").filter((line) => /petakeu-/.test(line)).map((line) => line.split(":").at(-1)));
};
const change = async (file, from, to) => {
  const text = await readFile(path.join(clone, file), "utf8");
  assert.ok(text.includes(from), `${file} has no ${from}`);
  await writeFile(path.join(clone, file), text.replace(from, to));
};

let exitCode = 0;
try {
  await evidence.run("git", ["clone", "--quiet", "--shared", rootDir, clone], { logFile: "clone.log" });
  // As they are now, committed or not.
  for (const file of ["docker-compose.prod.yml", "scripts"]) await cp(path.join(rootDir, file), path.join(clone, file), { recursive: true });
  await git("add", "--all");
  await git("commit", "--quiet", "--allow-empty", "--message", "first");
  await git("tag", first);
  await writeFile(path.join(clone, "CHANGED"), "second");
  await git("add", "--all");
  await git("commit", "--quiet", "--message", "second");
  await git("tag", second);
  await change("docker-compose.prod.yml", "command: [node, dist/index.js, api]", 'command: [node, -e, "process.exit(3)"]');
  await git("commit", "--quiet", "--all", "--message", "broken: ends at once");
  await git("tag", broken);
  await change("docker-compose.prod.yml", 'command: [node, -e, "process.exit(3)"]', "command: [node, dist/index.js, api]");
  await change("docker-compose.prod.yml", "API_UPSTREAM: api:4000", "API_UPSTREAM: api:4999");
  await git("commit", "--quiet", "--all", "--message", "sick: starts, but the web server cannot reach the API");
  await git("tag", sick);
  await git("checkout", "--quiet", "--detach", first);
  for (const image of IMAGES) for (const version of VERSIONS) await evidence.run("docker", ["tag", `${image}:local`, `${image}:${version}`], { capture: true });

  await stack.setUp();
  /** curl trusts the authority of the stack; before the first start there is none yet. */
  const trust = async () => {
    await stack.compose(["cp", "web:/data/caddy/pki/authorities/local/root.crt", path.join(evidence.dir, "root.crt")], { logFile: "cp.log" });
    stack.env.CURL_CA_BUNDLE = path.join(evidence.dir, "root.crt");
    return readFile(stack.env.CURL_CA_BUNDLE);
  };

  await check("the first version is deployed on a server that has no valid certificate yet, and says so", async () => {
    const { stdout } = await deploy("first.log", "--no-pull", first);
    assert.match(stdout, /certificate/);
    assert.match(stdout, /visitors do not get to it yet/);
    assert.deepEqual([...(await running())], [first]);
  });
  await check("a later version is not taken without a valid certificate", async () => {
    await assert.rejects(deploy("untrusted.log", "--no-pull", second), /does not become healthy either/);
    assert.deepEqual([...(await running())], [first]);
  });
  const ca = await trust();
  await stack.sql("INSERT INTO users(email, name, role) VALUES ('tetap@contoh.go.id', 'Tetap Ada', 'viewer')");
  const stillThere = async () => assert.equal(await stack.sql("SELECT COUNT(*) FROM users WHERE email = 'tetap@contoh.go.id'"), "1");

  await check("the next version is deployed after a backup, with changes of one's own, although the backup container is broken", async () => {
    const backups = Number(await stack.sql("SELECT COUNT(*) FROM backup_runs WHERE ok"));
    // Somebody needs more memory, and the backup disk does not let its owner be changed.
    await writeFile(path.join(clone, "docker-compose.own.yml"), "services:\n  api: { deploy: { resources: { limits: { memory: 700M } } } }\n  backup-volumes: { entrypoint: [\"false\"] }\n");
    await appendFile(stack.env.ENV_FILE, "COMPOSE_FILE=docker-compose.prod.yml:docker-compose.own.yml\n");
    await stack.compose(["stop", "backup"], { logFile: "stop-backup.log" });
    // The version that installed this server did not know every secret.
    const secret = path.join(stack.settings.SECRETS_DIR, "app_database_password");
    await rm(secret);
    const { output } = await deploy("second.log", "--no-pull", second);
    assert.match(output, /made \S*app_database_password/);
    assert.ok((await readFile(secret, "utf8")).length >= 32);
    assert.match(output, /Not everything else starts/);
    const { stdout: api } = await stack.compose(["ps", "--quiet", "api"], { capture: true });
    assert.equal((await evidence.run("docker", ["inspect", "--format", "{{.HostConfig.Memory}}", api.trim()], { capture: true })).stdout.trim(), String(700 * 1024 * 1024));
    assert.deepEqual([...(await running())].filter((version) => version !== first), [second]);
    assert.equal(await git("rev-parse", "HEAD"), await git("rev-parse", `${second}^{commit}`));
    assert.ok(Number(await stack.sql("SELECT COUNT(*) FROM backup_runs WHERE ok")) > backups);
    await stillThere();
  });

  for (const [name, version] of [["ends at once", broken], ["cannot be reached", sick]]) {
    await check(`a version that ${name} is replaced by the one before`, async () => {
      // As after a "git pull": the way back leads to the version that ran, not to what happened to be here.
      await git("checkout", "--quiet", "--detach", first);
      await assert.rejects(deploy(`${version}.log`, "--no-pull", version), new RegExp(`Went back to ${second}`));
      assert.deepEqual([...(await running())], [second]);
      assert.equal(await git("rev-parse", "HEAD"), await git("rev-parse", `${second}^{commit}`));
      assert.equal((await httpsGet(`${stack.origin}/healthz`, ca)).status, 200);
      await stillThere();
    });
  }

  await check("a version without images, or an unknown one, changes nothing", async () => {
    // Without those that prepare something and end, which may still be at it.
    const staying = async () => (await stack.compose(["ps", "--format", "{{.Service}} {{.ID}}"], { capture: true })).stdout.trim().split("\n").filter((line) => !/^(migrate|\S*volumes) /.test(line)).sort();
    const before = await staying();
    assert.ok(before.length >= 6, before.join());
    await assert.rejects(deploy("unknown.log", "--no-pull", "v9.9.9"), /There is no version v9\.9\.9|exited with/);
    await git("tag", "v0.0.5-test");
    await assert.rejects(deploy("no-images.log", "v0.0.5-test"), /Nothing was changed/);
    // Nor does one whose secrets cannot be made.
    stack.env.SECRETS_DIR = "/dev/null/secrets";
    await assert.rejects(deploy("no-secrets.log", "--no-pull", "v0.0.5-test"), /secrets and settings that v0\.0\.5-test needs could not be made/);
    delete stack.env.SECRETS_DIR;
    assert.equal(await git("rev-parse", "HEAD"), await git("rev-parse", `${second}^{commit}`));
    assert.deepEqual(await staying(), before);
    assert.match(await readFile(stack.env.ENV_FILE, "utf8"), new RegExp(`PETAKEU_VERSION=${second}\n$`));
  });

  await check("files of another version of PostgreSQL are refused, and stay as they are", async () => {
    const volume = `petakeu-former-${evidence.runId}`;
    const image = `${IMAGES.at(-1)}:local`;
    const inVolume = (...rest) => evidence.run("docker", ["run", "--rm", "--volume", `${volume}:/var/lib/postgresql`, ...rest], { capture: true });
    try {
      await inVolume("--entrypoint", "sh", image, "-c", "echo 16 > /var/lib/postgresql/PG_VERSION");
      await assert.rejects(inVolume("--env", "POSTGRES_PASSWORD=x", image), /holds a database of PostgreSQL 16[\s\S]*docs\/upgrading\.md/);
      assert.equal((await inVolume("--entrypoint", "ls", image, "-A", "/var/lib/postgresql")).stdout.trim(), "PG_VERSION");
    } finally {
      await evidence.run("docker", ["volume", "rm", "--force", volume], { capture: true });
    }
  });

  await check("rolling back by hand returns to the version before", async () => {
    await deploy("rollback.log", "--no-pull", "--rollback");
    assert.deepEqual([...(await running())], [first]);
    await stillThere();
  });
  console.log(`Deploying and rolling back work; evidence: ${evidence.dir}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.stack : String(error));
  console.error(`Evidence: ${evidence.dir}`);
} finally {
  await stack.remove().catch((error) => {
    exitCode = 1;
    console.error(`Unable to remove the stack: ${error.message}`);
  });
  for (const image of IMAGES) for (const version of VERSIONS) await evidence.run("docker", ["image", "rm", `${image}:${version}`], { capture: true }).catch(() => undefined);
}

process.exitCode = exitCode;
