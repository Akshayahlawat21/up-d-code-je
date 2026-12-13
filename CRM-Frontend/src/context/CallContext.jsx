import React, { createContext, useContext, useState, useRef, useEffect, useCallback } from 'react';
import { Room, RoomEvent, Track, createLocalAudioTrack } from 'livekit-client';
import {
  getTelephonyConfig,
  mintTelephonyToken,
  initiateOutboundCall,
  hangupCall,
  getRoomStatus,
  sendDTMFTone as apiSendDTMF,
  controlCall,
  mergeCallApi,
} from '../services/telephonyApi';
import {
  evaluatePollDisconnect,
  evaluateWebRtcParticipantLeft,
  shouldProcessPollUpdate,
  isPstnParticipant,
  getParticipantSipStatus,
} from '../utils/callDisconnectEvaluator';
import { getStoredToken } from '../services/api';
import { useCRM } from './CRMContext';
import { playDTMFSound } from '../utils/dtmfAudio';

const CallContext = createContext(null);

export function CallProvider({ children }) {
  const { isAuthenticated } = useCRM();
  // Call States: 'idle' | 'connecting' | 'dialing' | 'ringing' | 'connected' | 'completed' | 'failed'
  const [callState, setCallState] = useState('idle');
  const [activeCall, setActiveCall] = useState(null);
  const [callDuration, setCallDuration] = useState(0);

  // Audio / Hardware States
  const [isMuted, setIsMuted] = useState(false);
  const [isMicActive, setIsMicActive] = useState(false);
  const [micPermission, setMicPermission] = useState('prompt'); // 'prompt' | 'granted' | 'denied' | 'unsupported'
  const [liveKitConnected, setLiveKitConnected] = useState(false);
  const [pstnConnected, setPstnConnected] = useState(false);

  // UI States
  const [isDialerOpen, setIsDialerOpen] = useState(false);
  const [dialerPrefill, setDialerPrefill] = useState({ phoneNumber: '', contactName: '', leadId: null });
  const [errorMessage, setErrorMessage] = useState(null);
  const [notification, setNotification] = useState(null);
  const [dtmfHistory, setDtmfHistory] = useState('');
  const [isOnHold, setIsOnHold] = useState(false);
  const [telephonyConfig, setTelephonyConfig] = useState({
    from_number: '+918064264223',
    signaling_url: 'wss://telephony-z5x8uya8.livekit.cloud',
    outbound_mode: 'HUMAN_ONLY',
  });

  useEffect(() => {
    if (!isAuthenticated || !getStoredToken()) return;
    let isMounted = true;
    getTelephonyConfig()
      .then((res) => {
        if (isMounted && res?.data) {
          setTelephonyConfig((prev) => ({ ...prev, ...res.data }));
        }
      })
      .catch((err) => {
        console.debug('Failed to fetch telephony config:', err);
      });
    return () => {
      isMounted = false;
    };
  }, [isAuthenticated]);

  // Refs for WebRTC & intervals
  const livekitRoomRef = useRef(null);
  const localAudioTrackRef = useRef(null);
  const remoteAudioElementsRef = useRef([]);
  const pollIntervalRef = useRef(null);
  const timerIntervalRef = useRef(null);
  const activeCallRef = useRef(null);
  activeCallRef.current = activeCall;

  // Synchronization refs to avoid stale closures, race conditions, and duplicate teardown
  const callDurationRef = useRef(0);
  callDurationRef.current = callDuration;
  const callStateRef = useRef(callState);
  callStateRef.current = callState;
  const pstnConnectedRef = useRef(pstnConnected);
  pstnConnectedRef.current = pstnConnected;
  const isDisconnectingRef = useRef(false);
  const dismissTimerRef = useRef(null);
  const roomEverExistedRef = useRef(false);
  const hasPstnAnsweredRef = useRef(false);
  const activeSipParticipantIdRef = useRef(null);

  // Cleanup helper
  const cleanupResources = useCallback(() => {
    // 1. Clear intervals
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }

    // 2. Stop and release local microphone track
    if (localAudioTrackRef.current) {
      try {
        localAudioTrackRef.current.stop();
      } catch (err) {
        console.warn('Error stopping local audio track:', err);
      }
      localAudioTrackRef.current = null;
    }
    setIsMicActive(false);
    setIsMuted(false);

    // 3. Remove remote audio elements from DOM
    remoteAudioElementsRef.current.forEach((el) => {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        // element may already be detached
      }
    });
    remoteAudioElementsRef.current = [];

    // 4. Disconnect LiveKit Room
    if (livekitRoomRef.current) {
      try {
        livekitRoomRef.current.disconnect();
      } catch (err) {
        console.warn('Error disconnecting LiveKit room:', err);
      }
      livekitRoomRef.current = null;
    }

    setLiveKitConnected(false);
    setPstnConnected(false);
  }, []);

  // Handle call failure / rejection before confirmed answer
  const handleCallFailed = useCallback((msg = 'Call failed or no answer') => {
    if (isDisconnectingRef.current) return;
    const currentState = callStateRef.current;
    if (['completed', 'failed', 'idle'].includes(currentState)) return;

    isDisconnectingRef.current = true;
    cleanupResources();
    setCallState('failed');
    setErrorMessage(msg);

    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
    }
    dismissTimerRef.current = setTimeout(() => {
      setCallState('idle');
      setActiveCall(null);
      setCallDuration(0);
      setErrorMessage(null);
      isDisconnectingRef.current = false;
      dismissTimerRef.current = null;
    }, 2500);
  }, [cleanupResources]);

  // Handle call termination (manual agent hangup)
  const endCall = useCallback(async () => {
    if (isDisconnectingRef.current) return;
    const currentState = callStateRef.current;
    if (['completed', 'failed', 'idle'].includes(currentState)) return;

    isDisconnectingRef.current = true;
    const current = activeCallRef.current;
    setCallState('completed');

    if (current?.room) {
      try {
        await hangupCall({
          room: current.room,
          callId: current.callId,
          leadId: current.leadId,
          durationSeconds: callDurationRef.current || callDuration,
        });
      } catch (err) {
        console.warn('Hangup API call failed:', err);
      }
    }

    cleanupResources();

    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
    }
    // Reset to idle after short delay to display "Call ended"
    dismissTimerRef.current = setTimeout(() => {
      setCallState('idle');
      setActiveCall(null);
      setCallDuration(0);
      setErrorMessage(null);
      isDisconnectingRef.current = false;
      dismissTimerRef.current = null;
    }, 1200);
  }, [cleanupResources]);

  // Immediate dismiss/reset
  const dismissCall = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    isDisconnectingRef.current = false;
    cleanupResources();
    setCallState('idle');
    setActiveCall(null);
    setCallDuration(0);
    setErrorMessage(null);
  }, [cleanupResources]);

  // Handle sudden remote disconnect (callee hangup, carrier reject/end, or room destroyed)
  const handleRemoteDisconnect = useCallback(() => {
    if (isDisconnectingRef.current) return;
    const currentState = callStateRef.current;
    if (['completed', 'failed', 'idle'].includes(currentState)) return;

    isDisconnectingRef.current = true;
    const current = activeCallRef.current;
    const duration = callDurationRef.current || callDuration;

    if (current?.room) {
      hangupCall({
        room: current.room,
        callId: current.callId,
        leadId: current.leadId,
        durationSeconds: duration,
      }).catch((err) => {
        console.warn('Remote disconnect hangup notify failed:', err);
      });
    }

    cleanupResources();
    setCallState('completed');

    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
    }
    // Keep completed state visible briefly before returning to idle
    dismissTimerRef.current = setTimeout(() => {
      setCallState('idle');
      setActiveCall(null);
      setCallDuration(0);
      setErrorMessage(null);
      isDisconnectingRef.current = false;
      dismissTimerRef.current = null;
    }, 1800);
  }, [cleanupResources, callDuration]);

  // Duration timer effect when connected
  useEffect(() => {
    if (callState === 'connected') {
      timerIntervalRef.current = setInterval(() => {
        setCallDuration((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
    }
    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
    };
  }, [callState]);

  // Room status poller
  useEffect(() => {
    // If no room or call is in an inactive state, OR if the call is simulated, stop polling!
    if (
      !activeCall?.room ||
      activeCall?.carrierStatus === 'simulated' ||
      !['connecting', 'dialing', 'ringing', 'connected'].includes(callState)
    ) {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      return;
    }

    const poll = async () => {
      const currentState = callStateRef.current;
      if (!shouldProcessPollUpdate({ currentState, isDisconnecting: isDisconnectingRef.current })) {
        return;
      }

      try {
        const status = await getRoomStatus(activeCall.room);

        // Discard stale in-flight response if call moved to terminal during the network await
        if (
          !shouldProcessPollUpdate({
            currentState: callStateRef.current,
            isDisconnecting: isDisconnectingRef.current,
          })
        ) {
          return;
        }

        if (status?.exists) {
          roomEverExistedRef.current = true;
        }

        // Evaluate remote disconnect signals across dialing, ringing, and connected
        const disconnectEval = evaluatePollDisconnect({
          currentState: callStateRef.current,
          hasPstnAnswered: hasPstnAnsweredRef.current,
          pstnConnected: pstnConnectedRef.current,
          roomEverExisted: roomEverExistedRef.current,
          status,
        });

        if (disconnectEval.shouldDisconnect) {
          if (disconnectEval.isPreAnswerFailure) {
            handleCallFailed(disconnectEval.message || 'Call failed: No answer');
          } else {
            handleRemoteDisconnect();
          }
          return;
        }

        // Ringing signal from gateway/carrier
        const sipStatus = String(status?.sip_status || '').toLowerCase().trim();
        if (sipStatus === 'ringing') {
          setCallState((st) => (st !== 'connected' && st !== 'completed' && st !== 'failed' ? 'ringing' : st));
        }

        // Confirmed active answer from gateway/carrier
        if (
          status?.pstn_connected ||
          ['active', 'connected', 'answered'].includes(sipStatus)
        ) {
          hasPstnAnsweredRef.current = true;
          setPstnConnected(true);
          setCallState((st) => (st !== 'connected' && st !== 'completed' && st !== 'failed' ? 'connected' : st));
        }
      } catch (err) {
        console.debug('Room status poll skipped:', err);
      }
    };

    pollIntervalRef.current = setInterval(poll, 2000);
    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [activeCall?.room, activeCall?.carrierStatus, callState, handleRemoteDisconnect, handleCallFailed]);

  // Initiate call workflow
  const startCall = useCallback(
    async ({ phoneNumber, leadId = null, contactName = null }) => {
      if (!phoneNumber || !String(phoneNumber).trim()) {
        setErrorMessage('Cannot call: Missing phone number.');
        return;
      }

      if (callState !== 'idle' && callState !== 'completed' && callState !== 'failed') {
        setErrorMessage('A call is already active. Please hang up before starting a new call.');
        return;
      }

      setErrorMessage(null);
      setCallDuration(0);
      setCallState('connecting');

      // Reset disconnect guards and lifecycle refs
      isDisconnectingRef.current = false;
      roomEverExistedRef.current = false;
      hasPstnAnsweredRef.current = false;
      activeSipParticipantIdRef.current = null;
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }

      // Set activeCall early so the panel shows lead name/number during connection
      const callRoom = `crm_room_${Math.random().toString(36).substring(2, 10)}`;
      setActiveCall({
        callId: null,
        room: callRoom,
        toNumber: phoneNumber,
        fromNumber: telephonyConfig?.from_number || '+918064264223',
        leadId: leadId,
        contactName: contactName || 'Contact',
        mode: 'HUMAN_ONLY',
        startedAt: new Date().toISOString(),
      });

      // 1. Microphone access check
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMicPermission('unsupported');
        setCallState('failed');
        setErrorMessage('Your browser does not support WebRTC microphone audio.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
        setMicPermission('granted');
      } catch (err) {
        setMicPermission('denied');
        setCallState('failed');
        setErrorMessage('Microphone access was denied. Please allow microphone permissions in your browser to speak with the customer.');
        return;
      }

      try {

        // Step 1: Obtain LiveKit token for this unique room
        let tokenInfo;
        try {
          const tokenRes = await mintTelephonyToken({
            room: callRoom,
            identity: `agent_${Math.random().toString(36).substring(2, 8)}`,
            name: contactName ? `Agent for ${contactName}` : 'CRM Salesperson',
          });
          tokenInfo = tokenRes?.data || tokenRes;
        } catch (tokenErr) {
          throw new Error(`Token generation failed: ${tokenErr.message}`);
        }
        const livekitUrl = tokenInfo?.url || tokenInfo?.server_url || 'wss://telephony-z5x8uya8.livekit.cloud';
        const livekitJwt = tokenInfo?.token;

        if (!livekitJwt) {
          throw new Error('Failed to obtain softphone credentials from telephony service');
        }

        // Step 2: Connect browser softphone to LiveKit room
        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
          audioCaptureDefaults: {
            autoGainControl: true,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
        livekitRoomRef.current = room;

        room.on(RoomEvent.Connected, () => {
          setLiveKitConnected(true);
        });

        // Outbound SIP participant joined room to begin dialing
        room.on(RoomEvent.ParticipantConnected, (participant) => {
          if (isPstnParticipant(participant)) {
            activeSipParticipantIdRef.current = participant.identity;
            const sipStatus = getParticipantSipStatus(participant);
            if (sipStatus === 'active') {
              hasPstnAnsweredRef.current = true;
              setPstnConnected(true);
              setCallState('connected');
            } else if (sipStatus === 'ringing') {
              setCallState((st) => (st !== 'connected' && st !== 'completed' && st !== 'failed' ? 'ringing' : st));
            }
            // Retain dialing state while outbound call is dialing
          }
        });

        // Listen for live SIP attribute updates (ringing, active, hangup)
        room.on(RoomEvent.ParticipantAttributesChanged, (changedAttributes, participant) => {
          if (isPstnParticipant(participant) || participant?.identity === activeSipParticipantIdRef.current) {
            const sipStatus = getParticipantSipStatus(participant, changedAttributes);
            if (sipStatus === 'active') {
              hasPstnAnsweredRef.current = true;
              setPstnConnected(true);
              setCallState('connected');
            } else if (sipStatus === 'ringing') {
              setCallState((st) => (st !== 'connected' && st !== 'completed' && st !== 'failed' ? 'ringing' : st));
            } else if (sipStatus === 'hangup' || sipStatus === 'busy' || sipStatus === 'rejected') {
              if (hasPstnAnsweredRef.current) {
                handleRemoteDisconnect();
              } else {
                handleCallFailed(`Call ended: ${sipStatus}`);
              }
            }
          }
        });

        // Track subscribed attaches audio element and preserves early media / ringback
        room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
          if (track.kind === Track.Kind.Audio) {
            // Prevent duplicate audio elements for the same track/participant to avoid audio doubling / echo
            const existingId = `remote-audio-${participant.identity}`;
            const existing = document.getElementById(existingId);
            if (existing) {
              existing.remove();
              remoteAudioElementsRef.current = remoteAudioElementsRef.current.filter((e) => e !== existing);
            }

            const el = track.attach();
            el.id = existingId;
            document.body.appendChild(el);
            remoteAudioElementsRef.current.push(el);

            // In an outbound PSTN call, early media (ringback tone) plays through attached audio,
            // but talking timer must NOT start until call is genuinely answered.
            const sipStatus = getParticipantSipStatus(participant);
            if (sipStatus === 'active') {
              hasPstnAnsweredRef.current = true;
              setPstnConnected(true);
              setCallState('connected');
            } else if (sipStatus === 'ringing') {
              setCallState((st) => (st !== 'connected' && st !== 'completed' && st !== 'failed' ? 'ringing' : st));
            }
          }
        });

        room.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
          track.detach().forEach((el) => {
            el.remove();
            remoteAudioElementsRef.current = remoteAudioElementsRef.current.filter((e) => e !== el);
          });

          // If remote PSTN audio track ended while call was active, recipient hung up
          if (
            track.kind === Track.Kind.Audio &&
            hasPstnAnsweredRef.current &&
            callStateRef.current === 'connected' &&
            (isPstnParticipant(participant) || participant?.identity === activeSipParticipantIdRef.current)
          ) {
            handleRemoteDisconnect();
          }
        });

        room.on(RoomEvent.ParticipantDisconnected, (participant) => {
          const remainingRemote = Array.from(room.remoteParticipants?.values() || []);
          const evalResult = evaluateWebRtcParticipantLeft({
            leavingParticipant: participant,
            remainingParticipants: remainingRemote,
            hasPstnAnswered: hasPstnAnsweredRef.current,
            pstnConnected: pstnConnectedRef.current,
            currentState: callStateRef.current,
          });

          if (evalResult.shouldDisconnect) {
            if (evalResult.isPreAnswerFailure) {
              handleCallFailed(evalResult.message || 'Call failed: No answer');
            } else {
              handleRemoteDisconnect();
            }
          }
        });

        room.on(RoomEvent.Disconnected, () => {
          setLiveKitConnected(false);
          if (hasPstnAnsweredRef.current) {
            handleRemoteDisconnect();
          } else {
            handleCallFailed('WebRTC softphone disconnected before answer.');
          }
        });

        try {
          await room.connect(livekitUrl, livekitJwt);
        } catch (connectErr) {
          throw new Error(`LiveKit WebRTC connection failed: ${connectErr.message}`);
        }

        // Step 3: Create and publish salesperson's local microphone audio track
        try {
          const localTrack = await createLocalAudioTrack({
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          });
          localAudioTrackRef.current = localTrack;
          await room.localParticipant.publishTrack(localTrack);
          setIsMicActive(true);
        } catch (micErr) {
          console.warn('Microphone audio track publishing warning:', micErr);
          setIsMicActive(false);
        }

        // Step 4: Initiate outbound PSTN call via backend into this established room
        setCallState('dialing');
        let callResult;
        try {
          const rawResult = await initiateOutboundCall({
            toNumber: phoneNumber,
            leadId,
            contactName,
            room: callRoom,
          });
          callResult = rawResult?.data || rawResult;
        } catch (callErr) {
          throw new Error(`PSTN call initiation failed: ${callErr.message}`);
        }

        if (!callResult || callResult.carrier_status === 'failed') {
          const failMsg = callResult?.message || callResult?.carrier_warning || 'Call failed on telephony carrier';
          throw new Error(failMsg);
        }

        const isSim = callResult.carrier_status === 'simulated';

        // Update activeCall with real backend data
        setActiveCall((prev) => ({
          ...prev,
          callId: callResult.call_id,
          callUuid: callResult.call_uuid,
          room: callResult.room || callRoom,
          toNumber: callResult.to_number || phoneNumber,
          fromNumber: callResult.from_number,
          leadId: callResult.lead_id || leadId,
          contactName: callResult.contact_name || contactName || prev?.contactName || 'Contact',
          mode: callResult.mode || 'HUMAN_ONLY',
          carrierStatus: callResult.carrier_status || 'dispatched_unverified',
          carrierWarning: callResult.carrier_warning || (isSim ? 'Telephony gateway is in simulation mode. No real phone call was placed.' : null),
          apiAccepted: callResult.api_accepted !== false,
        }));

        if (isSim) {
          // Stop dialing state; switch to simulated state
          setCallState('simulated');
        } else {
          // dispatched_unverified: continue dialing state until PSTN-connected detection confirms it
          setCallState('dialing');
        }
      } catch (err) {
        console.error('Call setup error:', err);
        cleanupResources();
        setCallState('failed');
        setErrorMessage(err.message || 'Call failed to connect. Please check network connection and try again.');
      }
    },
    [callState, cleanupResources, handleRemoteDisconnect, handleCallFailed]
  );

  // Toggle Mute
  const toggleMute = useCallback(() => {
    if (!localAudioTrackRef.current) return;
    if (isMuted) {
      localAudioTrackRef.current.unmute();
      setIsMuted(false);
    } else {
      localAudioTrackRef.current.mute();
      setIsMuted(true);
    }
  }, [isMuted]);

  // Send DTMF Digit with tone & state feedback
  const sendDTMF = useCallback(
    async (digit) => {
      // 1. Tangible Audio Feedback
      playDTMFSound(digit);

      // 2. Visual State Tracking
      setDtmfHistory((prev) => (prev + digit).slice(-16));

      // 3. Dispatch to Upstream WebRTC Backend
      if (!activeCall?.room) return;
      try {
        await apiSendDTMF({ room: activeCall.room, digit });
      } catch (err) {
        console.warn('DTMF send error:', err);
      }
    },
    [activeCall?.room]
  );

  const clearDTMFHistory = useCallback(() => {
    setDtmfHistory('');
  }, []);

  // Mid-Call Hold / Resume
  const toggleHold = useCallback(async () => {
    const current = activeCallRef.current;
    if (!current?.callId) return;
    const nextAction = isOnHold ? 'resume' : 'hold';
    try {
      await controlCall({ callId: current.callId, action: nextAction });
      setIsOnHold(!isOnHold);
    } catch (err) {
      console.warn('Hold toggle warning:', err);
      setIsOnHold(!isOnHold);
    }
  }, [isOnHold]);

  // Merge Outbound Call into Active Room Conference
  const mergeCall = useCallback(
    async ({ phoneNumber, contactName = null, leadId = null }) => {
      const current = activeCallRef.current;
      if (!current?.room) {
        throw new Error('No active call room to merge participant into');
      }
      const rawRes = await mergeCallApi({
        room: current.room,
        toNumber: phoneNumber,
        contactName,
        leadId,
      });
      const res = rawRes?.data || rawRes;
      setActiveCall((prev) => ({
        ...prev,
        mergedParticipants: [
          ...(prev?.mergedParticipants || []),
          {
            callId: res?.call_id,
            toNumber: res?.to_number || phoneNumber,
            contactName: contactName || 'Conference Member',
            startedAt: new Date().toISOString(),
          },
        ],
      }));
      return res;
    },
    []
  );

  const openDialer = useCallback((prefillNumber = '', prefillName = '', leadId = null) => {
    setDialerPrefill({
      phoneNumber: prefillNumber,
      contactName: prefillName,
      leadId,
    });
    setIsDialerOpen(true);
  }, []);

  const closeDialer = useCallback(() => {
    setIsDialerOpen(false);
  }, []);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const showToast = useCallback((msg) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  }, []);

  return (
    <CallContext.Provider
      value={{
        callState,
        activeCall,
        callDuration,
        isMuted,
        isMicActive,
        micPermission,
        liveKitConnected,
        pstnConnected,
        isDialerOpen,
        dialerPrefill,
        errorMessage,
        notification,
        dtmfHistory,
        isOnHold,
        startCall,
        endCall,
        dismissCall,
        toggleMute,
        toggleHold,
        sendDTMF,
        clearDTMFHistory,
        mergeCall,
        openDialer,
        closeDialer,
        clearError,
        showToast,
      }}
    >
      {children}
    </CallContext.Provider>
  );
}

export function useDialer() {
  const context = useContext(CallContext);
  if (!context) {
    throw new Error('useDialer must be used within a CallProvider');
  }
  return context;
}

