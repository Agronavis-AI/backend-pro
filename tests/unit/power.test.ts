import { powerDays, powerEvidence, powerRange } from '../../src/modules/weather/power';

describe('NASA POWER daily parsing', () => {
  it('keeps the requested window behind the documented data latency', () => {
    const now = Date.UTC(2026, 11, 13);
    expect(powerRange(3, now)).toEqual({ start: '2026-12-09', end: '2026-12-11' });
  });

  it('rejects POWER missing sentinels and retains modelled wetness as null when unavailable', () => {
    const result = powerDays({
      parameters: { ALLSKY_SFC_SW_DWN: { units: 'kW-hr/m^2/day' } },
      properties: { parameter: {
        ALLSKY_SFC_SW_DWN: { '20261210': 5 }, T2M_MAX: { '20261210': 30 },
        T2M_MIN: { '20261210': 20 }, RH2M: { '20261210': -999 },
        WS2M: { '20261210': 2 }, PRECTOTCORR: { '20261210': -999 },
        GWETTOP: { '20261210': -999 }, GWETROOT: { '20261210': -999 },
      } },
    }, 25);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ date: '2026-12-10', solarRadiation: 18, humidity: 60,
      precipitation: 0, soilWetnessSurface: null, soilWetnessRoot: null,
      substituted: ['humidity', 'precipitation'] });
    expect(powerDays({ parameters: { ALLSKY_SFC_SW_DWN: { units: 'MJ/m^2/day' } },
      properties: { parameter: { ALLSKY_SFC_SW_DWN: { '20261210': -999 }, T2M_MAX: { '20261210': 30 }, T2M_MIN: { '20261210': 20 } } } }, 25)).toEqual([]);
  });

  it('preserves native source geometry and parameter metadata for audit evidence', () => {
    const data = { geometry: { type: 'Point', coordinates: [80, 20] }, header: { sources: ['POWER'], time_standard: 'LST' },
      parameters: { T2M_MAX: { units: 'C' } }, properties: { parameter: { T2M_MAX: { '20261210': 30 } } } };
    expect(powerEvidence(data, '2026-12-10')).toMatchObject({
      metadata: { geometry: { coordinates: [80, 20] }, sources: ['POWER'], timeStandard: 'LST', parameters: { T2M_MAX: { units: 'C' } } },
      raw: { T2M_MAX: 30 },
    });
  });
});
