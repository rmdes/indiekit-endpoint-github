import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

import GitHubEndpoint from "../index.js";
import { changelogController } from "../lib/controllers/changelog.js";
import { commitsController } from "../lib/controllers/commits.js";
import { contributionsController } from "../lib/controllers/contributions.js";
import { GitHubClient } from "../lib/github-client.js";
import { call } from "./support/database.js";

const realFetch = globalThis.fetch;
let requests;
let answer;

beforeEach(() => {
  new GitHubClient().cache.clear();
  requests = [];
  answer = () => [];
  globalThis.fetch = async (url) => {
    requests.push(url);
    const body = answer(url);
    return body instanceof Response ? body : Response.json(body);
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const application = {
  githubConfig: {
    username: "ada",
    cacheTtl: 60_000,
    limits: { commits: 10, contributions: 10 },
  },
};
const next = (error) => {
  throw error;
};

test("a second request is answered from the cache", async () => {
  await new GitHubClient().getUserStarred("ada");
  await new GitHubClient().getUserStarred("ada");
  assert.equal(requests.length, 1);
});

test("the changelog is answered from the cache too", async () => {
  answer = (url) =>
    url.includes("/users/")
      ? [{ name: "indiekit", owner: { login: "ada" }, private: false }]
      : [];
  const request = [changelogController.api, application, { query: { days: "7" } }];
  await call(...request);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await call(...request);
  assert.equal(requests.length, 2);
});

test("private answers for the dashboard never reach public pages", async () => {
  answer = () => [{ name: "secret", private: true }, { name: "open", private: false }];
  const admin = await new GitHubClient({ includePrivate: true }).getUserStarred("ada");
  const visitor = await new GitHubClient().getUserStarred("ada");
  assert.equal(admin.length, 2);
  assert.deepEqual(visitor.map((repo) => repo.name), ["open"]);
});

test("the cache lets go of old answers", async () => {
  const client = new GitHubClient({ cacheTtl: 1 });
  for (let index = 0; index < 20; index++) await client.getRepo("ada", index);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await client.getRepo("ada", "last");
  assert.equal(client.cache.size, 1);
});

test("reports a GitHub error, not an empty list", async () => {
  answer = () => Response.json({ message: "API rate limit exceeded" }, { status: 403 });
  for (const { api } of [commitsController, contributionsController]) {
    await assert.rejects(
      api({ app: { locals: { application } }, query: {} }, {}, next),
      { status: 403 },
    );
  }
});

test("limits left out keep their default", () => {
  const { limits } = new GitHubEndpoint({ limits: { commits: 3 } }).options;
  assert.deepEqual([limits.commits, limits.contributions, limits.activity], [3, 10, 20]);
});
