/**
 * The testing kit's reason for a failed Solana cook. A cook that runs out of compute units fails
 * with the runtime's opaque `ProgramFailedToComplete`; its logs are what say so, and the reason must
 * name it, where a cook that failed another way must not.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { address } from "@solana/kit";

import { failureOf } from "../../src/testing/solana-cook.js";

const engine = address("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");
const kitchen = address("11111111111111111111111111111111");
const chain = { engine, kitchen };

type Sent = Parameters<typeof failureOf>[0];

const failed = (logs: string[]): Sent =>
  ({
    err: { InstructionError: [0, "ProgramFailedToComplete"] },
    logs,
    accounts: [],
    returnData: new Uint8Array(),
  }) as unknown as Sent;

describe("the testing kit's reason for a failed cook", () => {
  it("names a cook that ran out of compute units, where the runtime error alone does not", () => {
    const ran = failed([
      `Program ${engine} invoke [1]`,
      "Program log: exceeded CUs meter at BPF instruction",
      `Program ${engine} failed: ProgramFailedToComplete`,
    ]);
    const { reason } = failureOf(ran, chain, new Map());
    assert.match(reason ?? "", /^ran out of compute units \(/);
    assert.match(reason ?? "", /ProgramFailedToComplete/);
  });

  it("does not call a cook that failed another way out of compute units", () => {
    const other = failed([
      `Program ${engine} invoke [1]`,
      `Program ${engine} failed: ProgramFailedToComplete`,
    ]);
    const { reason } = failureOf(other, chain, new Map());
    assert.doesNotMatch(reason ?? "", /ran out of compute units/);
    assert.match(reason ?? "", /ProgramFailedToComplete/);
  });
});
