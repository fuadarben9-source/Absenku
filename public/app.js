'use strict';

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const state = {
    employee: null,
    status: null,
    office: null,
    position: null,
    qrToken: null,
    photo: null,
    step: 1,
    type: 'in',
    busy: false,
    qrStream: null,
    selfieStream: null,
    qrRaf: null,
    lastQrScan: { value: '', at: 0 },
    clockTimer: null,
    submitting: false,
  };

  const els = {
    loginView: $('#loginView'),
    appView: $('#appView'),
    loginForm: $('#loginForm'),
    loginBtn: $('#loginBtn'),
    loginError: $('#loginError'),
    nip: $('#nip'),
    pin: $('#pin'),
    togglePin: $('#togglePin'),
    toast: $('#toast'),
    userName: $('#userName'),
    userNip: $('#userNip'),
    userInitial: $('#userInitial'),
    logoutBtn: $('#logoutBtn'),
    clock: $('#clock'),
    todayLabel: $('#todayLabel'),
    statusBadge: $('#statusBadge'),
    inTime: $('#inTime'),
    inMeta: $('#inMeta'),
    inPhoto: $('#inPhoto'),
    outTime: $('#outTime'),
    outMeta: $('#outMeta'),
    outPhoto: $('#outPhoto'),
    absenBtn: $('#absenBtn'),
    absenHint: $('#absenHint'),
    officeName: $('#officeName'),
    myDistance: $('#myDistance'),
    radiusPill: $('#radiusPill'),
    geoFill: $('#geoFill'),
    geoHint: $('#geoHint'),
    refreshLoc: $('#refreshLoc'),
    monthPresent: $('#monthPresent'),
    monthLate: $('#monthLate'),
    workHours: $('#workHours'),
    historyList: $('#historyList'),
    modal: $('#modal'),
    modalEyebrow: $('#modalEyebrow'),
    modalClose: $('#modalClose'),
    qrBox: $('#qrBox'),
    qrVideo: $('#qrVideo'),
    qrCanvas: $('#qrCanvas'),
    qrPlaceholder: $('#qrPlaceholder'),
    qrStart: $('#qrStart'),
    qrStop: $('#qrStop'),
    qrInput: $('#qrInput'),
    qrManual: $('#qrManual'),
    qrStatus: $('#qrStatus'),
    next1: $('#next1'),
    selfieBox: $('#selfieBox'),
    selfieVideo: $('#selfieVideo'),
    selfieCanvas: $('#selfieCanvas'),
    selfiePreview: $('#selfiePreview'),
    selfiePlaceholder: $('#selfiePlaceholder'),
    selfieStart: $('#selfieStart'),
    selfieCapture: $('#selfieCapture'),
    selfieRetake: $('#selfieRetake'),
    selfieUpload: $('#selfieUpload'),
    selfieStatus: $('#selfieStatus'),
    next2: $('#next2'),
    back2: $('#back2'),
    back3: $('#back3'),
    locDistance: $('#locDistance'),
    locAccuracy: $('#locAccuracy'),
    locFill: $('#locFill'),
    locHint: $('#locHint'),
    locStatus: $('#locStatus'),
    locRefresh: $('#locRefresh'),
    submitAbsen: $('#submitAbsen'),
    reviewQr: $('#reviewQr'),
    reviewPhoto: $('#reviewPhoto'),
  };

  /* ------------------------------ Helper ------------------------------ */

  async function api(path, { method = 'GET', body } = {}) {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      /* respons tanpa JSON */
    }
    if (!response.ok) {
      const error = new Error(data.error || `Terjadi kesalahan (${response.status}).`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  let toastTimer = null;
  function toast(message, kind = 'success') {
    if (!message) return;
    els.toast.textContent = message;
    els.toast.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.className = 'toast';
    }, 4200);
  }

  function formatDistance(meters) {
    if (meters === null || meters === undefined || Number.isNaN(meters)) return '—';
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(2)} km`;
  }

  function haversine(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const rad = (deg) => (deg * Math.PI) / 180;
    const dLat = rad(lat2 - lat1);
    const dLng = rad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function distanceToOffice(lat, lng) {
    if (!state.office || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return null;
    return haversine(Number(lat), Number(lng), Number(state.office.lat), Number(state.office.lng));
  }

  function geoErrorMessage(error) {
    if (!error) return 'Lokasi tidak tersedia.';
    if (error.code === 1) return 'Akses lokasi ditolak. Izinkan lokasi pada pengaturan browser, lalu coba lagi.';
    if (error.code === 2) return 'Lokasi tidak dapat ditentukan. Pastikan GPS aktif.';
    if (error.code === 3) return 'Pengambilan lokasi terlalu lama. Coba lagi di area terbuka.';
    return 'Gagal mengambil lokasi. Coba lagi.';
  }

  function position() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Browser ini tidak mendukung GPS.'));
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0,
      });
    });
  }

  function stopStream(stream) {
    if (stream) stream.getTracks().forEach((track) => track.stop());
  }

  /* ------------------------------ Login ------------------------------- */

  function showLogin() {
    els.appView.classList.add('hidden');
    els.loginView.classList.remove('hidden');
    els.loginBtn.disabled = false;
    els.loginBtn.textContent = 'Masuk';
    if (state.clockTimer) clearInterval(state.clockTimer);
  }

  function showApp() {
    els.loginView.classList.add('hidden');
    els.appView.classList.remove('hidden');
  }

  els.loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.loginError.classList.add('hidden');
    const nip = els.nip.value.trim();
    const pin = els.pin.value.trim();
    if (!nip || !pin) {
      els.loginError.textContent = 'NIP dan PIN wajib diisi.';
      els.loginError.classList.remove('hidden');
      return;
    }
    els.loginBtn.disabled = true;
    els.loginBtn.textContent = 'Memproses…';
    try {
      await api('/api/login', { method: 'POST', body: { nip, pin } });
      els.pin.value = '';
      showApp();
      startClock();
      await loadStatus();
      updateMainLocation();
      toast('Selamat datang kembali.', 'success');
    } catch (error) {
      els.loginError.textContent = error.message;
      els.loginError.classList.remove('hidden');
    } finally {
      els.loginBtn.disabled = false;
      els.loginBtn.textContent = 'Masuk';
    }
  });

  els.togglePin.addEventListener('click', () => {
    const show = els.pin.type === 'password';
    els.pin.type = show ? 'text' : 'password';
    els.togglePin.setAttribute('aria-label', show ? 'Sembunyikan PIN' : 'Tampilkan PIN');
    els.togglePin.style.color = show ? '#4f46e5' : '';
  });

  els.logoutBtn.addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
    } catch {
      /* abaikan */
    }
    state.employee = null;
    state.status = null;
    showLogin();
    els.nip.focus();
  });

  /* ------------------------------ Status ------------------------------ */

  function startClock() {
    if (state.clockTimer) clearInterval(state.clockTimer);
    const tick = () => {
      const tz = state.office?.timezone || 'Asia/Jakarta';
      try {
        els.clock.textContent = new Intl.DateTimeFormat('id-ID', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
          .format(new Date())
          .replaceAll('.', ':');
      } catch {
        els.clock.textContent = new Date().toLocaleTimeString('id-ID');
      }
    };
    tick();
    state.clockTimer = setInterval(tick, 1000);
  }

  async function loadStatus() {
    try {
      const data = await api('/api/status');
      state.status = data;
      state.office = data.office;
      renderProfile(data.employee);
      renderStatus(data);
      startClock();
    } catch (error) {
      if (error.status === 401) {
        showLogin();
        return;
      }
      toast(error.message, 'error');
    }
  }

  function renderProfile(employee) {
    state.employee = employee;
    els.userName.textContent = employee.name;
    els.userNip.textContent = `NIP ${employee.nip}`;
    els.userInitial.textContent = (employee.name || 'A').trim().charAt(0).toUpperCase();
  }

  function setPhoto(elImg, photo) {
    if (photo) {
      elImg.src = photo;
      elImg.classList.remove('hidden');
    } else {
      elImg.removeAttribute('src');
      elImg.classList.add('hidden');
    }
  }

  function renderStatus(data) {
    const { today, office, summary } = data;
    els.todayLabel.textContent = today.label;
    els.officeName.textContent = `${office.name} · ${formatDistance(office.radius_m)}`;
    els.radiusPill.textContent = `radius ${office.radius_m} m`;
    els.workHours.textContent = `${office.work_start} – ${office.work_end}`;
    els.monthPresent.textContent = summary.present;
    els.monthLate.textContent = summary.late;

    const checkIn = today.checkIn;
    const checkOut = today.checkOut;

    els.inTime.textContent = checkIn?.time || '--:--';
    els.inMeta.textContent = checkIn
      ? `${formatDistance(checkIn.distance_m)} dari kantor${today.late ? ' · terlambat' : ' · tepat waktu'}`
      : 'Belum absen';
    setPhoto(els.inPhoto, checkIn?.photo);

    els.outTime.textContent = checkOut?.time || '--:--';
    els.outMeta.textContent = checkOut
      ? `${formatDistance(checkOut.distance_m)} dari kantor`
      : 'Belum absen';
    setPhoto(els.outPhoto, checkOut?.photo);

    const badge = els.statusBadge;
    if (today.complete) {
      badge.className = 'badge badge-success';
      badge.textContent = 'Absensi selesai';
      els.absenBtn.disabled = true;
      els.absenBtn.textContent = 'Absensi hari ini selesai';
      els.absenHint.textContent = 'Anda sudah absen masuk dan keluar hari ini.';
    } else if (checkIn) {
      badge.className = `badge ${today.late ? 'badge-warn' : 'badge-success'}`;
      badge.textContent = today.late ? 'Sudah masuk · terlambat' : 'Sudah masuk';
      els.absenBtn.disabled = false;
      els.absenBtn.textContent = 'Absen Keluar';
      els.absenHint.textContent = 'Jangan lupa absen keluar sebelum meninggalkan kantor.';
    } else {
      badge.className = 'badge badge-neutral';
      badge.textContent = 'Belum absen';
      els.absenBtn.disabled = false;
      els.absenBtn.textContent = 'Absen Masuk';
      els.absenHint.textContent = 'Pindai QR kantor, ambil selfie, lalu kirim lokasi Anda.';
    }

    renderHistory(data.history);
    if (state.position) updateMainDistance(state.position);
  }

  function renderHistory(history) {
    els.historyList.textContent = '';
    const items = Array.isArray(history) ? history : [];
    if (!items.length) {
      els.historyList.append(el('p', 'empty-state', 'Belum ada riwayat absensi.'));
      return;
    }

    for (const item of items) {
      const row = el('div', 'history-row');

      const day = el('div', 'history-day');
      day.append(el('strong', null, item.label || item.day));
      day.append(el('span', null, item.day));
      row.append(day);

      const inCell = el('div', 'history-cell');
      inCell.append(el('span', 'lbl', 'Masuk'));
      if (item.checkIn) {
        inCell.append(el('strong', null, item.checkIn.time));
      } else {
        inCell.append(el('strong', 'empty', '—'));
      }
      row.append(inCell);

      const outCell = el('div', 'history-cell');
      outCell.append(el('span', 'lbl', 'Keluar'));
      if (item.checkOut) {
        outCell.append(el('strong', null, item.checkOut.time));
      } else {
        outCell.append(el('strong', 'empty', '—'));
      }
      row.append(outCell);

      const thumbs = el('div', 'history-thumbs');
      for (const record of [item.checkIn, item.checkOut]) {
        if (record?.photo) {
          const img = el('img');
          img.src = record.photo;
          img.alt = 'Foto absensi';
          thumbs.append(img);
        }
      }
      row.append(thumbs);

      els.historyList.append(row);
    }
  }

  /* ------------------------------ Lokasi ------------------------------ */

  function updateMainDistance(pos) {
    state.position = pos;
    const coords = pos.coords;
    const distance = distanceToOffice(coords.latitude, coords.longitude);
    if (distance === null) return;

    const accuracy = Math.max(0, coords.accuracy || 0);
    const limit = state.office.radius_m + Math.min(accuracy, 30);
    const inside = distance <= limit;

    els.myDistance.textContent = formatDistance(distance);
    els.myDistance.style.color = inside ? '#059669' : '#be123c';

    const width = Math.max(3, Math.min(100, (distance / Math.max(state.office.radius_m * 2, 20)) * 100));
    els.geoFill.style.width = `${width}%`;
    els.geoFill.style.background = inside
      ? 'linear-gradient(90deg,#22c55e,#10b981)'
      : 'linear-gradient(90deg,#f97316,#e11d48)';

    els.geoHint.textContent = inside
      ? `Anda berada di area kantor (akurasi ±${Math.round(accuracy)} m).`
      : `Anda ${formatDistance(distance - state.office.radius_m)} di luar radius kantor.`;
  }

  async function updateMainLocation() {
    if (!navigator.geolocation) {
      els.geoHint.textContent = 'Browser tidak mendukung GPS.';
      return;
    }
    els.myDistance.textContent = 'Mendeteksi…';
    els.myDistance.style.color = '';
    els.geoHint.textContent = 'Mengambil lokasi Anda…';
    try {
      const pos = await position();
      updateMainDistance(pos);
    } catch (error) {
      els.myDistance.textContent = 'Tidak tersedia';
      els.myDistance.style.color = '#94a3b8';
      els.geoFill.style.width = '0%';
      els.geoHint.textContent = geoErrorMessage(error);
    }
  }

  els.refreshLoc.addEventListener('click', updateMainLocation);

  /* ------------------------------ Wizard ------------------------------ */

  function openModal() {
    if (!state.status || state.status.today.complete) return;
    state.type = state.status.today.checkIn ? 'out' : 'in';
    state.qrToken = null;
    state.photo = null;
    state.position = null;
    state.busy = false;
    state.lastQrScan = { value: '', at: 0 };

    els.modalEyebrow.textContent = state.type === 'in' ? 'Absen masuk' : 'Absen keluar';
    els.qrInput.value = '';
    els.qrStatus.textContent = '';
    els.qrStatus.className = 'status-line';
    els.selfieStatus.textContent = '';
    els.selfieStatus.className = 'status-line';
    els.locStatus.textContent = '';
    els.locStatus.className = 'status-line';
    els.locDistance.textContent = 'Mengambil lokasi…';
    els.locAccuracy.textContent = 'GPS';
    els.locHint.textContent = 'Mohon izinkan akses lokasi pada browser.';
    els.locFill.style.width = '0%';
    els.locFill.style.background = '';
    els.locFill.style.display = 'none';
    els.reviewQr.textContent = '—';
    els.reviewPhoto.textContent = '—';
    els.selfiePreview.removeAttribute('src');
    els.selfieBox.classList.remove('has-photo', 'is-active');
    els.selfieCapture.classList.add('hidden');
    els.selfieRetake.classList.add('hidden');
    els.selfieStart.classList.remove('hidden');
    els.next1.disabled = true;
    els.next2.disabled = true;
    els.submitAbsen.disabled = true;
    els.submitAbsen.textContent = 'Kirim absensi';

    els.modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    goStep(1);
    startQrCamera(true);
  }

  function closeModal() {
    els.modal.classList.add('hidden');
    document.body.style.overflow = '';
    stopQrCamera();
    stopSelfieCamera();
    state.qrToken = null;
    state.photo = null;
  }

  function goStep(step) {
    state.step = step;
    for (const panel of $$('.step-panel')) {
      const n = Number(panel.dataset.panel);
      panel.classList.toggle('hidden', n !== step);
    }
    for (const chip of $$('.step')) {
      const n = Number(chip.dataset.step);
      chip.classList.toggle('is-active', n === step);
      chip.classList.toggle('is-done', n < step);
    }

    if (step === 2) {
      stopQrCamera();
      els.next1.disabled = !state.qrToken;
      if (state.photo) {
        showSelfiePreview();
      } else {
        startSelfieCamera(true);
      }
    } else if (step === 3) {
      stopSelfieCamera();
      els.next2.disabled = !state.photo;
      els.reviewQr.textContent = state.qrToken ? maskCode(state.qrToken) : '—';
      els.reviewPhoto.textContent = state.photo ? 'Siap dikirim' : '—';
      refreshModalLocation();
    } else {
      stopSelfieCamera();
    }
  }

  function maskCode(code) {
    if (!code) return '—';
    const parts = code.split('-');
    return parts.length >= 3 ? `${parts[0]}-${parts[1]}-${parts[2]}` : code;
  }

  els.absenBtn.addEventListener('click', openModal);
  els.modalClose.addEventListener('click', closeModal);
  els.modal.addEventListener('click', (event) => {
    if (event.target === els.modal) closeModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.modal.classList.contains('hidden')) closeModal();
  });

  els.next1.addEventListener('click', () => goStep(2));
  els.next2.addEventListener('click', () => goStep(3));
  els.back2.addEventListener('click', () => goStep(1));
  els.back3.addEventListener('click', () => goStep(2));

  /* ------------------------------ QR camera --------------------------- */

  async function startQrCamera(silent = false) {
    if (state.qrStream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus(els.qrStatus, 'Kamera tidak didukung browser. Masukkan kode manual di bawah.', 'err');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
      });
      if (els.modal.classList.contains('hidden') || state.step !== 1) {
        stopStream(stream);
        return;
      }
      state.qrStream = stream;
      els.qrVideo.srcObject = stream;
      await els.qrVideo.play();
      els.qrBox.classList.add('is-active');
      els.qrStart.classList.add('hidden');
      els.qrStop.classList.remove('hidden');
      if (!silent) setStatus(els.qrStatus, 'Arahkan kamera ke QR kantor…');
      scanQrLoop();
    } catch (error) {
      stopQrCamera();
      setStatus(
        els.qrStatus,
        'Kamera tidak dapat diakses. Izinkan kamera (wajib localhost/HTTPS) atau masukkan kode manual.',
        'err'
      );
    }
  }

  function stopQrCamera() {
    if (state.qrRaf) cancelAnimationFrame(state.qrRaf);
    state.qrRaf = null;
    if (state.qrStream) {
      stopStream(state.qrStream);
      state.qrStream = null;
    }
    els.qrVideo.srcObject = null;
    els.qrBox.classList.remove('is-active');
    els.qrStart.classList.remove('hidden');
    els.qrStop.classList.add('hidden');
  }

  function scanQrLoop() {
    const canvas = els.qrCanvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let last = 0;

    const tick = (timestamp) => {
      if (!state.qrStream) return;
      state.qrRaf = requestAnimationFrame(tick);
      if (timestamp - last < 130) return;
      last = timestamp;

      const video = els.qrVideo;
      if (video.readyState < 2 || !video.videoWidth) return;
      const scale = Math.min(1, 480 / video.videoWidth);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      try {
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (typeof window.jsQR !== 'function') return;
        const result = window.jsQR(image.data, image.width, image.height, {
          inversionAttempts: 'dontInvert',
        });
        if (result?.data) {
          const now = Date.now();
          const same = result.data === state.lastQrScan.value && now - state.lastQrScan.at < 4000;
          if (!same) {
            state.lastQrScan = { value: result.data, at: now };
            handleQr(result.data, 'scan');
          }
        }
      } catch {
        /* frame tidak terbaca, coba lagi */
      }
    };

    state.qrRaf = requestAnimationFrame(tick);
  }

  async function handleQr(rawValue, source) {
    const value = String(rawValue || '').trim();
    if (!value) return;
    if (source === 'manual') {
      els.qrInput.value = value.toUpperCase();
    }
    setStatus(els.qrStatus, 'Memeriksa QR…', '');
    els.qrManual.disabled = true;
    try {
      const data = await api('/api/validate-qr', { method: 'POST', body: { qr: value } });
      state.qrToken = value.toUpperCase();
      state.office = data.office;
      els.qrInput.value = value.toUpperCase();
      els.next1.disabled = false;
      setStatus(els.qrStatus, `QR kantor valid: ${data.office.name}.`, 'ok');
      stopQrCamera();
      toast('QR terverifikasi.', 'success');
    } catch (error) {
      state.qrToken = null;
      els.next1.disabled = true;
      setStatus(els.qrStatus, error.message, 'err');
      if (source === 'scan') {
        // Biarkan kamera menyala agar QR terbaru bisa langsung dipindai.
        setTimeout(() => {
          if (state.qrStream) setStatus(els.qrStatus, 'Arahkan kamera ke QR kantor terbaru…', '');
        }, 3500);
      }
    } finally {
      els.qrManual.disabled = false;
    }
  }

  function setStatus(node, message, kind = '') {
    node.textContent = message;
    node.className = `status-line${kind ? ` ${kind}` : ''}`;
  }

  els.qrStart.addEventListener('click', () => startQrCamera(false));
  els.qrStop.addEventListener('click', () => {
    stopQrCamera();
    setStatus(els.qrStatus, 'Kamera dimatikan. Masukkan kode manual bila perlu.', '');
  });
  els.qrManual.addEventListener('click', () => handleQr(els.qrInput.value, 'manual'));
  els.qrInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleQr(els.qrInput.value, 'manual');
    }
  });

  /* ------------------------------ Selfie ------------------------------ */

  async function startSelfieCamera(silent = false) {
    if (state.selfieStream || state.photo) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus(els.selfieStatus, 'Kamera tidak didukung. Gunakan unggah foto di bawah.', 'err');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 960 } },
      });
      if (els.modal.classList.contains('hidden') || state.step !== 2 || state.photo) {
        stopStream(stream);
        return;
      }
      state.selfieStream = stream;
      els.selfieVideo.srcObject = stream;
      els.selfieVideo.classList.remove('hidden');
      await els.selfieVideo.play();
      els.selfieBox.classList.add('is-active');
      els.selfieBox.classList.remove('has-photo');
      els.selfieStart.classList.add('hidden');
      els.selfieCapture.classList.remove('hidden');
      els.selfieRetake.classList.add('hidden');
      if (!silent) setStatus(els.selfieStatus, 'Kamera siap. Posisikan wajah di tengah.', '');
    } catch (error) {
      stopSelfieCamera();
      setStatus(
        els.selfieStatus,
        'Kamera tidak dapat diakses. Izinkan kamera (wajib localhost/HTTPS) atau unggah foto.',
        'err'
      );
    }
  }

  function stopSelfieCamera() {
    if (state.selfieStream) {
      stopStream(state.selfieStream);
      state.selfieStream = null;
    }
    els.selfieVideo.srcObject = null;
    els.selfieBox.classList.remove('is-active');
  }

  function showSelfiePreview() {
    if (!state.photo) return;
    els.selfiePreview.src = state.photo;
    els.selfiePreview.classList.remove('hidden');
    els.selfieBox.classList.add('has-photo');
    els.selfieBox.classList.remove('is-active');
    els.selfieStart.classList.add('hidden');
    els.selfieCapture.classList.add('hidden');
    els.selfieRetake.classList.remove('hidden');
    els.next2.disabled = false;
    setStatus(els.selfieStatus, 'Selfie siap. Lanjut untuk mengirim absensi.', 'ok');
  }

  function captureSelfie() {
    const video = els.selfieVideo;
    if (!state.selfieStream || !video.videoWidth) {
      setStatus(els.selfieStatus, 'Kamera belum siap. Tunggu sebentar lalu coba lagi.', 'err');
      return;
    }
    const maxWidth = 800;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const canvas = els.selfieCanvas;
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    state.photo = canvas.toDataURL('image/jpeg', 0.85);
    stopSelfieCamera();
    showSelfiePreview();
    toast('Selfie berhasil diambil.', 'success');
  }

  function retakeSelfie() {
    state.photo = null;
    els.selfiePreview.removeAttribute('src');
    els.selfiePreview.classList.add('hidden');
    els.selfieBox.classList.remove('has-photo');
    els.selfieRetake.classList.add('hidden');
    els.next2.disabled = true;
    els.selfieStatus.textContent = '';
    els.selfieStatus.className = 'status-line';
    startSelfieCamera(false);
  }

  function setPhotoFromFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus(els.selfieStatus, 'Berkas harus berupa gambar.', 'err');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setStatus(els.selfieStatus, 'Ukuran gambar maksimal 5 MB.', 'err');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const maxWidth = 800;
        const scale = Math.min(1, maxWidth / image.width);
        const canvas = els.selfieCanvas;
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        state.photo = canvas.toDataURL('image/jpeg', 0.85);
        stopSelfieCamera();
        showSelfiePreview();
      };
      image.onerror = () => setStatus(els.selfieStatus, 'Gambar tidak dapat dibaca.', 'err');
      image.src = String(reader.result);
    };
    reader.onerror = () => setStatus(els.selfieStatus, 'Gagal membaca berkas.', 'err');
    reader.readAsDataURL(file);
  }

  els.selfieStart.addEventListener('click', () => startSelfieCamera(false));
  els.selfieCapture.addEventListener('click', captureSelfie);
  els.selfieRetake.addEventListener('click', retakeSelfie);
  els.selfieUpload.addEventListener('change', (event) => {
    setPhotoFromFile(event.target.files?.[0]);
    event.target.value = '';
  });

  /* ------------------------------ Lokasi modal ------------------------ */

  async function refreshModalLocation() {
    els.submitAbsen.disabled = true;
    els.locDistance.textContent = 'Mengambil lokasi…';
    els.locAccuracy.textContent = 'GPS';
    els.locHint.textContent = 'Mohon izinkan akses lokasi pada browser.';
    els.locFill.style.width = '0%';
    els.locFill.style.background = '';
    els.locFill.style.display = 'none';
    els.locStatus.className = 'status-line';
    els.locStatus.textContent = '';

    try {
      const pos = await position();
      if (state.step !== 3 || els.modal.classList.contains('hidden')) return;
      updateMainDistance(pos);
      renderModalLocation(pos);
    } catch (error) {
      if (state.step !== 3 || els.modal.classList.contains('hidden')) return;
      els.locDistance.textContent = 'Lokasi tidak tersedia';
      els.locFill.style.width = '0%';
      els.locFill.style.display = 'block';
      setStatus(els.locStatus, geoErrorMessage(error), 'err');
      els.submitAbsen.disabled = true;
    }
  }

  function renderModalLocation(pos) {
    const distance = distanceToOffice(pos.coords.latitude, pos.coords.longitude);
    const accuracy = Math.max(0, pos.coords.accuracy || 0);
    const limit = state.office.radius_m + Math.min(accuracy, 30);
    const inside = distance !== null && distance <= limit;

    els.locDistance.textContent = `${formatDistance(distance)} dari kantor`;
    els.locDistance.style.color = inside ? '#047857' : '#be123c';
    els.locAccuracy.textContent = `Akurasi ±${Math.round(accuracy)} m · radius ${state.office.radius_m} m`;

    els.locFill.style.display = 'block';
    const width = Math.max(3, Math.min(100, (distance / Math.max(state.office.radius_m * 2, 20)) * 100));
    els.locFill.style.width = `${width}%`;
    els.locFill.style.background = inside
      ? 'linear-gradient(90deg,#22c55e,#10b981)'
      : 'linear-gradient(90deg,#f97316,#e11d48)';

    if (inside) {
      els.locHint.textContent = 'Lokasi Anda berada di dalam area kantor.';
      setStatus(els.locStatus, 'Lokasi terverifikasi.', 'ok');
    } else {
      els.locHint.textContent = `Anda berada ${formatDistance(Math.max(0, distance - state.office.radius_m))} di luar radius. Mendekatlah ke kantor.`;
      setStatus(els.locStatus, 'Di luar area kantor. Absensi tidak dapat dikirim.', 'err');
    }

    updateSubmitState(inside);
  }

  function updateSubmitState(insideOverride) {
    let inside = insideOverride;
    if (inside === undefined && state.position) {
      const distance = distanceToOffice(state.position.coords.latitude, state.position.coords.longitude);
      const accuracy = Math.max(0, state.position.coords.accuracy || 0);
      inside = distance !== null && distance <= state.office.radius_m + Math.min(accuracy, 30);
    }
    els.submitAbsen.disabled = !(state.qrToken && state.photo && inside && !state.busy);
  }

  els.locRefresh.addEventListener('click', refreshModalLocation);

  /* ------------------------------ Submit ------------------------------ */

  async function submitAttendance() {
    if (state.busy) return;
    if (!state.qrToken) {
      setStatus(els.locStatus, 'QR kantor belum diverifikasi.', 'err');
      goStep(1);
      return;
    }
    if (!state.photo) {
      setStatus(els.locStatus, 'Selfie belum diambil.', 'err');
      goStep(2);
      return;
    }
    if (!state.position) {
      setStatus(els.locStatus, 'Lokasi belum tersedia. Tekan "Perbarui lokasi".', 'err');
      return;
    }

    state.busy = true;
    els.submitAbsen.disabled = true;
    els.submitAbsen.textContent = 'Mengirim…';
    setStatus(els.locStatus, 'Mengirim absensi…', '');

    try {
      const data = await api('/api/attendance', {
        method: 'POST',
        body: {
          qr: state.qrToken,
          lat: state.position.coords.latitude,
          lng: state.position.coords.longitude,
          accuracy: state.position.coords.accuracy || 0,
          photo: state.photo,
        },
      });
      closeModal();
      toast(data.message || 'Absensi berhasil dicatat.', 'success');
      await loadStatus();
      updateMainLocation();
    } catch (error) {
      if (error.status === 401) {
        closeModal();
        showLogin();
        toast('Sesi berakhir. Silakan masuk kembali.', 'error');
        return;
      }
      if (error.status === 422 && /QR code/i.test(error.message)) {
        state.qrToken = null;
        els.next1.disabled = true;
        els.qrInput.value = '';
        setStatus(els.qrStatus, 'QR sudah kedaluwarsa. Pindai ulang QR kantor yang terbaru.', 'err');
        goStep(1);
        startQrCamera(true);
        toast('QR kedaluwarsa, silakan pindai ulang.', 'error');
        return;
      }
      setStatus(els.locStatus, error.message, 'err');
      if (error.data?.code === 'OUT_OF_RANGE') {
        els.locHint.textContent = `Jarak Anda ${formatDistance(error.data.distance_m)} dari kantor, melewati radius ${error.data.radius_m} m.`;
        els.submitAbsen.disabled = true;
      }
    } finally {
      state.busy = false;
      els.submitAbsen.textContent = 'Kirim absensi';
      if (!els.modal.classList.contains('hidden')) updateSubmitState();
    }
  }

  els.submitAbsen.addEventListener('click', submitAttendance);

  /* ------------------------------ Init -------------------------------- */

  async function init() {
    try {
      await api('/api/me');
      showApp();
      startClock();
      await loadStatus();
      updateMainLocation();
    } catch {
      showLogin();
      els.nip.focus();
    }
  }

  init();
})();
