/**
 * Background sync scheduler for starred repositories
 * @module starred-sync
 */

import { fetchAllStarred, fetchAllLists } from "./github-graphql.js";
import {
  getStarredCollections,
  syncStars,
  removeUnstarred,
  annotateWithLists,
  getStarCount,
  updateSyncState,
} from "./starred-cache.js";

const SIX_HOURS = 6 * 60 * 60 * 1000;
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

let syncStatus = {
  syncing: false,
  lastSync: null,
  lastError: null,
  totalStars: 0,
};

/**
 * Get current sync status (safe copy for templates/API)
 * @returns {object}
 */
export function getStarredSyncStatus() {
  return { ...syncStatus };
}

/**
 * Fetch GitHub Lists and annotate starred repos
 * @param {object} application - Application instance
 * @param {object} options - Plugin options (needs token)
 */
export async function syncListsManual(application, options) {
  return syncLists(application, options);
}

async function syncLists(application, options) {
  try {
    const { stars, state } = getStarredCollections(application);
    const lists = await fetchAllLists(options.token);

    if (lists.length > 0) {
      const result = await annotateWithLists(stars, lists);
      console.log(
        `[GitHub Stars] Lists sync: ${result.listsProcessed} lists, ${result.reposAnnotated} repos annotated`,
      );
    }

    // Store list metadata in sync state
    const listMeta = lists.map((l) => ({
      name: l.name,
      slug: l.slug,
      description: l.description,
      count: l.repoFullNames.length,
    }));

    await updateSyncState(state, { lists: listMeta });
  } catch (error) {
    console.error("[GitHub Stars] Lists sync failed:", error.message);
    // Non-fatal — starred data is still usable without lists
  }
}

/**
 * Start the background sync scheduler
 * @param {object} application - Application instance
 * @param {object} options - Plugin options (needs token, username)
 * @returns {Function} Stops the scheduler
 */
export function startStarredSync(application, options) {
  if (!options.token) {
    console.warn("[GitHub Stars] No token configured, starred sync disabled");
    return () => {};
  }

  // The database opens after plugins initialise, so look for it at each run
  const run = async (sync) => {
    const collections = getStarredCollections(application);
    if (!collections) return;
    try {
      await sync(collections);
    } catch (error) {
      console.error("[GitHub Stars] Sync error:", error.message);
    }
  };

  // Initial sync after 15s delay (let other plugins init first)
  const initial = setTimeout(run, 15_000, async ({ stars }) => {
    if ((await getStarCount(stars)) === 0) {
      console.log("[GitHub Stars] Empty cache, running full sync...");
      await runFullSync(application, options);
    } else {
      await runIncrementalSync(application, options);
      await syncLists(application, options);
    }
  });

  // Incremental sync every 6 hours (also re-annotate lists for new stars)
  const incremental = setInterval(run, SIX_HOURS, async () => {
    await runIncrementalSync(application, options);
    await syncLists(application, options);
  });

  // Full sync every 7 days
  const full = setInterval(run, SEVEN_DAYS, () =>
    runFullSync(application, options),
  );

  return () => {
    clearTimeout(initial);
    clearInterval(incremental);
    clearInterval(full);
  };
}

/**
 * Run incremental sync (fetch first 2 pages = 200 most recent stars)
 * @param {object} application - Application instance
 * @param {object} options - Plugin options
 * @returns {Promise<object>} Sync result
 */
export async function runIncrementalSync(application, options) {
  if (syncStatus.syncing) {
    return { error: "Sync already in progress" };
  }

  syncStatus.syncing = true;
  syncStatus.lastError = null;

  try {
    const { stars: collection, state } = getStarredCollections(application);

    const { stars } = await fetchAllStarred(options.token, { maxPages: 2 });

    const result = await syncStars(collection, stars);
    const totalStars = await getStarCount(collection);

    syncStatus.lastSync = new Date().toISOString();
    syncStatus.totalStars = totalStars;
    syncStatus.syncing = false;

    await updateSyncState(state, {
      lastIncrementalSync: syncStatus.lastSync,
      totalStars,
    });

    console.log(
      `[GitHub Stars] Incremental sync: ${result.upserted} new, ${result.modified} updated, ${totalStars} total`,
    );

    return { ...result, totalStars };
  } catch (error) {
    syncStatus.lastError = error.message;
    syncStatus.syncing = false;
    console.error("[GitHub Stars] Incremental sync failed:", error.message);
    return { error: error.message };
  }
}

/**
 * Run full sync (fetch ALL starred repos, remove unstarred)
 * @param {object} application - Application instance
 * @param {object} options - Plugin options
 * @returns {Promise<object>} Sync result
 */
export async function runFullSync(application, options) {
  if (syncStatus.syncing) {
    return { error: "Sync already in progress" };
  }

  syncStatus.syncing = true;
  syncStatus.lastError = null;

  try {
    const { stars: collection, state } = getStarredCollections(application);

    const { stars, totalCount } = await fetchAllStarred(options.token, {
      onPage: (page, fetched, total) => {
        console.log(`[GitHub Stars] Full sync: page ${page}, ${fetched}/${total} fetched`);
      },
    });

    const result = await syncStars(collection, stars);

    // Remove repos that were unstarred
    const currentNames = new Set(stars.map((s) => s.fullName));
    const removed = await removeUnstarred(collection, currentNames);

    const totalStars = await getStarCount(collection);

    syncStatus.lastSync = new Date().toISOString();
    syncStatus.totalStars = totalStars;
    syncStatus.syncing = false;

    await updateSyncState(state, {
      lastFullSync: syncStatus.lastSync,
      lastIncrementalSync: syncStatus.lastSync,
      totalStars,
    });

    // Sync lists during full sync
    await syncLists(application, options);

    console.log(
      `[GitHub Stars] Full sync complete: ${result.upserted} new, ${result.modified} updated, ${removed} removed, ${totalStars} total (GitHub reports ${totalCount})`,
    );

    return { ...result, removed, totalStars, totalCount };
  } catch (error) {
    syncStatus.lastError = error.message;
    syncStatus.syncing = false;
    console.error("[GitHub Stars] Full sync failed:", error.message);
    return { error: error.message };
  }
}
