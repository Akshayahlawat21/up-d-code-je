import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://tepcflnkudcvhxoellma.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_XFi52nnHatueVmKQEXYUgA_SdC8tPEW';

let supabase = null;

if (supabaseUrl && supabaseAnonKey) {
  try {
    supabase = createClient(supabaseUrl, supabaseAnonKey, {
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  } catch (e) {
    console.warn('[Supabase Realtime] Init error:', e);
  }
}

// Browser BroadcastChannel for instant (0ms) zero-egress sync across tabs/profiles on the same device
let localBroadcast = null;
try {
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel !== 'undefined') {
    localBroadcast = new BroadcastChannel('dakini_realtime_sync');
  }
} catch (e) {
  console.warn('[Local Sync] BroadcastChannel not supported:', e);
}

// Active channel reference for singleton management
let activeChannel = null;
let reconnectTimer = null;

/**
 * Broadcasts an event to other users/tabs in the same organization.
 * Dispatches via both Supabase Realtime Broadcast (multi-PC) and local BroadcastChannel (same-PC).
 */
export function broadcastTenantChange(tenantId, eventType, entityType, data) {
  if (!tenantId) return;

  const message = {
    tenantId,
    eventType,
    entityType,
    data,
    timestamp: Date.now(),
  };

  // 1. Local cross-tab broadcast (0ms latency, zero egress)
  if (localBroadcast) {
    try {
      localBroadcast.postMessage(message);
    } catch (e) {
      console.warn('[Local Sync] postMessage error:', e);
    }
  }

  // 2. Multi-device Supabase Realtime broadcast (sub-50ms latency)
  if (activeChannel) {
    try {
      activeChannel.send({
        type: 'broadcast',
        event: 'tenant_mutation',
        payload: message,
      });
    } catch (e) {
      console.warn('[Supabase Broadcast] Send error:', e);
    }
  }
}

/**
 * Dispatches a broadcast payload to the matching entity handler.
 * Passes `old` on DELETE so context handlers that inspect `oldRow` work uniformly.
 */
function dispatchBroadcastEvent(msg, tenantId, handlers) {
  if (!msg || String(msg.tenantId).toLowerCase() !== String(tenantId).toLowerCase()) return;

  const isDelete = msg.eventType === 'DELETE';
  const eventPayload = {
    eventType: msg.eventType,
    new: isDelete ? null : msg.data,
    old: isDelete ? msg.data : null,
    isBroadcast: true,
  };

  if (msg.entityType === 'refresh' && handlers.onRefresh) {
    handlers.onRefresh(eventPayload);
    return;
  }

  const handlerMap = {
    deal: handlers.onDealChange,
    lead: handlers.onLeadChange,
    account: handlers.onAccountChange,
    contact: handlers.onContactChange,
    task: handlers.onTaskChange,
    campaign: handlers.onCampaignChange,
    call_analysis: handlers.onCallAnalysisChange,
    email: handlers.onEmailChange,
    ai_agent: handlers.onAgentChange,
  };

  const handler = handlerMap[msg.entityType];
  if (handler) {
    handler(eventPayload);
  }
}

/**
 * Subscribes to real-time Broadcast signals for a specific tenant.
 * Uses dual-layer sync: local BroadcastChannel (0ms same-browser) and
 * Supabase Realtime Broadcast (multi-device, zero anon DB table access).
 */
export function subscribeToTenantChanges({
  tenantId,
  onLeadChange,
  onDealChange,
  onTaskChange,
  onAccountChange,
  onContactChange,
  onCampaignChange,
  onCallAnalysisChange,
  onEmailChange,
  onAgentChange,
  onRefresh,
}) {
  if (!supabase || !tenantId) return () => {};

  // Clean up any pending reconnect timer
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  // Clean up existing channel if active
  if (activeChannel) {
    try {
      supabase.removeChannel(activeChannel);
    } catch (_) {}
    activeChannel = null;
  }

  const handlers = {
    onLeadChange,
    onDealChange,
    onTaskChange,
    onAccountChange,
    onContactChange,
    onCampaignChange,
    onCallAnalysisChange,
    onEmailChange,
    onAgentChange,
    onRefresh,
  };

  let isDisposed = false;
  const channelName = `tenant_${tenantId}`;
  console.log(`%c[Supabase Realtime] 🔌 Initializing Broadcast channel ${channelName}...`, 'color: #3b82f6; font-weight: bold;');

  const channel = supabase.channel(channelName);
  activeChannel = channel;

  // Listen to local BroadcastChannel messages
  const handleLocalMessage = (event) => {
    if (isDisposed) return;
    const msg = event?.data;
    if (!msg || String(msg.tenantId).toLowerCase() !== String(tenantId).toLowerCase()) return;
    console.log(`%c[Local Sync] ⚡ Received ${msg.entityType} ${msg.eventType}:`, 'color: #8b5cf6; font-weight: bold;', msg.data);
    dispatchBroadcastEvent(msg, tenantId, handlers);
  };

  if (localBroadcast) {
    localBroadcast.addEventListener('message', handleLocalMessage);
  }

  // Listen to Supabase Realtime multi-client broadcast messages
  channel.on('broadcast', { event: 'tenant_mutation' }, ({ payload }) => {
    if (isDisposed) return;
    if (!payload || String(payload.tenantId).toLowerCase() !== String(tenantId).toLowerCase()) return;
    console.log(`%c[Supabase Broadcast] ⚡ Multi-User ${payload.entityType} ${payload.eventType}:`, 'color: #ec4899; font-weight: bold;', payload.data);
    dispatchBroadcastEvent(payload, tenantId, handlers);
  });

  channel
    .subscribe((status, err) => {
      if (isDisposed) return;
      console.log(`[Supabase Realtime] Channel status for tenant ${tenantId}: ${status}`, err || '');
      if (status === 'SUBSCRIBED') {
        console.log(`%c[Supabase Realtime] ⚡ Broadcast WebSocket CONNECTED for tenant ${tenantId}`, 'color: #10b981; font-weight: bold; font-size: 13px;');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        console.warn(`[Supabase Realtime] Connection dropped (${status}). Retrying in 2.5s...`, err);
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          if (isDisposed) return;
          console.log(`[Supabase Realtime] 🔄 Attempting reconnect for tenant ${tenantId}...`);
          subscribeToTenantChanges({
            tenantId,
            ...handlers,
          });
        }, 2500);
      }
    });

  return () => {
    isDisposed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (localBroadcast) {
      localBroadcast.removeEventListener('message', handleLocalMessage);
    }
    try {
      if (activeChannel === channel) {
        activeChannel = null;
      }
      supabase.removeChannel(channel);
    } catch (err) {
      console.warn('[Supabase Realtime] Teardown warning:', err);
    }
  };
}

export { supabase };
