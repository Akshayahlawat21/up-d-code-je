/**
 * Call Disconnect Evaluator
 * Pure logic functions for evaluating remote PSTN/SIP disconnects, carrier terminal statuses,
 * WebRTC participant attributes, participant leaves, and room lifecycle updates in Dakini CRM.
 */

export const TERMINAL_SIP_STATUSES = Object.freeze([
  'completed',
  'terminated',
  'failed',
  'disconnected',
  'ended',
  'busy',
  'no-answer',
  'rejected',
  'canceled',
  'cancelled',
  'hangup',
]);

/**
 * Checks whether a participant object (from LiveKit or backend room status)
 * represents a PSTN or SIP telephony trunk participant.
 */
export function isPstnParticipant(participant) {
  if (!participant || typeof participant !== 'object') return false;
  const pKind = String(participant.kind || '').toLowerCase().trim();
  const pId = String(participant.identity || '').toLowerCase().trim();
  return (
    pKind === 'sip' ||
    pKind === '4' ||
    pId.startsWith('pstn-') ||
    pId.startsWith('pstn_') ||
    pId.startsWith('sip-') ||
    pId.startsWith('sip_') ||
    pId.startsWith('phone-') ||
    pId.startsWith('phone_') ||
    /^\+?\d{8,15}$/.test(pId) ||
    (!pId.startsWith('webrtc') && !pId.startsWith('agent-') && pId.includes('+'))
  );
}

/**
 * Extracts normalized SIP call status from participant attributes.
 * LiveKit SIP sets attributes['sip.callStatus'] = 'dialing' | 'ringing' | 'active' | 'hangup'.
 */
export function getParticipantSipStatus(participant, changedAttributes = null) {
  if (changedAttributes && typeof changedAttributes === 'object') {
    const rawChanged = changedAttributes['sip.callStatus'] || changedAttributes['callStatus'];
    if (rawChanged) return String(rawChanged).toLowerCase().trim();
  }
  if (!participant || typeof participant !== 'object') return null;
  const attrs = participant.attributes || {};
  const rawStatus = attrs['sip.callStatus'] || attrs['callStatus'];
  return rawStatus ? String(rawStatus).toLowerCase().trim() : null;
}

/**
 * Guards against processing polling responses if the call is already in a terminal state
 * or currently undergoing disconnect teardown.
 */
export function shouldProcessPollUpdate({ currentState, isDisconnecting }) {
  if (isDisconnecting) return false;
  return ['connecting', 'dialing', 'ringing', 'connected'].includes(currentState);
}

/**
 * Evaluates backend room-status polling response against call lifecycle state.
 * Supports disconnect detection across 'dialing', 'ringing', and 'connected' states.
 */
export function evaluatePollDisconnect({
  currentState,
  hasPstnAnswered = false,
  pstnConnected = false,
  roomEverExisted = false,
  status,
}) {
  if (!status || typeof status !== 'object') {
    return { shouldDisconnect: false, isPreAnswerFailure: false, reason: null };
  }

  const sipStatus = String(status.sip_status || '').toLowerCase().trim();
  const isConfirmedAnswered = hasPstnAnswered || pstnConnected || currentState === 'connected';

  // 1. Explicit terminal carrier/SIP status from gateway (dialing, ringing, or connected)
  if (TERMINAL_SIP_STATUSES.includes(sipStatus)) {
    if (!isConfirmedAnswered) {
      return {
        shouldDisconnect: true,
        isPreAnswerFailure: true,
        reason: 'sip_terminal_status',
        sipStatus,
        message: `Call failed: ${sipStatus.replace('-', ' ')}`,
      };
    }
    return {
      shouldDisconnect: true,
      isPreAnswerFailure: false,
      reason: 'sip_terminal_status',
      sipStatus,
    };
  }

  // 2. Callee hung up after being connected
  if (isConfirmedAnswered) {
    const participants = Array.isArray(status.participants) ? status.participants : [];
    const hasPstn = participants.some(isPstnParticipant);
    if (!status.pstn_connected && !hasPstn) {
      return {
        shouldDisconnect: true,
        isPreAnswerFailure: false,
        reason: 'pstn_participant_left',
      };
    }
  }

  // 3. Room disappeared after previously existing (backend tore down room)
  if (roomEverExisted && !status.exists) {
    if (!isConfirmedAnswered) {
      return {
        shouldDisconnect: true,
        isPreAnswerFailure: true,
        reason: 'room_destroyed',
        message: 'Call ended before connection was established.',
      };
    }
    return {
      shouldDisconnect: true,
      isPreAnswerFailure: false,
      reason: 'room_destroyed',
    };
  }

  return { shouldDisconnect: false, isPreAnswerFailure: false, reason: null };
}

/**
 * Evaluates LiveKit WebRTC ParticipantDisconnected events.
 * Distinguishes pre-answer failures (Failed / No Answer) from post-answer hangups.
 */
export function evaluateWebRtcParticipantLeft({
  leavingParticipant,
  remainingParticipants = [],
  hasPstnAnswered = false,
  pstnConnected = false,
  currentState = 'dialing',
}) {
  const isLeavingPstn = isPstnParticipant(leavingParticipant);
  const hasRemainingPstn = remainingParticipants.some(isPstnParticipant);
  const isConfirmedAnswered = hasPstnAnswered || pstnConnected || currentState === 'connected';

  if (isLeavingPstn && !hasRemainingPstn) {
    if (!isConfirmedAnswered) {
      return {
        shouldDisconnect: true,
        isPreAnswerFailure: true,
        reason: 'sip_failed_before_answer',
        message: 'Call failed: No answer or carrier rejected dialout.',
      };
    }
    return {
      shouldDisconnect: true,
      isPreAnswerFailure: false,
      reason: 'webrtc_pstn_participant_left',
    };
  }

  if (remainingParticipants.length === 0) {
    if (!isConfirmedAnswered) {
      return {
        shouldDisconnect: true,
        isPreAnswerFailure: true,
        reason: 'sip_failed_before_answer',
        message: 'Call ended before remote party answered.',
      };
    }
    return {
      shouldDisconnect: true,
      isPreAnswerFailure: false,
      reason: 'webrtc_all_remote_participants_left',
    };
  }

  return { shouldDisconnect: false, isPreAnswerFailure: false, reason: null };
}
