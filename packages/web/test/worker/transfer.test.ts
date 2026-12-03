// Requirement 4.1: input and memo buffers are transferred to the worker, not copied.
// Design: the App keeps the selected File and memo File, and reads fresh bytes for each
// Run (File.arrayBuffer() is awaited before any transfer). The client therefore owns the
// buffers it is handed in run(); it holds no reference to them afterwards and never
// transfers anything else.
import { describe, expect, it } from 'vitest';
import { createWorkerClient } from '../../src/worker/client.js';
import type { RunInput } from '../../src/worker/client.js';

interface PostCall {
  message: unknown;
  transfer: unknown;
}

function createFakeWorker(): { worker: Worker; calls: PostCall[] } {
  const calls: PostCall[] = [];
  const fake = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message: unknown, transfer?: unknown): void {
      calls.push({ message, transfer });
    },
    terminate(): void {},
  };
  // The fake implements only the members the client uses.
  return { worker: fake as unknown as Worker, calls };
}

function setup(): { calls: PostCall[]; client: ReturnType<typeof createWorkerClient> } {
  const { worker, calls } = createFakeWorker();
  const client = createWorkerClient(
    () => {},
    () => worker,
  );
  return { calls, client };
}

function input(bytes: ArrayBuffer, memoBytes: ArrayBuffer | null): RunInput {
  return { format: 'DBF', bytes, memoBytes, stem: 'sample' };
}

describe('worker client buffer handoff', () => {
  it('transfers the input buffer', () => {
    const { calls, client } = setup();
    const bytes = new ArrayBuffer(8);
    client.run(input(bytes, null));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.transfer).toEqual([bytes]);
    const transfer = calls[0]?.transfer as ArrayBuffer[];
    expect(transfer[0]).toBe(bytes);
  });

  it('transfers the memo buffer when present, after the input buffer', () => {
    const { calls, client } = setup();
    const bytes = new ArrayBuffer(8);
    const memo = new ArrayBuffer(4);
    client.run(input(bytes, memo));
    const transfer = calls[0]?.transfer as ArrayBuffer[];
    expect(transfer).toHaveLength(2);
    expect(transfer[0]).toBe(bytes);
    expect(transfer[1]).toBe(memo);
  });

  it('lists a shared input and memo buffer once', () => {
    const { calls, client } = setup();
    const shared = new ArrayBuffer(8);
    client.run(input(shared, shared));
    const transfer = calls[0]?.transfer as ArrayBuffer[];
    expect(transfer).toHaveLength(1);
    expect(transfer[0]).toBe(shared);
  });

  it('posts the same buffer objects in the message that it lists for transfer', () => {
    const { calls, client } = setup();
    const bytes = new ArrayBuffer(8);
    const memo = new ArrayBuffer(4);
    client.run(input(bytes, memo));
    const message = calls[0]?.message as { bytes: ArrayBuffer; memoBytes: ArrayBuffer };
    expect(message.bytes).toBe(bytes);
    expect(message.memoBytes).toBe(memo);
  });

  it('posts a preview request with an empty transfer list', () => {
    const { calls, client } = setup();
    client.run(input(new ArrayBuffer(8), null));
    client.requestPreview(1);
    expect(calls).toHaveLength(2);
    const preview = calls[1];
    expect(preview?.message).toMatchObject({ kind: 'preview', tableIndex: 1 });
    expect(preview?.transfer ?? []).toEqual([]);
  });

  it('transfers only the buffers of the current run, using fresh buffers per run', () => {
    const { calls, client } = setup();
    const first = new ArrayBuffer(8);
    const second = new ArrayBuffer(8);
    client.run(input(first, null));
    client.run(input(second, null));
    expect(calls[0]?.transfer).toEqual([first]);
    const transfer = calls[1]?.transfer as ArrayBuffer[];
    expect(transfer).toHaveLength(1);
    expect(transfer[0]).toBe(second);
    expect(transfer[0]).not.toBe(first);
  });

  it('detaches the sender buffer when posted with the transfer list over a MessageChannel', () => {
    if (typeof MessageChannel === 'undefined') {
      // MessageChannel is absent in this runtime, so detachment cannot be observed.
      return;
    }
    const { calls, client } = setup();
    const bytes = new ArrayBuffer(8);
    const memo = new ArrayBuffer(4);
    client.run(input(bytes, memo));
    const call = calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;

    const channel = new MessageChannel();
    try {
      expect(bytes.byteLength).toBe(8);
      channel.port1.postMessage(call.message, call.transfer as ArrayBuffer[]);
      expect(bytes.byteLength).toBe(0);
      expect(memo.byteLength).toBe(0);
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
  });
});
