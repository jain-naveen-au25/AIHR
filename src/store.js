const fs = require('node:fs');
const path = require('node:path');

const storePath = path.join(__dirname, '..', 'data', 'runtime.json');
const emptyStore = () => ({ traces: [], leaveRequests: [], feedback: [] });

function readStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    return { ...emptyStore(), ...parsed };
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    return emptyStore();
  }
}

let state = readStore();

function persist() {
  const tempPath = `${storePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2));
  fs.renameSync(tempPath, storePath);
}

function getSnapshot() {
  return structuredClone(state);
}

function addTrace(trace) {
  state.traces.unshift(trace);
  state.traces = state.traces.slice(0, 100);
  persist();
}

function addLeaveRequest(request) {
  state.leaveRequests.unshift(request);
  state.leaveRequests = state.leaveRequests.slice(0, 100);
  persist();
}

function addFeedback(feedback) {
  state.feedback.unshift(feedback);
  state.feedback = state.feedback.slice(0, 500);
  persist();
}

module.exports = { getSnapshot, addTrace, addLeaveRequest, addFeedback };
