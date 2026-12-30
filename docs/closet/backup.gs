/* Copies the closet into your own Google Drive every night: every photo, plus two files that
   open without this app (clothes.csv, and closet.json with everything). Setup: BACKUP.md.
   It only ever adds photos, so a piece deleted in the app stays in the backup. */
const API = 'https://energetic-fly-308.convex.cloud';

function setup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'backup').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('backup').timeBased().everyDays(1).atHour(3).create();
  backup();
}

function backup() {
  const started = Date.now(), props = PropertiesService.getScriptProperties(), key = (props.getProperty('APP_KEY') || '').trim();
  if (!key) throw new Error('Add APP_KEY under Project Settings, Script Properties (see BACKUP.md).');
  const ask = path => {
    const r = JSON.parse(UrlFetchApp.fetch(API + '/api/query', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ path: 'closet:' + path, args: { appKey: key }, format: 'json' }) }).getContentText());
    if (r.status !== 'success') throw new Error('The closet refused: ' + (r.errorData || r.errorMessage));
    return r.value;
  };
  if (String(ask('rev')) === props.getProperty('DONE')) return; // nothing new since the last full backup
  const d = ask('load'), folder = child(DriveApp.getRootFolder(), 'Closet backup'), photos = child(folder, 'Photos');
  const have = {};
  for (const files = photos.getFiles(); files.hasNext();) have[files.next().getName()] = true;

  let left = 0;
  const jobs = [];
  d.items.forEach(i => { jobs.push([i.photoUrl, i.photo, 'photo', i.name]); if (i.cutUrl) jobs.push([i.cutUrl, i.cut, 'cutout', i.name]); if (i.aiCutUrl) jobs.push([i.aiCutUrl, i.aiCut, 'ai photo', i.name]); });
  d.inspo.forEach(i => { if (i.photoUrl) jobs.push([i.photoUrl, i.photo, 'inspiration', i.title || 'Look']); });
  jobs.forEach(([url, id, kind]) => {
    const name = kind + ' ' + id;
    if (!url || have[name]) return;
    if (Date.now() - started > 4.5 * 60000) { left++; return; } // Google stops scripts at 6 minutes; the next run carries on
    photos.createFile(UrlFetchApp.fetch(url).getBlob().setName(name));
  });

  const worn = {};
  d.wears.forEach(w => w.items.forEach(i => { worn[i] = (worn[i] || 0) + 1; }));
  const cell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const rows = [['Name', 'Type', 'Colors', 'Pattern', 'Fabric', 'Cut', 'Brand', 'Condition', 'Notes', 'Times worn', 'Retired', 'Photo']]
    .concat(d.items.map(i => [i.name, i.category, i.colors.join(', '), i.pattern, i.fabric, i.fit, i.brand, i.condition, i.notes, worn[i.id] || 0, i.retired ? 'Yes' : '', 'photo ' + i.photo]));
  put(folder, 'clothes.csv', rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv');
  const json = JSON.stringify(d, null, 2);
  put(folder, 'closet.json', json, 'application/json');
  put(folder, 'closet ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM') + '.json', json, 'application/json'); // one kept per month
  if (left) props.deleteProperty('DONE'); else props.setProperty('DONE', String(d.rev));
  console.log(left ? left + ' photos to go. They will be copied on the next run.' : 'Backed up ' + d.items.length + ' pieces.');
}

function child(parent, name) { const f = parent.getFoldersByName(name); return f.hasNext() ? f.next() : parent.createFolder(name); }
function put(folder, name, text, type) { const f = folder.getFilesByName(name); if (f.hasNext()) f.next().setContent(text); else folder.createFile(name, text, type); }
