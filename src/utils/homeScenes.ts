/**
 * Pure scene logic for Preyone Home.
 *
 * Kept out of the route file so the validation and device-state rules can be
 * unit-tested without a database, Express request or auth middleware.
 */

export const SCENE_ACTIONS = ['on', 'off', 'toggle', 'set', 'lock', 'unlock'] as const;

export type SceneActionName = (typeof SCENE_ACTIONS)[number];

export interface SceneAction {
  deviceId: string;
  action: SceneActionName;
  value?: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Validate a scene action list. `deviceId` is an action, not a device kind, so
 * the route's ownership check still has to confirm every id belongs to the
 * caller's company.
 */
export function parseSceneActions(input: unknown): { actions: SceneAction[]; error?: string } {
  if (!Array.isArray(input) || input.length === 0) {
    return { actions: [], error: 'actions must be a non-empty array' };
  }
  if (input.length > 20) {
    return { actions: [], error: 'a scene may contain at most 20 actions' };
  }
  const seen = new Set<string>();
  const actions: SceneAction[] = [];
  for (const raw of input) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const deviceId = str(item.deviceId);
    const action = str(item.action);
    if (!deviceId) return { actions: [], error: 'each action needs a deviceId' };
    if (!UUID_RE.test(deviceId)) return { actions: [], error: 'deviceId must be a device UUID' };
    if (seen.has(deviceId)) return { actions: [], error: 'a device can only appear once per scene' };
    seen.add(deviceId);
    if (!(SCENE_ACTIONS as readonly string[]).includes(action)) {
      return { actions: [], error: `action must be one of ${SCENE_ACTIONS.join(', ')}` };
    }
    if (action === 'set') {
      const value = Number(item.value);
      if (!Number.isFinite(value) || value < 0 || value > 100) {
        return { actions: [], error: 'set requires a value between 0 and 100' };
      }
      actions.push({ deviceId, action: 'set', value });
      continue;
    }
    actions.push({ deviceId, action: action as SceneActionName });
  }
  return { actions };
}

/** Apply a command to a device's state without touching the database. */
export function applyDeviceAction(
  device: { state: Record<string, unknown> | null },
  action: string,
  value: unknown
): { state?: Record<string, unknown>; error?: string } {
  const state: Record<string, unknown> = { ...(device.state || {}) };
  switch (action) {
    case 'on':
      state.on = true;
      break;
    case 'off':
      state.on = false;
      break;
    case 'toggle':
      state.on = !state.on;
      break;
    case 'set': {
      if (value === undefined) return { error: 'value is required for action=set' };
      const level = Number(value);
      if (!Number.isFinite(level)) return { error: 'value must be a number for action=set' };
      state.level = level;
      state.on = level > 0;
      break;
    }
    case 'lock':
      state.locked = true;
      break;
    case 'unlock':
      state.locked = false;
      break;
    default:
      return { error: 'action must be on|off|toggle|set|lock|unlock' };
  }
  return { state };
}
