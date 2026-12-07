const dependencies: Record<string, readonly string[]> = {
  passenger_board_inventory: ['/api/dis/passenger-boards'],
  passenger_board_controls: ['/api/dis/passenger-boards'],
  passenger_board_overrides: ['/api/dis/passenger-boards'],
  passenger_board_revisions: ['/api/dis/passenger-boards'],
  passenger_board_catalogue_changes: ['/api/dis/passenger-boards'],
  timetables_gvd: [
    '/api/dis/passenger-boards',
    '/api/dis/timetables',
    '/api/dis/session-timetables',
    '/api/dis/station-catalogue',
    '/api/dis/traffic',
    '/api/dis/edd',
    '/api/dis/driver-train',
    '/api/dis/radio',
  ],
  session_timetables: [
    '/api/dis/passenger-boards',
    '/api/dis/session-timetables',
    '/api/dis/station-catalogue',
    '/api/dis/traffic',
    '/api/dis/edd',
    '/api/dis/driver-train',
    '/api/dis/radio',
  ],
  profiles: ['/api/dis/staff', '/api/dis/profile', '/api/dis/shifts'],
  shifts: ['/api/dis/shifts'],
  shift_bookings: ['/api/dis/shifts'],
  documents: ['/api/dis/documents'],
  edd_records: ['/api/dis/edd', '/api/dis/traffic'],
  edd_diary_entries: ['/api/dis/edd', '/api/dis/traffic', '/api/dis/passenger-boards'],
  radio_messages: ['/api/dis/radio'],
  railway_lines: ['/api/dis/lines', '/api/dis/timetables', '/api/dis/session-timetables'],
  railway_networks: ['/api/dis/railway-network', '/api/dis/edd'],
  gvd_stock_profiles: ['/api/dis/gvd-profiles'],
  roblox_place_templates: ['/api/dis/places', '/api/dis/jop-data', '/api/roblox/place-templates'],
  stations: ['/api/dis/jop-data', '/api/sessions/live', '/api/dis/driver-train'],
  sessions: ['/api/dis/jop-data', '/api/sessions/live'],
  station_reminders: ['/api/dis/station-reminders'],
  session_station_claims: ['/api/dis/station-claims', '/api/dis/edd'],
  session_driver_trains: ['/api/dis/driver-train', '/api/dis/traffic'],
  session_clocks: ['/api/dis/session-clock', '/api/dis/traffic', '/api/dis/passenger-boards'],
};
export const appwriteReadCollections = [
  'profiles',
  'shifts',
  'shift_bookings',
  'documents',
  'timetables_gvd',
  'edd_records',
  'radio_messages',
];
export const mongoReadCollections = Object.keys(dependencies).filter(
  (name) => !appwriteReadCollections.includes(name),
);
export function pathsForCollection(collection: string) {
  return dependencies[collection] ?? [];
}
export function pathsForWrite(path: string) {
  const collection: Record<string, string> = {
    timetables: 'timetables_gvd',
    'session-timetables': 'session_timetables',
    staff: 'profiles',
    profile: 'profiles',
    shifts: 'shifts',
    documents: 'documents',
    edd: 'edd_records',
    'train-cancellation': 'edd_diary_entries',
    radio: 'radio_messages',
    lines: 'railway_lines',
    'railway-network': 'railway_networks',
    'gvd-profiles': 'gvd_stock_profiles',
    'station-reminders': 'station_reminders',
    'passenger-boards': 'passenger_board_controls',
    fields: 'passenger_board_overrides',
    'station-claims': 'session_station_claims',
    'driver-train': 'session_driver_trains',
    'session-clock': 'session_clocks',
  };
  return pathsForCollection(collection[path.split('?')[0].split('/').at(-1) || ''] || '');
}
