import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { initialRunState, reduceRun } from '../../src/model/run-state.js';
import type { RunEvent, RunState } from '../../src/model/run-state.js';

// Feature: web-app, Property 15: Start Over always returns to the same empty state
// **Validates: Requirements 2.9**

// Run ids span a small range so generated events are both current and stale.
const runIdArb = fc.integer({ min: 0, max: 4 });

const fileArb = fc
  .tuple(fc.string({ minLength: 1, maxLength: 12 }), fc.uint8Array({ maxLength: 16 }))
  .map(([name, bytes]) => new File([bytes], name));

const selectionArb = fc.record({
  file: fileArb,
  memoFile: fc.option(fileArb, { nil: null }),
  format: fc.constantFrom('DBF', 'ACCESS'),
});

// Fake result payload. The reducer treats it as opaque data.
const resultArb = fc.record({
  format: fc.constantFrom('DBF', 'ACCESS'),
  outputSet: fc.array(
    fc.record({ name: fc.string({ maxLength: 12 }), bytes: fc.uint8Array({ maxLength: 8 }) }),
    { maxLength: 3 },
  ),
  tableReports: fc.array(fc.record({ rows: fc.nat({ max: 100 }) }), { maxLength: 3 }),
  selectedTableIndex: fc.option(fc.nat({ max: 3 }), { nil: null }),
});

function toEvent(value: unknown): RunEvent {
  return value as RunEvent;
}

const eventArb: fc.Arbitrary<RunEvent> = fc.oneof(
  selectionArb.map((sel) => toEvent({ type: 'SELECTED', sel })),
  runIdArb.map((runId) => toEvent({ type: 'START', runId })),
  fc
    .tuple(runIdArb, resultArb)
    .map(([runId, result]) => toEvent({ type: 'RESULT', runId, result })),
  fc
    .tuple(runIdArb, fc.string({ maxLength: 20 }))
    .map(([runId, message]) => toEvent({ type: 'FAILED', runId, message })),
  fc.constant(toEvent({ type: 'CANCEL' })),
  fc.constant(toEvent({ type: 'START_OVER' })),
);

const eventsArb = fc.array(eventArb, { maxLength: 20 });

function reachState(events: readonly RunEvent[]): RunState {
  return events.reduce<RunState>((state, event) => reduceRun(state, event), initialRunState);
}

describe('Property 15: Start Over always returns to the same empty state', () => {
  it('START_OVER from any reachable state equals the initial state', () => {
    fc.assert(
      fc.property(eventsArb, (events) => {
        const reached = reachState(events);
        expect(reduceRun(reached, toEvent({ type: 'START_OVER' }))).toEqual(initialRunState);
      }),
      { numRuns: 200 },
    );
  });

  it('applying START_OVER twice equals applying it once', () => {
    fc.assert(
      fc.property(eventsArb, (events) => {
        const startOver = toEvent({ type: 'START_OVER' });
        const once = reduceRun(reachState(events), startOver);
        const twice = reduceRun(once, startOver);
        expect(twice).toEqual(once);
        expect(twice).toEqual(initialRunState);
      }),
      { numRuns: 200 },
    );
  });

  it('does not mutate the input state, the event, or the initial state', () => {
    fc.assert(
      fc.property(eventsArb, (events) => {
        const reached = reachState(events);
        const event = toEvent({ type: 'START_OVER' });
        const stateCopy = structuredClone(reached);
        const eventCopy = structuredClone(event);
        const initialCopy = structuredClone(initialRunState);
        const next = reduceRun(reached, event);
        expect(reached).toEqual(stateCopy);
        expect(event).toEqual(eventCopy);
        expect(initialRunState).toEqual(initialCopy);
        expect(next).toEqual(initialCopy);
      }),
      { numRuns: 200 },
    );
  });
});
