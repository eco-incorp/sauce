/**
 * The refusal `fetch-program-fixtures.mjs` gives a program mainnet no longer holds names the slot the
 * pin was taken at, for a pin of each fixture manifest: a venue manifest records it as
 * `lastDeploySlot`, an exact-in manifest as `redeploySlot`.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { upgradedRefusal } from "../../scripts/lib/program-pin-refusal.mjs";
import type { ProgramPin } from "../../scripts/lib/program-pin-refusal.mjs";

type ManifestPin = ProgramPin & { name: string };

/**
 * A pin as a fixture manifest holds it. The venue manifest's slot is a string and the exact-in
 * manifest's a number, so a pin of another shape is not one of these and is never read as one.
 */
function isManifestPin(value: unknown): value is ManifestPin {
  return (
    value !== null &&
    typeof value === "object" &&
    "name" in value &&
    typeof value.name === "string" &&
    "programId" in value &&
    typeof value.programId === "string" &&
    "sha256" in value &&
    typeof value.sha256 === "string" &&
    (!("lastDeploySlot" in value) || typeof value.lastDeploySlot === "string") &&
    (!("redeploySlot" in value) || typeof value.redeploySlot === "number")
  );
}

/** The first pin of `fixture`'s manifest that records `field`. */
function pinRecording(fixture: string, field: "lastDeploySlot" | "redeploySlot"): ProgramPin {
  const manifest: unknown = JSON.parse(
    readFileSync(resolve(process.cwd(), "test/fixtures", fixture, "manifest.json"), "utf8"),
  );
  const programs =
    manifest !== null && typeof manifest === "object" && "programs" in manifest
      ? manifest.programs
      : undefined;
  if (!Array.isArray(programs)) throw new Error(`${fixture} manifest has no programs`);
  const pin = programs.filter(isManifestPin).find((one) => one[field] !== undefined);
  if (pin === undefined) throw new Error(`no pin in ${fixture} records ${field}`);
  return pin;
}

const ACTUAL = "0".repeat(64);
const DEPLOYED = "500000000";

describe("the refusal of a pinned program mainnet no longer holds", () => {
  it("names the pin's slot for a pin of the venue manifest", () => {
    const pin = pinRecording("svm-venue-programs", "lastDeploySlot");
    expect(upgradedRefusal(pin, ACTUAL, DEPLOYED)).toContain(
      `deployed again at slot ${DEPLOYED}, the pin's was ${pin.lastDeploySlot})`,
    );
  });

  it("names the pin's slot for a pin of the exact-in manifest", () => {
    const pin = pinRecording("svm-exact-in-programs", "redeploySlot");
    expect(upgradedRefusal(pin, ACTUAL, DEPLOYED)).toContain(
      `deployed again at slot ${DEPLOYED}, the pin's was ${pin.redeploySlot})`,
    );
  });

  it("names no pin's slot when the pin records none", () => {
    const pin: ProgramPin = { programId: "Unslotted1111", sha256: "f".repeat(64) };
    expect(upgradedRefusal(pin, ACTUAL, DEPLOYED)).toContain(`deployed again at slot ${DEPLOYED})`);
  });
});
