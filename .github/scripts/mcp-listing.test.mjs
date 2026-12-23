// Run with `node --test .github/scripts/mcp-listing.test.mjs` (CI's `checks` job does). No network and
// no secret: npm is a fake `fetch` that answers from a script, and time is a counter that the fake
// `sleep` advances. The expected values are written out, not derived from the code under test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import {
  ListingError,
  checkListing,
  releaseFiles,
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

const published = (overrides = {}) => ({
  name: "@eco-incorp/sauce",
  version: "1.3.0",
  mcpName: "io.github.eco-incorp/sauce",
  dist: { tarball: "https://registry.npmjs.org/@eco-incorp/sauce/-/sauce-1.3.0.tgz" },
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
const tarballServed = () => new Response(new Uint8Array(8), { status: 200 });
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

describe("the release's data comes from its tag, which must be on main", () => {
  const dirs = [];
  after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  // A scratch repository whose branch is main. `commit` writes the files and commits them on the
  // checked-out branch. Scratch repositories keep these cases held to real git, as release-version's are.
  function repo() {
    const cwd = mkdtempSync(join(tmpdir(), "mcp-listing-"));
    dirs.push(cwd);
    const git = (...args) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd,
        encoding: "utf8",
      }).trim();
    git("init", "-q", "-b", "main");
    return {
      cwd,
      git,
      commit(files) {
        for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
        git("add", "-A");
        git("commit", "-q", "-m", "release");
      },
    };
  }

  // What a release of `version` commits, and what releaseFiles must return for that commit.
  const release = (version) => {
    const pkg = { name: "@eco-incorp/sauce", version, mcpName: "io.github.eco-incorp/sauce" };
    const server = {
      name: "io.github.eco-incorp/sauce",
      version,
      packages: [{ registryType: "npm", identifier: "@eco-incorp/sauce", version }],
    };
    return {
      files: { "package.json": JSON.stringify(pkg), "server.json": JSON.stringify(server) },
      pkg,
      server,
    };
  };

  const refused = (message) => (error) =>
    error instanceof ListingError && message.test(error.message);

  it("reads the tag's server.json and package.json, not the working tree", () => {
    const r = repo();
    const v = release("1.3.0");
    r.commit(v.files);
    r.git("tag", "v1.3.0");
    writeFileSync(join(r.cwd, "server.json"), JSON.stringify({ name: "io.github.other/sauce" }));
    assert.deepEqual(releaseFiles("1.3.0", { cwd: r.cwd }), { server: v.server, pkg: v.pkg });
  });

  it("reads an annotated tag by the commit it points at", () => {
    const r = repo();
    const v = release("1.3.0");
    r.commit(v.files);
    r.git("tag", "-a", "v1.3.0", "-m", "release 1.3.0");
    assert.deepEqual(releaseFiles("1.3.0", { cwd: r.cwd }), { server: v.server, pkg: v.pkg });
  });

  it("reads an older tag after main has moved on, so a retry publishes that release's listing", () => {
    const r = repo();
    const old = release("1.2.0");
    r.commit(old.files);
    r.git("tag", "v1.2.0");
    r.commit(release("1.3.0").files);
    assert.deepEqual(releaseFiles("1.2.0", { cwd: r.cwd }), { server: old.server, pkg: old.pkg });
  });

  it("refuses a tag whose commit is not on main", () => {
    const r = repo();
    r.commit(release("1.2.0").files);
    r.git("checkout", "-q", "-b", "side");
    r.commit(release("1.3.0").files);
    r.git("tag", "v1.3.0");
    r.git("checkout", "-q", "main");
    assert.throws(() => releaseFiles("1.3.0", { cwd: r.cwd }), refused(/is not on main/));
  });

  it("refuses a version whose tag does not exist", () => {
    const r = repo();
    r.commit(release("1.3.0").files);
    assert.throws(() => releaseFiles("1.3.0", { cwd: r.cwd }), refused(/does not exist/));
  });

  it("refuses a tag whose commit has no server.json, because it predates the listing", () => {
    const r = repo();
    r.commit({ "package.json": JSON.stringify({ name: "@eco-incorp/sauce", version: "1.1.0" }) });
    r.git("tag", "v1.1.0");
    assert.throws(() => releaseFiles("1.1.0", { cwd: r.cwd }), refused(/has no server\.json/));
  });
});

describe("waiting for npm", () => {
  const wait = (npm, clock, options = {}) =>
    waitForNpm(TARGET, {
      fetch: npm.fetch,
      sleep: clock.sleep,
      now: clock.now,
      log: () => {},
      ...options,
    });

  it("returns at once when npm serves the metadata and the tarball", async () => {
    const npm = fakeNpm({ metadata: [serve(published())], tarball: [tarballServed] });
    const clock = fakeClock();
    const answer = await wait(npm, clock);
    assert.equal(answer.version, "1.3.0");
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
    assert.equal(answer.version, "1.3.0");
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
});
