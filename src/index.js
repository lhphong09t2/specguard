import { createActionHandlers } from './actions/handlers.js';
import { createUiResolver } from './resolver.js';

const actionHandlers = createActionHandlers();

export const inspectIssueContext = actionHandlers.inspectIssueContext;
export const traceBlockerChain = actionHandlers.traceBlockerChain;
export const compareSpecDrift = actionHandlers.compareSpecDrift;
export const auditSprintReadiness = actionHandlers.auditSprintReadiness;
export const verifyPatchAgainstSpec = actionHandlers.verifyPatchAgainstSpec;
export const uiResolver = createUiResolver();
