(() => {
  const form = document.getElementById('athlete-form');
  const submitBtn = document.getElementById('submit-btn');
  const statusBanner = document.getElementById('submit-status');
  const successView = document.getElementById('success-view');
  const successHeading = document.getElementById('success-heading');

  const nameInput = document.getElementById('nombreCompleto');
  const phoneInput = document.getElementById('telefono');
  const emergPhoneInput = document.getElementById('emergenciaTelefono');
  const birthInput = document.getElementById('fechaNacimiento');
  const minorNotice = document.getElementById('minor-notice');
  const parentescoSelect = document.getElementById('emergenciaParentesco');
  const saludSi = document.getElementById('salud-si');
  const saludNo = document.getElementById('salud-no');
  const healthWrapper = document.getElementById('health-detail-wrapper');
  const healthTextarea = document.getElementById('detalleCondicionSalud');

  // Pre-llenar teléfono y nombre de forma segura si vienen desde WhatsApp y limpiar la barra de URL inmediatamente
  try {
    const params = new URLSearchParams(window.location.search);
    const preTel = (params.get('tel') || '').replace(/[^\d+]/g, '');
    if (preTel && phoneInput && !phoneInput.value) {
      phoneInput.value =
        preTel.startsWith('58') && preTel.length === 12 ? '0' + preTel.slice(2) : preTel;
    }
    const rawName = params.get('nombre') || '';
    const cleanName = rawName
      .replace(/[\u0000-\u001F\u007F<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    if (cleanName.length >= 2 && nameInput && !nameInput.value) {
      nameInput.value = cleanName;
    }
    if (window.location.search && window.history.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  } catch {
    // Ignorar errores de URLSearchParams
  }

  function normalizeComparableVePhone(raw) {
    const d = String(raw || '').replace(/\D/g, '');
    if (d.length === 13 && d.startsWith('580')) return '58' + d.slice(3);
    if (d.length === 11 && d.startsWith('0')) return '58' + d.slice(1);
    if (d.length === 10 && /^[24]\d{9}$/.test(d)) return '58' + d;
    return d;
  }

  function checkEmergencyDistinct() {
    const p1 = normalizeComparableVePhone(phoneInput.value);
    const p2 = normalizeComparableVePhone(emergPhoneInput.value);
    if (p1 && p2 && p1.length >= 10 && p1 === p2) {
      emergPhoneInput.setCustomValidity('Debe ser un teléfono distinto al tuyo.');
    } else {
      emergPhoneInput.setCustomValidity('');
    }
  }

  phoneInput.addEventListener('input', checkEmergencyDistinct);
  emergPhoneInput.addEventListener('input', checkEmergencyDistinct);
  emergPhoneInput.addEventListener('blur', checkEmergencyDistinct);

  birthInput.addEventListener('change', () => {
    const val = birthInput.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      minorNotice.hidden = true;
      return;
    }
    const [y, m, d] = val.split('-').map(Number);
    const now = new Date();
    let age = now.getFullYear() - y;
    if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) {
      age -= 1;
    }
    const isMinor = age >= 10 && age < 18;
    minorNotice.hidden = !isMinor;
    if (isMinor) {
      parentescoSelect.value = 'Representante Legal';
    }
  });

  function toggleHealthDetail() {
    const show = saludSi.checked;
    healthWrapper.hidden = !show;
    healthTextarea.required = show;
    if (!show) {
      healthTextarea.value = '';
      healthTextarea.setCustomValidity('');
    }
  }

  saludSi.addEventListener('change', toggleHealthDetail);
  saludNo.addEventListener('change', toggleHealthDetail);

  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.className = 'visually-hidden';
  document.body.appendChild(announcer);
  let announceTimer;

  function linkError(el, shown) {
    const errorId = el.dataset?.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length > 0) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  }

  const dirtyState = new WeakMap();

  function syncFieldState(el, announce = false) {
    if (!el || !el.matches || !el.matches('input, select, textarea')) return;
    const state = dirtyState.get(el);
    const interacted = Boolean(state && state.hasBlurred && state.hasInteracted);
    let isInvalid = false;
    try {
      isInvalid = el.matches(':user-invalid') || (interacted && !el.validity.valid);
    } catch {
      isInvalid = interacted && !el.validity.valid;
    }

    el.classList.toggle('user-invalid-fallback', isInvalid);
    el.classList.toggle('user-valid-fallback', interacted && el.validity.valid);
    el.setAttribute('aria-invalid', isInvalid ? 'true' : 'false');
    linkError(el, isInvalid);

    const errNode = el.dataset?.error ? document.getElementById(el.dataset.error) : null;
    if (errNode) {
      errNode.classList.toggle('is-visible', isInvalid);
    }

    if (isInvalid && announce && errNode) {
      clearTimeout(announceTimer);
      announcer.textContent = '';
      announceTimer = setTimeout(() => {
        announcer.textContent = errNode.textContent.replace(/\s+/g, ' ').trim();
      }, 450);
    }
  }

  form.querySelectorAll('input, select, textarea').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });

  form.addEventListener('input', (e) => {
    const el = e.target;
    const st = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
    st.hasInteracted = true;
    dirtyState.set(el, st);
    if (st.hasBlurred) syncFieldState(el, false);
  });

  form.addEventListener('change', (e) => {
    const el = e.target;
    if (el.name === 'turnoHabitual') {
      document.getElementById('err-turno').classList.remove('is-visible');
    }
    if (el.name === 'experienciaPrevia') {
      document.getElementById('err-experiencia').classList.remove('is-visible');
    }
    const st = dirtyState.get(el) || { hasInteracted: true, hasBlurred: true };
    st.hasInteracted = true;
    dirtyState.set(el, st);
    syncFieldState(el, true);
  });

  form.addEventListener(
    'blur',
    (e) => {
      const el = e.target;
      const st = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
      st.hasBlurred = true;
      dirtyState.set(el, st);
      if (st.hasInteracted) syncFieldState(el, true);
    },
    true
  );

  form.addEventListener(
    'invalid',
    (e) => {
      e.preventDefault();
      const el = e.target;
      dirtyState.set(el, { hasInteracted: true, hasBlurred: true });
      syncFieldState(el, false);
      if (el.name === 'turnoHabitual') {
        document.getElementById('err-turno').classList.add('is-visible');
      }
      if (el.name === 'experienciaPrevia') {
        document.getElementById('err-experiencia').classList.add('is-visible');
      }
    },
    true
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    statusBanner.hidden = true;
    checkEmergencyDistinct();

    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector(':invalid');
      if (firstInvalid) {
        firstInvalid.focus();
      }
      return;
    }

    const fd = new FormData(form);
    const payload = {
      website_url: fd.get('website_url') || '',
      nombreCompleto: fd.get('nombreCompleto') || '',
      tipoDocumento: fd.get('tipoDocumento') || 'V',
      cedula: fd.get('cedula') || '',
      telefono: fd.get('telefono') || '',
      fechaNacimiento: fd.get('fechaNacimiento') || '',
      sectorResidencia: fd.get('sectorResidencia') || '',
      instagram: fd.get('instagram') || '',
      turnoHabitual: fd.get('turnoHabitual') || '',
      experienciaPrevia: fd.get('experienciaPrevia') || '',
      emergenciaNombre: fd.get('emergenciaNombre') || '',
      emergenciaParentesco: fd.get('emergenciaParentesco') || 'Madre / Padre',
      emergenciaTelefono: fd.get('emergenciaTelefono') || '',
      tieneCondicionSalud: fd.get('tieneCondicionSalud') === 'si',
      detalleCondicionSalud: fd.get('detalleCondicionSalud') || '',
      aceptaTerminos: document.getElementById('aceptaTerminos').checked
    };

    submitBtn.disabled = true;
    submitBtn.textContent = 'Guardando tu ficha...';

    try {
      const res = await fetch('/api/registro-atleta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        statusBanner.textContent =
          data.message || 'Verifica los campos marcados e intenta nuevamente.';
        statusBanner.hidden = false;
        if (data.field && document.getElementById(data.field)) {
          const target = document.getElementById(data.field);
          dirtyState.set(target, { hasInteracted: true, hasBlurred: true });
          target.focus();
        } else {
          statusBanner.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      form.hidden = true;
      successView.hidden = false;
      document.title = '¡Ficha Registrada! | Energy Box C.A.';
      successHeading.focus();
    } catch {
      statusBanner.textContent =
        'Error de conexión. Verifica tu internet e intenta nuevamente.';
      statusBanner.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Guardar mi Ficha de Atleta ⚡';
    }
  });
})();
