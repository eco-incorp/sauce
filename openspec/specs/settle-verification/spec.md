# Settle verification specification

## Purpose

Source-derived SDK baseline at `eco-incorp/sauce@d8e524f0de5e4309dbff8b3b10b4d6035cf84bcf`. This repository is the SDK, not the separately owned bytecode engine. This document does not certify engine invariants, audited identity, deployment compatibility or live execution. It introduces no product requirement ID.

## Requirements

### Requirement: sauce.verify.R001 | Require accepted program identity

Settle validation SHALL return a candidate only after successful decoding under an accepted pin's length and a case-insensitive match of its program hash. The default accepted pin SHALL come from the current settle wire. An empty accepted-pin list SHALL reject rather than accept an unendorsed decoded payload.

#### Scenario: No accepted pins

- **WHEN** validation receives an empty accepted-pin list
- **THEN** it rejects with the `PROGRAM_HASH` error code.

#### Scenario: Accepted pin spelling differs in case

- **WHEN** the decoded hash equals an accepted hash except for hexadecimal letter case
- **THEN** case alone does not prevent matching the accepted pin.

### Requirement: sauce.verify.R002 | Prefer identity mismatch over candidate parse errors

If any candidate decodes but its hash is not accepted, validation SHALL report a program-hash mismatch rather than another candidate's parse error. If no candidate decodes, it SHALL preserve the first parse error. This is diagnostic precedence, not permission to accept a mismatched program.

#### Scenario: Mixed parse and identity failures

- **WHEN** one pin cannot decode the payload and another decodes with a mismatched program hash
- **THEN** the result rejects with `PROGRAM_HASH`, independent of those two pins' order.

## Source and test evidence

At the pinned revision: `sdk/src/verify/decode.ts:422-476` implements R001 and R002. Existing suites are `sdk/test/verify.test.ts` and `sdk/test/verify-execution.e2e.test.ts`; this document asserts no execution result.

## Review and measurement boundary

Future behavioral changes link accepted product IDs, obtain team and independent-agent technical-spec review before implementation-spec review, and complete both before development. Record SDK, engine and Kitchen compatibility separately. The workspace's TypeScript and engine E2E suites are not a Forge coverage measurement. A non-Forge metric/floor requires an explicit owner decision; no invented floor or silent subsystem exclusion is introduced here.
