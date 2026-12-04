import type { DecideRequest, Decision } from '../../types/api';
import recordedRequest from './recordings/zh-1971-flu-zoster.request.json';
import recordedDecision from './recordings/zh-1971-flu-zoster.de.decision.json';

/**
 * Offline replay (#23): shows a decision the engine produced earlier, for a fixed fictional person, when the
 * assessment service is not reachable or the demo runs without a network. Never invented: see recordings/README.md.
 */
export interface Recording {
  id: string;
  request: DecideRequest;
  decision: Decision;
}

export const RECORDING: Recording = {
  id: 'zh-1971-flu-zoster',
  request: recordedRequest as DecideRequest,
  decision: recordedDecision as unknown as Decision,
};
