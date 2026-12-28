/**
 * A venue adapter reads its pool as one account and decodes it at the venue's offsets, so the
 * program that owns the account has to be the one that owns the venue's pools on chain. These
 * tests hold every exported adapter to that, and the recorded mainnet pools to the same refusal:
 * an account another program owns is refused by fetchPoolConfig before a byte of it is decoded.
 */
import { existsSync, readdirSync, readFileSync } from "fs";
import { resolve } from "path";
import { address, getAddressDecoder } from "@solana/kit";
import type { Address } from "@solana/kit";
import * as venues from "../../../src/svm/venues/index.js";
import type { OwnedAccountLoader, SvmVenueAdapter } from "../../../src/svm/venues/index.js";
import { fetchVoltrConfig, VOLTR_PROGRAM_ID } from "../../../src/svm/venues/voltr/index.js";
import { fetchSolfiV1Config, SOLFI_V1_PROGRAM_ID } from "../../../src/svm/venues/solfi-v1/index.js";
import {
  fetchOpenBookV2Config,
  OPENBOOK_V2_PROGRAM_ID,
} from "../../../src/svm/venues/openbook-v2/index.js";
import {
  fetchMetaDaoFutarchySpotConfig,
  METADAO_FUTARCHY_PROGRAM_ID,
} from "../../../src/svm/venues/metadao-futarchy/index.js";
import {
  fetchOneIntroSwapPoolConfig,
  ONE_INTRO_SWAP_PROGRAM_ID,
} from "../../../src/svm/venues/one-intro-swap/index.js";
import { ALPHAQ_PROGRAM_ID, fetchAlphaqPoolConfig } from "../../../src/svm/venues/alphaq/index.js";
import {
  fetchHumidifiConfig,
  HUMIDIFI_PROGRAM_ID,
} from "../../../src/svm/venues/humidifi/index.js";
import {
  fetchXorcaConfig,
  XORCA_PROGRAM_ID,
  XORCA_STATE_PDA,
} from "../../../src/svm/venues/xorca/index.js";

const FIXTURES = resolve(process.cwd(), "test/svm/fixtures");
const VENUES_DIR = resolve(process.cwd(), "src/svm/venues");

/** The System Program: a program that owns no venue's pool. */
const UNRELATED = address("11111111111111111111111111111111");

/** A 32-byte address no venue's fixture uses: the pool a caller names in the table test. */
const CALLER_POOL: Address = getAddressDecoder().decode(
  Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 251),
);

function isAdapter(value: unknown): value is SvmVenueAdapter {
  return (
    value !== null &&
    typeof value === "object" &&
    "slug" in value &&
    typeof value.slug === "string" &&
    "fetchPoolConfig" in value &&
    typeof value.fetchPoolConfig === "function"
  );
}

/**
 * Every adapter the package exports from the venues index, found by its shape and not a hand-kept
 * list, so an adapter added later is held to the check too.
 */
const exportedAdapters: SvmVenueAdapter[] = Object.values(venues).filter(isAdapter);

/**
 * Adapters whose caller's pool is not read as the account the owner check is for: a minted discovery
 * key, a curated key or registry entry, a singleton the adapter reads as a constant, or a gate that
 * refuses every pool before any read. Each is asserted NOT to refuse the caller's pool as an owner
 * mismatch; an entry whose adapter starts refusing it that way fails the test. A listed pool of a
 * registry adapter is read after its registry check, so it is held to the owner check in the
 * recorded-pool suite below.
 */
const KEYED: Record<string, string> = {
  mswap:
    "its pool argument is a minted discovery key (pair-keys.ts), and no account is read at that address",
  "sanctum-infinity":
    "its pool argument is a minted discovery key (pair-keys.ts), and no account is read at that address",
  huma: "its pool argument is a curated key, and the accounts read are the curated constants and PDAs",
  hylo: "its pool argument must be the singleton USDC_PAIR_ACCOUNT, and the accounts read are constants",
  flint: "its pool must be a pair in FLINT_PAIR_REGISTRY, which is checked before any read",
  taurusfi: "its pool must be an entry in TAURUSFI_POOL_REGISTRY, which is checked before any read",
  dexlab:
    "gated: its unresolvedGate refuses every pool before any account is read (the gate, not the owner, is the refusal)",
};

