/** The fields of a pin in a fixture manifest that the refusal reads. */
export interface ProgramPin {
  readonly programId: string;
  readonly sha256: string;
  /** A venue manifest's pin: the slot the program was dumped at. */
  readonly lastDeploySlot?: string;
  /** An exact-in manifest's pin: the slot the program was last deployed at, as a JSON number. */
  readonly redeploySlot?: number;
}

/**
 * The refusal for `pin` when mainnet's ELF hashes to `actual`, not the pin. `deployedSlot` is the
 * slot mainnet reports the program deployed at, when it reports one; the pin's own slot is named
 * beside it when the pin records one.
 */
export declare function upgradedRefusal(
  pin: ProgramPin,
  actual: string,
  deployedSlot: string | undefined,
): string;
