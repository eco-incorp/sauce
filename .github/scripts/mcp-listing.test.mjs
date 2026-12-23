// Run with `node --test .github/scripts/mcp-listing.test.mjs` (CI's `checks` job does). No network and
// no secret: npm is a fake `fetch` that answers from a script, and time is a counter that the fake
// `sleep` advances. Tarballs are built here with tar, as npm serves them. The expected values are
// written out, not derived from the code under test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import {
  ListingError,
  checkListing,
  listingFromArchive,
  stampListing,
  waitForNpm,
} from "./mcp-listing.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const committedServer = JSON.parse(readFileSync(join(root, "server.json"), "utf8"));
const committedPackage = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
// The registry's schema for server.json, copied unchanged from the `$schema` URL server.json names
// (https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json), fetched on
// 2026-12-22; its sha256 is 3fba09590c99f61735d234822279f4223fab9e300c0a81e81c91ab62a4114de0. It is
// draft-07. It is validated offline with the ajv that actions/ pins (8.17.1, a devDependency there, so
// none is added here), so a listing the registry would refuse fails in CI before the release, not after.
const requireFromActions = createRequire(join(root, "actions", "package.json"));
const Ajv = requireFromActions("ajv");
const schema = JSON.parse(
  readFileSync(join(root, ".github", "scripts", "mcp-server.schema.json"), "utf8"),
);

const TARGET = {
  name: "@eco-incorp/sauce",
  version: "1.3.0",
  mcpName: "io.github.eco-incorp/sauce",
};
const TARBALL = "https://registry.npmjs.org/@eco-incorp/sauce/-/sauce-1.3.0.tgz";