/** The owner refusal: the venue, the address, the owner found and the program expected. */
function ownerRefusal(slug: string, pool: string, owner: string, expected: string): RegExp {
  return new RegExp(`${slug} pool ${pool} is owned by ${owner}, not ${expected}`);
}

describe("venue adapters refuse a pool their program does not own", () => {
  const adapters = exportedAdapters;

  it("finds the adapters the venues index exports", () => {
    expect(adapters.length).toBeGreaterThanOrEqual(80);
  });

  for (const adapter of adapters) {
    const keyed = KEYED[adapter.slug];
    if (keyed === undefined) {
      it(`${adapter.slug}: a pool another program owns is refused before it is decoded`, async () => {
        const load: OwnedAccountLoader = async (addr) =>
          addr === CALLER_POOL ? { data: new Uint8Array(4096), owner: UNRELATED } : null;
        await expect(adapter.fetchPoolConfig(load, CALLER_POOL)).rejects.toThrow(
          ownerRefusal(adapter.slug, CALLER_POOL, UNRELATED, adapter.programId),
        );
      });
    } else {
      it(`${adapter.slug}: a keyed adapter (${keyed}) does not refuse its caller's key as an owner`, async () => {
        const load: OwnedAccountLoader = async (addr) =>
          addr === CALLER_POOL ? { data: new Uint8Array(4096), owner: UNRELATED } : null;
        const error = await adapter.fetchPoolConfig(load, CALLER_POOL).then(
          () => null,
          (reason: unknown) => String(reason),
        );
        expect(error === null || !/is owned by/.test(error)).toBe(true);
      });
    }
  }

  it("names only adapters the venues index exports", () => {
    const slugs = new Set(adapters.map((adapter) => adapter.slug));
    for (const slug of Object.keys(KEYED)) expect(slugs.has(slug)).toBe(true);
  });
});

/** A recorded mainnet pool and the directory of fixtures its account was recorded in. */
interface RecordedPool {
  slug: string;
  dir: string;
  pool: string;
}

