// The refusal `fetch-program-fixtures.mjs` gives a pinned program whose mainnet ELF is not the pin.
// Pure: the pin, the hash found and mainnet's deploy slot in, the message out, so a test holds it to
// the pins of each fixture manifest.

/** The slot a pin was taken at: a venue manifest records it as `lastDeploySlot`, an exact-in one as `redeploySlot`. */
function pinnedSlot(pin) {
  return pin.lastDeploySlot ?? pin.redeploySlot;
}

/** The refusal for `pin` when mainnet's ELF hashes to `actual`; `deployedSlot` is mainnet's, when it is known. */
export function upgradedRefusal(pin, actual, deployedSlot) {
  const pinned = pinnedSlot(pin);
  const slot =
    deployedSlot === undefined
      ? ""
      : ` (deployed again at slot ${deployedSlot}` +
        (pinned === undefined ? ")" : `, the pin's was ${pinned})`);
  return (
    `${pin.programId} on mainnet-beta is not the pinned program: its ELF hashes to ${actual}, ` +
    `the pin is ${pin.sha256}${slot}. It was upgraded since the dump; re-pinning it means ` +
    "re-dumping and re-verifying the suites that run it, not editing the hash"
  );
}
