import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPstnParticipant,
  shouldProcessPollUpdate,
  evaluatePollDisconnect,
  evaluateWebRtcParticipantLeft,
  getParticipantSipStatus,
  TERMINAL_SIP_STATUSES,
} from '../callDisconnectEvaluator.js';

test('isPstnParticipant identifies SIP and PSTN participants correctly', () => {
  assert.equal(isPstnParticipant({ kind: 'sip', identity: 'sip-participant-1' }), true);
  assert.equal(isPstnParticipant({ kind: 'standard', identity: 'pstn-trunk-01' }), true);
  assert.equal(isPstnParticipant({ kind: 'standard', identity: 'phone-+918700311630' }), true);
  assert.equal(isPstnParticipant({ kind: 'standard', identity: '+918700311630' }), true);
  assert.equal(isPstnParticipant({ kind: 'standard', identity: '8700311630' }), true);

  // Standard agents are NOT PSTN participants
  assert.equal(isPstnParticipant({ kind: 'standard', identity: 'agent_user_123' }), false);
  assert.equal(isPstnParticipant({ kind: 'standard', identity: 'crm_agent' }), false);
  assert.equal(isPstnParticipant(null), false);
  assert.equal(isPstnParticipant({}), false);
});

test('getParticipantSipStatus extracts SIP attributes correctly', () => {
  const p1 = { attributes: { 'sip.callStatus': 'ringing' } };
  assert.equal(getParticipantSipStatus(p1), 'ringing');

  const p2 = { attributes: { 'sip.callStatus': 'active' } };
  assert.equal(getParticipantSipStatus(p2), 'active');

  // changedAttributes takes precedence during RoomEvent.ParticipantAttributesChanged
  assert.equal(getParticipantSipStatus(p1, { 'sip.callStatus': 'active' }), 'active');

  const p3 = { attributes: {} };
  assert.equal(getParticipantSipStatus(p3), null);
});

test('shouldProcessPollUpdate guards against stale responses and terminal states', () => {
  // Allows active dialing, ringing, connecting, and connected states
  assert.equal(shouldProcessPollUpdate({ currentState: 'dialing', isDisconnecting: false }), true);
  assert.equal(shouldProcessPollUpdate({ currentState: 'ringing', isDisconnecting: false }), true);
  assert.equal(shouldProcessPollUpdate({ currentState: 'connected', isDisconnecting: false }), true);
  assert.equal(shouldProcessPollUpdate({ currentState: 'connecting', isDisconnecting: false }), true);

  // Blocks if already disconnecting (prevents race conditions and duplicate teardown)
  assert.equal(shouldProcessPollUpdate({ currentState: 'connected', isDisconnecting: true }), false);
  assert.equal(shouldProcessPollUpdate({ currentState: 'dialing', isDisconnecting: true }), false);

  // Blocks if already in terminal state
  assert.equal(shouldProcessPollUpdate({ currentState: 'completed', isDisconnecting: false }), false);
  assert.equal(shouldProcessPollUpdate({ currentState: 'failed', isDisconnecting: false }), false);
  assert.equal(shouldProcessPollUpdate({ currentState: 'idle', isDisconnecting: false }), false);
});

test('evaluatePollDisconnect detects remote disconnect in dialing and ringing states via terminal sip_status', () => {
  for (const statusName of TERMINAL_SIP_STATUSES) {
    const resDialing = evaluatePollDisconnect({
      currentState: 'dialing',
      hasPstnAnswered: false,
      pstnConnected: false,
      roomEverExisted: true,
      status: { exists: true, sip_status: statusName, pstn_connected: false, participants: [] },
    });
    assert.equal(resDialing.shouldDisconnect, true, `Expected ${statusName} to trigger disconnect in dialing`);
    assert.equal(resDialing.isPreAnswerFailure, true, `Expected ${statusName} before answer to be pre-answer failure`);

    const resRinging = evaluatePollDisconnect({
      currentState: 'ringing',
      hasPstnAnswered: false,
      pstnConnected: false,
      roomEverExisted: true,
      status: { exists: true, sip_status: statusName, pstn_connected: false, participants: [] },
    });
    assert.equal(resRinging.shouldDisconnect, true, `Expected ${statusName} to trigger disconnect in ringing`);
    assert.equal(resRinging.isPreAnswerFailure, true);
  }
});

test('evaluatePollDisconnect detects callee hangup after PSTN connection was established', () => {
  const res = evaluatePollDisconnect({
    currentState: 'connected',
    hasPstnAnswered: true,
    pstnConnected: true,
    roomEverExisted: true,
    status: {
      exists: true,
      sip_status: 'idle',
      pstn_connected: false,
      participants: [{ identity: 'agent_user_1', kind: 'standard' }],
    },
  });
  assert.equal(res.shouldDisconnect, true);
  assert.equal(res.isPreAnswerFailure, false);
  assert.equal(res.reason, 'pstn_participant_left');
});

test('evaluatePollDisconnect handles room destroyed only after room was verified to exist', () => {
  const initialPoll = evaluatePollDisconnect({
    currentState: 'dialing',
    hasPstnAnswered: false,
    pstnConnected: false,
    roomEverExisted: false,
    status: { exists: false, sip_status: 'idle', pstn_connected: false, participants: [] },
  });
  assert.equal(initialPoll.shouldDisconnect, false, 'Initial poll before room indexing should not prematurely abort');

  const laterPoll = evaluatePollDisconnect({
    currentState: 'dialing',
    hasPstnAnswered: false,
    pstnConnected: false,
    roomEverExisted: true,
    status: { exists: false, sip_status: 'idle', pstn_connected: false, participants: [] },
  });
  assert.equal(laterPoll.shouldDisconnect, true);
  assert.equal(laterPoll.isPreAnswerFailure, true);
  assert.equal(laterPoll.reason, 'room_destroyed');
});

test('evaluateWebRtcParticipantLeft distinguishes pre-answer failure from post-answer hangup', () => {
  const pstnParticipant = { identity: 'pstn-participant-1', kind: 'sip' };
  const agentParticipant = { identity: 'agent_user_1', kind: 'standard' };

  // PSTN leaves before answer (pre-answer failure: shows Failed / No Answer)
  const resPreAnswer = evaluateWebRtcParticipantLeft({
    leavingParticipant: pstnParticipant,
    remainingParticipants: [agentParticipant],
    hasPstnAnswered: false,
    pstnConnected: false,
    currentState: 'dialing',
  });
  assert.equal(resPreAnswer.shouldDisconnect, true);
  assert.equal(resPreAnswer.isPreAnswerFailure, true);
  assert.equal(resPreAnswer.reason, 'sip_failed_before_answer');

  // PSTN leaves after confirmed answer (post-answer hangup: shows Call Ended)
  const resPostAnswer = evaluateWebRtcParticipantLeft({
    leavingParticipant: pstnParticipant,
    remainingParticipants: [agentParticipant],
    hasPstnAnswered: true,
    pstnConnected: true,
    currentState: 'connected',
  });
  assert.equal(resPostAnswer.shouldDisconnect, true);
  assert.equal(resPostAnswer.isPreAnswerFailure, false);
  assert.equal(resPostAnswer.reason, 'webrtc_pstn_participant_left');

  // Non-PSTN helper leaves while PSTN is still present -> should NOT disconnect
  const resNonPstn = evaluateWebRtcParticipantLeft({
    leavingParticipant: agentParticipant,
    remainingParticipants: [pstnParticipant],
    hasPstnAnswered: true,
    pstnConnected: true,
    currentState: 'connected',
  });
  assert.equal(resNonPstn.shouldDisconnect, false);
});