const RECORDED_POOLS: RecordedPool[] = [
  { slug: "aldrin", dir: "aldrin", pool: "4GUniSDrCAZR3sKtLa1AWC8oyYubZeKJQ8KraQmy3Wt5" },
  { slug: "bisonfi", dir: "bisonfi", pool: "8FnX3xo2yYw3EUE6w3nQA4GfXGS9wpK6oj3veJpbFzLo" },
  { slug: "bonkswap", dir: "bonkswap", pool: "5MMaArf3NgUjaDqYZiwYP2wbXLd8myKmmYzBzzqdfYSb" },
  { slug: "boop-fun", dir: "boop-fun", pool: "8uwipGAmbqzLFt6hky77C9YWEJzycLf9vgceEJyN1M7e" },
  { slug: "byreal", dir: "byreal", pool: "8HPQzqMDoDcRDMh3Si75EGWh276QbcVrfHvrNFVPnW8s" },
  { slug: "carrot", dir: "carrot-swap", pool: "FfCRL34rkJiMiX5emNDrYp3MdWH2mES3FvDQyFppqgpJ" },
  { slug: "crema", dir: "crema", pool: "7MPnn7k6uYSMcW7VvB8GUcEedLApmsAG1Fesfufv7rBk" },
  { slug: "cropper", dir: "cropper", pool: "55TucCMtiDs2k4bXcNssMRNCX7LxYPb42cauJAhpXdoQ" },
  { slug: "defituna", dir: "defituna", pool: "7VuKeevbvbQQcxz6N4SNLmuq6PYy4AcGQRDssoqo4t65" },
  { slug: "denali", dir: "denali", pool: "8njE4Rq7nWX5XiQMH5sNcJy5GrHV2aFUFaZzuQUBFQZ8" },
  { slug: "deriverse", dir: "deriverse", pool: "8Wk2L1yDovBJifCN1o86X7g7pDcqLau39m6tEsJ9Sheh" },
  { slug: "flint", dir: "flint", pool: "BSDnuUchVVbadoc4ZDA4jPszHsH1WX4GMA9HVtKBq4bc" },
  { slug: "fluxbeam", dir: "fluxbeam", pool: "M6N5wxWzSjwpPzH1F7YMNfGxHDfuM88Ey7KAruAxn5N" },
  { slug: "gamma", dir: "gamma", pool: "CM681mP5GjxrzFWg452RfJ2W4zEnshR9kkgg34NdAthi" },
  { slug: "gavel", dir: "gavel", pool: "CcWf5D6BhUTv2tD4ebFFcmCdTUgBWMc8CqqoJvFHGGXi" },
  { slug: "goonfi-v2", dir: "goonfi-v2-live", pool: "TcMgpxh6SLph4DZNchtSp63KXK115g5Xo9vQ76kwbAZ" },
  { slug: "guacswap", dir: "guacswap", pool: "93tHLVugMrnoMaaHtvmXn8XnPR6eJhNpmCRE1KNdAVaE" },
  { slug: "hadron", dir: "hadron", pool: "6rK6f3zsp744uxhzA9n9rrzbpf4CvBy7oj3eaRrLogxL" },
  { slug: "heaven", dir: "heaven", pool: "EkU9zGSkUnVVK6nhmPSqnxqcKPzt1PicrCjdxSbWo9uA" },
  {
    slug: "helium-treasury",
    dir: "helium-treasury",
    pool: "Aon7sbdvCGuXQJW8BEiDDWzsSvoycTL9v3L1S4GWhxNK",
  },
  {
    slug: "hylo-stability-pool",
    dir: "hylo-stability-pool",
    pool: "2jk7miWrsTbt5hUSaCXPkEQPvuUMgbFLpgMzMQw3Z6ar",
  },
  { slug: "invariant", dir: "invariant", pool: "5dX3tkVDmbHBWMCQMerAHTmd9wsRvmtKLoQt6qv9fHy7" },
  {
    slug: "jupiter-lend-earn",
    dir: "jupiter-lend-earn",
    pool: "2vVYHYM8VYnvZqQWpTJSj8o8DBf1wM8pVs3bsTgYZiqJ",
  },
  { slug: "juplend-amm", dir: "juplend-amm", pool: "FfEJYz4hLLFe4KyNyKYCjvfhMfbtpLH3CXpcPe8nhmfy" },
  { slug: "kipseli", dir: "kipseli", pool: "7yD7gfXv49SFxhx9uTc11dEd7Nj98rGWeYMdZJgheZbG" },
  { slug: "manifest", dir: "manifest", pool: "ENhU8LsaR7vDD2G1CsWcsuSGNrih9Cv5WZEk7q9kPapQ" },
  { slug: "mercurial", dir: "mercurial", pool: "MAR1zHjHaQcniE2gXsDptkyKUnNfMEsLBVcfP7vLyv7" },
  {
    slug: "meteora-damm-v1-stable",
    dir: "meteora-damm-v1-stable",
    pool: "32D4zRxNc1EssbJieVHfPhZM3rH6CzfUPrWUuWxD9prG",
  },
  {
    slug: "meteora-damm-v2",
    dir: "meteora-damm-v2",
    pool: "8Pm2kZpnxD3hoMmt4bjStX2Pw2Z9abpbHzZxMPqxPmie",
  },
  { slug: "meteora-dbc", dir: "meteora-dbc", pool: "2kYZa4r6LD7qoBhbKQxFb3XmGkezD1AxSUccWFt7zcib" },
  {
    slug: "meteora-dlmm",
    dir: "meteora-dlmm",
    pool: "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6",
  },
  { slug: "metric", dir: "metric", pool: "G5B2Ws2DKattHTm75AoANWCpbQ48R9n8ZJur42RLYRYF" },
  { slug: "moonit", dir: "moonit", pool: "GnM6fY3hDnt6fUBrRK89xZQ5cdayvHnz6TWrnYan9Es6" },
  { slug: "obric-v2", dir: "obric-v2", pool: "AJ5HfGY32igLgUbDtfNRdrkjTSYkCVKdhmnFFfcZMJ1E" },
  { slug: "omnipair", dir: "omnipair", pool: "Cp2nGCWWfqkUmPR3pPKoR376Fti8wuYRFrSWJZq1a9SA" },
  {
    slug: "orca-legacy-token-swap",
    dir: "orca-legacy-token-swap",
    pool: "EGZ7tiLeH62TPV1gL8WwbXGzEPa9zmcpVnnkPKKnrE2U",
  },
  { slug: "orca-v1", dir: "orca-v1", pool: "Hj45HZesMQD4ghdU7GuskiMyYBfxLnfibqKNgdaj8284" },
  {
    slug: "metadao-futarchy",
    dir: "metadao-futarchy",
    pool: "CUPoiqkK4hxyCiJcLC4yE9AtJP1MoV1vFV2vx3jqwWeS",
  },
  {
    slug: "one-intro-swap",
    dir: "one-intro-swap",
    pool: "DbuvwPuLvH8uy2B1sKuu18aCd2QpCvfZdfDtdRZztBd2",
  },
  { slug: "openbook-v2", dir: "openbook-v2", pool: "D3gZwng2MgZGjktYcKpbR8Bz8653i4qCgzHCf5E4TcZb" },
  { slug: "solfi-v1", dir: "solfi-v1", pool: "rfynE6GWHaTkeYgXrZtF2FNMLg48VuKARogcDgeNpHX" },
  { slug: "voltr", dir: "voltr", pool: "Gj8kURFs8fK3GhiX5Yc6H1HQKSpEvLHeDRZsP6Y2D1je" },
  {
    slug: "orca-whirlpool",
    dir: "orca-whirlpool",
    pool: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  },
  {
    slug: "pancakeswap-clmm",
    dir: "pancakeswap-clmm",
    pool: "DJNtGuBGEQiUCWE8F981M2C3ZghZt2XLD8f2sQdZ6rsZ",
  },
  { slug: "penguin", dir: "penguin", pool: "GfgZJgNycWxsc5K8xB6F75KDHKsR71gQXCtkhx7PPfQ5" },
  {
    slug: "perps-jlp",
    dir: "perps-jlp-mint-active",
    pool: "7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz",
  },
  { slug: "perena", dir: "perena", pool: "2w4A1eGyjRutakyFdmVyBiLPf98qKxNTC2LpuwhaCruZ" },
  { slug: "pumpswap", dir: "pumpswap", pool: "GseMAnNDvntR5uFePZ51yZBXzNSn7GdFPkfHwfr6d77J" },
  { slug: "quantum", dir: "quantum", pool: "BHrYr82teMWH38Q6QSgNEzkfZjiyLP74vL9m9FG6bQAD" },
  {
    slug: "raydium-amm-v4",
    dir: "raydium-amm-v4",
    pool: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
  },
  {
    slug: "raydium-clmm",
    dir: "raydium-clmm",
    pool: "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
  },
  {
    slug: "raydium-cp-swap",
    dir: "raydium-cp-swap",
    pool: "7JuwJuNU88gurFnyWeiyGKbFmExMWcmRZntn9imEzdny",
  },
  {
    slug: "raydium-launchlab",
    dir: "raydium-launchlab",
    pool: "At3uPTXn5xpVfm4DehXCsm85Zzu1xktGV2vQo5TyBW2E",
  },
  { slug: "riptide", dir: "riptide", pool: "6Vzx4ASRjUPW2yBxHdBT3hDam2zxB6UmhM2MYYM5k8ci" },
  {
    slug: "runner-rodeo",
    dir: "runner-rodeo",
    pool: "5r3nkKeAduNYwUdizpX9VgdrFUWoH36Z1QosKdDPTb8M",
  },
  {
    slug: "saber-decimals-wrapper",
    dir: "saber-decimals-wrapper",
    pool: "AnKLLfpMcceM6YXtJ9nGxYekVXqfWy8WNsMZXoQTCVQk",
  },
  {
    slug: "saber-stableswap",
    dir: "saber-stableswap",
    pool: "YAkoNb6HKmSxQN9L8hiBE5tPJRsniSSMzND1boHmZxe",
  },
  {
    slug: "sanctum-stake-pool-3",
    dir: "vault-liquid-unstake-current",
    pool: "phasejkG1akKgqkLvfWzWY17evnH6mSWznnUspmpyeG",
  },
  { slug: "saros", dir: "saros", pool: "Djxfn7zWFxFqYgwesXfq8BeAirfXwfhQmNcCousXh7G7" },
  {
    slug: "sanctum-stake-pool",
    dir: "sanctum-stake-pool",
    pool: "Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb",
  },
  {
    slug: "sanctum-stake-pool-2",
    dir: "sanctum-stake-pool-2",
    pool: "9mhGNSPArRMHpLDMSmxAvuoizBqtBGqYdT8WGuqgxNdn",
  },
  { slug: "saros-dlmm", dir: "saros-dlmm", pool: "DHXKB9fSff4LjubMFieKxaBrvNY6AzXVwaRLk5N2vs87" },
  { slug: "scale-amm", dir: "scale-amm", pool: "H8uPkiqryuZcs4sDiupxpy8wVvU2KqwknyeBimHmavsv" },
  { slug: "scale-vmm", dir: "scale-vmm", pool: "9vrZeDD4MnmZyCv8hdWmYbjhYpx4nF9L5YLgHuNHvi7F" },
  { slug: "solayer", dir: "solayer", pool: "HBkJwH6rjUUBK1wNhBuYgo9Wnk1iCx2phduyxWCQj6uk" },
  { slug: "solfi-v2", dir: "solfi-v2", pool: "65ZHSArs5XxPseKQbB1B4r16vDxMWnCxHMzogDAqiDUc" },
  {
    slug: "stabble-clmm",
    dir: "stabble-clmm",
    pool: "9Mw8ESnvHZFoKnEGnjvLzjWivugW7ipYvVAhBu2hSA6x",
  },
  {
    slug: "stabble-stable-swap",
    dir: "stabble-stable-swap",
    pool: "5K7CHUbBYAh6wrantyJvDDqwT4VoKuZTi73CN1DTUUer",
  },
  {
    slug: "stabble-weighted-swap",
    dir: "stabble-weighted-swap",
    pool: "JV4MkRFn58xpyrhF2oDxQYwnq5jFVzTQUKcUzce1FQA",
  },
  { slug: "stepn", dir: "stepn", pool: "5GGvkcqQ1554ibdc18JXiPqR8aJz6WV3JSNShoj32ufT" },
  { slug: "taurusfi", dir: "taurusfi", pool: "EWqXjWSd4sfVsZHdSc25DoD1QfMbMrVpQZPpayoiFPSP" },
  { slug: "tesserav", dir: "tesserav", pool: "FLckHLGMJy5gEoXWwcE68Nprde1D4araK4TGLw4pQq2n" },
  {
    slug: "token-swap-v1",
    dir: "token-swap-v1",
    pool: "AmHUjHKfSFP34D4VgPsviFNjWrvTN761Yazvv2eKAsSz",
  },
  { slug: "trends", dir: "trends", pool: "8najX6BzqVwEwNXfJWZhP4TMYGmGvf1Mn6BpzfkpFpBG" },
  {
    slug: "vault-liquid-unstake",
    dir: "vault-liquid-unstake-current",
    pool: "BanCwefGRK7DtAieu4qKziBn3B9JvtzDdfX3qWP8SLAJ",
  },
  { slug: "virtuals", dir: "virtuals", pool: "135Q44ShcCmWzaHZDJY25GejVQ4xwcgX9MzAEqE1eaFY" },
  { slug: "woofi", dir: "woofi", pool: "BEz2Suv2WvGKWouU1srbhZfudBGuw9v2VzkhMZHFBdvs" },
];

