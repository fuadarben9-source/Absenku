/**
 * AbsenKu → Google Sheets
 * -----------------------
 * Webhook untuk menerima rekap absensi dari aplikasi AbsenKu lalu menulisnya
 * ke spreadsheet ini. Baris dengan Tanggal + NIP yang sama akan diperbarui,
 * bukan diduplikasi.
 *
 * Cara pasang (ringkas — detail di README):
 * 1. Buka spreadsheet → Ekstensi → Apps Script.
 * 2. Ganti isi Code.gs dengan file ini, lalu Simpan.
 * 3. (WAJIB) Project Settings → Script Properties → tambah TOKEN
 *    dengan nilai acak (mis. hasil `openssl rand -hex 24`).
 * 4. Deploy → New deployment → Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 *    - Copy URL yang berakhiran /exec
 * 5. Di server AbsenKu:
 *      npx wrangler secret put SHEETS_WEBHOOK_URL   (tempel URL /exec)
 *      npx wrangler secret put SHEETS_WEBHOOK_TOKEN (nilai TOKEN tadi)
 *
 * Script ini bisa dipakai sebagai script terikat (Extensions → Apps Script
 * dari spreadsheet) atau standalone (isi Script Property SPREADSHEET_ID).
 */

var SHEET_NAME = 'Absensi';
var HEADERS = [
  'Tanggal',
  'Hari',
  'NIP',
  'Nama',
  'Masuk',
  'Keluar',
  'Jarak masuk (m)',
  'Jarak keluar (m)',
  'Akurasi masuk (m)',
  'Akurasi keluar (m)',
  'Latitude masuk',
  'Longitude masuk',
  'Latitude keluar',
  'Longitude keluar',
  'Foto masuk',
  'Foto keluar',
  'Diperbarui',
];

function doGet() {
  return json_({ ok: true, service: 'AbsenKu Sheets Sync' });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json_({ ok: false, error: 'Body permintaan kosong.' });
    }

    var payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (err) {
      return json_({ ok: false, error: 'Body bukan JSON yang valid.' });
    }

    var expectedToken = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!expectedToken || String(payload.token || '') !== expectedToken) {
      return json_({ ok: false, error: 'Token webhook wajib diisi dan harus valid.' });
    }

    if (!payload.rows || !payload.rows.length) {
      return json_({ ok: true, inserted: 0, updated: 0, message: 'Tidak ada baris.' });
    }

    var ss = getSpreadsheet_();
    var tz = ss.getSpreadsheetTimeZone();
    var sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
    ensureHeader_(sheet);

    var lastRow = sheet.getLastRow();
    var existing = lastRow > 1
      ? sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues()
      : [];

    // Peta "YYYY-MM-DD#NIP" → nomor baris (1-based).
    var rowIndex = {};
    for (var i = 0; i < existing.length; i += 1) {
      var key = keyFor_(existing[i][0], existing[i][2], tz);
      if (key) rowIndex[key] = i + 2;
    }

    var stamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');
    var updated = 0;
    var appended = [];
    var appendedIndex = {};

    payload.rows.forEach(function (row) {
      var values = row.slice(0, HEADERS.length - 1).concat([stamp]).map(safeValue_);
      var key = keyFor_(values[0], values[2], tz);
      if (key && rowIndex[key]) {
        sheet.getRange(rowIndex[key], 1, 1, HEADERS.length).setValues([values]);
        updated += 1;
      } else if (key && appendedIndex[key] !== undefined) {
        appended[appendedIndex[key]] = values; // duplikat dalam satu payload: yang terakhir menang
      } else {
        if (key) appendedIndex[key] = appended.length;
        appended.push(values);
      }
    });

    if (appended.length) {
      var startRow = Math.max(sheet.getLastRow(), 1) + 1;
      sheet.getRange(startRow, 1, appended.length, HEADERS.length).setValues(appended);
    }

    return json_({ ok: true, inserted: appended.length, updated: updated });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function getSpreadsheet_() {
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) {
    throw new Error(
      'Script standalone: isi Script Property SPREADSHEET_ID, atau buat script dari spreadsheet (Ekstensi → Apps Script).'
    );
  }
  return SpreadsheetApp.openById(id);
}

function ensureHeader_(sheet) {
  sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  var headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
  headerRange.setFontWeight('bold');
  headerRange.setBackground('#4338ca');
  headerRange.setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, HEADERS.length);
}

/** Cegah nilai yang diawali rumus dieksekusi sebagai formula di spreadsheet. */
function safeValue_(value) {
  if (typeof value !== 'string') return value;
  if (/^[=+@\t\r]/.test(value) || /^-\s*[^\d.]/.test(value)) return "'" + value;
  return value;
}

/** Kunci baris: tanggal + NIP, dengan tanggal dinormalkan menjadi YYYY-MM-DD. */
function keyFor_(dayValue, nip, tz) {
  if (!dayValue || !nip) return '';
  var day;
  if (Object.prototype.toString.call(dayValue) === '[object Date]') {
    day = Utilities.formatDate(dayValue, tz, 'yyyy-MM-dd');
  } else {
    day = String(dayValue).slice(0, 10);
  }
  return day + '#' + String(nip).trim();
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON
  );
}
