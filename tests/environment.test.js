import assert from "node:assert/strict";
import { it } from "node:test";

it("reads the username from GITHUB_USERNAME unless the configuration has one", async () => {
  process.env.GITHUB_USERNAME = "ada";
  const { default: GitHubEndpoint } = await import("../index.js");
  assert.equal(new GitHubEndpoint().options.username, "ada");
  assert.equal(new GitHubEndpoint({ username: "mary" }).options.username, "mary");
  assert.ok(new GitHubEndpoint().environment.includes("GITHUB_USERNAME"));
});
