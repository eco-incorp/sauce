/**
 * The Hylo adapter's fetchPoolConfig on the account mainnet holds now. The Hylo exchange account
 * grew from 511 to 639 bytes in ExtendHylo (mainnet slot 481925614), and the upgraded program
 * takes that layout, so the adapter must read it. The fixture is the live account at slot
 * 484279770 (test/svm/fixtures/hylo-upgraded-provenance.json), and every value asserted is one
 * that account and its pair and oracle hold at that slot.
 */
import { resolve } from "node:path";
import { hylo, USDC_PAIR_ACCOUNT } from "../../../src/svm/venues/hylo/index.js";
import { fixtureLoader, loadFixtures } from "../fixtures.js";

const FIXTURES = resolve(process.cwd(), "test/svm/fixtures/hylo-upgraded");

describe("hylo fetchPoolConfig on the upgraded Hylo account", () => {
  it("reads the 639-byte Hylo account, its pair and the USDC/USD feed at slot 484279770", async () => {
    const load = fixtureLoader(loadFixtures(FIXTURES));
    await expect(hylo.fetchPoolConfig(load, USDC_PAIR_ACCOUNT)).resolves.toMatchObject({
      venue: "hylo",
      pool: USDC_PAIR_ACCOUNT,
      direction: "aToB",
      protocolPausedAtFetch: false,
      pairPausedAtFetch: false,
      verificationTagAtFetch: 1,
      priceRawAtFetch: 99_977_910n,
      intervalSecsAtFetch: 60n,
      priceScale: 10n,
    });
  });
});
