import directory from './districtDirectory.json';

export const pmfby = {
  id: 'pmfby-2018',
  title: 'PMFBY crop calendar (2018)',
  format: 'PDF',
  language: 'English',
  access: 'public HTTPS',
  cadence: 'weekly',
  kind: 'historical',
  url: 'https://www.pmfby.gov.in/pdf/New_Crop_Calendar_20.09.18.pdf',
} as const;

function bulletin(
  state: 'Bihar' | 'West Bengal',
  district: string,
  queryName = district,
  documentName = district,
) {
  const area = directory[state];
  const code = (area.districts as Record<string, number>)[district];
  if (!code) throw new Error('Unknown calendar source district');
  const query = new URLSearchParams({ district: queryName, language: 'English', state });
  return {
    id: 'imd-' + area.code + '-' + code,
    title: 'IMD district agromet bulletin',
    state,
    district,
    documentName,
    stateCode: area.code,
    districtCode: code,
    format: 'PDF',
    language: 'English',
    access: 'public HTTPS',
    cadence: 'daily',
    kind: 'bulletin' as const,
    url: 'https://imdagrimet.gov.in/Services/DistrictBulletin.php?' + query,
  };
}

export const bulletins = [
  bulletin('Bihar', 'Muzaffarpur', 'Muzzaffarpur'),
  bulletin('West Bengal', 'North 24 Parganas', 'North 24 Parganas', '24-PARAGANAS-NORTH'),
  bulletin('West Bengal', 'Jalpaiguri'),
];
