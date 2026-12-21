/**
 * raydium-launchlab's fee vaults. The platform and creator fee vaults are PDAs whose seeds begin with
 * a UTF-8 prefix ("platform_fee_vault_seed", "creator_fee_vault_seed"). The program checks them since
 * its 2026-12-21 upgrade and refuses a swap that passes the unprefixed addresses (custom error 6002).
 *
 * The pool is the real mainnet pool At3uPTXn5xpVfm4DehXCsm85Zzu1xktGV2vQo5TyBW2E (its accounts are the
 * fixtures beside this file). The expected addresses are not produced by the adapter: they come from
 * an independent derivation, SHA-256 over the seeds plus the bump, with the ed25519 off-curve check,
 * over the pool's creator (PoolState offset 333), the platform config (offset 173) and the quote mint
 * (WSOL, offset 237), with the prefixes above.
 */
import { resolve } from "path";
import { address } from "@solana/kit";
import { raydiumLaunchlab } from "../../../src/svm/venues/raydium-launchlab/index.js";
import { fixtureLoader, loadFixtures } from "../fixtures.js";

const FIXTURES = resolve(process.cwd(), "test/svm/fixtures/raydium-launchlab");
const POOL = address("At3uPTXn5xpVfm4DehXCsm85Zzu1xktGV2vQo5TyBW2E");
const PLATFORM_VAULT = address("CfVzUmPWhGF7m4ySNc63SYTaVmu3wvBLAVXReofSLHgo");
const CREATOR_VAULT = address("5dJqZpKvTog6ogwUnXnoj5ArM85KZQfWEkqZDoZ7qVLs");

describe("raydium-launchlab fee vaults", () => {
  it("derives the platform and creator fee vaults with the program's seed prefixes", async () => {
    const cfg = await raydiumLaunchlab.fetchPoolConfig(fixtureLoader(loadFixtures(FIXTURES)), POOL);
    expect(cfg.platformVault).toBe(PLATFORM_VAULT);
    expect(cfg.creatorVault).toBe(CREATOR_VAULT);
  });
});