/**
 * The recorded account at `pool`, found by its address field (the file names of a fixture directory
 * are not all the address): its owner as the fixture records it, and its bytes unchanged.
 */
function recordedAccount(dir: string, pool: string): { owner: Address; data: Uint8Array } {
  const directory = resolve(FIXTURES, dir);
  for (const name of readdirSync(directory)) {
    if (!name.endsWith(".json")) continue;
    const parsed: unknown = JSON.parse(readFileSync(resolve(directory, name), "utf8"));
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      !("address" in parsed) ||
      parsed.address !== pool
    ) {
      continue;
    }
    if (!("owner" in parsed) || typeof parsed.owner !== "string") {
      throw new Error(`fixture ${dir}/${name} has no owner`);
    }
    if (!("base64Data" in parsed) || typeof parsed.base64Data !== "string") {
      throw new Error(`fixture ${dir}/${name} has no base64Data`);
    }
    return {
      owner: address(parsed.owner),
      data: new Uint8Array(Buffer.from(parsed.base64Data, "base64")),
    };
  }
  throw new Error(`no recorded account ${pool} in fixtures/${dir}`);
}

/**
 * Exported readers that no adapter object wraps: each takes the pool and checks its owner the same
 * way, so each is held to the same refusal as an adapter, from the reader itself. `pool` is the
 * account the reader is given when it is not CALLER_POOL: a reader that looks the pool up in a
 * registry first needs a pool the registry holds, so that the owner check is what refuses it.
 */
