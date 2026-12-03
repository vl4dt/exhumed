// Feature: web-app, Property 18: A stale run id's result is always discarded.
// A schedule of client operations is replayed against the real client and a reference model.
// Responses are delivered to any worker instance, live or terminated, with any run id.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createWorkerClient } from '../../src/worker/client.js';
import type { RunInput } from '../../src/worker/client.js';
import type { WorkerRequest, WorkerResponse } from '../../src/worker/handler.js';

type Op =
  | { op: 'run' }
  | { op: 'cancel' }
  | { op: 'preview' }
  // Run id is current + runDelta; the instance is the newest minus instanceBack.
  | { op: 'deliver'; runDelta: number; instanceBack: number };

const arbOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<Op>({ op: 'run' }) },
  { weight: 2, arbitrary: fc.constant<Op>({ op: 'cancel' }) },
  { weight: 1, arbitrary: fc.constant<Op>({ op: 'preview' }) },
  {
    weight: 6,
    arbitrary: fc.record({
      op: fc.constant('deliver' as const),
      runDelta: fc.integer({ min: -4, max: 2 }),
      instanceBack: fc.integer({ min: 0, max: 3 }),
    }),
  },
);

const arbSchedule = fc.array(arbOp, { minLength: 1, maxLength: 60 });

interface FakeWorker {
  instance: number;
  posted: WorkerRequest[];
  terminated: boolean;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: unknown;
  onmessageerror: unknown;
  postMessage(request: WorkerRequest, transfer?: unknown): void;
  terminate(): void;
}

function makeRunInput(): RunInput {
  return { format: 'DBF', bytes: new ArrayBuffer(4), memoBytes: null, stem: 'sample' };
}

describe('Property 18: stale run id', () => {
  it('delivers a response only when its run id is current, once per delivery', () => {
    /**
     * **Validates: Requirements 4.5**
     */
    fc.assert(
      fc.property(arbSchedule, (schedule) => {
        const instances: FakeWorker[] = [];
        const received: WorkerResponse[] = [];
        const client = createWorkerClient(
          (msg) => received.push(msg),
          () => {
            const fake: FakeWorker = {
              instance: instances.length,
              posted: [],
              terminated: false,
              onmessage: null,
              onerror: null,
              onmessageerror: null,
              postMessage(request) {
                this.posted.push(request);
              },
              terminate() {
                this.terminated = true;
              },
            };
            instances.push(fake);
            return fake as unknown as Worker;
          },
        );

        // Reference model.
        let modelRunId = 0;
        let live = -1; // index of the live instance, -1 for none
        let created = 0;
        const expected: string[] = [];
        let serial = 0;

        for (const step of schedule) {
          if (step.op === 'run') {
            modelRunId += 1;
            if (live === -1) live = created++;
            const returned = client.run(makeRunInput());
            expect(returned).toBe(modelRunId);
            expect(instances.length).toBe(created);
            const last = instances[live]?.posted.at(-1);
            expect(last?.kind).toBe('run');
            expect(last?.runId).toBe(modelRunId);
          } else if (step.op === 'preview') {
            if (live === -1) live = created++;
            client.requestPreview(0);
            expect(instances.length).toBe(created);
            const last = instances[live]?.posted.at(-1);
            expect(last?.kind).toBe('preview');
            expect(last?.runId).toBe(modelRunId);
          } else if (step.op === 'cancel') {
            modelRunId += 1;
            client.cancel();
            if (live !== -1) expect(instances[live]?.terminated).toBe(true);
            live = -1;
          } else {
            const target = instances[Math.max(0, instances.length - 1 - step.instanceBack)];
            if (target === undefined) continue;
            serial += 1;
            const tag = `delivery-${serial}`;
            const response: WorkerResponse = {
              kind: 'error',
              runId: modelRunId + step.runDelta,
              message: tag,
            };
            const before = received.length;
            target.onmessage?.({ data: response } as unknown as MessageEvent<WorkerResponse>);
            const isCurrent = target.instance === live && response.runId === modelRunId;
            if (isCurrent) {
              expected.push(tag);
              expect(received.length).toBe(before + 1);
            } else {
              expect(received.length).toBe(before);
            }
          }
        }

        // Every delivered response is current at its delivery time, each exactly once, in order.
        const tags = received.map((m) => (m.kind === 'error' ? m.message : ''));
        expect(tags).toEqual(expected);
        expect(new Set(tags).size).toBe(tags.length);
      }),
      { numRuns: 200 },
    );
  });
});
