'use strict';

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const state = {
    employee: null,
    status: null,
    office: null,
    position: null,
    photo: null,
    step: 1,
    type: 'in',
    busy: false,
    selfieStream: null,
    selfieStarting: false,
    selfiePosition: null,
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
    selfieGeo: $('#selfieGeo'),
    back3: $('#back3'),
    locDistance: $('#locDistance'),
    locAccuracy: $('#locAccuracy'),
    locFill: $('#locFill'),
    locHint: $('#locHint'),
    locStatus: $('#locStatus'),
    locRefresh: $('#locRefresh'),
    submitAbsen: $('#submitAbsen'),
    reviewPhoto: $('#reviewPhoto'),
    reviewGeo: $('#reviewGeo'),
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

  function formatCoord(lat, lng) {
    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return '—';
    return `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`;
  }

  function formatClock(date = new Date()) {
    const tz = state.office?.timezone || 'Asia/Jakarta';
    try {
      return new Intl.DateTimeFormat('id-ID', {
        timeZone: tz,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
        .format(date)
        .replaceAll('.', ':');
    } catch {
      return date.toLocaleString('id-ID');
    }
  }

  function formatRupiah(value) {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(Number(value) || 0);
  }

  function formatPeriod(period) {
    if (!/^\d{4}-\d{2}$/.test(String(period || ''))) return period || '—';
    return new Intl.DateTimeFormat('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${period}-01T00:00:00Z`));
  }

  function formatDayLong(day) {
    if (!day) return '—';
    return new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${day}T00:00:00Z`));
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
    stopChatPolling();
    stopChatBackgroundPoll();
    endCallLocal(false);
    setChatOpen(false);
    chatLastId = 0; chatUnread = 0; renderChatBadge();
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
      els.absenHint.textContent = 'Ambil selfie, lalu kirim lokasi Anda.';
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
    state.photo = null;
    state.position = null;
    state.selfiePosition = null;
    state.busy = false;

    els.modalEyebrow.textContent = state.type === 'in' ? 'Absen masuk' : 'Absen keluar';
    els.selfieStatus.textContent = '';
    els.selfieStatus.className = 'status-line';
    els.selfieGeo.textContent = 'Lokasi: mendeteksi koordinat…';
    els.selfieGeo.className = 'coord-line';
    els.locStatus.textContent = '';
    els.locStatus.className = 'status-line';
    els.locDistance.textContent = 'Mengambil lokasi…';
    els.locAccuracy.textContent = 'GPS';
    els.locHint.textContent = 'Mohon izinkan akses lokasi pada browser.';
    els.locFill.style.width = '0%';
    els.locFill.style.background = '';
    els.locFill.style.display = 'none';
    els.reviewPhoto.textContent = '—';
    els.reviewGeo.textContent = '—';
    els.selfiePreview.removeAttribute('src');
    els.selfieBox.classList.remove('has-photo', 'is-active');
    els.selfieCapture.classList.add('hidden');
    els.selfieRetake.classList.add('hidden');
    els.selfieStart.classList.remove('hidden');
    els.next1.disabled = true;
    els.submitAbsen.disabled = true;
    els.submitAbsen.textContent = 'Kirim absensi';

    els.modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    goStep(1);
  }

  function closeModal() {
    els.modal.classList.add('hidden');
    document.body.style.overflow = '';
    stopSelfieCamera();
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

    if (step === 1) {
      els.next1.disabled = !state.photo;
      if (state.photo) {
        showSelfiePreview();
      } else {
        startSelfieCamera(true);
      }
      if (!state.selfiePosition) refreshSelfieLocation();
    } else if (step === 2) {
      stopSelfieCamera();
      els.reviewPhoto.textContent = state.photo ? 'Siap dikirim' : '—';
      els.reviewGeo.textContent = state.selfiePosition
        ? formatCoord(state.selfiePosition.coords.latitude, state.selfiePosition.coords.longitude)
        : '—';
      refreshModalLocation();
    }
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
  els.back3.addEventListener('click', () => goStep(1));

  function setStatus(node, message, kind = '') {
    node.textContent = message;
    node.className = `status-line${kind ? ` ${kind}` : ''}`;
  }

  async function refreshSelfieLocation() {
    if (!navigator.geolocation) {
      els.selfieGeo.textContent = 'Lokasi: browser tidak mendukung GPS.';
      els.selfieGeo.className = 'coord-line err';
      return;
    }
    els.selfieGeo.textContent = 'Lokasi: mengambil koordinat…';
    els.selfieGeo.className = 'coord-line';
    try {
      const pos = await position();
      state.selfiePosition = pos;
      const coords = pos.coords;
      const distance = distanceToOffice(coords.latitude, coords.longitude);
      const parts = [
        formatCoord(coords.latitude, coords.longitude),
        `±${Math.round(coords.accuracy || 0)} m`,
      ];
      if (distance !== null) parts.push(`${formatDistance(distance)} dari kantor`);
      els.selfieGeo.textContent = `Lokasi: ${parts.join(' · ')}`;
      els.selfieGeo.className = 'coord-line ok';
    } catch (error) {
      state.selfiePosition = null;
      els.selfieGeo.textContent = `Lokasi: ${geoErrorMessage(error)}`;
      els.selfieGeo.className = 'coord-line err';
    }
  }

  function drawSelfieWatermark(ctx, canvas, pos) {
    const width = canvas.width;
    const height = canvas.height;
    const pad = Math.max(10, Math.round(width * 0.025));
    const lines = [];
    if (pos) {
      lines.push(`Lokasi: ${formatCoord(pos.coords.latitude, pos.coords.longitude)}`);
      lines.push(`Akurasi ±${Math.round(pos.coords.accuracy || 0)} m · ${formatClock()}`);
    } else {
      lines.push(`Lokasi belum tersedia · ${formatClock()}`);
    }
    lines.push('AbsenKu · selfie kehadiran');

    const font = Math.max(12, Math.round(width * 0.026));
    ctx.font = `600 ${font}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.textBaseline = 'top';
    const block = lines.length * font * 1.4 + pad * 1.5;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
    ctx.fillRect(0, height - block, width, block);
    ctx.fillStyle = '#ffffff';
    lines.forEach((line, index) => {
      ctx.fillText(line, pad, height - block + pad * 0.75 + index * font * 1.4, width - pad * 2);
    });
  }

  /* ------------------------------ Selfie ------------------------------ */

  async function startSelfieCamera(silent = false) {
    if (state.selfieStream || state.photo || state.selfieStarting) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus(els.selfieStatus, 'Kamera tidak didukung. Gunakan unggah foto di bawah.', 'err');
      return;
    }
    state.selfieStarting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 960 } },
      });
      if (els.modal.classList.contains('hidden') || state.step !== 1 || state.photo) {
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
    } finally {
      state.selfieStarting = false;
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
    els.next1.disabled = false;
    setStatus(els.selfieStatus, 'Selfie siap. Lanjut untuk mengirim absensi.', 'ok');
  }

  async function captureSelfie() {
    const video = els.selfieVideo;
    if (!state.selfieStream || !video.videoWidth) {
      setStatus(els.selfieStatus, 'Kamera belum siap. Tunggu sebentar lalu coba lagi.', 'err');
      return;
    }
    if (!state.selfiePosition) {
      setStatus(els.selfieStatus, 'Menunggu koordinat GPS untuk dicetak pada foto…', '');
      await refreshSelfieLocation();
    }
    const maxWidth = 800;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const canvas = els.selfieCanvas;
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    drawSelfieWatermark(ctx, canvas, state.selfiePosition);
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
    els.next1.disabled = true;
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
        drawSelfieWatermark(ctx, canvas, state.selfiePosition);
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
      if (state.step !== 2 || els.modal.classList.contains('hidden')) return;
      updateMainDistance(pos);
      renderModalLocation(pos);
    } catch (error) {
      if (state.step !== 2 || els.modal.classList.contains('hidden')) return;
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
    els.submitAbsen.disabled = !(state.photo && inside && !state.busy);
  }

  els.locRefresh.addEventListener('click', refreshModalLocation);

  /* ------------------------------ Submit ------------------------------ */

  async function submitAttendance() {
    if (state.busy) return;
    if (!state.photo) {
      setStatus(els.locStatus, 'Selfie belum diambil.', 'err');
      goStep(1);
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

  /* ------------------------------ Layanan ----------------------------- */

  const SERVICE_META = {
    leave: {
      eyebrow: 'Cuti & izin',
      title: 'Cuti',
      endpoint: '/api/leaves',
      empty: 'Belum ada pengajuan cuti.',
    },
    overtime: {
      eyebrow: 'Lembur',
      title: 'Lembur',
      endpoint: '/api/overtime',
      empty: 'Belum ada pengajuan lembur.',
    },
    trip: {
      eyebrow: 'Dinas luar',
      title: 'Dinas Luar',
      endpoint: '/api/trips',
      empty: 'Belum ada pengajuan dinas luar.',
    },
    payslip: {
      eyebrow: 'Penggajian',
      title: 'Slip Gaji',
      endpoint: '/api/payslips',
      empty: 'Belum ada slip gaji yang dipublikasikan.',
    },
  };

  const LEAVE_TYPES = {
    annual: 'Cuti tahunan',
    sick: 'Sakit',
    permission: 'Izin',
    other: 'Lainnya',
  };

  let activeService = 'leave';

  function serverToday() {
    return state.status?.today?.day || new Date().toISOString().slice(0, 10);
  }

  function dayRange(startDay, endDay) {
    if (!startDay) return '—';
    if (!endDay || endDay === startDay) return formatDayLong(startDay);
    return `${formatDayLong(startDay)} – ${formatDayLong(endDay)}`;
  }

  function statusBadge(status) {
    const map = {
      pending: ['warn', 'Menunggu'],
      approved: ['success', 'Disetujui'],
      rejected: ['danger', 'Ditolak'],
    };
    const [kind, text] = map[status] || ['neutral', status || '—'];
    return el('span', `badge-sm ${kind}`, text);
  }

  const REQUEST_FORMS = {
    leave: {
      submit: 'Ajukan cuti',
      fields: [
        {
          name: 'type',
          label: 'Jenis',
          type: 'select',
          value: 'annual',
          options: Object.entries(LEAVE_TYPES).map(([value, label]) => ({ value, label })),
        },
        { name: 'start_day', label: 'Tanggal mulai', type: 'date', required: true },
        { name: 'end_day', label: 'Tanggal selesai', type: 'date', required: true },
        { name: 'reason', label: 'Alasan', type: 'textarea', required: true, rows: 3 },
      ],
    },
    overtime: {
      submit: 'Ajukan lembur',
      fields: [
        { name: 'day', label: 'Tanggal lembur', type: 'date', required: true },
        { name: 'start_time', label: 'Jam mulai', type: 'time', required: true, value: '17:00' },
        { name: 'end_time', label: 'Jam selesai', type: 'time', required: true, value: '19:00' },
        { name: 'reason', label: 'Alasan', type: 'textarea', required: true, rows: 3 },
      ],
    },
    trip: {
      submit: 'Ajukan dinas luar',
      fields: [
        { name: 'start_day', label: 'Tanggal mulai', type: 'date', required: true },
        { name: 'end_day', label: 'Tanggal selesai', type: 'date', required: true },
        { name: 'destination', label: 'Tujuan', type: 'text', required: true },
        { name: 'purpose', label: 'Keperluan', type: 'textarea', required: true, rows: 3 },
      ],
    },
  };

  function buildServiceForm(kind, onDone) {
    const config = REQUEST_FORMS[kind];
    const form = el('form', 'request-form');
    const today = serverToday();

    for (const field of config.fields) {
      const label = el('label', 'field');
      label.append(el('span', null, field.label));
      let input;
      if (field.type === 'select') {
        input = el('select');
        for (const option of field.options || []) {
          const opt = el('option', null, option.label);
          opt.value = option.value;
          input.append(opt);
        }
      } else if (field.type === 'textarea') {
        input = el('textarea');
        input.rows = field.rows || 3;
      } else {
        input = el('input');
        input.type = field.type;
      }
      input.name = field.name;
      if (field.required) input.required = true;
      input.value = field.value ?? (field.type === 'date' ? today : '');
      if (field.type === 'date') input.min = '';
      label.append(input);
      form.append(label);
    }

    const error = el('p', 'form-error hidden');
    const actions = el('div', 'modal-actions');
    const submit = el('button', 'btn btn-primary', config.submit);
    submit.type = 'submit';
    actions.append(el('span'), submit);
    form.append(error, actions);

        form.addEventListener('submit', async (event) => {
      event.preventDefault();
      error.classList.add('hidden');
      const data = Object.fromEntries(new FormData(form).entries());
      submit.disabled = true;
      submit.textContent = 'Mengirim...';
      try {
        const result = await api(SERVICE_META[kind].endpoint, { method: 'POST', body: data });
        toast(result.message || 'Pengajuan dikirim.', 'success');
        form.reset();
        form.querySelectorAll('input[type="date"]').forEach((inp) => { if (!inp.value) inp.value = serverToday(); });
        if (typeof onDone === 'function') await onDone();
        else if (typeof loadServicePage === 'function') await loadServicePage(kind);
      } catch (err) {
        if (err.status === 401) {
          showLogin();
          return;
        }
        error.textContent = err.message;
        error.classList.remove('hidden');
      } finally {
        submit.disabled = false;
        submit.textContent = config.submit;
      }
    });
    return form;
  }

  function renderRequestList(items, kind) {
    if (!items.length) return el('p', 'empty-state', SERVICE_META[kind].empty);
    const wrap = el('div', 'request-list');

    for (const item of items) {
      const card = el('div', 'request-item');
      const head = el('div', 'request-head');

      let title = '';
      let subtitle = '';
      if (kind === 'leave') {
        title = LEAVE_TYPES[item.type] || item.type;
        subtitle = dayRange(item.start_day, item.end_day);
      } else if (kind === 'overtime') {
        title = `Lembur · ${formatDayLong(item.day)}`;
        subtitle = `${item.start_time} – ${item.end_time}`;
      } else if (kind === 'trip') {
        title = `Dinas luar · ${item.destination}`;
        subtitle = dayRange(item.start_day, item.end_day);
      }

      head.append(el('strong', null, title));
      head.append(statusBadge(item.status));
      card.append(head);
      if (subtitle) card.append(el('p', 'request-meta', subtitle));

      const detail =
        kind === 'leave'
          ? item.reason
          : kind === 'overtime'
            ? item.reason
            : item.purpose;
      if (detail) card.append(el('p', 'request-text', detail));
      if (item.admin_note) {
        card.append(el('p', 'request-note', `Catatan admin: ${item.admin_note}`));
      }
      wrap.append(card);
    }

    return wrap;
  }

  function renderPayslips(items) {
    if (!items.length) return el('p', 'empty-state', SERVICE_META.payslip.empty);
    const wrap = el('div', 'request-list');

    for (const item of items) {
      const card = el('div', 'request-item payslip-item');
      const head = el('div', 'request-head');
      head.append(el('strong', null, formatPeriod(item.period)));
      head.append(el('span', 'payroll-net', formatRupiah(item.net_salary)));
      card.append(head);

      const rows = [
        ['Gaji pokok', item.base_salary],
        ['Tunjangan', item.allowances],
        ['Upah lembur', item.overtime_pay],
        ['Potongan', item.deductions],
      ];
      const details = el('dl', 'payroll-details');
      for (const [label, value] of rows) {
        details.append(el('dt', null, label));
        details.append(el('dd', null, formatRupiah(value)));
      }
      card.append(details);
      if (item.note) card.append(el('p', 'request-note', item.note));
      wrap.append(card);
    }

    return wrap;
  }

  /* ------------------------------ Chat internal (floating + media + call) ----------------------------- */
  const chatMessagesEl = document.getElementById('chatMessages');
  const chatForm = document.getElementById('chatForm');
  const chatInput = document.getElementById('chatInput');
  const chatSend = document.getElementById('chatSend');
  const chatFab = document.getElementById('chatFab');
  const chatPanel = document.getElementById('chatPanel');
  const chatPanelClose = document.getElementById('chatPanelClose');
  const chatFabBadge = document.getElementById('chatFabBadge');
  const chatAttachBtn = document.getElementById('chatAttachBtn');
  const chatImageInput = document.getElementById('chatImageInput');
  const chatImagePreview = document.getElementById('chatImagePreview');
  const chatImagePreviewImg = document.getElementById('chatImagePreviewImg');
  const chatImageCancel = document.getElementById('chatImageCancel');
  const chatCallAudioBtn = document.getElementById('chatCallAudio');
  const chatCallVideoBtn = document.getElementById('chatCallVideo');
  const chatCallArea = document.getElementById('chatCallArea');
  const chatRemoteVideo = document.getElementById('chatRemoteVideo');
  const chatLocalVideo = document.getElementById('chatLocalVideo');
  const chatCallStatus = document.getElementById('chatCallStatus');
  const chatCallName = document.getElementById('chatCallName');
  const chatCallAccept = document.getElementById('chatCallAccept');
  const chatCallHangup = document.getElementById('chatCallHangup');
  const chatCallPlaceholder = document.getElementById('chatCallPlaceholder');
  let chatLastId = 0;
  let chatTimer = null;
  let chatOpen = false;
  let chatUnread = 0;
  let pendingImageData = '';

  // --- signaling/call state ---
  let pc = null;
  let localStream = null;
  let remoteStream = null;
  let currentCall = null; // { id, mode, incoming, from }
  let pendingIce = [];
  const seenSignalIds = new Set();

  function isSignal(kind) { return typeof kind === 'string' && kind.startsWith('call_'); }
  function chatVisible() { return chatOpen && !els.appView.classList.contains('hidden'); }

  function setChatOpen(open) {
    chatOpen = !!open;
    if (chatPanel) {
      chatPanel.classList.toggle('hidden', !chatOpen);
      chatPanel.setAttribute('aria-hidden', String(!chatOpen));
    }
    if (chatFab) {
      chatFab.classList.toggle('is-open', chatOpen);
      chatFab.setAttribute('aria-expanded', String(chatOpen));
    }
    if (chatOpen) {
      chatUnread = 0;
      renderChatBadge();
      window.__chatNeedsReload = false;
      chatLastId = 0; // full reload for simplicity/correctness
      loadChat({ append: false }).then(() => startChatPolling());
      setTimeout(() => chatInput && chatInput.focus(), 120);
    } else {
      stopChatPolling();
    }
  }

  function renderChatBadge() {
    if (!chatFabBadge) return;
    chatFabBadge.textContent = chatUnread > 9 ? '9+' : String(chatUnread);
    chatFabBadge.classList.toggle('hidden', chatUnread <= 0);
  }

  function scrollChatBottom() { if (chatMessagesEl) chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight; }

  function callLogText(m) {
    const mine = m.sender_role === 'employee';
    const mode = (safeJson(m.attachment)?.mode === 'video') ? 'Video call' : 'Panggilan suara';
    if (m.kind === 'call_offer') return mine ? `?? ${mode} dimulai` : `?? ${mode} masuk`;
    if (m.kind === 'call_answer') return '? Panggilan tersambung';
    if (m.kind === 'call_reject') return '? Panggilan ditolak';
    if (m.kind === 'call_end') return '?? Panggilan berakhir';
    return '?? Panggilan';
  }

  function safeJson(v) { try { return JSON.parse(v || ''); } catch { return null; } }

  function handleIncomingItems(items, { initial = false } = {}) {
    if (!items || !items.length) return;
    let added = 0;
    const wasNearBottom = chatMessagesEl ? (chatMessagesEl.scrollHeight - chatMessagesEl.scrollTop - chatMessagesEl.clientHeight < 80) : true;
    // remove empty state if present
    const empty = chatMessagesEl && chatMessagesEl.querySelector('.empty-state');
    if (empty && items.some((m) => !isSignal(m.kind) || true)) empty.remove();
    // if first paint of real messages, clear "memuat"
    if (chatMessagesEl && chatMessagesEl.children.length === 1 && chatMessagesEl.querySelector('.empty-state') && items.length) {
      chatMessagesEl.replaceChildren();
    }
    for (const m of items) {
      if (m.id > chatLastId) chatLastId = m.id;
      if (isSignal(m.kind)) handleSignal(m);
      // render visible messages (skip ICE spam)
      const hideMsg = m.kind === 'call_ice';
      if (!hideMsg && chatMessagesEl && !chatMessagesEl.querySelector(`[data-mid="${m.id}"]`)) {
        // ensure empty state removed
        const es = chatMessagesEl.querySelector('.empty-state');
        if (es) es.remove();
        const mine = m.sender_role === 'employee';
        const wrap = el('div', 'chat-msg ' + (m.sender_role === 'admin' ? 'is-admin' : 'is-employee') + (mine ? ' is-mine' : ''));
        wrap.dataset.mid = String(m.id);
        const meta = el('div', 'chat-meta');
        meta.append(el('strong', null, m.sender_role === 'admin' ? (m.sender_name || 'Admin') : (m.sender_name || 'Karyawan')));
        const time = (m.created_at || '').replace('T', ' ').slice(0, 16);
        meta.append(el('span', null, time));
        const bubble = el('div', 'chat-bubble');
        if (m.kind === 'image' && m.attachment) {
          if (m.body && m.body !== '[Gambar]') bubble.append(el('div', 'chat-text', m.body));
          const img = document.createElement('img');
          img.src = m.attachment; img.alt = 'Gambar'; img.className = 'chat-image'; img.loading = 'lazy';
          img.addEventListener('click', () => { try { window.open(m.attachment, '_blank'); } catch {} });
          bubble.append(img);
        } else if (isSignal(m.kind)) {
          bubble.append(el('span', 'chat-call-log', callLogText(m)));
        } else {
          bubble.append(el('span', null, m.body || ''));
        }
        wrap.append(meta, bubble);
        chatMessagesEl.append(wrap);
        added++;
      }
    }
    if (added && (wasNearBottom || initial)) scrollChatBottom();
    if (added && !chatVisible() && !initial) {
      // count only messages from admin
      const fromAdmin = items.filter((m) => m.sender_role === 'admin' && !isSignal(m.kind));
      if (fromAdmin.length) { chatUnread += fromAdmin.length; renderChatBadge(); }
    }
  }

  async function loadChat({ append = false } = {}) {
    if (!chatMessagesEl) return;
    try {
      const qs = append && chatLastId ? ('?since_id=' + encodeURIComponent(chatLastId)) : '';
      const data = await api('/api/chat' + qs);
      const items = Array.isArray(data.items) ? data.items : [];
      if (!append) {
        chatLastId = 0;
        chatMessagesEl.replaceChildren();
        if (!items.length) {
          chatMessagesEl.replaceChildren(el('p', 'empty-state', 'Belum ada pesan. Mulai percakapan dengan admin.'));
          return;
        }
        handleIncomingItems(items, { initial: true });
      } else {
        handleIncomingItems(items, { initial: false });
      }
    } catch (err) {
      if (err.status === 401) { showLogin(); return; }
      if (!append) chatMessagesEl.replaceChildren(el('p', 'empty-state', err.message));
    }
  }

  async function sendChatPayload(payload) {
    if (chatSend) chatSend.disabled = true;
    try {
      await api('/api/chat', { method: 'POST', body: payload });
      if (payload.kind === 'text' || !payload.kind) { if (chatInput) chatInput.value = ''; }
      if (payload.kind === 'image') clearPendingImage();
      await loadChat({ append: true });
    } catch (err) {
      if (err.status === 401) { showLogin(); return; }
      toast(err.message, 'error');
    } finally {
      if (chatSend) chatSend.disabled = false;
      if (chatInput) chatInput.focus();
    }
  }

  async function sendChat(body) {
    const text = String(body || '').trim();
    if (pendingImageData) {
      await sendChatPayload({ kind: 'image', body: text || '[Gambar]', attachment: pendingImageData });
      return;
    }
    if (!text) return;
    await sendChatPayload({ kind: 'text', body: text });
  }

  function clearPendingImage() {
    pendingImageData = '';
    if (chatImageInput) chatImageInput.value = '';
    if (chatImagePreview) chatImagePreview.classList.add('hidden');
    if (chatImagePreviewImg) chatImagePreviewImg.src = '';
  }

  function handleImagePick(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast('File harus berupa gambar.', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1280;
        let w = img.width, h = img.height;
        if (w > max || h > max) { const s = max / Math.max(w, h); w = Math.round(w*s); h = Math.round(h*s); }
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        pendingImageData = c.toDataURL('image/jpeg', 0.78);
        if (chatImagePreviewImg) chatImagePreviewImg.src = pendingImageData;
        if (chatImagePreview) chatImagePreview.classList.remove('hidden');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  // --- WebRTC (polling signaling via chat messages) ---
  let rtcConfigCache = null;
  async function getRtcConfig() {
    if (rtcConfigCache) return rtcConfigCache;
    try {
      const data = await api('/api/rtc-config');
      if (data && Array.isArray(data.iceServers) && data.iceServers.length) {
        rtcConfigCache = { iceServers: data.iceServers };
        return rtcConfigCache;
      }
    } catch {}
    rtcConfigCache = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
    return rtcConfigCache;
  }

  async function ensurePeer() {
    if (pc) return pc;
    const cfg = await getRtcConfig();
    pc = new RTCPeerConnection(cfg);
    remoteStream = new MediaStream();
    if (chatRemoteVideo) chatRemoteVideo.srcObject = remoteStream;
    pc.ontrack = (ev) => { ev.streams[0]?.getTracks().forEach((t) => remoteStream.addTrack(t)); };
    pc.onicecandidate = (ev) => {
      if (ev.candidate && currentCall) {
        api('/api/chat', { method: 'POST', body: { kind: 'call_ice', body: '[ice]', attachment: JSON.stringify({ callId: currentCall.id, candidate: ev.candidate }) } }).catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (!pc) return;
      if (pc.connectionState === 'connected') setCallStatus('Tersambung');
      if (['disconnected','failed','closed'].includes(pc.connectionState)) endCallLocal(false);
    };
    return pc;
  }

  async function startLocalMedia(mode) {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: mode === 'video' });
    if (chatLocalVideo) { chatLocalVideo.srcObject = localStream; chatLocalVideo.muted = true; }
    const peer = await ensurePeer();
    localStream.getTracks().forEach((t) => peer.addTrack(t, localStream));
    if (chatLocalVideo) chatLocalVideo.classList.toggle('hidden', mode !== 'video');
  }

  function setCallStatus(text) { if (chatCallStatus) chatCallStatus.textContent = text; }
  function showCallUI(show) { if (chatCallArea) chatCallArea.classList.toggle('hidden', !show); }
  function isVideoCall() { return currentCall?.mode === 'video'; }

  async function startCall(mode) {
    if (currentCall) { toast('Panggilan sedang berlangsung.', 'error'); return; }
    try {
      currentCall = { id: 'c' + Date.now() + Math.random().toString(16).slice(2), mode, incoming: false, from: 'self' };
      showCallUI(true);
      setCallStatus('Memanggil admin...');
      if (chatCallName) chatCallName.textContent = 'Admin';
      if (chatCallAccept) chatCallAccept.classList.add('hidden');
      if (chatCallPlaceholder) chatCallPlaceholder.classList.remove('hidden');
      await startLocalMedia(mode);
      const peer = await ensurePeer();
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      await api('/api/chat', { method: 'POST', body: { kind: 'call_offer', body: mode === 'video' ? '[Video call]' : '[Panggilan suara]', attachment: JSON.stringify({ callId: currentCall.id, mode, sdp: offer }) } });
      loadChat({ append: true });
    } catch (err) {
      console.error(err);
      toast('Gagal memulai panggilan. Izinkan akses mikrofon/kamera.', 'error');
      endCallLocal(false);
    }
  }

  async function acceptIncomingCall() {
    if (!currentCall || !currentCall.incoming) return;
    try {
      if (chatCallAccept) chatCallAccept.classList.add('hidden');
      setCallStatus('Menghubungkan...');
      await startLocalMedia(currentCall.mode);
      const offer = currentCall.offer;
      const peer = await ensurePeer();
      await peer.setRemoteDescription(new RTCSessionDescription(offer));
      for (const ice of pendingIce) { try { await peer.addIceCandidate(new RTCIceCandidate(ice)); } catch {} }
      pendingIce = [];
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      await api('/api/chat', { method: 'POST', body: { kind: 'call_answer', body: '[Jawab]', attachment: JSON.stringify({ callId: currentCall.id, sdp: answer }) } });
      loadChat({ append: true });
    } catch (err) {
      console.error(err);
      toast('Gagal menerima panggilan.', 'error');
      endCallLocal(true);
    }
  }

  function endCallLocal(notify) {
    if (notify && currentCall) {
      api('/api/chat', { method: 'POST', body: { kind: 'call_end', body: '[Akhiri]', attachment: JSON.stringify({ callId: currentCall.id }) } }).catch(() => {});
    }
    if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
    if (remoteStream) { remoteStream.getTracks().forEach((t) => t.stop()); remoteStream = null; }
    if (pc) { try { pc.close(); } catch {} pc = null; }
    if (chatRemoteVideo) chatRemoteVideo.srcObject = null;
    if (chatLocalVideo) { chatLocalVideo.srcObject = null; chatLocalVideo.classList.add('hidden'); }
    currentCall = null;
    pendingIce = [];
    showCallUI(false);
    if (chatCallAccept) chatCallAccept.classList.add('hidden');
  }

  function handleSignal(m) {
    if (!isSignal(m.kind) || seenSignalIds.has(m.id)) return;
    seenSignalIds.add(m.id);
    // only act on signals from the other side for incoming call UI
    const fromOther = m.sender_role !== 'employee';
    const payload = safeJson(m.attachment) || {};

    if (m.kind === 'call_offer' && fromOther) {
      // ignore if already in call
      if (currentCall) return;
      currentCall = { id: payload.callId, mode: payload.mode || 'audio', incoming: true, from: m.sender_name || 'Admin', offer: payload.sdp };
      showCallUI(true);
      setCallStatus((currentCall.mode === 'video' ? 'Video call' : 'Panggilan suara') + ' masuk...');
      if (chatCallName) chatCallName.textContent = m.sender_name || 'Admin';
      if (chatCallAccept) chatCallAccept.classList.remove('hidden');
      if (!chatOpen) { chatUnread += 1; renderChatBadge(); toast('Panggilan masuk dari admin. Buka chat untuk menjawab.', 'info'); }
      return;
    }
    if (!currentCall || (payload.callId && currentCall.id && payload.callId !== currentCall.id)) {
      // still allow end/reject cleanup for same call
      if ((m.kind === 'call_end' || m.kind === 'call_reject') && currentCall && payload.callId === currentCall.id) {
        setCallStatus(m.kind === 'call_reject' ? 'Panggilan ditolak' : 'Panggilan berakhir');
        setTimeout(() => endCallLocal(false), 800);
      }
      return;
    }
    if (m.kind === 'call_answer' && fromOther) {
      if (pc && payload.sdp) {
        pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).then(async () => {
          for (const ice of pendingIce) { try { await pc.addIceCandidate(new RTCIceCandidate(ice)); } catch {} }
          pendingIce = [];
          setCallStatus('Tersambung');
        }).catch(console.error);
      }
      return;
    }
    if (m.kind === 'call_ice' && fromOther) {
      if (payload.candidate) {
        if (pc && pc.remoteDescription) pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
        else pendingIce.push(payload.candidate);
      }
      return;
    }
    if ((m.kind === 'call_end' || m.kind === 'call_reject') && fromOther) {
      setCallStatus(m.kind === 'call_reject' ? 'Panggilan ditolak' : 'Panggilan berakhir');
      setTimeout(() => endCallLocal(false), 800);
    }
  }

  // --- bindings ---
  if (chatFab) chatFab.addEventListener('click', () => setChatOpen(!chatOpen));
  if (chatPanelClose) chatPanelClose.addEventListener('click', () => setChatOpen(false));

  if (chatForm) {
    chatForm.addEventListener('submit', (e) => { e.preventDefault(); sendChat(chatInput ? chatInput.value : ''); });
  }
  if (chatAttachBtn && chatImageInput) chatAttachBtn.addEventListener('click', () => chatImageInput.click());
  if (chatImageInput) chatImageInput.addEventListener('change', () => handleImagePick(chatImageInput.files && chatImageInput.files[0]));
  if (chatImageCancel) chatImageCancel.addEventListener('click', clearPendingImage);
  if (chatCallAudioBtn) chatCallAudioBtn.addEventListener('click', () => startCall('audio'));
  if (chatCallVideoBtn) chatCallVideoBtn.addEventListener('click', () => startCall('video'));
  if (chatCallAccept) chatCallAccept.addEventListener('click', acceptIncomingCall);
  if (chatCallHangup) chatCallHangup.addEventListener('click', () => {
    if (currentCall && currentCall.incoming && pc == null) {
      // reject
      api('/api/chat', { method: 'POST', body: { kind: 'call_reject', body: '[Tolak]', attachment: JSON.stringify({ callId: currentCall.id }) } }).catch(() => {});
      endCallLocal(false);
    } else {
      endCallLocal(true);
    }
  });

  function startChatPolling() {
    stopChatPolling();
    chatTimer = setInterval(() => loadChat({ append: true }), 4000);
  }
  function stopChatPolling() { if (chatTimer) { clearInterval(chatTimer); chatTimer = null; } }

  // Poll in background for badge when app visible but chat closed
  let chatBgTimer = null;
  function startChatBackgroundPoll() {
    if (chatBgTimer) return;
    chatBgTimer = setInterval(() => {
      if (!state.employee) return;
      if (chatVisible()) return; // foreground poll handles it
      const qs = chatLastId ? ('?since_id=' + encodeURIComponent(chatLastId)) : '';
      api('/api/chat' + qs).then((data) => {
        const items = Array.isArray(data.items) ? data.items : [];
        if (!items.length) return;
        for (const m of items) {
          if (m.id > chatLastId) chatLastId = m.id;
          if (isSignal(m.kind)) handleSignal(m);
          else if (m.sender_role === 'admin' && !isSignal(m.kind)) { chatUnread += 1; }
        }
        renderChatBadge();
        window.__chatNeedsReload = true;
      }).catch(() => {});
    }, 6000);
  }
  function stopChatBackgroundPoll() { if (chatBgTimer) { clearInterval(chatBgTimer); chatBgTimer = null; } }



  /* ------------------------------ Berita / pasar ----------------------------- */

  function fmtNum(n, digits = 2) {
    const num = Number(n);
    if (!Number.isFinite(num)) return '-';
    return num.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function fmtPct(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return '-';
    const sign = num > 0 ? '+' : '';
    return `${sign}${num.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  }

  function changeTone(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || Math.abs(num) < 0.001) return 'neutral';
    return num > 0 ? 'up' : 'down';
  }

  function renderWeather(weather) {
    const wrap = document.getElementById('newsWeather');
    const badge = document.getElementById('newsWeatherBadge');
    const loc = document.getElementById('newsWeatherLoc');
    if (!wrap) return;
    if (loc) loc.textContent = weather?.location || 'Sekitar kantor';
    if (!weather || !weather.ok) {
      if (badge) { badge.textContent = 'Tidak tersedia'; badge.className = 'badge badge-warn'; }
      wrap.replaceChildren(el('p', 'empty-state', weather?.error || 'Cuaca tidak dapat dimuat.'));
      return;
    }
    if (badge) { badge.textContent = weather.condition || 'Cuaca'; badge.className = 'badge badge-ok'; }
    wrap.replaceChildren();
    const main = el('div', 'weather-main');
    main.append(el('div', 'weather-temp', `${fmtNum(weather.temperature, 1)}°C`));
    main.append(el('div', 'weather-cond', weather.condition || '-'));
    wrap.append(main);
    const meta = el('div', 'weather-meta');
    const items = [
      ['Terasa', `${fmtNum(weather.feelsLike, 1)}°C`],
      ['Kelembapan', `${fmtNum(weather.humidity, 0)}%`],
      ['Angin', `${fmtNum(weather.wind, 1)} km/j`],
    ];
    for (const [k, v] of items) {
      const it = el('div', 'weather-meta-item');
      it.append(el('span', 'muted small', k));
      it.append(el('strong', null, v));
      meta.append(it);
    }
    wrap.append(meta);
    wrap.append(el('p', 'muted small', `Sumber: ${weather.source || 'Open-Meteo'}`));
  }

  function renderMarketList(containerId, items) {
    const wrap = document.getElementById(containerId);
    if (!wrap) return;
    wrap.replaceChildren();
    if (!items || !items.length) {
      wrap.replaceChildren(el('p', 'empty-state', 'Data tidak tersedia.'));
      return;
    }
    for (const item of items) {
      const row = el('div', 'market-row');
      const left = el('div', 'market-left');
      left.append(el('strong', 'market-name', item.label || item.name || item.symbol || '-'));
      left.append(el('span', 'muted small', item.name && item.name !== item.label ? item.name : (item.symbol || '')));
      row.append(left);

      const right = el('div', 'market-right');
      if (!item.ok) {
        right.append(el('span', 'market-price', '-'));
        right.append(el('span', 'market-change neutral', item.error || 'Tidak tersedia'));
      } else {
        const cur = item.currency === 'IDR' ? 'Rp ' : (item.currency ? item.currency + ' ' : '');
        const priceDigits = item.currency === 'IDR' ? 2 : 2;
        right.append(el('span', 'market-price', `${cur}${fmtNum(item.price, priceDigits)}`));
        const ch = el('span', `market-change ${changeTone(item.changePercent)}`, `${fmtPct(item.changePercent)}`);
        right.append(ch);
        if (item.signal?.label) {
          right.append(el('span', `signal-pill ${item.signal.tone || 'neutral'}`, item.signal.label));
        }
      }
      row.append(right);
      wrap.append(row);
    }
  }

  function renderAnalysis(data) {
    const wrap = document.getElementById('newsAnalysis');
    const disclaimer = document.getElementById('newsDisclaimer');
    const updated = document.getElementById('newsUpdated');
    if (!wrap) return;
    wrap.replaceChildren();
    const a = data?.analysis;
    if (!a) {
      wrap.replaceChildren(el('p', 'empty-state', 'Analisa belum tersedia.'));
      return;
    }
    wrap.append(el('p', 'analysis-summary', a.summary || 'Tidak ada ringkasan.'));

    const cols = el('div', 'analysis-cols');
    const upBox = el('div', 'analysis-box');
    upBox.append(el('h4', 'analysis-title up', 'Menguat'));
    if (a.gainers && a.gainers.length) {
      const ul = el('ul', 'analysis-list');
      for (const g of a.gainers) { ul.append(el('li', null, `${g.label} (${fmtPct(g.changePercent)})`)); }
      upBox.append(ul);
    } else {
      upBox.append(el('p', 'muted small', 'Belum ada yang menonjol naik.'));
    }

    const downBox = el('div', 'analysis-box');
    downBox.append(el('h4', 'analysis-title down', 'Melemah'));
    if (a.losers && a.losers.length) {
      const ul = el('ul', 'analysis-list');
      for (const g of a.losers) { ul.append(el('li', null, `${g.label} (${fmtPct(g.changePercent)})`)); }
      downBox.append(ul);
    } else {
      downBox.append(el('p', 'muted small', 'Belum ada yang menonjol turun.'));
    }

    cols.append(upBox, downBox);
    wrap.append(cols);
    if (disclaimer) disclaimer.textContent = a.disclaimer || '';
    if (updated) updated.textContent = data.generatedAt ? `Diperbarui: ${formatClock(new Date(data.generatedAt))}` : '';
  }

  async function loadNews() {
    const weatherEl = document.getElementById('newsWeather');
    if (weatherEl) weatherEl.replaceChildren(el('p', 'empty-state', 'Memuat cuaca...'));
    ['newsCommodities','newsIndo','newsUS'].forEach((id) => {
      const n = document.getElementById(id); if (n) n.replaceChildren(el('p', 'empty-state', 'Memuat data...'));
    });
    const analysisEl = document.getElementById('newsAnalysis');
    if (analysisEl) analysisEl.replaceChildren(el('p', 'empty-state', 'Memuat analisa...'));
    try {
      const data = await api('/api/news');
      renderWeather(data.weather);
      renderMarketList('newsCommodities', data.commodities || []);
      renderMarketList('newsIndo', data.indoStocks || []);
      renderMarketList('newsUS', data.usStocks || []);
      renderAnalysis(data);
    } catch (error) {
      if (error.status === 401) { showLogin(); return; }
      if (weatherEl) weatherEl.replaceChildren(el('p', 'empty-state', error.message));
      ['newsCommodities','newsIndo','newsUS'].forEach((id) => {
        const n = document.getElementById(id); if (n) n.replaceChildren(el('p', 'empty-state', 'Gagal memuat.'));
      });
      if (analysisEl) analysisEl.replaceChildren(el('p', 'empty-state', error.message));
    }
  }

  /* ------------------------------ Catatan pengeluaran ------------------------ */

  function renderExpenseList(items) {
    const wrap = document.getElementById('expenseList');
    if (!wrap) return;
    wrap.replaceChildren();
    if (!items || !items.length) {
      wrap.replaceChildren(el('p', 'empty-state', 'Belum ada catatan pengeluaran.'));
      return;
    }
    for (const item of items) {
      const row = el('div', 'expense-item');
      const left = el('div', 'expense-left');
      left.append(el('strong', 'expense-cat', item.category || 'Lainnya'));
      const meta = [formatDayLong(item.day)];
      if (item.note) meta.push(item.note);
      left.append(el('span', 'muted small', meta.join(' · ')));
      row.append(left);

      const right = el('div', 'expense-right');
      right.append(el('strong', 'expense-amount', formatRupiah(item.amount)));
      const del = el('button', 'icon-btn expense-del', '');
      del.type = 'button';
      del.title = 'Hapus';
      del.setAttribute('aria-label', 'Hapus catatan');
      del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
      del.addEventListener('click', async () => {
        if (!confirm('Hapus catatan pengeluaran ini?')) return;
        try {
          await api(`/api/expenses/${item.id}`, { method: 'DELETE' });
          toast('Catatan dihapus.', 'success');
          await loadExpenses();
        } catch (err) {
          if (err.status === 401) { showLogin(); return; }
          toast(err.message, 'error');
        }
      });
      right.append(del);
      row.append(right);
      wrap.append(row);
    }
  }

  async function loadExpenses() {
    const list = document.getElementById('expenseList');
    if (list) list.replaceChildren(el('p', 'empty-state', 'Memuat data...'));
    const monthInput = document.getElementById('expenseMonth');
    const month = monthInput ? monthInput.value : '';
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    try {
      const data = await api(`/api/expenses${qs}`);
      const items = Array.isArray(data.items) ? data.items : [];
      const total = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
      const countEl = document.getElementById('expenseStatCount');
      const totalEl = document.getElementById('expenseStatTotal');
      if (countEl) countEl.textContent = String(items.length);
      if (totalEl) totalEl.textContent = formatRupiah(total);
      renderExpenseList(items);
    } catch (error) {
      if (error.status === 401) { showLogin(); return; }
      if (list) list.replaceChildren(el('p', 'empty-state', error.message));
    }
  }

  function bindExpenseForm() {
    const form = document.getElementById('expenseForm');
    if (!form) return;
    const dayInput = document.getElementById('expenseDay');
    if (dayInput && !dayInput.value) dayInput.value = serverToday();
    const monthInput = document.getElementById('expenseMonth');
    if (monthInput && !monthInput.value) {
      const d = serverToday();
      monthInput.value = d.slice(0, 7);
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('expenseError');
      if (errEl) errEl.classList.add('hidden');
      const submit = document.getElementById('expenseSubmit');
      const payload = {
        day: document.getElementById('expenseDay')?.value || '',
        category: document.getElementById('expenseCategory')?.value || 'Lainnya',
        amount: Number(document.getElementById('expenseAmount')?.value || 0),
        note: document.getElementById('expenseNote')?.value || '',
      };
      if (submit) { submit.disabled = true; submit.textContent = 'Menyimpan...'; }
      try {
        await api('/api/expenses', { method: 'POST', body: payload });
        toast('Catatan pengeluaran disimpan.', 'success');
        form.reset();
        if (dayInput) dayInput.value = serverToday();
        await loadExpenses();
      } catch (error) {
        if (error.status === 401) { showLogin(); return; }
        if (errEl) { errEl.textContent = error.message; errEl.classList.remove('hidden'); }
      } finally {
        if (submit) { submit.disabled = false; submit.textContent = 'Simpan catatan'; }
      }
    });
    const refresh = document.getElementById('expenseRefresh');
    if (refresh) refresh.addEventListener('click', () => loadExpenses());
    if (monthInput) monthInput.addEventListener('change', () => loadExpenses());
  }

  /* ------------------------------ Komik (baca komik) ----------------------------- */

  // Katalog komik (sumber resmi/legal). "readUrl" = halaman baca, "source" = nama platform.
  const KOMIK_CATALOG = [
    { id: 'one-piece', title: 'One Piece', genre: 'Aksi / Petualangan', tag: 'action', chapters: '1100+', rating: '9.2', hot: true, desc: 'Petualangan Luffy dan kru Topi Jerami mencari harta karun legendaris One Piece.', poster: 'https://images.unsplash.com/photo-1612036782180-6f0b6cd846fe?w=400&h=600&fit=crop', readUrl: 'https://mangaplus.shueisha.co.jp/titles/100020', source: 'MANGA Plus', q: 'One Piece bahasa indonesia' },
    { id: 'boruto', title: 'Boruto: Two Blue Vortex', genre: 'Aksi / Ninja', tag: 'action', chapters: '20+', rating: '8.5', hot: true, desc: 'Kelanjutan kisah Boruto setelah time skip yang penuh aksi.', poster: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=400&h=600&fit=crop', readUrl: 'https://mangaplus.shueisha.co.jp/titles/100269', source: 'MANGA Plus', q: 'Boruto Two Blue Vortex bahasa indonesia' },
    { id: 'naruto', title: 'Naruto', genre: 'Aksi / Ninja', tag: 'action', chapters: '700', rating: '8.8', hot: true, desc: 'Perjalanan Naruto Uzumaki menjadi Hokage.', poster: 'https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?w=400&h=600&fit=crop', readUrl: 'https://mangaplus.shueisha.co.jp/titles/100001', source: 'MANGA Plus', q: 'Naruto komik bahasa indonesia' },
    { id: 'solo-leveling', title: 'Solo Leveling', genre: 'Fantasi / Aksi', tag: 'fantasy', chapters: '200', rating: '8.9', hot: true, desc: 'Hunter terlemah bangkit menjadi yang terkuat.', poster: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=400&h=600&fit=crop', readUrl: 'https://kiryuu01.com/manga/solo-leveling/', source: 'Kiryuu', q: 'Solo Leveling komik indonesia' },
    { id: 'tower-of-god', title: 'Tower of God', genre: 'Fantasi / Petualangan', tag: 'fantasy', chapters: '600+', rating: '8.6', hot: false, desc: 'Bam memasuki menara misterius demi mengejar temannya.', poster: 'https://images.unsplash.com/photo-1528164344705-47542687000d?w=400&h=600&fit=crop', readUrl: 'https://www.webtoons.com/id/fantasy/tower-of-god/list?title_no=843', source: 'Webtoon', q: 'Tower of God webtoon indonesia' },
    { id: 'lookism', title: 'Lookism', genre: 'Drama / Aksi', tag: 'action', chapters: '500+', rating: '8.4', hot: false, desc: 'Siswa yang bisa berganti dua tubuh berbeda.', poster: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=400&h=600&fit=crop', readUrl: 'https://www.webtoons.com/id/drama/lookism/list?title_no=532', source: 'Webtoon', q: 'Lookism webtoon indonesia' },
    { id: 'true-beauty', title: 'True Beauty', genre: 'Romantis / Drama', tag: 'romance', chapters: '250+', rating: '8.3', hot: false, desc: 'Rahasia makeup dan kisah cinta remaja.', poster: 'https://images.unsplash.com/photo-1516589178581-6cd7833ae3b2?w=400&h=600&fit=crop', readUrl: 'https://www.webtoons.com/id/romance/goddess/list?title_no=1392', source: 'Webtoon', q: 'True Beauty webtoon indonesia' },
    { id: 'eleceed', title: 'Eleceed', genre: 'Aksi / Komedi', tag: 'action', chapters: '300+', rating: '8.8', hot: false, desc: 'Anak baik hati dengan kekuatan kilat dan kucing misterius.', poster: 'https://images.unsplash.com/photo-1478720568477-152d9b164e26?w=400&h=600&fit=crop', readUrl: 'https://www.webtoons.com/id/action/eleceed/list?title_no=2034', source: 'Webtoon', q: 'Eleceed webtoon indonesia' },
    { id: 'si-juki', title: 'Si Juki', genre: 'Komedi', tag: 'comedy', chapters: '100+', rating: '8.0', hot: false, desc: 'Komik komedi khas Indonesia yang kocak.', poster: 'https://images.unsplash.com/photo-1531259683007-016a7b628fc3?w=400&h=600&fit=crop', readUrl: 'https://www.webtoons.com/id/comedy/si-juki/list?title_no=447', source: 'Webtoon', q: 'Si Juki komik' },
    { id: 'romance-101', title: 'Romance 101', genre: 'Romantis', tag: 'romance', chapters: '150+', rating: '8.5', hot: false, desc: 'Kisah cinta manis dan realistis di kampus.', poster: 'https://images.unsplash.com/photo-1474552226712-ac0f0961a954?w=400&h=600&fit=crop', readUrl: 'https://www.webtoons.com/id/romance/romance-101/list?title_no=2406', source: 'Webtoon', q: 'Romance 101 webtoon indonesia' },
  ];

  let komikState = { cat: 'all', selected: null, query: '' };

  function komikFiltered() {
    const q = komikState.query.trim().toLowerCase();
    return KOMIK_CATALOG.filter((d) => {
      const matchCat = komikState.cat === 'all' ? true
        : komikState.cat === 'trending' ? d.hot
        : d.tag === komikState.cat;
      const matchQ = !q || d.title.toLowerCase().includes(q) || d.genre.toLowerCase().includes(q);
      return matchCat && matchQ;
    });
  }

  function renderKomikFeed() {
    const wrap = document.getElementById('komikFeed');
    if (!wrap) return;
    const items = komikFiltered();
    wrap.replaceChildren();
    if (!items.length) {
      wrap.replaceChildren(el('p', 'empty-state', 'Komik tidak ditemukan. Coba kata kunci lain.'));
      return;
    }
    for (const d of items) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'dracin-card' + (komikState.selected === d.id ? ' is-active' : '');
      card.dataset.id = d.id;

      const poster = el('div', 'dracin-poster');
      const img = document.createElement('img');
      img.src = d.poster;
      img.alt = d.title;
      img.loading = 'lazy';
      img.onerror = () => { img.style.display = 'none'; poster.classList.add('no-img'); };
      poster.append(img);
      const badge = el('span', 'dracin-badge', d.hot ? 'HOT' : d.rating + '?');
      poster.append(badge);
      const play = el('div', 'dracin-play-overlay');
      play.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
      poster.append(play);
      poster.append(el('span', 'dracin-ep', d.chapters + ' CH'));

      const info = el('div', 'dracin-info');
      info.append(el('strong', 'dracin-title', d.title));
      info.append(el('span', 'dracin-meta', d.genre));

      card.append(poster, info);
      card.addEventListener('click', () => selectKomik(d.id));
      wrap.append(card);
    }
  }

  function setKomikNow(title, sub) {
    const t = document.getElementById('komikNowTitle');
    const m = document.getElementById('komikNowMeta');
    if (t && title) t.textContent = title;
    if (m && sub) m.textContent = sub;
  }

  function setKomikOpenButton(url, label) {
    const openBtn = document.getElementById('komikOpenExternal');
    if (!openBtn) return;
    if (url) {
      openBtn.disabled = false;
      openBtn.textContent = label || 'Buka Sumber';
      openBtn.onclick = () => window.open(url, '_blank', 'noopener');
    } else {
      openBtn.disabled = true;
      openBtn.textContent = label || 'Buka Sumber';
      openBtn.onclick = null;
    }
  }

  function normalizeKomikUrl(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(raw)) return 'https://' + raw;
    return null;
  }

  function showKomikReader(url, meta) {
    const reader = document.getElementById('komikReader');
    const empty = document.getElementById('komikReaderEmpty');
    const safeUrl = normalizeKomikUrl(url);
    if (reader) { reader.removeAttribute('src'); reader.classList.add('hidden'); }
    if (empty) {
      empty.classList.remove('hidden');
      empty.replaceChildren();
      const icon = document.createElement('div');
      icon.className = 'dracin-empty-icon';
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
      const msg = el('span', null, (meta && meta.msg) || 'Klik tombol di bawah untuk membaca komik di sumber aslinya (buka normal di web).');
      empty.append(icon, msg);
      if (safeUrl) {
        const btn = document.createElement('a');
        btn.className = 'btn btn-primary';
        btn.href = safeUrl;
        btn.target = '_blank';
        btn.rel = 'noopener noreferrer';
        btn.textContent = (meta && meta.btnText) || 'Baca Sekarang';
        btn.style.marginTop = '4px';
        empty.append(btn);
        const hint = el('span', 'muted small', 'Komik akan dibuka di tab baru agar tampil normal.');
        hint.style.marginTop = '4px';
        empty.append(hint);
      }
    }
    setKomikOpenButton(safeUrl, (meta && meta.openLabel) || 'Buka Sumber');
    if (meta && meta.title) setKomikNow(meta.title, meta.sub || 'Siap dibaca');
  }

  function openKomikTab(url, meta) {
    const safeUrl = normalizeKomikUrl(url);
    if (!safeUrl) { toast('Link komik tidak valid.', 'error'); return false; }
    showKomikReader(safeUrl, meta);
    const win = window.open(safeUrl, '_blank', 'noopener');
    if (!win) {
      toast('Popup diblokir browser. Klik tombol "Buka Sumber" untuk membuka komik.', 'info');
    }
    return true;
  }

  function openKomikUrl(input, meta, opts) {
    const url = normalizeKomikUrl(input);
    if (!url) { toast('Link komik tidak valid. Tempel link yang benar (https://...).', 'error'); return false; }
    const openNewTab = !opts || opts.openNewTab !== false;
    if (openNewTab) return openKomikTab(url, meta);
    showKomikReader(url, meta);
    return true;
  }

  function selectKomik(id) {
    const d = KOMIK_CATALOG.find((x) => x.id === id);
    if (!d) return;
    komikState.selected = id;
    renderKomikFeed();
    renderKomikChapters(d);
    setKomikNow(d.title, d.genre + ' ? ' + d.chapters + ' chapter ? ' + d.source);
    const searchLink = document.getElementById('komikKomikuSearchLink');
    if (searchLink) searchLink.href = 'https://komiku.id/?s=' + encodeURIComponent(d.title) + '&post_type=manga';
    // Buka normal via tab baru / tombol (iframe sering diblokir oleh situs komik).
    showKomikReader(d.readUrl, {
      title: d.title,
      sub: d.genre + ' ? Sumber: ' + d.source,
      msg: 'Siap baca "' + d.title + '". Klik tombol di bawah untuk membuka komik secara normal.',
      btnText: 'Baca di ' + (d.source || 'Sumber'),
      openLabel: 'Buka di ' + (d.source || 'Sumber')
    });
  }

  function renderKomikChapters(d) {
    const wrap = document.getElementById('komikChapters');
    const title = document.getElementById('komikChapterTitle');
    if (title) title.textContent = d.title;
    if (!wrap) return;
    wrap.replaceChildren();

    const info = el('div', 'dracin-ep-info');
    info.append(el('p', 'dracin-ep-desc', d.desc));
    info.append(el('p', 'muted small', d.genre + ' ? ' + d.chapters + ' chapter ? Rating ' + d.rating));
    wrap.append(info);

    const readNow = document.createElement('a');
    readNow.className = 'btn btn-primary';
    readNow.href = d.readUrl;
    readNow.target = '_blank';
    readNow.rel = 'noopener noreferrer';
    readNow.textContent = 'Baca Sekarang di ' + (d.source || 'Sumber');
    readNow.style.margin = '10px 0';
    readNow.style.display = 'inline-flex';
    readNow.addEventListener('click', () => {
      setKomikNow(d.title, 'Dibuka di ' + (d.source || 'sumber'));
      setKomikOpenButton(d.readUrl, 'Buka di ' + (d.source || 'Sumber'));
    });
    wrap.append(readNow);

    const epLabel = el('p', 'dracin-ep-label', 'Buka chapter:');
    wrap.append(epLabel);

    const grid = el('div', 'dracin-ep-grid');
    const max = 12;
    for (let i = 1; i <= max; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dracin-ep-btn';
      btn.textContent = String(i);
      btn.title = 'Chapter ' + i;
      btn.addEventListener('click', () => {
        // Buka halaman chapter di tab baru agar tampil normal.
        const chapterUrl = chapterUrlForKomik(d, i);
        openKomikTab(chapterUrl, {
          title: d.title + ' - Chapter ' + i,
          sub: 'Dibuka di tab baru (' + (d.source || 'sumber') + ')',
          msg: 'Membuka ' + d.title + ' Chapter ' + i + '. Jika tab baru tidak muncul, klik tombol di bawah.',
          btnText: 'Buka Chapter ' + i,
          openLabel: 'Buka Chapter ' + i
        });
      });
      grid.append(btn);
    }
    wrap.append(grid);

    const more = el('p', 'muted small', 'Chapter dibuka di tab baru supaya komik tampil normal di web.');
    more.style.marginTop = '10px';
    wrap.append(more);

    const platforms = el('div', 'dracin-ep-platforms');
    platforms.append(el('p', 'dracin-ep-label', 'Sumber baca:'));
    const row = el('div', 'dracin-platform-link-row');
    const links = [
      { name: d.source || 'Sumber', url: d.readUrl },
      { name: 'Komiku', url: 'https://komiku.id/?s=' + encodeURIComponent(d.title) + '&post_type=manga' },
      { name: 'MANGA Plus', url: 'https://mangaplus.shueisha.co.jp/search_result?keyword=' + encodeURIComponent(d.title) },
      { name: 'Webtoon', url: 'https://www.webtoons.com/id/search?keyword=' + encodeURIComponent(d.title) },
    ];
    const seen = new Set();
    for (const p of links) {
      if (!p.url || seen.has(p.name)) continue;
      seen.add(p.name);
      const a = document.createElement('a');
      a.className = 'dracin-platform-link';
      a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = p.name;
      row.append(a);
    }
    platforms.append(row);
    wrap.append(platforms);
  }

  function chapterUrlForKomik(d, chapter) {
    // MANGA Plus / Webtoon tidak punya pola URL chapter publik yang stabil -> buka halaman judul.
    if (!d || !d.readUrl) return 'https://komiku.id/?s=' + encodeURIComponent((d && d.title) || '') + '&post_type=manga';
    const src = String(d.source || '').toLowerCase();
    if (src.includes('webtoon') || src.includes('manga plus') || src.includes('mangaplus')) {
      return d.readUrl;
    }
    // Kiryuu / Komiku: coba pola chapter umum, tetap aman jika user dialihkan.
    try {
      const u = new URL(d.readUrl);
      const base = u.origin + u.pathname.replace(/\/$/, '');
      if (u.hostname.includes('kiryuu')) return base + '/chapter-' + chapter + '/';
      if (u.hostname.includes('komiku')) return base + '/chapter-' + chapter + '/';
      return d.readUrl;
    } catch {
      return d.readUrl;
    }
  }

  let komikBound = false;
  function bindKomik() {
    if (komikBound) return;
    komikBound = true;
    const queryInput = document.getElementById('komikQuery');
    const readBtn = document.getElementById('komikReadBtn');
    const urlInput = document.getElementById('komikUrl');

    $$('.dracin-tab[data-cat]', document.getElementById('komikTabs') ? document.getElementById('komikTabs').parentElement : document).forEach((tab) => {
      if (!tab.closest('#komikTabs') && tab.closest('#dracinTabs')) return;
    });
    document.querySelectorAll('#komikTabs .dracin-tab[data-cat]').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('#komikTabs .dracin-tab').forEach((t) => t.classList.toggle('is-active', t === tab));
        komikState.cat = tab.getAttribute('data-cat') || 'all';
        renderKomikFeed();
      });
    });

    if (queryInput) {
      queryInput.addEventListener('input', () => {
        komikState.query = queryInput.value;
        renderKomikFeed();
      });
    }

    if (readBtn) readBtn.addEventListener('click', () => openKomikUrl(urlInput?.value || '', { title: 'Komik', sub: 'Dibuka dari link manual' }));
    if (urlInput) urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); openKomikUrl(urlInput.value, { title: 'Komik', sub: 'Dibuka dari link manual' }); } });

    renderKomikFeed();
  }

  function ensureKomikReady() {
    bindKomik();
    if (!komikState.selected) {
      const first = KOMIK_CATALOG[0];
      if (first) selectKomik(first.id);
    }
  }

  /* ------------------------------ Pages / Navigation ----------------------------- */
  const menuButtons = $$('.app-menu-item[data-menu]');
  const appPages = $$('.app-page[data-page]');

  function setActiveMenu(name) {
    menuButtons.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.menu === name));
  }

  function showPage(name) {
    appPages.forEach((page) => page.classList.toggle('hidden', page.dataset.page !== name));
    setActiveMenu(name);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'news') loadNews();
    else if (name === 'expense') { const d = document.getElementById('expenseDay'); if (d && !d.value) d.value = serverToday(); loadExpenses(); }
    else if (name === 'komik') ensureKomikReady();
    else if (name !== 'attendance') loadServicePage(name);
  }

  menuButtons.forEach((btn) => {
    btn.addEventListener('click', () => showPage(btn.dataset.menu));
  });

  $$('.service-tile[data-service]').forEach((button) => {
    button.addEventListener('click', () => showPage(button.dataset.service));
  });

  $$('[data-back]').forEach((btn) => {
    btn.addEventListener('click', () => showPage(btn.dataset.back || 'attendance'));
  });

  function openService(kind) { showPage(kind); }
  function closeService() { /* pages replace modal */ }

  function setStats(kind, items) {
    const total = items.length;
    const pending = items.filter((i) => i.status === 'pending').length;
    const approved = items.filter((i) => i.status === 'approved').length;
    const rejected = items.filter((i) => i.status === 'rejected').length;
    const map = { total, pending, approved, rejected };
    for (const [k, v] of Object.entries(map)) {
      const node = document.getElementById(kind + 'Stat' + k.charAt(0).toUpperCase() + k.slice(1));
      if (node) node.textContent = String(v);
    }
  }

  async function loadServicePage(kind) {
    const meta = SERVICE_META[kind];
    if (!meta) return;
    const list = document.getElementById(kind + 'List');
    if (list) list.replaceChildren(el('p', 'empty-state', 'Memuat data...'));
    try {
      const data = await api(meta.endpoint);
      const items = Array.isArray(data.items) ? data.items : [];
      if (kind === 'payslip') {
        const total = document.getElementById('payslipStatTotal');
        const latest = document.getElementById('payslipStatLatest');
        if (total) total.textContent = String(items.length);
        if (latest) latest.textContent = items[0] ? formatPeriod(items[0].period) : '-';
        if (list) list.replaceChildren(renderPayslips(items));
      } else {
        setStats(kind, items);
        const formWrap = document.getElementById(kind + 'FormWrap');
        if (formWrap) formWrap.replaceChildren(buildServiceForm(kind, () => loadServicePage(kind)));
        if (list) list.replaceChildren(renderRequestList(items, kind));
      }
    } catch (error) {
      if (error.status === 401) { showLogin(); return; }
      if (list) list.replaceChildren(el('p', 'empty-state', error.message));
    }
  }

  const refreshMap = { leave:'leave', overtime:'overtime', trip:'trip', payslip:'payslip' };
  for (const [id, kind] of Object.entries(refreshMap)) {
    const btn = document.getElementById(id + 'Refresh');
    if (btn) btn.addEventListener('click', () => loadServicePage(kind));
  }

  bindExpenseForm();
  const newsRefresh = document.getElementById('newsRefresh');
  if (newsRefresh) newsRefresh.addEventListener('click', () => loadNews());

  /* ------------------------------ Init -------------------------------- */

  async function init() {
    try {
      await api('/api/me');
      showApp();
      startClock();
      await loadStatus();
      updateMainLocation();
      // baseline chat lastId so we don't count old messages as unread
      try {
        const data = await api('/api/chat');
        const items = Array.isArray(data.items) ? data.items : [];
        if (items.length) chatLastId = items[items.length - 1].id;
      } catch {}
      startChatBackgroundPoll();
    } catch {
      showLogin();
      els.nip.focus();
    }
  }

  init();
})();
