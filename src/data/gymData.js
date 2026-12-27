/**
 * =========================================================================
 * ENERGY BOX C.A. - DATA CENTRALIZADA DEL BOX (GUARENAS)
 * =========================================================================
 * Fuente única de verdad (DRY) consumida por src/App.jsx y verificada
 * por contrato automático contra PLAN_CATALOG en api/_lib/botFlows.js.
 */

export const BOX_INFO = {
  name: 'Energy Box C.A.',
  location: 'Guarenas, Municipio Plaza, Estado Miranda',
  addressDetail: 'Avenida principal las clavellinas, Al lado de la cancha techada',
  rif: 'J-504118702',
  phoneDisplay: '0416-7130325',
  phoneInternational: '+584167130325',
  phoneDigits: '584167130325',
  assistantPhoneDisplay: '0414-9147288',
  assistantPhoneInternational: '+584149147288',
  assistantPhoneDigits: '584149147288',
  instagramHandle: '@energy.box1',
  instagramUrl: 'https://www.instagram.com/energy.box1/',
  coordinates: {
    lat: 10.460466,
    lng: -66.618428
  }
};

export const DISCIPLINAS = [
  {
    id: 'wods',
    icon: '💪',
    title: 'WODs',
    description:
      'Workout of the Day. Combinaciones diarias de alta intensidad para desafiar todos tus límites.'
  },
  {
    id: 'weightlifting',
    icon: '🏋️‍♂️',
    title: 'Weightlifting',
    description:
      'Técnica y fuerza pura. Mejora tus levantamientos olímpicos (Snatch y Clean & Jerk).'
  },
  {
    id: 'gymnastics',
    icon: '🤸‍♀️',
    title: 'Gymnastics',
    description:
      'Domina tu peso corporal. Desarrollo de core, equilibrio y movimientos gimnásticos.'
  },
  {
    id: 'endurance',
    icon: '🏃‍♂️',
    title: 'Endurance',
    description:
      'Aumenta tu capacidad aeróbica y resistencia cardiovascular para ir siempre un paso más allá.'
  }
];

export const COACHES_PILARES = [
  {
    id: 'coach-rosdelys',
    icon: '🏋️‍♀️',
    title: 'Coach Rosdelys',
    role: 'Atleta & Formación CrossFit',
    description:
      'Atleta CrossFit con años de experiencia y práctica constante. Destaca por sus excelentes principios de entrenamiento y formación técnica para adaptar cada clase a tu nivel.',
    pill: '✓ Escalabilidad Total',
    featured: false
  },
  {
    id: 'comunidad',
    icon: '🤝',
    title: 'Comunidad Sin Egos',
    role: 'El Box de Guarenas',
    description:
      'Celebramos tanto al que levanta 100 kg como al que logra su primera flexión. En Las Clavellinas todos nos apoyamos para no abandonar.',
    pill: '✓ Ambiente Inclusivo',
    featured: true
  },
  {
    id: 'coach-alexander',
    icon: '🏋️‍♂️',
    title: 'Coach Alexander',
    role: 'Especialista en Fuerza & Gimnasia',
    description:
      'Especialista en entrenamiento de Fuerza y Gimnasia funcional, practicante de artes marciales. Prioriza la seguridad, prevención de lesiones y el fortalecimiento real.',
    pill: '✓ Salud Articular & Fuerza',
    featured: false
  }
];

export const TESTIMONIOS = [
  {
    id: 't1',
    stars: '⭐⭐⭐⭐⭐',
    quote:
      '"Tenía años sin hacer deporte y me daba miedo el CrossFit por temor a lesionarme. En Energy Box los entrenadores me enseñaron paso a paso desde el primer día. ¡Hoy es mi mejor momento del día!"',
    author: 'Mariana Gómez',
    avatar: 'MG',
    detail: 'Atleta activa • Turno Mañana'
  },
  {
    id: 't2',
    stars: '⭐⭐⭐⭐⭐',
    quote:
      '"El compañerismo en Las Clavellinas es increíble. Los coaches tienen una paciencia de oro y el turno de la noche me queda perfecto después de salir del trabajo. 100% recomendado."',
    author: 'Carlos Rodríguez',
    avatar: 'CR',
    detail: 'Atleta activo • Turno Noche'
  },
  {
    id: 't3',
    stars: '⭐⭐⭐⭐⭐',
    quote:
      '"El ambiente es súper sano, las instalaciones están impecables y las tarifas a tasa oficial BCV son completamente claras y justas. No cambio Energy Box por nada."',
    author: 'Elena Pacheco',
    avatar: 'EP',
    detail: 'Atleta activa • Principiante'
  }
];

