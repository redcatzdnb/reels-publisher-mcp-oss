function config_(name) {
  return PropertiesService.getScriptProperties().getProperty(name) || '';
}
function store_() { return props_(); }
function withLock_(action) { return locked_(action); }
function activeAuth_() { return auth_(); }
function graphVersion_() {
  const version = config_('GRAPH_VERSION') || 'v27.0';
  if (!/^v\d+\.0$/.test(version)) throw Error('Invalid Graph version');
  return version;
}
function graph_(token, path, fields) {
  if (!/^\d+(?:\/[a-z_]+)?$/.test(path)) throw Error('Invalid Graph path');
  return api_(token, path, fields);
}
function graphWrite_(token, edge, body) {
  if (config_('PUBLISH_ENABLED') !== 'true' || !['media','media_publish'].includes(edge)) throw Error('Write disabled');
  const result = api_(token, auth_().accountId + '/' + edge, body, true);
  return bridgeId_(result.id);
}
function writeTool_(name) {
  return /^instagram_(schedule|reschedule|cancel|reply|prepare)/.test(name);
}
function initializeRegistry() {
  const tab = SpreadsheetApp.openById(SHEET_ID).getSheets().find(sheet => sheet.getSheetId() === TAB_ID);
  if (!tab || tab.getLastRow()) throw Error('Registry must be an empty tab');
  tab.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
}
