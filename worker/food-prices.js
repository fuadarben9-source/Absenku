'use strict';

/**
 * Harga bahan pokok dari PIHPS Bank Indonesia (Panel Harga Pangan).
 * Dipakai oleh worker/index.js (Cloudflare Workers).
 * Salinan logika dari src/food-prices.js agar kedua backend konsisten.
 *
 * Data yang diambil adalah harga eceran pasar tradisional tingkat
 * kota/kabupaten (fallback ke rata-rata provinsi lalu nasional).
 */

const PIHPS_BASE = 'https://www.bi.go.id/hargapangan';
const HTTP_TIMEOUT_MS = 9000;
const USER_AGENT = 'AbsenKu/1.0 (aplikasi absensi internal)';
const SOURCE_LABEL = 'PIHPS Bank Indonesia (Panel Harga)';

const TTL = {
  geocode: 24 * 60 * 60 * 1000,
  region: 24 * 60 * 60 * 1000,
  price: 30 * 60 * 1000,
};

const FOOD_ITEMS = [
  { cat: 'cat_1', label: 'Beras', unit: 'kg' },
  { cat: 'cat_8', label: 'Cabai Rawit', unit: 'kg' },
  { cat: 'cat_7', label: 'Cabai Merah', unit: 'kg' },
  { cat: 'cat_5', label: 'Bawang Merah', unit: 'kg' },
  { cat: 'cat_6', label: 'Bawang Putih', unit: 'kg' },
  { cat: 'cat_4', label: 'Telur Ayam', unit: 'kg' },
  { cat: 'cat_2', label: 'Daging Ayam', unit: 'kg' },
  { cat: 'cat_3', label: 'Daging Sapi', unit: 'kg' },
  { cat: 'cat_9', label: 'Minyak Goreng', unit: 'kg' },
  { cat: 'cat_10', label: 'Gula Pasir', unit: 'kg' },
];

const CATEGORY_LABEL = {
  cat_1: 'Beras',
  cat_2: 'Daging Ayam',
  cat_3: 'Daging Sapi',
  cat_4: 'Telur Ayam',
  cat_5: 'Bawang Merah',
  cat_6: 'Bawang Putih',
  cat_7: 'Cabai Merah',
  cat_8: 'Cabai Rawit',
  cat_9: 'Minyak Goreng',
  cat_10: 'Gula Pasir',
};

const ISO_PROVINCE = {
  'id-ac': 'Aceh',
  'id-ba': 'Bali',
  'id-bb': 'Kepulauan Bangka Belitung',
  'id-be': 'Bengkulu',
  'id-bt': 'Banten',
  'id-go': 'Gorontalo',
  'id-ja': 'Jambi',
  'id-jb': 'Jawa Barat',
  'id-ji': 'Jawa Timur',
  'id-jk': 'DKI Jakarta',
  'id-jt': 'Jawa Tengah',
  'id-kb': 'Kalimantan Barat',
  'id-ki': 'Kalimantan Timur',
  'id-kr': 'Kepulauan Riau',
  'id-ks': 'Kalimantan Selatan',
  'id-kt': 'Kalimantan Tengah',
  'id-ku': 'Kalimantan Utara',
  'id-la': 'Lampung',
  'id-ma': 'Maluku',
  'id-mu': 'Maluku Utara',
  'id-nb': 'Nusa Tenggara Barat',
  'id-nt': 'Nusa Tenggara Timur',
  'id-pa': 'Papua',
  'id-pb': 'Papua Barat',
  'id-ri': 'Riau',
  'id-sa': 'Sulawesi Utara',
  'id-sb': 'Sumatera Barat',
  'id-sg': 'Sulawesi Tenggara',
  'id-sn': 'Sulawesi Selatan',
  'id-sr': 'Sulawesi Barat',
  'id-ss': 'Sumatera Selatan',
  'id-st': 'Sulawesi Tengah',
  'id-su': 'Sumatera Utara',
  'id-yo': 'DI Yogyakarta',
};

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/* ------------------------------- Cache -------------------------------- */

const cache = new Map();

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value, ttl) {
  if (cache.size > 250) {
    const now = Date.now();
    for (const [k, v] of cache) if (v.expires < now) cache.delete(k);
    if (cache.size > 250) cache.clear();
  }
  cache.set(key, { value, expires: Date.now() + ttl });
  return value;
}

/* ------------------------------- Fetch -------------------------------- */

