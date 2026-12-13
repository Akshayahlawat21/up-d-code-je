import { gatewayFetch } from './api';

function unwrap(res, fallback = 'Dakini Agent request failed') {
  if (!res) throw new Error(fallback);
  if (res.success === false) throw new Error(res.error?.message || res.message || fallback);
  if (res.data?.data !== undefined) return res.data.data;
  if (res.data !== undefined) return res.data;
  return res;
}

export async function listDakiniAgents() {
  return unwrap(await gatewayFetch('/dakini-calling/agents', { method: 'GET' }), 'Could not load Dakini agents');
}
export async function createDakiniAgent(payload) {
  return unwrap(await gatewayFetch('/dakini-calling/agents', { method: 'POST', body: JSON.stringify(payload) }), 'Could not create Dakini agent');
}
export async function updateDakiniAgent(id, payload) {
  return unwrap(await gatewayFetch(`/dakini-calling/agents/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }), 'Could not update Dakini agent');
}
export async function deactivateDakiniAgent(id) {
  return unwrap(await gatewayFetch(`/dakini-calling/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Could not deactivate Dakini agent');
}
export async function rotateDakiniAgentCallback(id) {
  return unwrap(await gatewayFetch(`/dakini-calling/agents/${encodeURIComponent(id)}/rotate-callback`, { method: 'POST' }), 'Could not rotate callback URL');
}