// The directories the tarballs are built in, removed when the suite ends.
const scratch = [];
after(() => scratch.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

// A package's tarball as npm serves it: its files under `package/`, gzipped, made by tar.
function packageTarball(files) {
  const dir = mkdtempSync(join(tmpdir(), "mcp-listing-pack-"));
  scratch.push(dir);
  mkdirSync(join(dir, "package"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, "package", name), text);
  return execFileSync("tar", ["-czf", "-", "-C", dir, "package"], { maxBuffer: 2 ** 24 });
}

// The published package: the committed one, as its own tarball.
const ARCHIVE = packageTarball({
  "package.json": JSON.stringify(committedPackage),
  "server.json": JSON.stringify(committedServer),
});
const integrityOf = (bytes) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

// npm's answer for 1.3.0, with the integrity of ARCHIVE.
const published = (overrides = {}) => ({
  name: "@eco-incorp/sauce",
  version: "1.3.0",
  mcpName: "io.github.eco-incorp/sauce",
  dist: { tarball: TARBALL, integrity: integrityOf(ARCHIVE) },
  ...overrides,
});

// A listing as the registry job would have it, with a second package when asked.
const listing = (edit = () => {}) => {
  const server = structuredClone(committedServer);
  edit(server);
  return server;
};

describe("the committed listing agrees with package.json", () => {
  it("is one npm package, its identifier the package name, under the package's mcpName", () => {
    checkListing(committedServer, {
      name: committedPackage.name,
      mcpName: committedPackage.mcpName,
    });
  });
});

describe("the package ships its listing", () => {
  it("lists server.json in files, so every release carries its own packed listing", () => {
    assert.ok(committedPackage.files.includes("server.json"));
  });
});

describe("the committed listing is valid against the registry's schema", () => {
  // Two options, both because of what the schema carries and not what it enforces. No format
  // validators are installed (ajv-formats is not a dependency, and none is added), so the `uri`
  // format is not checked. And the schema has OpenAPI's `example` keyword, which draft-07 does not
  // define and validates nothing with, so ajv's unknown-keyword check is off. Every other keyword is
  // checked, maxLength included.
  const ajv = new Ajv({ allErrors: true, strictSchema: false, validateFormats: false });
  const validate = ajv.compile(schema);

  it("is the schema server.json names", () => {
    assert.equal(schema.$id, committedServer.$schema);
  });

  it("accepts server.json", () => {
    assert.equal(validate(committedServer), true, ajv.errorsText(validate.errors));
  });

  it("refuses a description longer than the schema allows", () => {
    assert.equal(validate(listing((s) => (s.description = "x".repeat(101)))), false);
    assert.ok(
      validate.errors.some((e) => e.keyword === "maxLength" && e.instancePath === "/description"),
    );
  });
});

describe("a listing that does not match its package is refused", () => {
  const target = { name: "@eco-incorp/sauce", mcpName: "io.github.eco-incorp/sauce" };

  it("names another server than the package's mcpName", () => {
    assert.throws(
      () =>
        checkListing(
          listing((s) => (s.name = "io.github.other/sauce")),
          target,
        ),
      {
        message:
          "server.json is named io.github.other/sauce, not package.json's mcpName io.github.eco-incorp/sauce",
      },
    );
  });

  it("lists a second package", () => {
    assert.throws(
      () =>
        checkListing(
          listing((s) => s.packages.push({ ...s.packages[0] })),
          target,
        ),
      { message: "server.json must list exactly one package, found 2" },
    );
  });

  it("lists a package of another registry type", () => {
    assert.throws(
      () =>
        checkListing(
          listing((s) => (s.packages[0].registryType = "pypi")),
          target,
        ),
      { message: "server.json's package is pypi, not npm" },
    );
  });

  it("lists another npm package", () => {
    assert.throws(
      () =>
        checkListing(
          listing((s) => (s.packages[0].identifier = "@eco-incorp/other")),
          target,
        ),
      { message: "server.json's package is @eco-incorp/other, not @eco-incorp/sauce" },
    );
  });
});

describe("stamping", () => {
  it("sets both versions to the published one, and changes nothing else", () => {
    const stamped = stampListing(committedServer, TARGET, published());
    assert.equal(stamped.version, "1.3.0");
    assert.equal(stamped.packages[0].version, "1.3.0");
    const unstamped = {
      ...stamped,
      version: committedServer.version,
      packages: stamped.packages.map((pkg) => ({
        ...pkg,
        version: committedServer.packages[0].version,
      })),
    };
    assert.deepEqual(unstamped, committedServer);
  });

  it("refuses npm's answer for another package", () => {
    assert.throws(
      () => stampListing(committedServer, TARGET, published({ name: "@other/sauce" })),
      { message: "npm answered @other/sauce, not @eco-incorp/sauce" },
    );
  });

  it("refuses npm's answer for another version", () => {
    assert.throws(() => stampListing(committedServer, TARGET, published({ version: "1.2.9" })), {
      message: "npm answered @eco-incorp/sauce@1.2.9, not 1.3.0",
    });
  });

  it("refuses an npm version whose mcpName is another server", () => {
    assert.throws(
      () =>
        stampListing(committedServer, TARGET, published({ mcpName: "io.github.someone/sauce" })),
      /has mcpName io\.github\.someone\/sauce, not io\.github\.eco-incorp\/sauce/,
    );
  });

  it("refuses an npm version that predates mcpName", () => {
    assert.throws(
      () => stampListing(committedServer, TARGET, published({ mcpName: undefined })),
      /has mcpName none, not io\.github\.eco-incorp\/sauce/,
    );
  });

  it("refuses a listing with a second, or another, package even when npm's answer matches", () => {
    assert.throws(
      () =>
        stampListing(
          listing((s) => s.packages.push({ ...s.packages[0] })),
          TARGET,
          published(),
        ),
      { message: "server.json must list exactly one package, found 2" },
    );
    assert.throws(
      () =>
        stampListing(
          listing((s) => (s.packages[0].identifier = "@eco-incorp/other")),
          TARGET,
          published(),
        ),
      { message: "server.json's package is @eco-incorp/other, not @eco-incorp/sauce" },
    );
  });
});

// npm as a script. Each request takes the next answer for its kind (metadata or tarball), and the
// last answer repeats. An answer is a function of the request's signal, so every request gets a
// fresh Response, and a body can stall until the request's timeout aborts it.
function fakeNpm({ metadata, tarball }) {
  const urls = [];
  const take = (queue, signal) => {
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    return answer(signal);
  };
  const fetch = async (url, { signal } = {}) => {
    urls.push(url);
    return url.endsWith(".tgz") ? take(tarball, signal) : take(metadata, signal);
  };
  return { fetch, urls };
}

const serve = (body) => () => new Response(JSON.stringify(body), { status: 200 });
const reply = (status) => () => new Response("", { status });
const dropped = () => {
  throw new TypeError("fetch failed");
};
const archiveServed = (bytes) => () => new Response(bytes, { status: 200 });
const tarballServed = archiveServed(ARCHIVE);
// A body that breaks off after four bytes, as a dropped connection does.
const brokenOff = () =>
  new Response(
    new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(4));
        controller.error(new TypeError("terminated"));
      },
    }),
    { status: 200 },
  );
