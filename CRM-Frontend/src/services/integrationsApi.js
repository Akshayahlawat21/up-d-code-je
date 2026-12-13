import { gatewayFetch } from './api';

function unwrap(res, fallback = 'Integration request failed') {
  if (!res) throw new Error(fallback);
  if (res.success === false) throw new Error(res.error?.message || res.message || fallback);
  if (res.data?.data !== undefined) return res.data.data;
  if (res.data !== undefined) return res.data;
  return res;
}

export async function listSimCallerIntegrations() {
  return unwrap(
    await gatewayFetch('/integrations/sim-caller', { method: 'GET' }),
    'Could not load SIM Caller integrations'
  );
}

export async function createSimCallerIntegration(payload) {
  return unwrap(
    await gatewayFetch('/integrations/sim-caller', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
    'Could not map SIM Caller organisation'
  );
}

export async function updateSimCallerIntegration(id, payload) {
  return unwrap(
    await gatewayFetch(`/integrations/sim-caller/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
    'Could not update SIM Caller integration'
  );
}

export async function deleteSimCallerIntegration(id) {
  return unwrap(
    await gatewayFetch(`/integrations/sim-caller/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
    'Could not remove SIM Caller integration'
  );
}
