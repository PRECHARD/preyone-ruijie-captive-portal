import { describe, it, expect } from 'vitest';
import { parseRuijieDeviceRows } from '../src/services/ruijieService';

/**
 * Regression pin for the Ruijie hardware inventory.
 *
 * Live response from `/service/api/maint/devices` (verified 2026-12-11):
 *   { code: 0, msg: "OK.", totalCount: 2, deviceList: [ ... ] }
 * The list is at the TOP level, and `onlineStatus` is the short "ON"/"OFF"
 * vocabulary. Missing either detail made the dashboard paint every healthy AP
 * as offline and cache an empty inventory for 10 minutes.
 */
describe('parseRuijieDeviceRows', () => {
  it('reads the top-level deviceList envelope and keeps onlineStatus "ON"', () => {
    const rows = parseRuijieDeviceRows({
      code: 0,
      msg: 'OK.',
      totalCount: 2,
      deviceList: [
        {
          serialNumber: 'G1VQ7C8019773',
          name: 'Preyone-Ruijie-OD-Velvet',
          aliasName: 'Preyone-Ruijie-OD-Velvet',
          commonType: 'AP',
          productClass: 'RAP62-OD',
          softwareVersion: 'ReyeeOS 2.420.0.2006',
          onlineStatus: 'ON',
          localIp: '192.168.110.56',
        },
        {
          serialNumber: 'G1UA28U00964C',
          name: 'Preyone-Ruijie-RAP-Main',
          commonType: 'AP',
          onlineStatus: 'OFF',
          localIp: '192.168.110.3',
        },
      ],
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      sn: 'G1VQ7C8019773',
      name: 'Preyone-Ruijie-OD-Velvet',
      alias: 'Preyone-Ruijie-OD-Velvet',
      commonType: 'AP',
      productClass: 'RAP62-OD',
      softwareVersion: 'ReyeeOS 2.420.0.2006',
      onlineStatus: 'ON',
      ip: '192.168.110.56',
    });
    expect(rows[1].onlineStatus).toBe('OFF');
  });

  it('also accepts a nested data.deviceList payload', () => {
    const rows = parseRuijieDeviceRows({
      code: 0,
      data: { deviceList: [{ sn: 'SN-1', onlineStatus: 'online' }] },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].sn).toBe('SN-1');
    expect(rows[0].onlineStatus).toBe('online');
  });

  it('drops entries without a serial number', () => {
    const rows = parseRuijieDeviceRows({
      code: 0,
      deviceList: [{ name: 'no serial' }, { serialNumber: 'SN-2' }],
    });
    expect(rows.map((d) => d.sn)).toEqual(['SN-2']);
  });

  it('throws on a non-zero Ruijie envelope so the cache keeps the last good inventory', () => {
    expect(() =>
      parseRuijieDeviceRows({ code: 3, msg: 'Login timeout' }, 'maint/devices/AP')
    ).toThrow(/maint\/devices\/AP: Login timeout/);
  });
});