const emptyBody = () => new Response(new Uint8Array(0), { status: 200 });
// A non-200 answer whose body is already broken, as a connection dropped after its headers leaves
// it: reading the body fails, and so does cancelling it.
const broken = (status) => () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new TypeError("terminated"));
      },
    }),
    { status },
  );
// A non-200 answer whose body never releases: its cancel never settles.
const hungCancel = (status) => () =>
  new Response(new ReadableStream({ cancel: () => new Promise(() => {}) }), { status });
// A request that fails without an error object.
const failsWithoutError = () => Promise.reject(undefined);
// A body that is never sent. It errors only when the request's signal aborts, which is what fetch
// does when the timeout passed to it runs out, body included.
const stalled = (signal) =>
  new Response(
    new ReadableStream({
      start(controller) {
        signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      },
    }),
    { status: 200 },
  );

// A clock the fake sleep advances: `now` is the elapsed time, `sleeps` every pause taken.
function fakeClock() {
  let elapsed = 0;
  const sleeps = [];
  return {
    now: () => elapsed,
    sleep: async (ms) => {
      sleeps.push(ms);
      elapsed += ms;
    },
    sleeps,
  };
}

describe("waiting for npm", () => {
  const wait = (npm, clock, options = {}) =>
    waitForNpm(TARGET, {
      fetch: npm.fetch,
      sleep: clock.sleep,
      now: clock.now,
      log: () => {},
      ...options,
    });

  it("returns at once with npm's metadata and the tarball's bytes", async () => {
    const npm = fakeNpm({ metadata: [serve(published())], tarball: [tarballServed] });
    const clock = fakeClock();
    const answer = await wait(npm, clock);
    assert.equal(answer.published.version, "1.3.0");
    assert.ok(answer.archive.equals(ARCHIVE));
    assert.deepEqual(clock.sleeps, []);
    assert.equal(npm.urls.length, 2);
  });

  it("waits through a 404 for the metadata, then returns", async () => {
    const npm = fakeNpm({ metadata: [reply(404), serve(published())], tarball: [tarballServed] });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000]);
  });

  it("waits while the metadata is served and the tarball is still a 404", async () => {
    const npm = fakeNpm({ metadata: [serve(published())], tarball: [reply(404), tarballServed] });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000]);
    assert.equal(npm.urls.length, 4);
  });

  it("waits through a dropped connection, a 503 and a 429", async () => {
    const npm = fakeNpm({
      metadata: [dropped, reply(503), reply(429), serve(published())],
      tarball: [tarballServed],
    });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000, 20_000, 20_000]);
  });

  it("waits through a tarball whose body breaks off, then takes the whole one", async () => {
    const npm = fakeNpm({ metadata: [serve(published())], tarball: [brokenOff, tarballServed] });
    const clock = fakeClock();
    const answer = await wait(npm, clock);
    assert.ok(answer.archive.equals(ARCHIVE));
    assert.deepEqual(clock.sleeps, [20_000]);
    assert.equal(npm.urls.length, 4);
  });

  it("waits through a tarball that is not the one npm's integrity names, then takes the right one", async () => {
    const corrupted = Buffer.from(ARCHIVE);
    corrupted[corrupted.length - 1] ^= 1;
    const npm = fakeNpm({
      metadata: [serve(published())],
      tarball: [archiveServed(corrupted), tarballServed],
    });
    const clock = fakeClock();
    const answer = await wait(npm, clock);
    assert.ok(answer.archive.equals(ARCHIVE));
    assert.deepEqual(clock.sleeps, [20_000]);
    assert.equal(npm.urls.length, 4);
  });

  it("waits through a tarball with an empty body", async () => {
    const npm = fakeNpm({ metadata: [serve(published())], tarball: [emptyBody, tarballServed] });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000]);
  });

  it("waits through a tarball whose body stalls past its timeout", async () => {
    const npm = fakeNpm({ metadata: [serve(published())], tarball: [stalled, tarballServed] });
    const clock = fakeClock();
    await wait(npm, clock, { timeouts: { metadata: 1_000, tarball: 50 } });
    assert.deepEqual(clock.sleeps, [20_000]);
    assert.equal(npm.urls.length, 4);
  });

  it("waits through metadata whose body breaks off", async () => {
    const npm = fakeNpm({ metadata: [brokenOff, serve(published())], tarball: [tarballServed] });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000]);
  });

  it("waits through metadata that is JSON but not an object", async () => {
    const npm = fakeNpm({ metadata: [serve(null), serve(published())], tarball: [tarballServed] });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000]);
  });

  it("waits through a request that fails without an error object", async () => {
    const npm = fakeNpm({
      metadata: [failsWithoutError, serve(published())],
      tarball: [tarballServed],
    });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000]);
  });

  it("waits through a 404 and a 503 whose bodies are already broken", async () => {
    const npm = fakeNpm({
      metadata: [broken(404), broken(503), serve(published())],
      tarball: [tarballServed],
    });
    const clock = fakeClock();
    await wait(npm, clock);
    assert.deepEqual(clock.sleeps, [20_000, 20_000]);
  });

  it(
    "waits through a 404 whose body never releases, without waiting for the release",
    { timeout: 5_000 },
    async () => {
      const npm = fakeNpm({
        metadata: [hungCancel(404), serve(published())],
        tarball: [tarballServed],
      });
      const clock = fakeClock();
      await wait(npm, clock);
      assert.deepEqual(clock.sleeps, [20_000]);
    },
  );

  it("fails at once on a 403 whose body is already broken, naming the status", async () => {
    const npm = fakeNpm({ metadata: [broken(403)], tarball: [tarballServed] });
    const clock = fakeClock();
    await assert.rejects(wait(npm, clock), /npm answered HTTP 403 for /);
    assert.deepEqual(clock.sleeps, []);
    assert.equal(npm.urls.length, 1);
  });

  it("gives up at the limit, having asked for no longer than the limit", async () => {
    const npm = fakeNpm({ metadata: [reply(404)], tarball: [tarballServed] });
    const clock = fakeClock();
    await assert.rejects(
      wait(npm, clock),
      /npm still does not serve @eco-incorp\/sauce@1\.3\.0 after 25 minutes \(last answer: .*HTTP 404\)/,
    );
    assert.equal(
      clock.sleeps.reduce((sum, ms) => sum + ms, 0),
      25 * 60_000,
    );
    assert.equal(npm.urls.length, 76);
  });

  it("fails at once when npm serves another name, version or mcpName", async () => {
    const wrong = [
      published({ name: "@other/sauce" }),
      published({ version: "1.2.9" }),
      published({ mcpName: "io.github.someone/sauce" }),
    ];
    for (const body of wrong) {
      const npm = fakeNpm({ metadata: [serve(body)], tarball: [tarballServed] });
      const clock = fakeClock();
      await assert.rejects(wait(npm, clock), /npm answered|has mcpName/);
      assert.deepEqual(clock.sleeps, []);
      assert.equal(npm.urls.length, 1);
    }
  });

  it("fails at once on an answer no wait can change", async () => {
    const npm = fakeNpm({ metadata: [reply(403)], tarball: [tarballServed] });
    const clock = fakeClock();
    await assert.rejects(wait(npm, clock), /npm answered HTTP 403/);
    assert.deepEqual(clock.sleeps, []);
  });

  it("fails at once when npm gives no sha512 integrity for the tarball", async () => {
    const withoutSha512 = [
      published({ dist: { tarball: TARBALL } }),
      published({ dist: { tarball: TARBALL, integrity: "sha1-AAAAAAAAAAAAAAAAAAAAAAAAAAA=" } }),
    ];
    for (const body of withoutSha512) {
      const npm = fakeNpm({ metadata: [serve(body)], tarball: [tarballServed] });
      const clock = fakeClock();
      await assert.rejects(wait(npm, clock), /has no sha512 integrity/);
      assert.deepEqual(clock.sleeps, []);
      assert.equal(npm.urls.length, 1);
    }
  });
});