async function fetchJson(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...headers,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ Wilayah ------------------------------- */

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function provinceKey(value) {
  return normalizeName(value)
    .replace(/\bprovinsi\b/g, ' ')
    .replace(/\bpropinsi\b/g, ' ')
    .replace(/\bdki\b/g, ' ')
    .replace(/\bdi\b/g, ' ')
    .replace(/\bdaerah\b/g, ' ')
    .replace(/\bkhusus\b/g, ' ')
    .replace(/\bistimewa\b/g, ' ')
    .replace(/\bibukota\b/g, ' ')
    .replace(/\bibu\b/g, ' ')
    .replace(/\bkota\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function regencyKey(value) {
  // Nama PIHPS kadang memakai keterangan dalam kurung, mis. "Surakarta (Solo)".
  return normalizeName(String(value || '').replace(/\([^)]*\)/g, ' '));
}

function buildPlaceCandidates(address) {
  const out = [];
  const seen = new Set();
  const push = (value, fallbackKind) => {
    let raw = String(value || '').trim();
    if (!raw) return;
    let kind = fallbackKind;
    const lower = raw.toLowerCase();
    if (lower.startsWith('kota administrasi ')) {
      raw = raw.slice('kota administrasi '.length);
      kind = 'kota';
    } else if (lower.startsWith('administrasi ')) {
      raw = raw.slice('administrasi '.length);
      kind = 'kota';
    } else if (lower.startsWith('kota ')) {
      raw = raw.slice(5);
      kind = 'kota';
    } else if (lower.startsWith('kabupaten ')) {
      raw = raw.slice(10);
      kind = 'kabupaten';
    } else if (lower.startsWith('kab. ')) {
      raw = raw.slice(5);
      kind = 'kabupaten';
    }
    const key = normalizeName(raw);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ name: raw.trim(), kind });
  };

  push(address.city, 'kota');
  push(address.town, 'kota');
  push(address.municipality, 'kota');
  push(address.county, 'kabupaten');
  push(address.state_district, 'kabupaten');
  push(address.city_district, 'kota');
  push(address.village, 'kota');
  return out;
}

async function reverseGeocode(lat, lng) {
  const key = `geo:${Number(lat).toFixed(2)},${Number(lng).toFixed(2)}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const url =
    'https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&accept-language=id' +
    `&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`;
  try {
    const data = await fetchJson(url, { 'Accept-Language': 'id' });
    const address = data?.address || {};
    const iso = address['ISO3166-2-lvl4'] || address['ISO3166-2-lvl3'] || '';
    const value = {
      ok: true,
      display: String(data?.display_name || ''),
      iso: String(iso || ''),
      state: String(address.state || address.province || ''),
      candidates: buildPlaceCandidates(address),
    };
    return cacheSet(key, value, TTL.geocode);
  } catch (error) {
    // Simpan kegagalan sebentar agar tidak membanjiri layanan geocoding.
    cacheSet(key, { ok: false }, 10 * 60 * 1000);
    return { ok: false };
  }
}

async function getProvinces() {
  const key = 'pihps:provinces';
  const cached = cacheGet(key);
  if (cached) return cached;
  const data = await fetchJson(`${PIHPS_BASE}/Website/Home/GetProvinceAll`);
  const list = (Array.isArray(data?.data) ? data.data : [])
    .map((p) => ({
      id: Number(p.province_id),
      name: String(p.province_name || '').trim(),
      key: provinceKey(p.province_name),
    }))
    .filter((p) => Number.isFinite(p.id) && p.id > 0 && p.key);
  return cacheSet(key, list, TTL.region);
}

async function getRegencies(provinceId) {
  const key = `pihps:regencies:${provinceId}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const data = await fetchJson(
    `${PIHPS_BASE}/Website/Home/GetRegencyAll?ref_prov_id=${encodeURIComponent(provinceId)}`
  );
  const list = (Array.isArray(data?.data) ? data.data : [])
    .map((r) => ({
      id: Number(r.regency_id),
      name: String(r.regency_name || ''),
      trailing: /\s$/.test(String(r.regency_name || '')),
      key: regencyKey(r.regency_name),
    }))
    .filter((r) => Number.isFinite(r.id) && r.id > 0 && r.key);
  return cacheSet(key, list, TTL.region);
}

