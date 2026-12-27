(() => {
  const loginView = document.getElementById('login-view');
  const rosterView = document.getElementById('roster-view');
  const loginForm = document.getElementById('login-form');
  const coachKeyInput = document.getElementById('coach-key');
  const togglePasswordBtn = document.getElementById('toggle-password');
  const loginSubmitBtn = document.getElementById('login-submit-btn');
  const loginAlert = document.getElementById('login-alert');

  const activeCoachBadge = document.getElementById('active-coach-badge');
  const rosterHeading = document.getElementById('roster-heading');
  const refreshRosterBtn = document.getElementById('refresh-roster-btn');
  const logoutBtn = document.getElementById('logout-btn');
  const rosterAlert = document.getElementById('roster-alert');
  const rosterStatus = document.getElementById('roster-status');
  const dateInput = document.getElementById('attendance-date');
  const searchInput = document.getElementById('athlete-search');
  const filterBtns = Array.from(document.querySelectorAll('.filter-btn'));
  const attendanceForm = document.getElementById('attendance-form');
  const athletesContainer = document.getElementById('athletes-container');
  const rosterCountLabel = document.getElementById('roster-count-label');
  const rosterMarkedLabel = document.getElementById('roster-marked-label');
  const stickyBar = document.getElementById('sticky-bar');
  const selectedCounter = document.getElementById('selected-counter');
  const saveAttendanceBtn = document.getElementById('save-attendance-btn');
  const shiftRadios = Array.from(document.querySelectorAll('input[name="turno_vista"]'));

  const visitorDialog = document.getElementById('visitor-dialog');
  const openVisitorDialogBtn = document.getElementById('open-visitor-dialog-btn');
  const closeVisitorDialogBtn = document.getElementById('close-visitor-dialog-btn');
  const cancelVisitorDialogBtn = document.getElementById('cancel-visitor-dialog-btn');
  const visitorForm = document.getElementById('visitor-form');
  const visitorShiftSummary = document.getElementById('visitor-shift-summary');
  const visitorAlert = document.getElementById('visitor-alert');
  const visitorNameInput = document.getElementById('visitor-name');
  const visitorPhoneInput = document.getElementById('visitor-phone');
  const visitorNoteInput = document.getElementById('visitor-note');
  const saveVisitorBtn = document.getElementById('save-visitor-btn');

  const state = {
    coach: '',
    athletes: [],
    selectedUids: new Set(),
    activeFilter: 'all',
    loading: false
  };

  // Región viva única para anuncios corteses de validación y filtros
  const politeAnnouncer = document.createElement('div');
  politeAnnouncer.setAttribute('aria-live', 'polite');
  politeAnnouncer.className = 'visually-hidden';
  document.body.append(politeAnnouncer);

  function getCaracasDateParts() {
    const now = new Date();
    const dateFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    const hourFmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Caracas',
      hour: 'numeric',
      hour12: false
    });
    const todayIso = dateFmt.format(now);
    const hour = Number(hourFmt.format(now));
    const [y, m, d] = todayIso.split('-').map(Number);
    const minObj = new Date(Date.UTC(y, m - 1, d - 7));
    const minIso = minObj.toISOString().slice(0, 10);
    return { todayIso, minIso, hour };
  }

  function pickDefaultShiftByHour(hour) {
    if (hour < 7) return '6:30 AM';
    if (hour < 13) return '7:30 AM';
    if (hour < 19) return '6:30 PM';
    return '7:30 PM';
  }

  function getSelectedShift() {
    const checked = shiftRadios.find((r) => r.checked);
    return checked ? checked.value : '6:30 AM';
  }

  function initDateAndShiftDefaults() {
    const { todayIso, minIso, hour } = getCaracasDateParts();
    dateInput.value = todayIso;
    dateInput.max = todayIso;
    dateInput.min = minIso;

    const suggestedShift = pickDefaultShiftByHour(hour);
    for (const radio of shiftRadios) {
      radio.checked = radio.value === suggestedShift;
    }
  }

  // Enlaza el id de error en aria-describedby únicamente mientras el campo sea inválido
  function linkFieldError(input, isInvalid) {
    const errorId = input.dataset.error;
    if (!errorId) return;
    const current = (input.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (isInvalid) current.push(errorId);
    if (current.length > 0) {
      input.setAttribute('aria-describedby', current.join(' '));
    } else {
      input.removeAttribute('aria-describedby');
    }
  }

  function setKeyFieldInvalid(isInvalid) {
    coachKeyInput.classList.toggle('user-invalid-fallback', isInvalid);
    coachKeyInput.setAttribute('aria-invalid', isInvalid ? 'true' : 'false');
    linkFieldError(coachKeyInput, isInvalid);
  }

  coachKeyInput.addEventListener('blur', () => {
    if (coachKeyInput.value.length > 0) {
      setKeyFieldInvalid(!coachKeyInput.validity.valid);
    }
  });

  coachKeyInput.addEventListener('input', () => {
    if (coachKeyInput.getAttribute('aria-invalid') === 'true' && coachKeyInput.validity.valid) {
      setKeyFieldInvalid(false);
    }
    loginAlert.hidden = true;
  });

  togglePasswordBtn.addEventListener('click', () => {
    const unmask = coachKeyInput.type === 'password';
    coachKeyInput.type = unmask ? 'text' : 'password';
    togglePasswordBtn.setAttribute('aria-pressed', unmask ? 'true' : 'false');
    togglePasswordBtn.textContent = unmask ? 'Ocultar' : 'Mostrar';
  });

  function showView(mode, focusTarget = true) {
    const isRoster = mode === 'roster';
    loginView.hidden = isRoster;
    loginView.inert = isRoster;
    rosterView.hidden = !isRoster;
    rosterView.inert = !isRoster;
    stickyBar.hidden = !isRoster;

    if (focusTarget) {
      if (isRoster) {
        rosterHeading.focus();
      } else {
        coachKeyInput.focus();
      }
    }
  }

  function showAlert(el, message) {
    el.textContent = message;
    el.hidden = !message;
  }

  function normalizeForSearch(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function formatShortDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '';
    const [, m, d] = iso.split('-');
    return `${d}/${m}`;
  }

  function buildPlanBadgeInfo(athlete) {
    const rem = Number(athlete.clasesRestantes || 0);
    const total = Number(athlete.clasesPlanActual || 0);
    const mora = Math.max(0, Number(athlete.clasesEnMora || 0));
    const expShort = formatShortDate(athlete.fechaVencimiento);
    const expSuffix = expShort ? ` · vence ${expShort}` : '';

    if (athlete.estadoPlan === 'en_mora_alta' || (rem <= 0 && mora >= 2)) {
      return {
        cls: 'badge badge-mora-high',
        text: `⛔ En mora: ${mora} clases sin renovar — Avisar a admin`
      };
    }
    if (athlete.estadoPlan === 'en_mora_1' || (rem <= 0 && mora === 1)) {
      return {
        cls: 'badge badge-mora-low',
        text: '🟠 1 clase pendiente por renovar'
      };
    }
    if (athlete.estadoPlan === 'vencido') {
      return {
        cls: 'badge badge-inactive',
        text: `⚪ Plan vencido (0 clases${expSuffix})`
      };
    }
    if (athlete.estadoPlan === 'sin_clases' || rem <= 0) {
      return {
        cls: 'badge badge-inactive',
        text: '⚪ 0 clases (sin mora)'
      };
    }
    if (athlete.estadoPlan === 'ultima_clase' || rem === 1) {
      const ratio = total > 0 ? `1/${total}` : '1';
      return {
        cls: 'badge badge-last',
        text: `🟡 Última clase (${ratio})${expSuffix}`
      };
    }
    const ratio = total > 0 ? `${rem}/${total}` : `${rem}`;
    return {
      cls: 'badge badge-active',
      text: `🟢 ${ratio} clases${expSuffix}`
    };
  }

  function updateSelectionCounter() {
    const count = state.selectedUids.size;
    selectedCounter.textContent =
      count === 1 ? '1 atleta seleccionado' : `${count} atletas seleccionados`;
    saveAttendanceBtn.textContent =
      count > 0 ? `Guardar Asistencia (${count}) ⚡` : 'Guardar Asistencia ⚡';
  }

  function getFilteredAthletes() {
    const q = normalizeForSearch(searchInput.value.trim());
    const currentShift = getSelectedShift();

    return state.athletes.filter((athlete) => {
      if (q && !normalizeForSearch(athlete.nombreCompleto).includes(q)) {
        return false;
      }
      if (state.activeFilter === 'shift') {
        return athlete.turnoHabitual === currentShift || athlete.yaMarcadoEnTurno;
      }
      if (state.activeFilter === 'active') {
        return Number(athlete.clasesRestantes || 0) > 0 || athlete.yaMarcadoEnTurno;
      }
      if (state.activeFilter === 'mora') {
        return Number(athlete.clasesEnMora || 0) > 0;
      }
      return true;
    });
  }

  function renderAthletes() {
    athletesContainer.replaceChildren();
    const filtered = getFilteredAthletes();
    const alreadyMarkedTotal = state.athletes.filter((a) => a.yaMarcadoEnTurno).length;

    rosterCountLabel.textContent = `Mostrando ${filtered.length} de ${state.athletes.length} atletas`;
    rosterMarkedLabel.textContent =
      alreadyMarkedTotal > 0
        ? `✓ ${alreadyMarkedTotal} ya registrados en ${getSelectedShift()}`
        : `0 registrados aún en ${getSelectedShift()}`;

    if (filtered.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'No encontramos atletas con ese filtro. Prueba cambiando a "Todos".';
      athletesContainer.append(empty);
      updateSelectionCounter();
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const athlete of filtered) {
      const row = document.createElement('div');
      row.className = 'athlete-row';

      const checkboxId = `ath-${athlete.athleteUid}`;
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.id = checkboxId;
      checkbox.name = 'athleteUids';
      checkbox.value = athlete.athleteUid;
      checkbox.className = 'athlete-checkbox';

      if (athlete.yaMarcadoEnTurno) {
        checkbox.checked = true;
        checkbox.disabled = true;
      } else {
        checkbox.checked = state.selectedUids.has(athlete.athleteUid);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            state.selectedUids.add(athlete.athleteUid);
          } else {
            state.selectedUids.delete(athlete.athleteUid);
          }
          showAlert(rosterAlert, '');
          updateSelectionCounter();
        });
      }

      const label = document.createElement('label');
      label.htmlFor = checkboxId;
      label.className = 'athlete-card-label';

      const info = document.createElement('div');
      info.className = 'athlete-info';

      const topLine = document.createElement('div');
      topLine.className = 'athlete-top-line';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'athlete-name';
      nameSpan.textContent = athlete.nombreCompleto;

      const planInfo = buildPlanBadgeInfo(athlete);
      const planBadge = document.createElement('span');
      planBadge.className = planInfo.cls;
      planBadge.textContent = planInfo.text;

      topLine.append(nameSpan, planBadge);
      info.append(topLine);

      const metaLine = document.createElement('div');
      metaLine.className = 'athlete-meta';

      if (athlete.yaMarcadoEnTurno) {
        const markedBadge = document.createElement('span');
        markedBadge.className = 'badge badge-marked';
        markedBadge.textContent = '✓ Ya registrado en este turno';
        metaLine.append(markedBadge);
      }

      if (athlete.turnoHabitual) {
        const shiftBadge = document.createElement('span');
        shiftBadge.className = 'badge badge-shift';
        shiftBadge.textContent = `Habitual: ${athlete.turnoHabitual}`;
        metaLine.append(shiftBadge);
      }

      if (metaLine.childNodes.length > 0) {
        info.append(metaLine);
      }

      if (athlete.tieneCondicionSalud && athlete.detalleCondicionSalud) {
        const healthBox = document.createElement('div');
        healthBox.className = 'health-note';
        healthBox.textContent = `🩺 Atención salud: ${athlete.detalleCondicionSalud}`;
        info.append(healthBox);
      }

      label.append(checkbox, info);
      row.append(label);
      fragment.append(row);
    }

    athletesContainer.append(fragment);
    updateSelectionCounter();
  }

  async function loadRoster({ silentAuthCheck = false } = {}) {
    if (state.loading) return;
    state.loading = true;
    showAlert(rosterAlert, '');

    const fecha = dateInput.value;
    const turno = getSelectedShift();
    const url = `/api/asistencia?fecha=${encodeURIComponent(fecha)}&turno=${encodeURIComponent(
      turno
    )}`;

    try {
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        state.coach = '';
        state.athletes = [];
        state.selectedUids.clear();
        showView('login', !silentAuthCheck);
        if (!silentAuthCheck) {
          showAlert(loginAlert, 'Tu sesión expiró. Ingresa tu clave nuevamente.');
        }
        return;
      }

      if (!res.ok || !data.ok) {
        if (silentAuthCheck) {
          showView('login', false);
        } else {
          showAlert(rosterAlert, data.message || 'No se pudo actualizar la lista de atletas.');
        }
        return;
      }

      state.coach = data.coach || state.coach;
      state.athletes = Array.isArray(data.athletes) ? data.athletes : [];
      state.selectedUids.clear();
      activeCoachBadge.textContent = `🏋️ Coach ${state.coach}`;
      document.title = `Asistencia (${state.coach}) | Energy Box C.A.`;

      if (rosterView.hidden) {
        showView('roster', !silentAuthCheck);
      }
      renderAthletes();
    } catch {
      if (!silentAuthCheck) {
        showAlert(
          rosterAlert,
          'Sin conexión temporal. Verifica tus datos móviles e intenta de nuevo.'
        );
      }
    } finally {
      state.loading = false;
    }
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    showAlert(loginAlert, '');

    if (!coachKeyInput.validity.valid) {
      setKeyFieldInvalid(true);
      coachKeyInput.focus();
      return;
    }

    const checkedCoach = loginForm.querySelector('input[name="coach"]:checked');
    const coach = checkedCoach ? checkedCoach.value : 'Rosdelys';
    const accessKey = coachKeyInput.value;

    loginSubmitBtn.disabled = true;
    loginSubmitBtn.textContent = 'Verificando clave...';

    try {
      const res = await fetch('/api/asistencia', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', coach, accessKey })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        showAlert(loginAlert, data.message || 'No se pudo iniciar sesión.');
        coachKeyInput.focus();
        return;
      }

      coachKeyInput.value = '';
      if (coachKeyInput.type === 'text') {
        coachKeyInput.type = 'password';
        togglePasswordBtn.setAttribute('aria-pressed', 'false');
        togglePasswordBtn.textContent = 'Mostrar';
      }
      setKeyFieldInvalid(false);

      state.coach = data.coach;
      showView('roster', true);
      await loadRoster();
    } catch {
      showAlert(loginAlert, 'Error de red al verificar tu clave. Intenta nuevamente.');
    } finally {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = 'Ingresar al Pase de Lista ⚡';
    }
  });

  dateInput.addEventListener('change', () => {
    showAlert(rosterStatus, '');
    loadRoster();
  });

  for (const radio of shiftRadios) {
    radio.addEventListener('change', () => {
      if (radio.checked) {
        showAlert(rosterStatus, '');
        loadRoster();
      }
    });
  }

  refreshRosterBtn.addEventListener('click', () => {
    showAlert(rosterStatus, '');
    loadRoster();
  });

  let searchDebounceTimer;
  searchInput.addEventListener('input', () => {
    renderAthletes();
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      politeAnnouncer.textContent = rosterCountLabel.textContent;
    }, 400);
  });

  for (const btn of filterBtns) {
    btn.addEventListener('click', () => {
      state.activeFilter = btn.dataset.filter || 'all';
      for (const other of filterBtns) {
        other.setAttribute('aria-pressed', other === btn ? 'true' : 'false');
      }
      renderAthletes();
      politeAnnouncer.textContent = rosterCountLabel.textContent;
    });
  }

  attendanceForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    showAlert(rosterAlert, '');
    showAlert(rosterStatus, '');

    const athleteUids = Array.from(state.selectedUids);
    if (athleteUids.length === 0) {
      showAlert(
        rosterAlert,
        'Marca al menos un atleta presente antes de guardar la asistencia del turno.'
      );
      const firstEnabled = athletesContainer.querySelector('input.athlete-checkbox:not(:disabled)');
      if (firstEnabled) firstEnabled.focus();
      return;
    }

    const fecha = dateInput.value;
    const turno = getSelectedShift();

    saveAttendanceBtn.disabled = true;
    saveAttendanceBtn.textContent = 'Guardando asistencia...';

    try {
      const res = await fetch('/api/asistencia', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'record',
          fecha,
          turno,
          athleteUids
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        showView('login', true);
        showAlert(loginAlert, 'Tu sesión expiró. Ingresa tu clave nuevamente.');
        return;
      }

      if (!res.ok || !data.ok) {
        showAlert(rosterAlert, data.message || 'No se pudo guardar la asistencia del turno.');
        return;
      }

      state.selectedUids.clear();
      const savedCount = Number(data.recordedCount || 0);
      await loadRoster();
      showAlert(
        rosterStatus,
        `✅ Asistencia guardada por ${state.coach}: ${savedCount} ${
          savedCount === 1 ? 'atleta registrado' : 'atletas registrados'
        } en el turno ${turno} (${fecha}).`
      );
    } catch {
      showAlert(
        rosterAlert,
        'Error de conexión al guardar. Verifica tu señal antes de reintentar.'
      );
    } finally {
      saveAttendanceBtn.disabled = false;
      updateSelectionCounter();
    }
  });

  logoutBtn.addEventListener('click', async () => {
    try {
      await fetch('/api/asistencia', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' })
      });
    } catch {
      // Limpiar vista local de todos modos
    }
    if (visitorDialog && visitorDialog.open) {
      visitorDialog.close();
    }
    state.coach = '';
    state.athletes = [];
    state.selectedUids.clear();
    document.title = 'Control de Asistencia Coaches | Energy Box C.A.';
    showAlert(rosterStatus, '');
    showAlert(rosterAlert, '');
    showView('login', true);
  });

  // Modal nativo <dialog> para Visitante / 1.ª Clase Gratis
  if (visitorDialog && openVisitorDialogBtn && visitorForm) {
    openVisitorDialogBtn.addEventListener('click', () => {
      showAlert(visitorAlert, '');
      visitorForm.reset();
      visitorShiftSummary.textContent = `Turno seleccionado: ${getSelectedShift()} · Fecha: ${dateInput.value}`;
      visitorDialog.showModal();
    });

    const closeVisitorModal = () => {
      if (visitorDialog.open) {
        visitorDialog.close();
      }
    };

    closeVisitorDialogBtn.addEventListener('click', closeVisitorModal);
    cancelVisitorDialogBtn.addEventListener('click', closeVisitorModal);

    visitorForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      showAlert(visitorAlert, '');

      const cleanName = visitorNameInput.value.trim();
      if (cleanName.length < 3) {
        showAlert(visitorAlert, 'Escribe el nombre y apellido del visitante.');
        visitorNameInput.focus();
        return;
      }

      const fecha = dateInput.value;
      const turno = getSelectedShift();

      saveVisitorBtn.disabled = true;
      saveVisitorBtn.textContent = 'Guardando...';

      try {
        const res = await fetch('/api/asistencia', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'record_visitor',
            fecha,
            turno,
            nombreCompleto: cleanName,
            telefono: visitorPhoneInput.value.trim(),
            notaCoach: visitorNoteInput.value.trim()
          })
        });

        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          closeVisitorModal();
          showView('login', true);
          showAlert(loginAlert, 'Tu sesión expiró. Ingresa tu clave nuevamente.');
          return;
        }

        if (!res.ok || !data.ok) {
          showAlert(visitorAlert, data.message || 'No se pudo registrar al visitante.');
          return;
        }

        closeVisitorModal();
        const savedName = data.visitorName || cleanName;
        showAlert(
          rosterStatus,
          data.duplicate
            ? `ℹ️ ${savedName} ya estaba registrado como visitante en ${turno} (${fecha}).`
            : `🔥 Clase gratis registrada: ${savedName} (${turno}). Administración ya recibió el aviso para seguimiento.`
        );
      } catch {
        showAlert(visitorAlert, 'Error de conexión al guardar visitante. Intenta de nuevo.');
      } finally {
        saveVisitorBtn.disabled = false;
        saveVisitorBtn.textContent = 'Registrar Clase Gratis ⚡';
      }
    });
  }

  initDateAndShiftDefaults();
  loadRoster({ silentAuthCheck: true });
})();
