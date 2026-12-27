import React, { useEffect, useRef, useState } from 'react';
import WhatsAppFloatingButton from './components/WhatsAppFloatingButton';
import {
  BOX_INFO,
  COACHES_PILARES,
  DISCIPLINAS,
  FAQS,
  PLANES_PRECIOS,
  TESTIMONIOS
} from './data/gymData';
import { trackWhatsAppLead } from './services/analytics';

function isChristmasSeasonVET(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value || '2027';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '05';
    const vetDate = `${y}-${m}-${d}`;
    return vetDate >= '2026-12-19' && vetDate <= '2027-01-04';
  } catch {
    return false;
  }
}

function App() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const hamburgerBtnRef = useRef(null);
  const christmasBreakActive = isChristmasSeasonVET();

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
        hamburgerBtnRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  const handleNavClick = () => {
    setMobileMenuOpen(false);
  };

  return (
    <>
      {/* Header Unificado Fijo */}
      <div className="site-header-fixed">
        {/* Barra de Bienvenida Superior - Adapta automáticamente Temporada Navideña hasta el 4 de Enero */}
        <div className="top-notice-bar">
          {christmasBreakActive ? (
            <>
              <span>
                🎄 <strong>Receso Navideño hasta el 4 de Ene</strong> &bull;{' '}
                <strong>Tu 1ª Clase de Prueba es Gratis</strong> (Reapertura Lunes 5 de Ene) &bull; Todos los niveles en Las Clavellinas
              </span>
              <a
                href="https://wa.me/584149147288?text=Hola%20Energy%20Box!%20Me%20gustar%C3%ADa%20agendar%20mi%201ra%20clase%20de%20prueba%20gratis"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackWhatsAppLead('top_welcome_bar', 'clase_gratis_enero')}
              >
                Apartar Cupo 5 de Ene &rarr;
              </a>
            </>
          ) : (
            <>
              <span>✨ <strong>Tu 1ª Clase de Prueba es Gratis</strong> &bull; Todos los niveles en Las Clavellinas</span>
              <a
                href="https://wa.me/584149147288?text=Hola%20Energy%20Box!%20Me%20gustar%C3%ADa%20agendar%20mi%201ra%20clase%20de%20prueba%20gratis"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackWhatsAppLead('top_welcome_bar', 'clase_gratis')}
              >
                Agendar por WhatsApp &rarr;
              </a>
            </>
          )}
        </div>

        {/* Header / Navbar */}
        <nav className="navbar" aria-label="Navegación principal">
          <div className="container nav-container">
            <a href="#" className="logo" onClick={handleNavClick}>
              <img src="/assets/logo.png" alt="Energy Box C.A. Logo" width="160" height="50" />
            </a>

            {/* Enlaces de Navegación (Desktop + Drawer Móvil) */}
            <ul id="site-nav-links" className={`nav-links ${mobileMenuOpen ? 'nav-links-mobile-open' : ''}`}>
              <li><a href="#disciplinas" onClick={handleNavClick}>Disciplinas</a></li>
              <li><a href="#comunidad" onClick={handleNavClick}>Comunidad & Coaches</a></li>
              <li><a href="#horarios" onClick={handleNavClick}>Horarios y Tarifas</a></li>
              <li><a href="#ubicacion" onClick={handleNavClick}>Ubicación</a></li>
              <li><a href="#faq" onClick={handleNavClick}>FAQ</a></li>
              <li className="mobile-drawer-cta">
                <a
                  href="https://wa.me/584149147288?text=Hola%20Energy%20Box!%20Quisiera%20informaci%C3%B3n%20para%20entrenar."
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary btn-block"
                  onClick={() => {
                    handleNavClick();
                    trackWhatsAppLead('mobile_drawer');
                  }}
                >
                  💬 WhatsApp: 0414-9147288
                </a>
              </li>
            </ul>

            {/* Botón WhatsApp Desktop */}
            <a
              href="https://wa.me/584149147288?text=Hola%20Energy%20Box!%20Quisiera%20informaci%C3%B3n%20para%20entrenar."
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary nav-desktop-cta"
              onClick={() => trackWhatsAppLead('navbar_desktop')}
            >
              <span style={{ fontSize: '0.9em', marginRight: '6px' }}>💬</span> WhatsApp: 0414-9147288
            </a>

            {/* Botón Hamburguesa Interactivo y Accesible */}
            <button
              ref={hamburgerBtnRef}
              type="button"
              className={`nav-hamburger ${mobileMenuOpen ? 'open' : ''}`}
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label={mobileMenuOpen ? 'Cerrar menú de navegación' : 'Abrir menú de navegación'}
              aria-expanded={mobileMenuOpen}
              aria-controls="site-nav-links"
            >
              <span className="hamburger-line"></span>
              <span className="hamburger-line"></span>
              <span className="hamburger-line"></span>
            </button>
          </div>
        </nav>
      </div>

      {/* Overlay oscuro para cerrar el menú móvil al hacer clic fuera */}
      {mobileMenuOpen && (
        <div 
          className="mobile-drawer-backdrop" 
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        ></div>
      )}

      {/* Hero Section */}
      <header className="hero">
        <div className="hero-overlay"></div>
        <div className="container hero-content">
          <div className="hero-location-badge">📍 Guarenas &bull; Las Clavellinas</div>
          <h1>El Box de CrossFit y<br /><span className="text-highlight">Entrenamiento Funcional</span></h1>
          <p>
            Entrena con coaches certificados en <strong>Guarenas</strong>. Clases de alta intensidad 100% adaptables para principiantes y atletas de todos los niveles.
          </p>
          <div className="hero-buttons">
            <a
              href="https://wa.me/584149147288?text=Hola!%20Quiero%20agendar%20mi%20clase%20de%20prueba%20gratis%20en%20Energy%20Box"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-large btn-glow"
              style={{ display: 'inline-block', marginRight: '1rem', marginBottom: '0.75rem' }}
              onClick={() => trackWhatsAppLead('hero_free_trial', 'clase_gratis')}
            >
              🔥 Agenda Tu Clase Gratis
            </a>
            <a
              href="#horarios"
              className="btn btn-secondary btn-large"
              style={{ display: 'inline-block', marginBottom: '0.75rem' }}
            >
              Ver Horarios y Tarifas
            </a>
          </div>
          <div className="hero-trust-bar">
            <span>⭐ Clases 100% guiadas &bull; Sin experiencia previa requerida &bull; Comunidad cercana en Guarenas</span>
          </div>
        </div>
      </header>

      {/* Disciplinas Section */}
      <section id="disciplinas" className="section">
        <div className="container">
          <h2 className="section-title">Nuestras <span className="text-highlight">Disciplinas</span></h2>
          <div className="disciplines-grid">
            {DISCIPLINAS.map((item) => (
              <div key={item.id} className="discipline-card">
                <div className="card-icon">{item.icon}</div>
                <h3>{item.title}</h3>
                <p>{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECCIÓN COMUNIDAD, COACHES Y PRUEBA SOCIAL (Fase 5 CRO) */}
      <section id="comunidad" className="section section-comunidad">
        <div className="container">
          <h2 className="section-title">Comunidad y <span className="text-highlight">Coaches</span></h2>
          <p className="comunidad-intro-subtitle">
            Detrás de cada repetición hay un coach cuidando tu postura y una comunidad en <strong>Guarenas</strong> motivándote a superarte cada día.
          </p>

          {/* Tarjetas de Pilares Técnicos y Coaches */}
          <div className="coaches-grid">
            {COACHES_PILARES.map((pilar) => (
              <div
                key={pilar.id}
                className={pilar.featured ? 'coach-card coach-card-featured' : 'coach-card'}
              >
                <div className="coach-avatar-icon">{pilar.icon}</div>
                <h3>{pilar.title}</h3>
                <span className="coach-role">{pilar.role}</span>
                <p>{pilar.description}</p>
                <span className={pilar.featured ? 'coach-pill coach-pill-gold' : 'coach-pill'}>
                  {pilar.pill}
                </span>
              </div>
            ))}
          </div>

          {/* Testimonios Reales de Atletas */}
          <div className="testimonials-section-wrapper">
            <h3 className="testimonials-heading">
              Lo que dice nuestra <span className="text-highlight">Comunidad</span>
            </h3>
            <p className="testimonials-subheading">Historias reales de personas que empezaron desde cero en Las Clavellinas</p>

            <div className="testimonials-grid">
              {TESTIMONIOS.map((testimonio) => (
                <div key={testimonio.id} className="testimonial-card">
                  <div className="testimonial-stars">{testimonio.stars}</div>
                  <p className="testimonial-text">{testimonio.quote}</p>
                  <div className="testimonial-author-box">
                    <div className="author-avatar">{testimonio.avatar}</div>
                    <div className="author-info">
                      <strong>{testimonio.author}</strong>
                      <span>{testimonio.detail}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="community-instagram-callout">
              <p className="community-instagram-text">
                ¿Quieres ver cómo entrenamos día a día en Las Clavellinas? Mira videos reales de nuestros WODs y atletas:
              </p>
              <a
                href="https://www.instagram.com/energy.box1/"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-instagram-cta"
              >
                <svg
                  className="instagram-svg-icon"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
                  <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                  <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
                </svg>
                <span>Instagram @energy.box1</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Horarios y Tarifas Section */}
      <section id="horarios" className="section section-dark">
        <div className="container">
          <h2 className="section-title">Horarios y <span className="text-highlight">Tarifas</span></h2>

          <div className="schedule-pricing-container">
            {/* Tabla de Horarios */}
            <div className="schedule-box">
              <h3>Horarios de Clases</h3>
              <p className="schedule-box-subtitle">Lunes a Viernes &bull; Entrenamientos en Guarenas</p>
              {christmasBreakActive && (
                <p className="seasonal-holiday-banner">
                  🎄 <strong>Pausa Navideña hasta el 4 de enero:</strong> Retomamos todos los turnos el <strong>Lunes 5 de enero</strong>. ¡Ya puedes apartar tu cupo de reapertura por WhatsApp!
                </p>
              )}
              <table className="schedule-table">
                <thead>
                  <tr>
                    <th>Turno</th>
                    <th colSpan="2">Horarios Disponibles</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>Mañana</strong></td>
                    <td>6:30 AM - 7:30 AM</td>
                    <td>7:30 AM - 8:30 AM</td>
                  </tr>
                  <tr>
                    <td><strong>Mediodía</strong></td>
                    <td colSpan="2" className="schedule-closed">Cerrado para recuperación</td>
                  </tr>
                  <tr>
                    <td><strong>Tarde/Noche</strong></td>
                    <td>6:30 PM - 7:30 PM</td>
                    <td>7:30 PM - 8:30 PM</td>
                  </tr>
                </tbody>
              </table>
              <div className="schedule-notice">
                <span>⏱️ Todas las clases inician puntuales e incluyen calentamiento, técnica y WOD guiado.</span>
              </div>
            </div>

            {/* Tarjetas de Precios y Planes (Fase 4 CRO) */}
            <div className="pricing-box">
              <h3>Planes por Clases</h3>
              <p className="pricing-bcv-header">
                💵 Precios en Referencia ($) a la <strong>Tasa BCV del día</strong>. Se descuentan por asistencia (tú eliges qué días venir de Lun a Vie). Sin matrícula.
              </p>

              <div className="pricing-cards-wrapper">
                {PLANES_PRECIOS.map((plan) => (
                  <article
                    key={plan.id}
                    className={
                      plan.featured ? 'pricing-card pricing-card-featured' : 'pricing-card'
                    }
                  >
                    {plan.ribbon && <div className="featured-ribbon">{plan.ribbon}</div>}
                    <div className="pricing-card-header">
                      <h4>{plan.name}</h4>
                      <span className={plan.featured ? 'pricing-tag featured-tag' : 'pricing-tag'}>
                        {plan.tag}
                      </span>
                    </div>
                    <div className="pricing-amount">
                      <span className="price-currency">Ref</span>
                      <span className="price-val">{plan.priceVal}</span>
                      <span className="price-frequency">{plan.frequency}</span>
                    </div>
                    <p className="pricing-bcv-note">{plan.bcvNote}</p>
                    <ul className="pricing-features">
                      {plan.features.map((feat) => (
                        <li key={feat}>✓ {feat}</li>
                      ))}
                    </ul>
                    <a
                      href={plan.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={
                        plan.featured
                          ? 'btn btn-primary btn-block btn-pricing-action'
                          : 'btn btn-secondary btn-block btn-pricing-action'
                      }
                      onClick={() => trackWhatsAppLead(plan.analyticsSource, plan.analyticsPlan)}
                    >
                      {plan.ctaText}
                    </a>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Ubicación Section */}
      <section id="ubicacion" className="section">
        <div className="container">
          <h2 className="section-title">Nuestra <span className="text-highlight">Ubicación</span></h2>
          <p style={{ textAlign: 'center', marginBottom: '2rem' }}>
            Ven a conocernos y vive la experiencia Energy Box en <strong>Guarenas</strong>.<br/>
            📍 Avenida principal las clavellinas, Al lado de la cancha techada, Guarenas, Municipio Plaza, Estado Miranda.
          </p>
          <div className="map-container">
            <iframe
              title="Ubicación oficial de Energy Box C.A. en Las Clavellinas, Guarenas"
              width="100%"
              height="450"
              style={{ border: '1px solid var(--border-color)', borderRadius: '12px' }}
              src="https://maps.google.com/maps?q=10.460466,-66.618428&hl=es&z=17&output=embed"
              loading="lazy"
              allowFullScreen
            ></iframe>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="section section-dark" aria-labelledby="faq-heading">
        <div className="container faq-container">
          <h2 id="faq-heading" className="section-title">Preguntas <span className="text-highlight">Frecuentes</span></h2>
          <div className="faq-accordion">
            {FAQS.map((faq) => (
              <details key={faq.id}>
                <summary>{faq.question}</summary>
                <div className="faq-content">
                  <p>{faq.answer}</p>
                </div>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Footer / Contact */}
      <footer id="contacto" className="footer">
        <div className="container footer-grid">
          <div className="footer-info">
            <img src="/assets/logo.png" alt="Energy Box Logo Footer" className="footer-logo" width="160" height="60" />
            <p>Supera tus límites con la mejor comunidad de fitness.</p>
            <div className="company-details">
              <p><strong>{BOX_INFO.name} - Guarenas</strong></p>
              <p><strong>RIF:</strong> {BOX_INFO.rif}</p>
              <p><strong>Asistente 24/7:</strong> {BOX_INFO.assistantPhoneDisplay}</p>
              <p><strong>Coaches / Recepción:</strong> {BOX_INFO.phoneDisplay}</p>
              <p>
                <strong>Comunidad:</strong>{' '}
                <a
                  href={BOX_INFO.instagramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="footer-legal-link"
                >
                  Instagram {BOX_INFO.instagramHandle}
                </a>
              </p>
            </div>
          </div>

          <div className="footer-form-container" style={{ textAlign: 'center' }}>
            <h3>Contáctanos</h3>
            <p style={{ marginBottom: '1.5rem' }}>
              Inicia en segundos con nuestro asistente 24/7 o comunícate directo con recepción y coaches.
            </p>
            <a
              href="https://wa.me/584149147288?text=Hola!%20Quiero%20agendar%20mi%20clase%20de%20prueba%20gratis%20en%20Energy%20Box"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-large"
              style={{ display: 'inline-block', marginBottom: '0.85rem' }}
              onClick={() => trackWhatsAppLead('footer_contact', 'asistente_24_7')}
            >
              <span style={{ fontSize: '1.2rem', marginRight: '8px' }}>⚡</span> Clase Gratis / Info 24/7: 0414-9147288
            </a>
            <div>
              <a
                href="https://wa.me/584167130325?text=Hola%20Coach%20Energy%20Box!%20Quisiera%20atenci%C3%B3n%20directa%20de%20recepci%C3%B3n."
                target="_blank"
                rel="noopener noreferrer"
                className="footer-legal-link"
                onClick={() => trackWhatsAppLead('footer_coach_direct', 'coach_humano')}
              >
                💬 Atención directa Coaches / Administración: 0416-7130325
              </a>
            </div>
          </div>
        </div>
        <div className="footer-bottom">
          <p>
            &copy; 2026 Energy Box C.A. Todos los derechos reservados. &bull;{' '}
            <a href="/registro" className="footer-legal-link">
              Ficha de Atletas
            </a>{' '}
            &bull;{' '}
            <a href="/privacidad" className="footer-legal-link">
              Política de Privacidad
            </a>{' '}
            &bull;{' '}
            <a href="/condiciones" className="footer-legal-link">
              Condiciones del Servicio
            </a>
          </p>
        </div>
      </footer>

      {/* Botón Flotante Persistente de WhatsApp (Fase 2 CRO) */}
      <WhatsAppFloatingButton />
    </>
  );
}

export default App;