function matchProvince(geo, provinces) {
  const names = [];
  const iso = String(geo?.iso || '').toLowerCase();
  if (ISO_PROVINCE[iso]) names.push(ISO_PROVINCE[iso]);
  if (geo?.state) names.push(geo.state);

  for (const name of names) {
    const key = provinceKey(name);
    if (!key) continue;
    const hit = provinces.find((p) => p.key === key);
    if (hit) return hit;
  }
  for (const name of names) {
    const key = provinceKey(name);
    if (key.length < 4) continue;
    const hit = provinces.find((p) => p.key && (p.key.includes(key) || key.includes(p.key)));
    if (hit) return hit;
  }
  return null;
}

function matchRegency(candidates, regencies) {
  for (const cand of candidates) {
    const key = normalizeName(cand.name);
    if (!key || key.length < 3) continue;
    const matches = regencies.filter((r) => r.key === key);
    if (!matches.length) continue;

    let picked;
    if (cand.kind === 'kabupaten') {
      const kab = matches.filter((r) => r.trailing);
      picked = kab[0] || matches[matches.length - 1];
    } else {
      const kota = matches.filter((r) => !r.trailing);
      picked = kota[0] || matches[0];
    }
    return { regency: picked, kind: picked.trailing ? 'kabupaten' : cand.kind };
  }
  return null;
}

function regencyLabel(regency, kind) {
  const name = String(regency?.name || '').trim();
  const isKab = regency?.trailing || kind === 'kabupaten';
  return `${isKab ? 'Kabupaten' : 'Kota'} ${name}`;
}

async function resolveRegion(coords) {
  const national = {
    level: 'national',
    label: 'Rata-rata nasional',
    badge: 'Rata-rata nasional',
    provinceId: null,
    provinceName: '',
    regencyId: null,
    shortLabel: '',
    note: '',
  };
  if (!coords) return national;

  const geo = await reverseGeocode(coords.lat, coords.lng);
  if (!geo || geo.ok === false) {
    return { ...national, note: 'Lokasi tidak dapat dikenali, menampilkan rata-rata nasional.' };
  }

  const provinces = await getProvinces();
  const province = matchProvince(geo, provinces);
  if (!province) {
    return { ...national, note: 'Wilayah tidak dikenali, menampilkan rata-rata nasional.' };
  }

  let regencies = [];
  try {
    regencies = await getRegencies(province.id);
  } catch (error) {
    regencies = [];
  }
  const matched = matchRegency(geo.candidates, regencies);
  if (matched) {
    const shortLabel = regencyLabel(matched.regency, matched.kind);
    return {
      level: 'regency',
      label: `${shortLabel}, ${province.name}`,
      badge: 'Harga eceran kota/kabupaten',
      provinceId: province.id,
      provinceName: province.name,
      regencyId: matched.regency.id,
      shortLabel,
      note: '',
    };
  }

  return {
    level: 'province',
    label: `Rata-rata ${province.name}`,
    badge: 'Rata-rata provinsi',
    provinceId: province.id,
    provinceName: province.name,
    regencyId: null,
    shortLabel: province.name,
    note: 'Harga eceran tingkat kota/kabupaten belum tersedia untuk wilayah ini.',
  };
}

/* ------------------------------- Harga -------------------------------- */

function jakartaDayKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function addDays(dayKeyValue, days) {
  const date = new Date(`${dayKeyValue}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const PRICE_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

function parsePrice(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const digits = String(value).replace(/[^0-9]/g, '');
  if (!digits) return null;
  const num = Number(digits);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function collectPoints(row) {
  const points = [];
  for (const [k, v] of Object.entries(row)) {
    const m = PRICE_DATE_RE.exec(k);
    if (!m) continue;
    const price = parsePrice(v);
    if (price === null) continue;
    const day = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    points.push({ day, price });
  }
  if (!points.length) return points;
  points.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return points;
}

function summarizePoints(points, label, unit) {
  const last = points[points.length - 1];
  const prev = points.length > 1 ? points[points.length - 2] : null;
  const change = prev ? last.price - prev.price : null;
  const changePercent = prev && prev.price ? (change / prev.price) * 100 : null;
  return {
    label,
    unit: unit || 'kg',
    price: last.price,
    change,
    changePercent,
    date: last.day,
  };
}

function parsePriceRows(rows) {
  const byCategory = new Map();
  const details = [];
  let currentGroup = '';
  let latestDay = null;

  for (const row of rows) {
    const level = Number(row?.level);
    const name = String(row?.name || '').trim();
    if (!name) continue;
    const points = collectPoints(row);
    if (!points.length) continue;

    if (level === 1) {
      currentGroup = name;
      byCategory.set(name, points);
    } else if (level === 2) {
      details.push({
        group: currentGroup || name,
        label: name,
        points,
      });
    }

    const last = points[points.length - 1].day;
    if (!latestDay || last > latestDay) latestDay = last;
  }

  const items = [];
  for (const item of FOOD_ITEMS) {
    const points = byCategory.get(CATEGORY_LABEL[item.cat]);
    if (!points || !points.length) continue;
    items.push(summarizePoints(points, item.label, item.unit));
  }

  const detailItems = details
    .map((d) => ({ group: d.group, ...summarizePoints(d.points, d.label, 'kg') }))
    .filter((d) => items.some((i) => i.label === d.group));

  return { items, details: detailItems, latestDay };
}

async function fetchPriceSet(provinceId, regencyId) {
  const end = jakartaDayKey();
  const start = addDays(end, -9);
  const params = new URLSearchParams({
    price_type_id: '1',
    comcat_id: FOOD_ITEMS.map((i) => i.cat).join(','),
    province_id: provinceId ? String(provinceId) : '',
    regency_id: regencyId ? String(regencyId) : '',
    market_id: '',
    tipe_laporan: '1',
    start_date: start,
    end_date: end,
  });
  const data = await fetchJson(
    `${PIHPS_BASE}/WebSite/TabelHarga/GetGridDataDaerah?${params.toString()}`
  );
  const rows = Array.isArray(data?.data) ? data.data : [];
  return parsePriceRows(rows);
}

async function getPriceSet(provinceId, regencyId) {
  const key = `pihps:price:${provinceId || 'nasional'}:${regencyId || 'all'}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  return cacheSet(key, await fetchPriceSet(provinceId, regencyId), TTL.price);
}

function formatDayId(day) {
  if (!day) return '';
  const [y, m, d] = String(day).split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12) return String(day);
  return `${d} ${BULAN[m - 1]} ${y}`;
}

/* ------------------------------- Publik ------------------------------- */

/**
 * @param {{ lat: number, lng: number, source?: string } | null} coords
 */
async function getFoodPrices(coords = null) {
  const generatedAt = new Date().toISOString();
  const source = coords?.source === 'gps' ? 'gps' : coords ? 'office' : 'national';

  let region;
  try {
    region = await resolveRegion(coords);
  } catch (error) {
    region = {
      level: 'national',
      label: 'Rata-rata nasional',
      badge: 'Rata-rata nasional',
      provinceId: null,
      provinceName: '',
      regencyId: null,
      shortLabel: '',
      note: 'Lokasi tidak dapat dikenali, menampilkan rata-rata nasional.',
    };
  }
  region = { ...region, source };

  try {
    let set = null;

    if (region.regencyId) {
      set = await getPriceSet(region.provinceId, region.regencyId);
      if (!set.items.length) {
        const provinceName = region.provinceName || 'provinsi';
        region = {
          ...region,
          level: 'province',
          regencyId: null,
          label: `Rata-rata ${provinceName}`,
          badge: 'Rata-rata provinsi',
          note: `Harga eceran ${region.shortLabel || 'wilayah ini'} belum tersedia, menampilkan rata-rata ${provinceName}.`,
        };
        set = null;
      }
    }

    if (!set) {
      set = await getPriceSet(region.provinceId, null);
    }

    if (!set.items.length && region.provinceId) {
      region = {
        ...region,
        level: 'national',
        provinceId: null,
        provinceName: '',
        regencyId: null,
        label: 'Rata-rata nasional',
        badge: 'Rata-rata nasional',
        shortLabel: '',
        note: 'Data provinsi belum tersedia, menampilkan rata-rata nasional.',
      };
      set = await getPriceSet(null, null);
    }

    if (!set.items.length) {
      return {
        ok: false,
        generatedAt,
        source: SOURCE_LABEL,
        error: 'Belum ada data harga bahan pokok yang bisa ditampilkan.',
        location: region,
      };
    }

    return {
      ok: true,
      generatedAt,
      source: SOURCE_LABEL,
      dateLabel: formatDayId(set.latestDay),
      location: region,
      items: set.items,
      details: set.details || [],
    };
  } catch (error) {
    return {
      ok: false,
      generatedAt,
      source: SOURCE_LABEL,
      error: 'Harga bahan pokok tidak dapat dimuat saat ini.',
      location: region,
    };
  }
}

export { getFoodPrices };
