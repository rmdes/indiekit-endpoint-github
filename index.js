import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { activityController } from "./lib/controllers/activity.js";
import { changelogController } from "./lib/controllers/changelog.js";
import { commitsController } from "./lib/controllers/commits.js";
import { contributionsController } from "./lib/controllers/contributions.js";
import { dashboardController } from "./lib/controllers/dashboard.js";
import { featuredController } from "./lib/controllers/featured.js";
import { starsController } from "./lib/controllers/stars.js";
import { starredController } from "./lib/controllers/starred.js";
import { reposController } from "./lib/controllers/repos.js";
import { GITHUB_BLOCKS } from "./lib/blocks.js";
import { startStarredSync } from "./lib/starred-sync.js";

// Module-level routers (matching Indiekit's endpoint pattern)
const protectedRouter = express.Router();
const publicRouter = express.Router();

const defaults = {
  mountPath: "/github",
  username: process.env.GITHUB_USERNAME ?? "",
  token: process.env.GITHUB_TOKEN,
  cacheTtl: 900_000, // 15 minutes in ms
  limits: {
    commits: 10,
    stars: 20,
    contributions: 10,
    activity: 20,
    repos: 10,
  },
  repos: [], // Empty = all repos, or specify ['owner/repo', ...] for filtering activity
  featuredRepos: [], // Repos to showcase with commits, e.g. ['owner/repo', ...]
};

export default class GitHubEndpoint {
  name = "GitHub activity endpoint";

  constructor(options = {}) {
    this.options = {
      ...defaults,
      ...options,
      limits: { ...defaults.limits, ...options.limits },
    };
    this.mountPath = this.options.mountPath;
  }

  get environment() {
    return ["GITHUB_TOKEN", "GITHUB_USERNAME"];
  }

  get localesDirectory() {
    return path.join(path.dirname(fileURLToPath(import.meta.url)), "locales");
  }

  get navigationItems() {
    return {
      href: this.options.mountPath,
      text: "github.title",
      requiresDatabase: false,
    };
  }

  get shortcutItems() {
    return {
      url: this.options.mountPath,
      name: "github.activity",
      iconName: "syndicate",
      requiresDatabase: false,
    };
  }

  get blocks() {
    return GITHUB_BLOCKS;
  }

  /**
   * Protected routes (require authentication)
   * HTML pages for admin dashboard
   */
  get routes() {
    // Dashboard
    protectedRouter.get("/", dashboardController.get);

    // Individual sections (HTML pages)
    protectedRouter.get("/commits", commitsController.get);
    protectedRouter.get("/stars", starsController.get);
    protectedRouter.get("/contributions", contributionsController.get);
    protectedRouter.get("/activity", activityController.get);
    protectedRouter.get("/featured", featuredController.get);
    protectedRouter.get("/starred/sync", starredController.sync);

    return protectedRouter;
  }

  /**
   * Public routes (no authentication required)
   * JSON API endpoints for Eleventy widgets
   */
  get routesPublic() {
    // JSON API for widgets - publicly accessible
    publicRouter.get("/api/commits", commitsController.api);
    publicRouter.get("/api/stars", starsController.api);
    publicRouter.get("/api/contributions", contributionsController.api);
    publicRouter.get("/api/activity", activityController.api);
    publicRouter.get("/api/featured", featuredController.api);
    publicRouter.get("/api/changelog", changelogController.api);
    publicRouter.get("/api/starred/all", starredController.all);
    publicRouter.get("/api/starred/recent", starredController.recent);
    publicRouter.get("/api/repos", reposController.api);

    return publicRouter;
  }

  init(Indiekit) {
    Indiekit.addEndpoint(this);

    // Indiekit sets this at each request, but background work can start before
    // the first one
    Indiekit.config.application.collections = Indiekit.collections;

    // Cache for starred repositories
    Indiekit.addCollection("github_stars", [
      { key: { fullName: 1 }, unique: true },
    ]);
    Indiekit.addCollection("github_sync_state");

    // Store config for controller access
    const { application } = Indiekit.config;
    application.githubConfig = this.options;
    application.githubEndpoint = this.mountPath;

    this._stopSync = startStarredSync(application, this.options);
  }

  destroy() {
    this._stopSync?.();
  }
}
