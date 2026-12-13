import { describe, expect, it } from 'vitest';
import { applyDeviceAction, parseSceneActions } from '../src/utils/homeScenes';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('Home scene actions', () => {
  it('accepts a mixed action list and preserves set values', () => {
    const parsed = parseSceneActions([
      { deviceId: A, action: 'on' },
      { deviceId: B, action: 'set', value: 40 },
    ]);
    expect(parsed.error).toBeUndefined();
    expect(parsed.actions).toEqual([
      { deviceId: A, action: 'on' },
      { deviceId: B, action: 'set', value: 40 },
    ]);
  });

  it('rejects empty, oversized and duplicate-device lists', () => {
    expect(parseSceneActions([]).error).toMatch(/non-empty/);
    expect(parseSceneActions(Array.from({ length: 21 }, () => ({ deviceId: A, action: 'on' }))).error).toMatch(
      /at most 20/
    );
    expect(
      parseSceneActions([
        { deviceId: A, action: 'on' },
        { deviceId: A, action: 'off' },
      ]).error
    ).toMatch(/once per scene/);
  });

  it('rejects unknown actions, non-uuid ids and out-of-range levels', () => {
    expect(parseSceneActions([{ deviceId: A, action: 'explode' }]).error).toMatch(/action must be/);
    expect(parseSceneActions([{ deviceId: 'not-a-uuid', action: 'on' }]).error).toMatch(/UUID/);
    expect(parseSceneActions([{ deviceId: A, action: 'set', value: 101 }]).error).toMatch(/0 and 100/);
  });

  it('applies device commands without mutating the input state', () => {
    const device = { state: { on: false, level: 0 } };
    const on = applyDeviceAction(device, 'on', undefined);
    expect(on.state).toEqual({ on: true, level: 0 });
    expect(device.state.on).toBe(false);

    expect(applyDeviceAction(device, 'toggle', undefined).state).toEqual({ on: true, level: 0 });
    expect(applyDeviceAction(device, 'set', 55).state).toEqual({ on: true, level: 55 });
    expect(applyDeviceAction(device, 'lock', undefined).state).toMatchObject({ locked: true });
    expect(applyDeviceAction({ state: { locked: true } }, 'unlock', undefined).state).toMatchObject({
      locked: false,
    });
    expect(applyDeviceAction(device, 'set', undefined).error).toMatch(/value is required/);
    expect(applyDeviceAction(device, 'nope', undefined).error).toMatch(/on\|off/);
  });
});
