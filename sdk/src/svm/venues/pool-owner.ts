/**
 * The owner check a venue's pool read goes through.
 *
 * A venue decodes its pool as the bytes of one account, at that venue's offsets. Nothing in those
 * bytes says which program created the account, so an account anyone may create, carrying a pool's
 * layout with other vaults or prices in it, would be quoted as the venue's pool. `poolOwnedBy` wraps
 * the owned loader a reader takes: the account at `pool` is refused unless the program that owns the
 * venue's pools on chain owns it, before a byte of it is decoded. The owner comes with the data the
 * loader already returns, so the check costs no read. Every other address passes through unchanged.
 */
import type { Address } from "@solana/kit";
import type { OwnedAccountLoader } from "./types.js";

/**
 * `owned`, with the account at `pool` refused unless `poolOwner` owns it. `venue` names the venue in
 * the refusal: the address, the owner found and the program expected.
 */
export function poolOwnedBy(
  owned: OwnedAccountLoader,
  venue: string,
  pool: Address,
  poolOwner: Address,
): OwnedAccountLoader {
  return async (address) => {
    const account = await owned(address);
    if (address === pool && account !== null && account.owner !== poolOwner) {
      throw new Error(`${venue} pool ${pool} is owned by ${account.owner}, not ${poolOwner}`);
    }
    return account;
  };
}
