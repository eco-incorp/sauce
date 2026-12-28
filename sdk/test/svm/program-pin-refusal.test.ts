/**
 * The refusal `fetch-program-fixtures.mjs` gives a program mainnet no longer holds names the slot the
 * pin was taken at, for a pin of each fixture manifest: a venue manifest records it as
 * `lastDeploySlot`, an exact-in manifest as `redeploySlot`.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { upgradedRefusal } from "../../scripts/lib/program-pin-refusal.mjs";
import type { ProgramPin } from "../../scripts/lib/program-pin-refusal.mjs";

interface Manifest {
  programs: (ProgramPin & { name: string })[];
}

/** The first pin of `fixture`'s manifest that records `field`. */
function pinRecording(fixture: string, field: "lastDeploySlot" | "redeploySlot"): ProgramPin {
  const manifest: Manifest = JSON.parse(
    readFileSync(resolve(process.cwd(), "test/fixtures", fixture, "manifest.json"), "utf8"),
  );
  const pin = manifest.programs.find((one) => one[field] !== undefined);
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
    expect(upgradedRefusal(pin, ACTUAL, DEPLOYED)).toContain(
      `deployed again at slot ${DEPLOYED})`,
    );
  });
});
