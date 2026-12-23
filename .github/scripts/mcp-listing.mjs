#!/usr/bin/env node
// Stamps the Sauce MCP server's registry listing (server.json) for one published npm version, once
// npm serves that version. `publish-mcp.yml` runs it from main's checkout, so this script is main's.
// The release's tag supplies data only: server.json and package.json, as git stores them at the tag's
// commit, which must be on main. Nothing from a tag runs. A retry of an older version publishes that
// version's listing, and a fix to this script on main serves the retry too. No dependencies, no secret.
//
//   node .github/scripts/mcp-listing.mjs --version X.Y.Z
//
// It reads the release's `name` and `mcpName` from its package.json and its server.json, both from the
// tag (see releaseFiles), and checks that the listing is exactly one npm package, its identifier the
// package name, under `mcpName`. It then waits until npm serves X.Y.Z's metadata and its tarball,
// checks that npm's answer names the same package, version and mcpName, and only then writes both
// versions into server.json. Nothing else in the listing changes.
//
// WAITING. npm accepts a publish before it serves it: for 1.3.0 the metadata appeared about eight
// minutes after the publish and the tarball about three minutes after that. So npm is asked every
// 20 s, for at most 25 minutes. Only a 404 and a transient answer (429, 5xx, a request that fails,
// or times out, or a body that does not arrive whole or is not npm's metadata) are waited on.
// Anything else fails at once, including a different name, version or mcpName, because waiting
// cannot change those.
//
// The fetch, the sleep and the clock are parameters, so the tests need neither network nor time.
import { execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const NPM = "https://registry.npmjs.org";
const WAIT_LIMIT_MS = 25 * 60_000;
const POLL_MS = 20_000;
// Each timeout covers its request's body as well as its headers. The tarball is about 7 MB, so its
// limit allows for 58 KB/s.
const TIMEOUTS_MS = { metadata: 30_000, tarball: 120_000 };
// Semver's grammar, no leading zeros: the version is put into a URL, so only an exact X.Y.Z goes in.
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export class ListingError extends Error {}

/** Throws unless `server` lists exactly one npm package, `name`, and is named `mcpName`. */
export function checkListing(server, { name, mcpName }) {
  if (server.name !== mcpName) {
    throw new ListingError(
      `server.json is named ${server.name}, not package.json's mcpName ${mcpName}`,
    );
  }
  const packages = server.packages ?? [];
  if (packages.length !== 1) {
    throw new ListingError(`server.json must list exactly one package, found ${packages.length}`);
  }
  const [{ registryType, identifier }] = packages;
  if (registryType !== "npm") {
    throw new ListingError(`server.json's package is ${registryType}, not npm`);
  }
  if (identifier !== name) {
    throw new ListingError(`server.json's package is ${identifier}, not ${name}`);
  }
}

/** Throws unless npm's answer for `version` is this package at that version, under `mcpName`. */
export function checkPublished(published, { name, version, mcpName }) {
  if (published.name !== name) {
    throw new ListingError(`npm answered ${published.name}, not ${name}`);
  }
  if (published.version !== version) {
    throw new ListingError(`npm answered ${name}@${published.version}, not ${version}`);
  }
  if (published.mcpName !== mcpName) {
    throw new ListingError(
      `npm's ${name}@${version} has mcpName ${published.mcpName ?? "none"}, not ${mcpName}: release a version that carries it first`,
    );
  }
}

/** server.json for the published version: both versions set to it, nothing else changed. */
export function stampListing(server, target, published) {
  checkPublished(published, target);
  checkListing(server, target);
  return {
    ...server,
    version: target.version,
    packages: server.packages.map((pkg) => ({ ...pkg, version: target.version })),
  };
}

// git with an argument array and no shell, on the clone the script runs from.
function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * The release's server.json and package.json, as git stores them at the commit `refs/tags/v<version>`
 * names. The tag supplies data only. Its commit must be on the checked-out branch, main: no ruleset
 * protects tags, so anyone who can push could tag an unreviewed commit, and its data would be read.
 * A tag whose commit has no server.json predates the listing.
 */
export function releaseFiles(version, { cwd = process.cwd() } = {}) {
  const ref = `refs/tags/v${version}`;
  let commit;
  try {
    commit = git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim();
  } catch (error) {
    if (error.status !== 1) throw error;
    throw new ListingError(`${ref} does not exist: tag the release before publishing its listing`);
  }
  try {
    git(cwd, ["merge-base", "--is-ancestor", commit, "HEAD"]);
  } catch (error) {
    if (error.status !== 1) throw error;
    throw new ListingError(
      `${ref} is ${commit}, which is not on main. Refusing to read or publish its listing.`,
    );
  }
  if (git(cwd, ["ls-tree", "--name-only", commit, "--", "server.json"]).trim() !== "server.json") {
    throw new ListingError(
      `${ref} (${commit}) has no server.json: it predates the registry listing`,
    );
  }
  return {
    server: JSON.parse(git(cwd, ["show", `${commit}:server.json`])),
    pkg: JSON.parse(git(cwd, ["show", `${commit}:package.json`])),
  };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The text of a failure. Not `error.message`: a request can fail with no error object, and reading a
// property of undefined would end the wait with a TypeError rather than a ListingError.
const messageOf = (error) => error?.message ?? String(error);

// One GET, its body taken whole by `read` inside the request's timeout. `{ value }` once it has.
// `{ waiting }` for a 404, a 429, a 5xx, a request that fails, or a body `read` cannot take whole (a
// dropped connection, a timeout, an empty body, a body that is not what was asked for). Any other
// status is not something waiting can fix, so it throws. Only that ListingError ends the wait: the
// status alone decides a non-200 answer, whatever its body does.
async function get(fetch, url, timeoutMs, read) {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    return { waiting: `${url}: ${messageOf(error)}` };
  }
  if (response.status !== 200) {
    // Cancelled to free the connection, never awaited: a body that is already broken rejects the
    // cancel, and one that never releases would hang it. Neither may change the answer.
    response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 429 || response.status >= 500) {
      return { waiting: `${url}: HTTP ${response.status}` };
    }
    throw new ListingError(`npm answered HTTP ${response.status} for ${url}`);
  }
  try {
    return { value: await read(response) };
  } catch (error) {
    return { waiting: `${url}: the body did not arrive whole (${messageOf(error)})` };
  }
}

