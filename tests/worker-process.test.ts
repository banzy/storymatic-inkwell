import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { DraftBuilder } from "../src/lib/draft/build.server";
import { DraftStore } from "../src/lib/draft/store.server";

const waitFor = async (check: () => Promise<boolean>, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw Error("Timed out waiting for worker");
};
test(
  "a killed worker is reclaimed by another process and reaches a terminal state",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"], timeout: 40000 },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const name = "storymatic_process_" + randomUUID().replaceAll("-", ""),
      db = client.db(name),
      projectId = randomUUID();
    let requests = 0;
    let reject = false;
    const server = createServer((_req, res) => {
      requests++;
      if (reject) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            type: "error",
            error: { type: "invalid_request_error", message: "synthetic test rejection" },
          }),
        );
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const processes: ChildProcess[] = [];
    const start = () => {
      const p = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts", "--once"], {
        cwd: process.cwd(),
        env: {
          PATH: process.env["PATH"],
          MONGODB_URI: process.env["STORYMATIC_TEST_MONGODB_URI"],
          MONGODB_DB: name,
          ANTHROPIC_API_KEY: "synthetic-test-key",
          ANTHROPIC_MODEL: "claude-sonnet-5-6",
          ANTHROPIC_BASE_URL: "http://127.0.0.1:" + port,
        },
        stdio: "ignore",
      });
      processes.push(p);
      return p;
    };
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), "A gardener finds a lost key.");
      const queued = await new DraftBuilder(store).start(projectId, "novel");
      // Simulate process death after the version insert and before enqueue.
      await db.collection("story_jobs").deleteOne({ id: queued.id });
      await db
        .collection("story_drafts")
        .updateOne(
          { id: queued.id },
          { $set: { model: "claude-sonnet-5-6", createdAt: new Date(0).toISOString() } },
        );
      const first = start();
      await waitFor(async () => requests > 0);
      const lease = (await db.collection("story_jobs").findOne({ id: queued.id }))!["lease"];
      first.kill("SIGKILL");
      await new Promise<void>((r) => first.once("exit", () => r()));
      await db
        .collection("story_jobs")
        .updateOne({ id: queued.id }, { $set: { availableAt: new Date(0) } });
      reject = true;
      const second = start();
      await waitFor(
        async () =>
          (await db.collection("story_jobs").findOne({ id: queued.id }))?.["state"] === "done",
      );
      const job = await db.collection("story_jobs").findOne({ id: queued.id });
      assert.notEqual(job?.["lease"], lease);
      assert.equal((await store.getVersion(projectId, queued.version))?.status, "failed");
      await waitFor(async () => second.exitCode !== null);
      assert.ok(requests >= 2);
    } finally {
      for (const p of processes) if (p.exitCode === null) p.kill("SIGKILL");
      server.closeAllConnections();
      server.close();
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "worker retries transient provider connection failures and stops on a non-transient error",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"], timeout: 45000 },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const name = "storymatic_transient_" + randomUUID().replaceAll("-", ""),
      db = client.db(name),
      projectId = randomUUID();
    let requests = 0;
    const server = createServer((req, res) => {
      requests++;
      if (requests <= 2) {
        req.socket.destroy();
        return;
      }
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "synthetic invalid request" },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    let worker: ChildProcess | undefined;
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Retry", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), "A baker discovers a key.");
      const queued = await new DraftBuilder(store).start(projectId, "novel");
      await db
        .collection("story_jobs")
        .updateOne({ id: queued.id }, { $set: { "payload.version.model": "claude-sonnet-5-6" } });
      worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
        cwd: process.cwd(),
        env: {
          PATH: process.env["PATH"],
          MONGODB_URI: process.env["STORYMATIC_TEST_MONGODB_URI"],
          MONGODB_DB: name,
          ANTHROPIC_API_KEY: "synthetic-test-key",
          ANTHROPIC_MODEL: "claude-sonnet-5-6",
          ANTHROPIC_BASE_URL: "http://127.0.0.1:" + port,
        },
        stdio: "ignore",
      });
      await waitFor(
        async () =>
          (await db.collection("story_jobs").findOne({ id: queued.id }))?.["state"] === "done",
        30000,
      );
      const job = await db.collection("story_jobs").findOne({ id: queued.id });
      assert.equal(job?.["attempts"], 1);
      assert.ok(requests >= 3);
      assert.equal((await store.getVersion(projectId, queued.version))?.status, "failed");
    } finally {
      if (worker?.exitCode === null) {
        worker.kill("SIGKILL");
        await new Promise<void>((r) => worker!.once("exit", () => r()));
      }
      server.closeAllConnections();
      server.close();
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "worker recovers a transient failure recorded just before its predecessor died",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"], timeout: 45000 },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const name = "storymatic_retry_gap_" + randomUUID().replaceAll("-", ""),
      db = client.db(name),
      projectId = randomUUID();
    const server = createServer((_req, res) => {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "synthetic invalid request" },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    let worker: ChildProcess | undefined;
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Gap", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), "A baker discovers a key.");
      const queued = await new DraftBuilder(store).start(projectId, "novel");
      await db.collection("story_jobs").updateOne(
        { id: queued.id },
        {
          $set: {
            "payload.version.model": "claude-sonnet-5-6",
            state: "running",
            lease: "dead",
            epoch: 1,
            availableAt: new Date(0),
          },
        },
      );
      await db.collection("story_drafts").updateOne(
        { id: queued.id },
        {
          $set: {
            status: "failed",
            error: "Storymatic couldn't reach its writing assistance. Your writing is saved.",
            lease: "dead",
            leaseEpoch: 1,
          },
        },
      );
      worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
        cwd: process.cwd(),
        env: {
          PATH: process.env["PATH"],
          MONGODB_URI: process.env["STORYMATIC_TEST_MONGODB_URI"],
          MONGODB_DB: name,
          ANTHROPIC_API_KEY: "synthetic-test-key",
          ANTHROPIC_MODEL: "claude-sonnet-5-6",
          ANTHROPIC_BASE_URL: "http://127.0.0.1:" + port,
        },
        stdio: "ignore",
      });
      await waitFor(
        async () =>
          (await db.collection("story_jobs").findOne({ id: queued.id }))?.["state"] === "done",
        30000,
      );
      const job = await db.collection("story_jobs").findOne({ id: queued.id });
      assert.equal(job?.["attempts"], 1);
      const result = await store.getVersion(projectId, queued.version);
      assert.equal(result?.status, "failed");
      assert.match(result?.error ?? "", /request configuration/);
    } finally {
      if (worker?.exitCode === null) {
        worker.kill("SIGKILL");
        await new Promise<void>((r) => worker!.once("exit", () => r()));
      }
      server.closeAllConnections();
      server.close();
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "orphan recovery refuses a different already-approved selection",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"], timeout: 30000 },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_approval_gap_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
      versionId = randomUUID(),
      changeId = randomUUID();
    let worker: ChildProcess | undefined;
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
      await db
        .collection("story_changes")
        .insertOne({ id: changeId, projectId, status: "applied", approved: [1], kind: "learned" });
      await db.collection("story_drafts").insertOne({
        id: versionId,
        projectId,
        status: "building",
        createdAt: new Date(0).toISOString(),
        queuedInput: {
          projectId,
          format: "novel",
          sources: [],
          previous: null,
          change: { id: changeId, kind: "learned", approved: [0] },
        },
      });
      worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
        cwd: process.cwd(),
        env: {
          PATH: process.env["PATH"],
          MONGODB_URI: process.env["STORYMATIC_TEST_MONGODB_URI"],
          MONGODB_DB: db.databaseName,
          ANTHROPIC_API_KEY: "synthetic-test-key",
          ANTHROPIC_MODEL: "claude-haiku-5-5",
        },
        stdio: "ignore",
      });
      await waitFor(
        async () =>
          (await db.collection("story_drafts").findOne({ id: versionId }))?.["status"] === "failed",
      );
      assert.equal(await db.collection("story_jobs").countDocuments({ id: versionId }), 0);
      assert.deepEqual(
        (await db.collection("story_changes").findOne({ id: changeId }))?.["approved"],
        [1],
      );
    } finally {
      if (worker?.exitCode === null) {
        worker.kill("SIGKILL");
        await new Promise<void>((r) => worker!.once("exit", () => r()));
      }
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "a replacement waits for the real lease to expire before reclaiming a killed worker's job",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"], timeout: 100000 },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_natural_lease_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    let requests = 0,
      reject = false;
    let replacementRequestAt = 0;
    const server = createServer((_req, res) => {
      requests++;
      if (reject) {
        replacementRequestAt = Date.now();
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            type: "error",
            error: { type: "invalid_request_error", message: "synthetic rejection" },
          }),
        );
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const workers: ChildProcess[] = [];
    const start = () => {
      const worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
        cwd: process.cwd(),
        env: {
          PATH: process.env["PATH"],
          MONGODB_URI: process.env["STORYMATIC_TEST_MONGODB_URI"],
          MONGODB_DB: db.databaseName,
          ANTHROPIC_API_KEY: "synthetic-test-key",
          ANTHROPIC_MODEL: "claude-sonnet-5-6",
          ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
        },
        stdio: "ignore",
      });
      workers.push(worker);
      return worker;
    };
    try {
      await db
        .collection("projects")
        .insertOne({
          id: projectId,
          title: "Synthetic natural lease",
          owner_id: "local",
          deleted_at: null,
        });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), "A gardener discovers a key.");
      const queued = await new DraftBuilder(store).start(projectId, "novel");
      await db
        .collection("story_jobs")
        .updateOne({ id: queued.id }, { $set: { "payload.version.model": "claude-sonnet-5-6" } });
      const first = start();
      await waitFor(async () => requests > 0);
      const original = await db.collection("story_jobs").findOne({ id: queued.id });
      assert.ok(original?.["availableAt"] instanceof Date);
      const expires = original["availableAt"].getTime();
      first.kill("SIGKILL");
      await new Promise<void>((resolve) => first.once("exit", () => resolve()));
      reject = true;
      start();
      await waitFor(
        async () =>
          (await db.collection("story_jobs").findOne({ id: queued.id }))?.["state"] === "done",
        75000,
      );
      const reclaimed = await db.collection("story_jobs").findOne({ id: queued.id });
      assert.ok(replacementRequestAt >= expires, "the worker must not reclaim a live lease");
      assert.notEqual(reclaimed?.["lease"], original?.["lease"]);
      assert.equal(reclaimed?.["epoch"], 2);
      assert.equal((await store.getVersion(projectId, queued.version))?.status, "failed");
      assert.ok(requests >= 2);
    } finally {
      for (const worker of workers)
        if (worker.exitCode === null && worker.signalCode === null) {
          worker.kill("SIGKILL");
          await new Promise<void>((resolve) => worker.once("exit", () => resolve()));
        }
      server.closeAllConnections();
      server.close();
      await db.dropDatabase();
      await client.close();
    }
  },
);
