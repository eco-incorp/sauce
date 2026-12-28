#!/usr/bin/env node
// Stamps the Sauce MCP server's registry listing (server.json) for one published npm version, once
// npm serves that version. `publish-mcp.yml` runs it from main's checkout, so this script is main's.
// The listing is the server.json packed in the npm tarball of that version, the bytes npm serves, held
// to npm's sha512 integrity for them. No git tag is read: a tag cannot change what is listed, and a
// retry of an older version publishes that version's own packed listing. The name and mcpName come
// from main's package.json, and the published version must carry that mcpName.
//
//   node .github/scripts/mcp-listing.mjs --version X.Y.Z
//
// The packed server.json keeps the placeholder version 1.0.0 that the committed file has, because only
// this script stamps it: both versions are set to X.Y.Z here, and nothing else changes.
//
// It first waits until npm serves X.Y.Z's metadata and its tarball, checking on the way that npm's
// answer names the same package, version and mcpName, and that the tarball matches the integrity npm
// gives for it. Then it reads the server.json packed in that tarball, checks that it lists exactly one
// npm package, its identifier the package name, under `mcpName`, and only then writes both versions
// into server.json.
//
// WAITING. npm accepts a publish before it serves it: for 1.3.0 the metadata appeared about eight
// minutes after the publish and the tarball about three minutes after that. So npm is asked every
// 20 s, for at most 25 minutes. Only a 404 and a transient answer (429, 5xx, a request that fails,
// or times out, or a body that does not arrive whole, is not npm's metadata, or is not the bytes
// npm's integrity names) are waited on. Anything else fails at once, including a different name,
// version or mcpName, or a packed listing that is wrong, because waiting cannot change those.
//
// The fetch, the sleep and the clock are parameters, so the tests need neither network nor time.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const NPM = "https://registry.npmjs.org";
const WAIT_LIMIT_MS = 25 * 60_000;
const POLL_MS = 20_000;
// Each timeout covers its request's body as well as its headers. The tarball is about 7 MB, so its
// limit allows for 58 KB/s.
const TIMEOUTS_MS = { metadata: 30_000, tarball: 120_000 };
// Semver's grammar, no leading zeros: the version is put into a URL, so only an exact X.Y.Z goes in.
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// The listing's path in a package's tarball: npm's tarballs keep every file under `package/`.
const LISTING = "package/server.json";
// A cap on what `tar -tzf` may print for one package: far above its file count, so none is cut short.
const TAR_LIST_BYTES = 64 * 2 ** 20;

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

/**
 * The listing a published package carries: the server.json packed in `archive`, the tarball npm served
 * for it. `tar` reads the bytes from stdin and writes nothing to disk, and no code from the package
 * runs. A tarball with no such file predates the registry listing. The file must be the tarball's only
 * entry of that name and a regular file, so the bytes read are the bytes npm's integrity names: a second
 * entry, a hard link or a symbolic link is refused. Checked as `checkListing` checks it, against `name`
 * and `mcpName` from main's package.json.
 */
export function listingFromArchive(archive, { name, version, mcpName }) {
  const where = `${name}@${version}`;
  const members = execFileSync("tar", ["-tzf", "-"], {
    input: archive,
    encoding: "utf8",
    maxBuffer: TAR_LIST_BYTES,
  }).split("\n");
  const entries = members.filter((member) => member === LISTING).length;
  if (entries === 0) {
    throw new ListingError(`${where} predates the registry listing: its tarball has no ${LISTING}`);
  }
  if (entries > 1) {
    throw new ListingError(
      `${where} has ${entries} entries named ${LISTING}; the listing must be one regular file`,
    );
  }
  // `tar -tv` starts each entry's line with its type: `-` for a regular file, `h` for a hard link, `l`
  // for a symbolic link. Naming the entry makes tar print only its line, or those under it.
  const lines = execFileSync("tar", ["-tvzf", "-", LISTING], {
    input: archive,
    encoding: "utf8",
    maxBuffer: TAR_LIST_BYTES,
  })
    .split("\n")
    .filter((line) => line !== "");
  if (lines.length !== 1 || lines[0][0] !== "-") {
    throw new ListingError(`${where}'s ${LISTING} is not a regular file`);
  }
  const server = JSON.parse(
    execFileSync("tar", ["-xzOf", "-", LISTING], { input: archive, encoding: "utf8" }),
  );
  checkListing(server, { name, mcpName });
  return server;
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

// npm's sha512 for a version's tarball, from its integrity string (`sha512-<base64>`, among any other
// algorithms npm lists). Without one nothing holds the bytes to what npm published, so the run stops.
function sha512Of(published) {
  const entry = String(published.dist?.integrity ?? "")
    .split(/\s+/)
    .find((item) => item.startsWith("sha512-"));
  if (entry === undefined) {
    throw new ListingError(
      `npm's ${published.name}@${published.version} has no sha512 integrity to check its tarball against`,
    );
  }
  return entry.slice("sha512-".length);
}

// One look at npm: `{ published, archive }` once the metadata and the tarball are both served whole,
// else `{ waiting }` with what it is waiting for.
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
  const sha512 = sha512Of(published);
  const archive = await get(fetch, tarball, timeouts.tarball, async (response) => {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash("sha512").update(bytes).digest("base64") !== sha512) {
      throw new Error("the bytes are not the tarball npm's integrity names");
    }
    return bytes;
  });
  if (archive.waiting) return archive;
  return { published, archive: archive.value };
}

/**
 * Waits until npm serves `target` (`{ name, version, mcpName }`) and its tarball. Returns npm's metadata
 * for it, and the tarball's bytes, which are npm's. Its pauses add up to at most `limitMs`; the last
 * look can run past it by up to the tarball's timeout.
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
    if (look.waiting === undefined) return look;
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
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const target = { name: pkg.name, version, mcpName: pkg.mcpName };
  const { published, archive } = await waitForNpm(target);
  const server = listingFromArchive(archive, target);
  writeFileSync(
    join(ROOT, "server.json"),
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