describe("the listing is the one the published package carries", () => {
  const refused = (message) => (error) =>
    error instanceof ListingError && message.test(error.message);

  // npm serving `archive` for 1.3.0, with the integrity its bytes have.
  const served = (archive) =>
    fakeNpm({
      metadata: [serve(published({ dist: { tarball: TARBALL, integrity: integrityOf(archive) } }))],
      tarball: [archiveServed(archive)],
    });
  // What a run gets from npm, and how many pauses it took to get it.
  const fetched = async (npm) => {
    const clock = fakeClock();
    const answer = await waitForNpm(TARGET, {
      fetch: npm.fetch,
      sleep: clock.sleep,
      now: clock.now,
      log: () => {},
    });
    return { answer, sleeps: clock.sleeps };
  };

  it("two packages with one name, version and mcpName each give their own listing, the packed file with both versions set", async () => {
    for (const description of ["The first listing", "The second listing"]) {
      const packed = { ...structuredClone(committedServer), description };
      const { answer } = await fetched(
        served(packageTarball({ "server.json": JSON.stringify(packed) })),
      );
      assert.deepEqual(
        stampListing(listingFromArchive(answer.archive, TARGET), TARGET, answer.published),
        {
          ...packed,
          version: "1.3.0",
          packages: [{ ...packed.packages[0], version: "1.3.0" }],
        },
      );
    }
  });

  it("refuses a packed listing that names another server, at once", async () => {
    const packed = { ...structuredClone(committedServer), name: "io.github.other/sauce" };
    const { answer, sleeps } = await fetched(
      served(packageTarball({ "server.json": JSON.stringify(packed) })),
    );
    assert.throws(() => listingFromArchive(answer.archive, TARGET), {
      message:
        "server.json is named io.github.other/sauce, not package.json's mcpName io.github.eco-incorp/sauce",
    });
    assert.deepEqual(sleeps, []);
  });

  it("refuses a packed listing that lists a second package, another registry or another identifier, at once", async () => {
    const cases = [
      [
        (s) => s.packages.push({ ...s.packages[0] }),
        "server.json must list exactly one package, found 2",
      ],
      [(s) => (s.packages[0].registryType = "pypi"), "server.json's package is pypi, not npm"],
      [
        (s) => (s.packages[0].identifier = "@eco-incorp/other"),
        "server.json's package is @eco-incorp/other, not @eco-incorp/sauce",
      ],
    ];
    for (const [edit, message] of cases) {
      const packed = listing(edit);
      const { answer, sleeps } = await fetched(
        served(packageTarball({ "server.json": JSON.stringify(packed) })),
      );
      assert.throws(() => listingFromArchive(answer.archive, TARGET), { message });
      assert.deepEqual(sleeps, []);
    }
  });

  it("refuses a package whose tarball has no server.json, because it predates the listing", async () => {
    const { answer, sleeps } = await fetched(
      served(packageTarball({ "package.json": JSON.stringify(committedPackage) })),
    );
    assert.throws(
      () => listingFromArchive(answer.archive, TARGET),
      refused(
        /^@eco-incorp\/sauce@1\.3\.0 predates the registry listing: its tarball has no package\/server\.json$/,
      ),
    );
    assert.deepEqual(sleeps, []);
  });

  // A directory with its package/ folder, removed when the suite ends.
  const entryDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-listing-entry-"));
    scratch.push(dir);
    mkdirSync(join(dir, "package"));
    return dir;
  };
  // A gzipped tarball of `members`, taken in the order given (`-C` changes directory between them).
  const tarballOf = (members) =>
    execFileSync("tar", ["-czf", "-", ...members], { maxBuffer: 2 ** 24 });
  const notRegular = /^@eco-incorp\/sauce@1\.3\.0's package\/server\.json is not a regular file$/;

  it("refuses two entries named package/server.json, though the first is the valid listing", async () => {
    const valid = entryDir();
    const empty = entryDir();
    writeFileSync(join(valid, "package", "server.json"), JSON.stringify(committedServer));
    writeFileSync(join(empty, "package", "server.json"), "");
    const { answer, sleeps } = await fetched(
      served(tarballOf(["-C", valid, "package/server.json", "-C", empty, "package/server.json"])),
    );
    assert.throws(
      () => listingFromArchive(answer.archive, TARGET),
      refused(
        /^@eco-incorp\/sauce@1\.3\.0 has 2 entries named package\/server\.json; the listing must be one regular file$/,
      ),
    );
    assert.deepEqual(sleeps, []);
  });

  it("refuses package/server.json as a hard link, though its target is a valid listing", async () => {
    const dir = entryDir();
    writeFileSync(join(dir, "package", "listing.json"), JSON.stringify(committedServer));
    linkSync(join(dir, "package", "listing.json"), join(dir, "package", "server.json"));
    const { answer, sleeps } = await fetched(
      served(tarballOf(["-C", dir, "package/listing.json", "package/server.json"])),
    );
    assert.throws(() => listingFromArchive(answer.archive, TARGET), refused(notRegular));
    assert.deepEqual(sleeps, []);
  });

  it("refuses package/server.json as a symbolic link, though its target is a valid listing", async () => {
    const dir = entryDir();
    writeFileSync(join(dir, "package", "listing.json"), JSON.stringify(committedServer));
    symlinkSync("listing.json", join(dir, "package", "server.json"));
    const { answer, sleeps } = await fetched(
      served(tarballOf(["-C", dir, "package/listing.json", "package/server.json"])),
    );
    assert.throws(() => listingFromArchive(answer.archive, TARGET), refused(notRegular));
    assert.deepEqual(sleeps, []);
  });
});