// One look at npm: `{ published }` once the metadata and the tarball are both served whole, else
// `{ waiting }` with what it is waiting for.
async function attempt(fetch, target, timeouts) {
  const metadata = await get(
    fetch,
    `${NPM}/${encodeURIComponent(target.name)}/${target.version}`,
    timeouts.metadata,
    async (response) => {
      const value = JSON.parse(await response.text());
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("the body is not npm's metadata");
      }
      return value;
    },
  );
  if (metadata.waiting) return metadata;
  const { value: published } = metadata;
  checkPublished(published, target);
  const tarball = published.dist?.tarball;
  if (typeof tarball !== "string") {
    throw new ListingError(`npm's ${target.name}@${target.version} names no tarball`);
  }
  const archive = await get(fetch, tarball, timeouts.tarball, async (response) => {
    if ((await response.arrayBuffer()).byteLength === 0) throw new Error("the body is empty");
  });
  if (archive.waiting) return archive;
  return { published };
}

/**
 * Waits until npm serves `target` (`{ name, version, mcpName }`) and its tarball, and returns npm's
 * metadata for it. Its pauses add up to at most `limitMs`; the last look can run past it by up to
 * the tarball's timeout.
 */
export async function waitForNpm(
  target,
  {
    fetch = globalThis.fetch,
    sleep = pause,
    now = Date.now,
    log = console.error,
    limitMs = WAIT_LIMIT_MS,
    pollMs = POLL_MS,
    timeouts = TIMEOUTS_MS,
  } = {},
) {
  const started = now();
  for (;;) {
    const look = await attempt(fetch, target, timeouts);
    if (look.published) return look.published;
    const waited = now() - started;
    if (waited >= limitMs) {
      throw new ListingError(
        `npm still does not serve ${target.name}@${target.version} after ${limitMs / 60_000} minutes (last answer: ${look.waiting}). Once npm serves it, dispatch Publish to MCP Registry on main with ${target.version}.`,
      );
    }
    const delay = Math.min(pollMs, limitMs - waited);
    log(
      `npm does not serve ${target.name}@${target.version} yet (${look.waiting}); checking again in ${delay / 1000} s`,
    );
    await sleep(delay);
  }
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { version: { type: "string" } },
    strict: true,
  });
  const version = values.version ?? "";
  if (!VERSION.test(version)) {
    throw new ListingError("usage: node .github/scripts/mcp-listing.mjs --version X.Y.Z");
  }
  const { server, pkg } = releaseFiles(version);
  const target = { name: pkg.name, version, mcpName: pkg.mcpName };
  checkListing(server, target);
  const published = await waitForNpm(target);
  writeFileSync(
    "server.json",
    `${JSON.stringify(stampListing(server, target, published), null, 2)}\n`,
  );
  console.error(`server.json lists ${target.name}@${version} as ${target.mcpName}`);
}

// Resolved on both sides: a symlinked workspace path (macOS /tmp) would otherwise never match and
// the script would exit 0 having done nothing.
if (realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof ListingError ? `::error::${error.message}` : error);
    process.exitCode = 1;
  });
}