const UNWRAPPED_READERS: Array<{
  slug: string;
  programId: Address;
  read: (load: OwnedAccountLoader, pool: Address) => Promise<unknown>;
  pool?: Address;
}> = [
  { slug: "voltr", programId: VOLTR_PROGRAM_ID, read: fetchVoltrConfig },
  { slug: "solfi-v1", programId: SOLFI_V1_PROGRAM_ID, read: fetchSolfiV1Config },
  { slug: "openbook-v2", programId: OPENBOOK_V2_PROGRAM_ID, read: fetchOpenBookV2Config },
  {
    slug: "metadao-futarchy",
    programId: METADAO_FUTARCHY_PROGRAM_ID,
    read: fetchMetaDaoFutarchySpotConfig,
  },
  {
    slug: "one-intro-swap",
    programId: ONE_INTRO_SWAP_PROGRAM_ID,
    read: fetchOneIntroSwapPoolConfig,
  },
  { slug: "alphaq", programId: ALPHAQ_PROGRAM_ID, read: fetchAlphaqPoolConfig },
  {
    slug: "humidifi",
    programId: HUMIDIFI_PROGRAM_ID,
    read: fetchHumidifiConfig,
    // The first pool of HUMIDIFI_POOL_REGISTRY: the registry lookup passes, so the owner is checked.
    pool: address("8sKQHfjNhvmAw94PhfvfMcytmqW6jmxvwieYyzXCCPu"),
  },
  // A singleton: its pool must be XORCA_STATE_PDA, which the reader accepts before it reads it.
  { slug: "xorca", programId: XORCA_PROGRAM_ID, read: fetchXorcaConfig, pool: XORCA_STATE_PDA },
];

