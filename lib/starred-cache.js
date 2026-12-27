/**
 * Database cache for starred repositories
 * Uses only Indiekit's Collection API, so that any database adapter works
 * @see {@link https://getindiekit.com/api/add-collection}
 * @module starred-cache
 */

const STATE = { _id: "starred_sync" };

/**
 * Get the collections, if Indiekit has a database
 * @param {object} application - Application instance
 * @returns {{stars: object, state: object}|undefined}
 */
export function getStarredCollections(application) {
  const stars = application.collections?.get("github_stars");
  const state = application.collections?.get("github_sync_state");
  return stars && state ? { stars, state } : undefined;
}

const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);

/**
 * Add new starred repos, and update those that changed
 * Uses fullName as unique key
 * @param {object} collection
 * @param {Array} stars - Array of formatted starred repos
 * @returns {Promise<{upserted: number, modified: number}>}
 */
export async function syncStars(collection, stars) {
  const saved = new Map(
    (await collection.find().toArray()).map((star) => [star.fullName, star]),
  );
  // GitHub repeats a repo when the list moves while its pages are read
  const current = new Map(stars.map((star) => [star.fullName, star]));
  const updatedAt = new Date().toISOString();

  const added = [];
  let modified = 0;
  for (const [fullName, star] of current) {
    const before = saved.get(fullName);
    if (!before) {
      added.push({ ...star, updatedAt });
    } else if (Object.keys(star).some((key) => differs(star[key], before[key]))) {
      await collection.updateOne({ fullName }, { $set: { ...star, updatedAt } });
      modified++;
    }
  }
  if (added.length > 0) await collection.insertMany(added);

  return { upserted: added.length, modified };
}

/**
 * Remove starred repos that no longer exist in the full list
 * Called during full sync to handle unstarred repos
 * @param {object} collection
 * @param {Set<string>} currentFullNames - Set of all current starred repo fullNames
 * @returns {Promise<number>} Number of removed repos
 */
export async function removeUnstarred(collection, currentFullNames) {
  const gone = (await collection.find().toArray()).filter(
    (star) => !currentFullNames.has(star.fullName),
  );
  for (const { fullName } of gone) await collection.deleteOne({ fullName });
  return gone.length;
}

/**
 * Annotate starred repos with their GitHub List memberships
 * @param {object} collection
 * @param {Array<{slug: string, repoFullNames: string[]}>} lists
 * @returns {Promise<{listsProcessed: number, reposAnnotated: number}>}
 */
export async function annotateWithLists(collection, lists) {
  // Build fullName → slugs map in memory
  const repoToLists = new Map();
  for (const list of lists) {
    for (const fullName of list.repoFullNames) {
      if (!repoToLists.has(fullName)) repoToLists.set(fullName, []);
      repoToLists.get(fullName).push(list.slug);
    }
  }

  let reposAnnotated = 0;
  for (const star of await collection.find().toArray()) {
    const slugs = repoToLists.get(star.fullName) || [];
    if (!differs(star.lists, slugs)) continue;
    await collection.updateOne(
      { fullName: star.fullName },
      { $set: { lists: slugs } },
    );
    reposAnnotated++;
  }

  return { listsProcessed: lists.length, reposAnnotated };
}

/**
 * Get starred repos, latest first
 * @param {object} collection
 * @param {string} [since] - Only those starred after this ISO 8601 date
 * @returns {Promise<Array>}
 */
export async function getStars(collection, since) {
  const stars = await collection
    .find(since ? { starredAt: { $gt: since } } : {})
    .sort({ starredAt: -1 })
    .toArray();
  return stars.map(({ _id, updatedAt, ...star }) => star);
}

/**
 * Get total count of starred repos in cache
 * @param {object} collection
 * @returns {Promise<number>}
 */
export async function getStarCount(collection) {
  return collection.countDocuments({});
}

/**
 * Get sync state
 * @param {object} collection
 * @returns {Promise<object>}
 */
export async function getSyncState(collection) {
  const state = await collection.findOne(STATE);
  return state || { lastIncrementalSync: null, lastFullSync: null };
}

/**
 * Update sync state
 * @param {object} collection
 * @param {object} update - Fields to update
 */
export async function updateSyncState(collection, update) {
  const state = await collection.findOne(STATE);
  await collection.replaceOne(
    STATE,
    { ...state, ...update, ...STATE },
    { upsert: true },
  );
}