export const PLANES_PRECIOS = [
  {
    id: 'plan-3-clases',
    code: 'plan_semanal_7',
    name: 'Plan 3 Clases',
    tag: 'Vigencia: 10 Días Continuos',
    usdRef: 7,
    classesCount: 3,
    validityDays: 10,
    priceVal: '$7',
    frequency: '/ 3 clases',
    bcvNote: 'Facturado a Tasa BCV del día',
    features: [
      '3 clases descontables por asistencia',
      'Vigencia de 10 días continuos',
      'Tú eliges qué días Lun–Vie asistir',
      'Calentamiento, técnica y WOD guiado'
    ],
    ctaText: 'Elegir Plan 3 Clases',
    whatsappUrl:
      'https://wa.me/584149147288?text=Hola!%20Me%20interesa%20inscribirme%20en%20el%20Plan%203%20Clases%20(Ref%20$7)%20en%20Energy%20Box',
    analyticsSource: 'pricing_card_3_clases',
    analyticsPlan: 'Plan-3-Clases',
    featured: false
  },
  {
    id: 'plan-12-clases',
    code: 'plan_basico_25',
    name: 'Plan 12 Clases',
    tag: 'Vigencia: 35 Días (1 Mes + 5 Días)',
    ribbon: '🔥 Más Popular • Mejor Hábito',
    usdRef: 25,
    classesCount: 12,
    validityDays: 35,
    priceVal: '$25',
    frequency: '/ 12 clases',
    bcvNote: 'Facturado a Tasa BCV del día',
    features: [
      '12 clases descontables por asistencia',
      '35 días de vigencia (incluye 5 días extra)',
      'Flexibilidad total de días Lun–Vie',
      'Seguimiento de tu avance y escalabilidad'
    ],
    ctaText: 'Inscribirme en 12 Clases',
    whatsappUrl:
      'https://wa.me/584149147288?text=Hola!%20Me%20interesa%20inscribirme%20en%20el%20Plan%2012%20Clases%20(Ref%20$25)%20en%20Energy%20Box',
    analyticsSource: 'pricing_card_12_clases',
    analyticsPlan: 'Plan-12-Clases',
    featured: true
  },
  {
    id: 'plan-16-clases',
    code: 'plan_plus_30',
    name: 'Plan 16 Clases',
    tag: 'Vigencia: 35 Días • Mayor Avance',
    usdRef: 30,
    classesCount: 16,
    validityDays: 35,
    priceVal: '$30',
    frequency: '/ 16 clases',
    bcvNote: 'Facturado a Tasa BCV del día',
    features: [
      '16 clases descontables por asistencia',
      '35 días de vigencia (incluye 5 días extra)',
      'Progreso acelerado en fuerza y cardio',
      'Mejor valor por clase del Box'
    ],
    ctaText: 'Inscribirme en 16 Clases',
    whatsappUrl:
      'https://wa.me/584149147288?text=Hola!%20Me%20interesa%20inscribirme%20en%20el%20Plan%2016%20Clases%20(Ref%20$30)%20en%20Energy%20Box',
    analyticsSource: 'pricing_card_16_clases',
    analyticsPlan: 'Plan-16-Clases',
    featured: false
  }
];

export const FAQS = [
  {
    id: 'faq-planes-clases',
    question: '¿Cómo funcionan los planes por clases y cuántos días duran?',
    answer:
      'Tus clases se descuentan únicamente por cada día que asistes a entrenar, por lo que tú eliges libremente qué días venir de lunes a viernes. El Plan 3 Clases tiene 10 días continuos de vigencia, y los Planes de 12 y 16 Clases incluyen 35 días continuos (1 mes más 5 días extra de holgura para cualquier imprevisto).'
  },
  {
    id: 'faq-experiencia',
    question: '¿Necesito tener experiencia previa para unirme?',
    answer:
      'No, nuestras clases son adaptables a cualquier nivel. Nuestros coaches te guiarán paso a paso, desde los fundamentos básicos hasta movimientos más complejos cuando estés listo.'
  },
  {
    id: 'faq-equipo',
    question: '¿Qué equipo necesito llevar?',
    answer:
      'Solo necesitas ropa deportiva cómoda, zapatos deportivos (preferiblemente de suela plana), buena hidratación y una toalla. Todo el equipamiento de entrenamiento lo ponemos nosotros.'
  },
  {
    id: 'faq-lesiones',
    question: '¿Tengo una lesión antigua, puedo entrenar?',
    answer:
      'Siempre y cuando tengas aprobación de tu médico, sí. Es fundamental que informes a nuestros coaches sobre cualquier condición o lesión antes de iniciar. Ellos adaptarán (escalarán) los ejercicios para que entrenes de forma segura.'
  }
];