describe("exported readers without an adapter refuse a pool their program does not own", () => {
  for (const { slug, programId, read, pool } of UNWRAPPED_READERS) {
    it(`${slug}: a pool another program owns is refused before it is decoded`, async () => {
      const at = pool ?? CALLER_POOL;
      const load: OwnedAccountLoader = async (addr) =>
        addr === at ? { data: new Uint8Array(4096), owner: UNRELATED } : null;
      await expect(read(load, at)).rejects.toThrow(ownerRefusal(slug, at, UNRELATED, programId));
    });
  }
});

/**
 * Venue directories that export neither an adapter nor a reader of the pool, each with why no owner
 * check guards it there. A directory listed here that an adapter or a reader now covers fails.
 */
const NO_POOL_READER: Record<string, string> = {};

/**
 * Every venue directory (one with an index.ts) is held to the owner check: its index exports an
 * adapter the suite above holds, or a reader in UNWRAPPED_READERS, or it is named in NO_POOL_READER.
 * Found from the directories, so a new one fails until it is covered or named.
 */
const VENUE_DIRECTORIES = readdirSync(VENUES_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(resolve(VENUES_DIR, entry.name, "index.ts")))
  .map((entry) => entry.name)
  .sort();

describe("every venue directory is held to the owner check or named as reading no pool", () => {
  const modules = new Map<string, Record<string, unknown>>();
  const adapters = new Set<unknown>(exportedAdapters);
  const readers = new Set<unknown>(UNWRAPPED_READERS.map((one) => one.read));

  // Dynamic on purpose: the directories are found at run time, so a new venue is checked without an
  // import line of its own, which a static list would need and which would then be the thing held.
  beforeAll(async () => {
    for (const directory of VENUE_DIRECTORIES) {
      modules.set(directory, await import(`../../../src/svm/venues/${directory}/index.js`));
    }
  });

  for (const directory of VENUE_DIRECTORIES) {
    it(`${directory}: its index exports an adapter or a reader the owner check covers`, () => {
      const mod = modules.get(directory);
      if (mod === undefined) throw new Error(`${directory} was not imported`);
      const covered = Object.values(mod).some((value) => adapters.has(value) || readers.has(value));
      // A named directory must be uncovered: one an adapter or reader now covers is a stale entry.
      if (NO_POOL_READER[directory] === undefined) expect(covered).toBe(true);
      else expect(covered).toBe(false);
    });
  }

  it("names no directory that is not one of the venues", () => {
    for (const name of Object.keys(NO_POOL_READER)) expect(VENUE_DIRECTORIES).toContain(name);
  });
});

