# Testing

Property-based tests come first. Write the property for a parser before its
example tests. Use `fast-check` with `vitest`. Example tests cover known
real-world quirks only, each named after the quirk.

## Generators

- Build valid files with a test-only writer in `packages/core/test/`, then
  derive damaged files by mutating them. The writer never ships.
- Also generate arbitrary `Uint8Array` input and valid-header-plus-random-body
  input. Pure random bytes rarely get past the header.
- Compose arbitraries so shrinking works. No hand-rolled random loops.
- Commit failing seeds as regression cases in `test/corpus/`. Fixtures are
  small and synthetic. Never commit real client data.

## The five invariants

Every parser needs a property test for each one.

1. **Truncation safety.** For any valid file and any cut point `n` in
   `[0, length]`, parsing `bytes.slice(0, n)` does not throw, returns a
   well-formed `ParseResult`, and every record returned equals the matching
   record from the full parse.
2. **Round-trip fidelity.** For any generated table, write it with the test
   writer, parse it, and get equal values back. This includes `null` vs `0`
   vs empty string, deleted flags, and memo content.
3. **Bounds safety.** For any input, including random bytes and files with
   hostile length, count, and offset fields, parsing never throws, never
   reads outside the buffer, and every `Diagnostic.offset` is within
   `[0, input.length]`.
4. **Idempotence.** Parsing the same bytes twice gives deeply equal results.
   Normalizing already-normalized output changes nothing. Input bytes are not
   mutated; assert against a copy.
5. **Codepage stability.** For each supported codepage, characters the
   codepage defines survive a round trip. Output does not depend on host
   locale or runtime. Unmappable bytes produce a diagnostic and a fixed
   replacement, identical on every run.

## Rules

- Assert on `Diagnostic.code`, never on `message` text.
- Every code in `codes.ts` has at least one test that triggers it.
- A bug fix starts with a failing test (property or corpus case).
- Core tests must run with no `Buffer` and no `node:*`. A core test that
  imports either is a failure.
- Do not weaken a property to make it pass. If an invariant looks wrong, say
  so and ask.
