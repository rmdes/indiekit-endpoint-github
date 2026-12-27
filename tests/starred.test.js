import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

import GitHubEndpoint from "../index.js";
import { starredController } from "../lib/controllers/starred.js";
import { runFullSync, runIncrementalSync } from "../lib/starred-sync.js";
import { call, createApplication } from "./support/database.js";

const options = { token: "ghp_test", username: "ada" };
const realFetch = globalThis.fetch;

/** What GitHub has: starred repositories and lists */
let github;

const page = (nodes) => ({
  totalCount: nodes.length,
  pageInfo: { endCursor: null, hasNextPage: false },
});

beforeEach(() => {
  github = { stars: ["a/one", "a/two", "a/three"], lists: {}, count: 1 };
  globalThis.fetch = async (url, { body }) => {
    assert.equal(url, "https://api.github.com/graphql");
    const { stars, lists, count } = github;
    const viewer = body.includes("starredRepositories")
      ? {
          starredRepositories: {
            ...page(stars),
            edges: stars.map((fullName, index) => ({
              starredAt: `2026-01-0${index + 1}T00:00:00Z`,
              node: {
                nameWithOwner: fullName,
                name: fullName.split("/")[1],
                url: `https://github.com/${fullName}`,
                stargazerCount: count,
                forkCount: 0,
                pushedAt: null,
                isArchived: false,
                isPrivate: false,
              },
            })),
          },
        }
      : {
          lists: {
            ...page(Object.keys(lists)),
            nodes: Object.entries(lists).map(([slug, names]) => ({
              id: slug,
              name: slug.toUpperCase(),
              slug,
              isPrivate: false,
              items: {
                ...page(names),
                nodes: names.map((nameWithOwner) => ({ nameWithOwner })),
              },
            })),
          },
        };
    return Response.json({ data: { viewer } });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const all = async (application) =>
  (await call(starredController.all, application)).body;

test("a full sync adds, updates and removes, and answers without storage fields", async () => {
  const application = createApplication();
  github.lists = { tools: ["a/one", "a/two"], reading: ["a/one"] };
  await runFullSync(application, options);

  let data = await all(application);
  assert.deepEqual(data.stars.map((star) => star.fullName), ["a/three", "a/two", "a/one"]);
  assert.deepEqual(data.stars.map((star) => star.lists), [[], ["tools"], ["tools", "reading"]]);
  assert.equal(data.totalCount, 3);
  assert.ok(data.lastSync);
  assert.deepEqual(data.listMeta[0], { name: "TOOLS", slug: "tools", description: "", count: 2 });
  assert.ok(data.stars.every((star) => !("_id" in star) && !("updatedAt" in star)));

  github.stars = ["a/one", "a/four"];
  github.lists = { tools: ["a/four"] };
  github.count = 2;
  const result = await runFullSync(application, options);
  assert.deepEqual([result.upserted, result.modified, result.removed], [1, 1, 2]);

  data = await all(application);
  assert.deepEqual(
    data.stars.map((star) => [star.fullName, star.stars, star.lists]),
    [["a/four", 2, ["tools"]], ["a/one", 2, []]],
  );
});

test("an incremental sync keeps older stars, and their lists", async () => {
  const application = createApplication();
  github.lists = { tools: ["a/one"] };
  await runFullSync(application, options);

  github.stars = ["a/one", "a/five"];
  const result = await runIncrementalSync(application, options);

  assert.equal(result.upserted, 1);
  assert.equal(result.totalStars, 4);
  const { stars } = await all(application);
  assert.deepEqual(stars.find((star) => star.fullName === "a/one").lists, ["tools"]);
});

test("writes nothing for stars that did not change", async () => {
  const application = createApplication();
  github.lists = { tools: ["a/one"] };
  await runFullSync(application, options);
  const collection = application.collections.get("github_stars");
  const { writes } = collection;
  await runFullSync(application, options);

  assert.equal(collection.writes, writes);
});

test("a star listed on two pages is stored once", async () => {
  const application = createApplication();
  github.stars = ["a/one", "a/two", "a/one"];
  await runFullSync(application, options);

  assert.equal((await all(application)).totalCount, 2);
});

test("reads and updates stars saved by an old version", async () => {
  const application = createApplication({
    github_stars: [{ _id: { old: 1 }, fullName: "a/one", stars: 0, lists: [], starredAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01" }],
    github_sync_state: [{ _id: "starred_sync", lastFullSync: "2025-01-01", lists: [{ slug: "tools" }] }],
  });
  assert.equal((await all(application)).listMeta[0].slug, "tools");
  await runIncrementalSync(application, options);

  const { docs } = application.collections.get("github_stars");
  assert.equal(docs.length, 3);
  assert.deepEqual(docs[0]._id, { old: 1 });
  assert.equal(docs[0].stars, 1);
  const state = application.collections.get("github_sync_state").docs;
  assert.equal(state.length, 1);
  assert.equal(state[0].lastFullSync, "2025-01-01");
});

test("lists stars added since a date", async () => {
  const application = createApplication();
  await runFullSync(application, options);
  const response = await call(starredController.recent, application, {
    query: { since: "2026-01-01T00:00:00Z" },
  });
  assert.deepEqual(response.body.stars.map((star) => star.fullName), ["a/three", "a/two"]);

  const invalid = await call(starredController.recent, application, {
    query: { since: { $ne: "x" } },
  });
  assert.equal(invalid.statusCode, 400);
});

test("answers 503 without a database, not an empty list", async () => {
  const application = { collections: { get: () => undefined } };
  for (const handler of [starredController.all, starredController.recent]) {
    const response = await call(handler, application, { query: { since: "2026" } });
    assert.equal(response.statusCode, 503);
  }
});

test("syncs when the database opens after the plug-in starts, until it stops", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { collections } = createApplication();
  const start = () => {
    const application = {};
    const endpoint = new GitHubEndpoint(options);
    endpoint.init({
      addCollection() {},
      addEndpoint() {},
      config: { application },
    });
    application.collections = collections;
    return endpoint;
  };
  const stars = collections.get("github_stars");

  start().destroy();
  t.mock.timers.tick(15_000);
  await new Promise(setImmediate);
  assert.equal(stars.docs.length, 0);

  const endpoint = start();
  t.mock.timers.tick(15_000);
  for (let index = 0; index < 20; index++) await new Promise(setImmediate);
  assert.equal(stars.docs.length, 3);
  endpoint.destroy();
});