/** The adapter the venues index exports under `slug`. */
function exportedBy(slug: string): SvmVenueAdapter {
  const adapter = exportedAdapters.find((one) => one.slug === slug);
  if (adapter === undefined) throw new Error(`no exported adapter ${slug}`);
  return adapter;
}

/**
 * The two Orca token-swap forks run one pool layout, so before the owner check each accepted the
 * other's recorded pool: orca-v1 read the orca-legacy-token-swap pool as its own, and the reverse.
 * Each now refuses the other's pool by name, its owner being the other program.
 */
describe("the Orca token-swap forks refuse each other's recorded pools", () => {
  it("orca-v1 refuses the orca-legacy-token-swap pool, owned by its program", async () => {
    const pool = "EGZ7tiLeH62TPV1gL8WwbXGzEPa9zmcpVnnkPKKnrE2U";
    const recorded = recordedAccount("orca-legacy-token-swap", pool);
    const orcaV1 = exportedBy("orca-v1");
    expect(recorded.owner).toBe(exportedBy("orca-legacy-token-swap").programId);
    const load: OwnedAccountLoader = async (addr) => (addr === address(pool) ? recorded : null);
    await expect(orcaV1.fetchPoolConfig(load, address(pool))).rejects.toThrow(
      ownerRefusal("orca-v1", pool, recorded.owner, orcaV1.programId),
    );
  });

  it("orca-legacy-token-swap refuses the orca-v1 pool, owned by its program", async () => {
    const pool = "Hj45HZesMQD4ghdU7GuskiMyYBfxLnfibqKNgdaj8284";
    const recorded = recordedAccount("orca-v1", pool);
    const orcaLegacy = exportedBy("orca-legacy-token-swap");
    expect(recorded.owner).toBe(exportedBy("orca-v1").programId);
    const load: OwnedAccountLoader = async (addr) => (addr === address(pool) ? recorded : null);
    await expect(orcaLegacy.fetchPoolConfig(load, address(pool))).rejects.toThrow(
      ownerRefusal("orca-legacy-token-swap", pool, recorded.owner, orcaLegacy.programId),
    );
  });
});

/** What a recorded pool is fetched by: its adapter's fetchPoolConfig, or the reader of a venue no adapter wraps. */
interface Fetcher {
  programId: Address;
  fetch: (load: OwnedAccountLoader, pool: Address) => Promise<unknown>;
}

function fetcherOf(slug: string): Fetcher {
  const adapter = exportedAdapters.find((one) => one.slug === slug);
  if (adapter !== undefined) {
    return {
      programId: adapter.programId,
      fetch: (load, pool) => adapter.fetchPoolConfig(load, pool),
    };
  }
  const reader = UNWRAPPED_READERS.find((one) => one.slug === slug);
  if (reader === undefined) throw new Error(`no exported adapter or reader ${slug}`);
  return { programId: reader.programId, fetch: reader.read };
}

describe("recorded mainnet pools are refused under another owner", () => {
  for (const { slug, dir, pool } of RECORDED_POOLS) {
    it(`${slug}: the pool recorded at ${pool} is refused when another program owns it`, async () => {
      const fetcher = fetcherOf(slug);
      const recorded = recordedAccount(dir, pool);
      // The recording's own owner is the venue's program: that is what the adapter accepts.
      expect(recorded.owner).toBe(fetcher.programId);
      const at = address(pool);
      const load: OwnedAccountLoader = async (addr) =>
        addr === at ? { data: recorded.data, owner: UNRELATED } : null;
      await expect(fetcher.fetch(load, at)).rejects.toThrow(
        ownerRefusal(slug, pool, UNRELATED, recorded.owner),
      );
    });
  }
});
