/// <reference lib="webworker" />
// The only module in src/ that imports the parsers. Wires the handler to the message port.
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import { createHandler } from './handler.js';
import type { WorkerRequest, WorkerResponse } from './handler.js';

const handle = createHandler({ exhumeDbf, exhumeAccess });
const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  const response: WorkerResponse = handle(event.data);
  // Responses hold text and small copied byte values; there is no large ArrayBuffer to transfer.
  scope.postMessage(response);
};
