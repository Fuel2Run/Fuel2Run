'use strict';

/* =====================================================================
   FUEL2RUN — Version 3
   ---------------------------------------------------------------------
   1. RULES       Reference values (PRD "Energy Spending Calculator rules")
   2. TEXT        All French / English texts
   3. ICONS       Small line icons (inline SVG)
   4. CALCULATOR  Pure calculation functions (no page access)
   5. PAGE        Reading inputs, rendering results, events
   ===================================================================== */


/* =====================================================================
   1. RULES — edit these numbers to tune the model
   ===================================================================== */
const RULES = {
  // R1 – VO2max (ml/kg/min): the user's value, or an estimate from age; then × sport factor
  vo2max: {
    refValue: 50, refAge: 35, perYear: 0.35,
    sportFactor: { running: 1.00, trail: 1.00, cycling: 0.93, swimming: 0.85 },
  },

  // R2 – Share of VO2max held, from the effort metric chosen for the sport:
  //  pace (running, trail) · power (cycling) · swim (pace + CSS) · hr (heart rate, all sports)
  methods: {
    running: ['pace', 'hr'],
    trail: ['pace', 'hr'],
    cycling: ['power', 'hr'],
    swimming: ['swim', 'hr'],
  },

  // F19 – Triathlon: swim → T1 → bike → T2 → run. Each segment has its own time and effort
  //       measure (and the sport factor of R1). Transitions at an easy effort. Eating only on bike + run.
  triathlon: {
    order: ['swim', 't1', 'bike', 't2', 'run'],
    sport: { swim: 'swimming', bike: 'cycling', run: 'running' },
    canEat: { swim: false, t1: false, bike: true, t2: false, run: true },
    transitionFraction: 0.50,
    minSegmentMinutes: 5,
  },

  // F21 – Products: grams of carbs per unit (defaults, editable). Drink = per 500 ml bottle.
  products: { gel: 25, bar: 25, drink: 30 },
  //       Feeding schedule: checked every 5 min; not before 20 min, not in the last 10 min;
  //       bars (cycling, trail) until 75 % of the race, then gels.
  schedule: { checkMinutes: 5, firstMinutes: 20, stopBeforeEndMinutes: 10, barsUntilShare: 0.75, bottleMl: 500 },

  // F22 – Sweat test: sweat rate (L/h) = (weight before − after + drunk) ÷ hours.
  //       Race sweat = rate + 30 ml/h per °C warmer than the test; drink 75 % of it.
  sweat: { perDegree: 30, replaceShare: 0.75, warnLossShare: 0.02, maxRate: 4 },
  savedPlansMax: 20,

  // R2e – Péronnet endurance index: race share = 1 − E × ln(minutes ÷ 7) ÷ 100.
  //       Used for the "too ambitious" check (E = ceilingIndex) and the equivalent-E advice (up to maxAdviceE).
  pace: {
    defaultE: 8,
    ceilingIndex: 4,
    maxAdviceE: 12,
    refMinutes: 7, min: 0.30, max: 0.95,
  },

  // R2a – O2 cost of running on flat ground (ACSM): ml/kg/min = cost × speed (m/min) + rest
  runningCost: { runMlPerKgPerMetre: 0.2, walkMlPerKgPerMetre: 0.1, restMl: 3.5, runFromMetresPerMin: 134, maxKmh: 25 },

  // R2a – Climb: effort-km = km + D+ ÷ 100. Terrain factor on the O2 cost (technical trail).
  climb: { metresPerKm: 100 },
  terrain: { running: 1.00, trail: 1.05 },

  // R2b – O2 cost of cycling (ACSM leg ergometry): ml/kg/min = cost × watts ÷ kg + base
  cyclingCost: { mlPerWatt: 10.8, baseMl: 7 },

  // R2b – Average power from distance, D+ and time (no wind, average speed):
  //   power × efficiency = (crr × total kg × 9.81 + ½ × air × CdA × v²) × v + total kg × 9.81 × D+ ÷ seconds
  bikePower: { crr: 0.004, cda: 0.30, airDensity: 1.2, bikeKg: 9, efficiency: 0.97, maxKmh: 60 },

  // R2c – Swimming: share of VO2max = share at CSS × (speed ÷ CSS speed)²
  swim: { cssFraction: 0.85, exponent: 2 },

  // R2d – Heart rate (Swain): % of VO2 reserve ≈ % of heart-rate reserve
  hr: { maxBase: 208, maxPerYear: 0.7, restDefault: 60, swimOffset: 10, restMl: 3.5 },

  // F14 – Sex (required, male by default): VO2max estimate factor (the age estimate is the male
  //       reference; women ≈ −16 %), carb-share offset (women burn more fat)
  sex: {
    vo2Factor: { male: 1.00, female: 0.84 },
    carbShareOffset: { male: 0, female: -0.05 },
  },

  // F17 / R12 – Uncertainty range around the central estimate
  //   ± points of VO2max depend on how reliable the effort metric is
  range: { carbSharePts: 0.10, fractionPts: { pace: 0.03, power: 0.03, hr: 0.05, swim: 0.06 } },

  // F18 – Adjustable hypotheses: [min, max, step]
  hypotheses: {
    runCost: [0.16, 0.24, 0.005],
    terrain: [1.00, 1.20, 0.01],
    bikeCost: [9.5, 12, 0.1],
    cssFraction: [0.75, 0.95, 0.01],
    carbOffset: [-0.15, 0.15, 0.01],
  },

  // R3 – Weather factor by temperature (°C)
  weather: [
    { test: (t) => t < 5,   label: '< 5 °C',   factor: 1.05 },
    { test: (t) => t <= 20, label: '5–20 °C',  factor: 1.00 },
    { test: (t) => t <= 25, label: '21–25 °C', factor: 1.03 },
    { test: (t) => t <= 30, label: '26–30 °C', factor: 1.06 },
    { test: () => true,     label: '> 30 °C',  factor: 1.10 },
  ],

  // R4 – Energy per litre of oxygen: 4.69 kcal (all fat) to 5.05 kcal (all carbs)
  oxygen: { kcalPerLitreFat: 4.69, kcalPerLitreCarb: 5.05 },

  // R5 – Carb share ≈ share of VO2max ("crossover"), + heat bonus, − drift per hour elapsed
  carbShare: { heatAbove: 25, heatBonus: 0.05, driftPerHour: 0.02, driftMax: 0.12, min: 0.20, max: 0.95 },
  kcalPerGram: 4,

  // R6 – Starting reserves
  reserves: { musclePerKg: 6, musclePerKgLoaded: 9, liver: 100, liverLoaded: 120, bloodPerKg: 0.07 },

  // R7 – Recommended carbs to eat during the effort (g/h)
  intake: [
    { test: (h) => h < 1,  label: '< 1 h',   gph: 0 },
    { test: (h) => h <= 2, label: '1–2 h',   gph: 30 },
    { test: (h) => h <= 3, label: '2–3 h',   gph: 60 },
    { test: () => true,    label: '> 3 h',   gph: 75 },
  ],
  intakeMax: 90,

  // R8 – Timeline steps (hours)
  timeline: { shortUnderHours: 2, shortStep: 0.25, longStep: 1 },

  // R9 – Alerts
  alerts: {
    okFrom: 0.40, tightFrom: 0.25,
    loadingMinPerKg: 8, loadingMaxPerKg: 10, loadingDays: 2, loadingFromHours: 1.5,
  },

  // R10 – Hydration. Effort band from the share of VO2max: < 60 % easy, 60–75 % intense, > 75 % racing
  hydration: {
    base: { easy: 400, intense: 550, racing: 700 },
    intenseFrom: 0.60, racingFrom: 0.75,
    refWeight: 70, perDegree: 30, warmAbove: 20, min: 300, max: 1000, thirstUnderHours: 1,
  },

  // R11 – Sodium: drink × concentration, when the effort is long or hot
  sodium: { mgPerLitre: 600, fromHours: 2, hotAbove: 25, roundTo: 50 },

  // F12 – Carb-loading plan (g of carbs per kg per day). day 0 = race-morning breakfast, 3 h before.
  loadingPlan: [
    { day: -3, min: 5, max: 7, key: 'lp_taper' },
    { day: -2, min: 8, max: 10, key: 'lp_load' },
    { day: -1, min: 8, max: 10, key: 'lp_load' },
    { day: 0, min: 1, max: 2, key: 'lp_breakfast' },
  ],

  // Allowed input ranges
  limits: {
    hours: [0, 48], minutes: [0, 59], temp: [-20, 50],
    weight: [30, 200], age: [10, 100], planned: [0, 150], vo2max: [25, 90],
    distance: [1, 400], dplus: [0, 15000], bikeDist: [1, 1500], bikeDplus: [0, 30000],
    swimDist: [100, 30000], cssMin: [0, 5], cssSec: [0, 59],
    hr: [60, 220], hrMax: [100, 230], hrRest: [30, 100],
    segHours: [0, 24], segMinutes: [0, 59], transition: [0, 60],
    sweatWeight: [30, 200], sweatDrank: [0, 5000], sweatMin: [20, 300],
    productGrams: [5, 120],
    linkMinutes: [10, 48 * 60 + 59], // F23 – session duration received by link
  },
  minDurationMinutes: 10,
};


/* =====================================================================
   2. TEXT — French / English
   ===================================================================== */
const TEXT = {
  fr: {
    page_title: 'Fuel2Run – stratégie glucides et hydratation',
    lang_group: 'Langue',
    sport: 'Sport',
    sport_running: 'Course', sport_trail: 'Trail', sport_cycling: 'Vélo',
    sport_swimming: 'Natation', sport_triathlon: 'Triathlon',
    int_easy: 'Facile', int_intense: 'Intense', int_racing: 'Compétition',
    duration: 'Chrono visé', duration_total: 'Chrono visé total', minutes_label: 'Minutes', seconds_label: 'Secondes',
    temp: 'Temp. (°C)', weight: 'Poids (kg)', age: 'Âge (ans)',
    loading: 'Recharge avant', no: 'Non', yes: 'Oui',

    // Effort metric (R2)
    method: 'Mesure de l’effort',
    m_pace: 'Allure', m_power: 'Distance', m_swim: 'Allure + CSS', m_hr: 'Fréq. cardiaque',
    distance: 'Distance (km)', dplus: 'D+ (m)',
    pace_help: 'Chrono + distance → ton allure. D+ optionnel : 100 m = +1 km-effort.',
    pace_live: (v) => `${v.pace}/km${v.extra}`,
    pace_live_effort: (v) => ` · ${v.kmE} km-effort`,
    power_help: 'Chrono + distance + D+ (optionnel) → ta puissance moyenne (vélo de route, sans vent).',
    power_live: (v) => `${v.kmh} km/h → ≈ ${v.w} W moyens · ${v.wkg} W/kg`,
    err_bike_speed: (v) => `Vitesse impossible à vélo : ${v.kmh} km/h (max ${v.max} km/h). Vérifie la distance ou la durée.`,
    swim_dist: 'Distance (m)', css: 'Allure CSS (/100 m)',
    css_help: 'Chrono + distance → ton allure. CSS = (temps 400 m − temps 200 m, à fond) ÷ 2.',
    swim_live: (v) => `Allure prévue : ${v.pace}/100 m, soit ${v.pct} de ta vitesse CSS.`,
    hr_avg: 'FC moyenne (bpm)', hr_max: 'FC max (option)', hr_rest: 'FC repos (option)',
    hr_live: (v) => `Vides = FC max estimée ${v.max} bpm${v.swim}, FC de repos ${v.rest} bpm. Ta FC prévue = ${v.pct} de ta réserve cardiaque.`,
    hr_swim: ' (−10 dans l’eau)',

    err_speed: (v) => `Allure impossible : ${v.kmh} km/h (max ${v.max} km/h). Vérifie la distance ou la durée.`,
    err_hr: (v) => `Vérifie ta fréquence cardiaque : elle doit être au-dessus de ta FC de repos (${v.rest}) et au plus ta FC max (${v.max}).`,
    sum_pace: (v) => `${v.km} km${v.dplus} (${v.pace}/km)`,
    sum_dplus: (v) => ` · D+ ${v.m} m`,
    sum_swim: (v) => `${v.m} m (${v.pace}/100 m, CSS ${v.css})`,
    sum_hr: (v) => `FC ${v.hr} bpm (${v.pct} de réserve)`,
    adv_too_fast: (v) => `Effort très ambitieux : il demande ${v.pct} de ta VO2max pendant ${v.dur}, au-delà du niveau élite (${v.ceiling} au maximum). Vérifie tes valeurs, ou ta VO2max est peut-être sous-estimée.`,
    adv_effort: (v) => `${v.what} représente ${v.pct} de ta VO2max, soit un indice d’endurance E ≈ ${v.E} (Débutant 10 · Intermédiaire 8 · Confirmé 6 · Élite 5).`,
    what_pace: (v) => `Ton allure de ${v.pace}/km`,
    what_pace_climb: (v) => `Ton allure de ${v.pace}/km (${v.paceE}/km-effort avec le D+)`,
    what_power: (v) => `Tes ${v.km} km à ${v.kmh} km/h (≈ ${v.w} W, ${v.wkg} W/kg)`,
    what_swim: (v) => `Ton allure de ${v.pace}/100 m`,
    what_hr: (v) => `Ta FC de ${v.hr} bpm`,
    vo2max: 'VO2max (ml/kg/min)',
    vo2_hint: (v) => `VO2max de ta montre. Vide = ${v.est} (selon âge et sexe).`,
    basis_age: 'ton âge', basis_age_sex: 'ton âge et ton sexe',
    planned: 'Glucides prévus pendant l’effort (g/h)',
    rec_hint: (v) => `Recommandé : ${v.rec} g/h`,
    use_rec: 'Utiliser',
    calculate: 'Calculer',
    welcome_title: 'Prêt à faire le plein ?',
    welcome_text: 'Quelle stratégie d’alimentation et d’hydratation pour ta course ou ta séance ? Choisis ton sport, ta durée et une mesure de ton effort (allure, distance ou FC) : Fuel2Run estime ta dépense, tes réserves de glucides et ton plan de ravitaillement.',
    welcome_button: 'Calculer ma stratégie',
    footer: 'Estimations, pas un avis médical.',

    err_range: (v) => `Vérifie « ${v.field} » : entre ${v.min} et ${v.max}.`,
    err_duration: (v) => `Le chrono visé doit être d’au moins ${v.min} minutes.`,

    sum_title: 'Ta dépense d’énergie',
    sum_kcal: 'kcal au total',
    sum_carbs: 'de glucides brûlés',
    sum_final: 'à l’arrivée',
    sum_fraction: (v) => `${v.pct} de VO2max`,
    status_ok: 'OK', status_tight: 'Juste', status_low: 'Trop bas',

    plan_title: 'Ton plan',
    before: 'Avant', during: 'Pendant',
    plan_meal: 'Repas habituel riche en glucides 2–3 h avant le départ.',
    plan_loading_on: (v) => `Recharge en glucides : ${v.min}–${v.max} g par jour (${v.kmin}–${v.kmax} g/kg) pendant les ${v.days} jours avant.`,
    plan_loading_off: 'Pas de recharge en glucides prévue.',
    plan_eat: (v) => `Manger ${v.gph} g de glucides par heure, soit ${v.total} g au total.`,
    plan_eat_none: 'Pas d’apport en glucides prévu pendant l’effort.',
    plan_rec: (v) => `Recommandé : ${v.rec} g/h.`,
    plan_drink: (v) => `Boire environ ${v.ml} ml par heure, soit ${v.total} L au total.`,
    plan_drink_thirst: (v) => `Boire selon ta soif (repère : ${v.ml} ml/h).`,

    res_title: 'Tes réserves de glucides',
    res_source: 'Réserve', res_usual: 'Habituel', res_bonus: 'Bonus recharge', res_start: 'Au départ',
    res_muscle: 'Muscles (glycogène)', res_liver: 'Foie (glycogène)', res_blood: 'Sang (glucose)', res_total: 'Total',
    res_note: (v) => `Soit ${v.kcal} kcal d’énergie disponible au départ, sous forme de glucides.`,

    tl_title: 'Évolution de tes réserves',
    tl_sub_short: 'Par tranche de 15 minutes, en grammes de glucides.',
    tl_sub_long: 'Heure par heure, en grammes de glucides.',
    tl_period: 'Période', tl_start: 'Départ', tl_burned: 'Brûlé', tl_eaten: 'Apport', tl_end: 'Reste',

    al_title: 'Alertes et conseils',
    adv_ok: (v) => `Ta stratégie tient : il te reste ${v.final} g de glucides à l’arrivée (${v.pct} de ton stock de départ).`,
    adv_tight: (v) => `Ton stock final est juste : ${v.final} g (${v.pct} de ton stock de départ). Vise au moins ${v.target}.`,
    adv_low: (v) => `Ton stock final est trop bas : ${v.final} g (${v.pct} de ton stock de départ). Risque de « mur » (coup de bambou).`,
    adv_empty: (v) => `À ce rythme, tes réserves seraient vides vers ${v.time} d’effort.`,
    adv_loading: (v) => `Fais une recharge en glucides : ${v.min}–${v.max} g par jour (${v.kmin}–${v.kmax} g/kg) pendant les ${v.days} jours avant l’épreuve.`,
    adv_intake: (v) => `Augmente ton apport pendant l’effort à environ ${v.need} g/h (au lieu de ${v.planned} g/h) pour finir avec ${v.target} de ton stock.`,
    adv_intake_max: (v) => `Monte ton apport au maximum conseillé : ${v.max} g/h (limite digestive).`,
    adv_lower: (v) => `Même avec une recharge et ${v.max} g/h, ton stock resterait trop bas : baisse l’intensité ou raccourcis l’effort.`,
    adv_gut: (v) => `Plus de ${v.max} g/h est difficile à digérer : entraîne ton estomac avant de le tenter en course.`,
    adv_heat: 'Chaleur : ton corps brûle plus de glucides et transpire plus. Bois tôt et régulièrement.',
    adv_short: 'Effort de moins d’une heure : bois selon ta soif.',

    how_title: 'Comment est-ce calculé ?',
    how_intro: 'Chaque chiffre vient des règles ci-dessous, appliquées à tes valeurs. Ce sont des estimations.',
    r1: 'VO2max', r2: 'Effort tenu (% de VO2max)', r3: 'Facteur météo',
    r4: 'Dépense d’énergie', r5: 'Part des glucides', r6: 'Réserves au départ',
    r7: 'Apport recommandé', r8: 'Évolution', r9: 'Alertes', r10: 'Hydratation',
    r1_est: (v) => `${v.ref} − ${v.per} × (${v.age} − ${v.refAge}) = ${v.base} ml/kg/min (estimée selon l’âge)`,
    r1_user: (v) => `${v.base} ml/kg/min (ta valeur)`,
    r1_sport: (v) => ` → × ${v.f} (${v.sport}) = <b>${v.value} ml/kg/min</b>`,
    r1_ref: (v) => `Facteur sport : ${v.list}.`,
    r2_pace_formula: (v) => `${v.km} km${v.climb} en ${v.dur} = ${v.speed} m/min à plat (${v.pace}/km-effort) → O₂ = ${v.cost} × ${v.speed} + ${v.rest}${v.terrain} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} de VO2max</b>`,
    r2_climb: (v) => ` + ${v.dplus} m D+ ÷ ${v.per} = ${v.kmE} km-effort`,
    r2_terrain: (v) => ` puis × ${v.t} (terrain)`,
    r2_pace_ref: (v) => `Coût de la course à plat (ACSM) : ${v.run} ml/kg par mètre (marche sous ${v.kmh} km/h : ${v.walk}) + ${v.rest} de repos. Montée : ${v.per} m de D+ = 1 km-effort. Terrain : route × ${v.road}, trail × ${v.trail}.`,
    r2_power_formula: (v) => `${v.km} km${v.dplus} en ${v.dur} = ${v.kmh} km/h → puissance = (roulement + air ${v.flat} W) + montée ${v.climb} W = ${v.w} W ; ${v.w} W ÷ ${v.kg} kg = ${v.wkg} W/kg → O₂ = ${v.cost} × ${v.wkg} + ${v.base} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} de VO2max</b>`,
    r2_power_ref: (v) => `Puissance : roulement ${v.crr} × (poids + ${v.bike} kg) × 9,81 × v + air ½ × ${v.rho} × CdA ${v.cda} × v³ + montée (poids + ${v.bike} kg) × 9,81 × D+ ÷ secondes, ÷ rendement ${v.eff} (vitesse moyenne, sans vent). Coût du pédalage (ACSM) : ${v.cost} ml/kg/min par W/kg + ${v.base}.`,
    r2_swim_formula: (v) => `Allure ${v.pace}/100 m, CSS ${v.css}/100 m → vitesse = ${v.ratio} de la CSS → ${v.cssF} × ${v.ratio}² = <b>${v.frac} de VO2max</b>`,
    r2_swim_ref: (v) => `Hypothèse : nager à la CSS ≈ ${v.cssF} de VO2max, et la dépense monte avec le carré de la vitesse. La vitesse seule ne suffit pas en natation (la technique change tout) : c’est l’allure rapportée à ta CSS qui compte.`,
    r2_hr_formula: (v) => `Réserve cardiaque : (${v.hr} − ${v.rest}) ÷ (${v.max} − ${v.rest}) = ${v.res} → ${v.restShare} + ${v.res} × (1 − ${v.restShare}) = <b>${v.frac} de VO2max</b>`,
    r2_hr_ref: (v) => `% de réserve cardiaque ≈ % de réserve de VO2 (Swain). FC max : ${v.maxSrc}. FC de repos : ${v.restSrc}. Repos ${v.restMl} ml/kg/min ÷ VO2max = ${v.restShare}. La FC dérive vers le haut sur les efforts longs et à la chaleur : le résultat peut être un peu surestimé.`,
    hr_max_est: (v) => `estimée ${v.a} − ${v.b} × ${v.age} ans${v.swim} = ${v.max} bpm (Tanaka)`,
    hr_max_swim: ' − 10 (dans l’eau)',
    hr_rest_def: (v) => `${v.rest} bpm par défaut`,
    hr_user: (v) => `${v.v} bpm (ta valeur)`,
    r2_check: (v) => ` Ton indice d’endurance équivalent : E ≈ ${v.E}. Contrôle : au-delà de E = ${v.ceilingE} (${v.ceiling} sur cette durée), l’effort est jugé trop ambitieux.`,
    r10_ref: (v) => `Base selon l’effort : Facile (< ${v.i} de VO2max) ${v.easy} · Intense (${v.i}–${v.r}) ${v.intense} · Compétition (> ${v.r}) ${v.racing} ml/h pour ${v.ref} kg, +${v.deg} ml/h par °C au-dessus de ${v.above} °C, entre ${v.min} et ${v.max} ml/h.`,
    r12_ref: (v) => `± points de VO2max selon la fiabilité de la mesure : ${v.list} ; ± ${v.c} points de part des glucides (variabilité individuelle : entraînement, alimentation, sexe).`,
    r4_pace_formula: (v) => `Oxygène : ${v.runVo2} × ${v.kg} kg × 60 ÷ 1000 = ${v.litres} L/h → × (${v.fat} + ${v.diff} × part des glucides) kcal/L × ${v.weather} = ${v.first} kcal/h au début → moyenne <b>${v.avg} kcal/h</b> → <b>${v.total} kcal</b>`,
    r4_formula: (v) => `Oxygène : ${v.frac} × ${v.vo2} × ${v.kg} kg × 60 ÷ 1000 = ${v.litres} L/h → × (${v.fat} + ${v.diff} × part des glucides) kcal/L × ${v.weather} = ${v.first} kcal/h au début → moyenne <b>${v.avg} kcal/h</b> → <b>${v.total} kcal</b>`,
    r4_ref: (v) => `1 litre d’oxygène libère ${v.fat} kcal avec les graisses, ${v.carb} kcal avec les glucides.`,
    r5_formula: (v) => `${v.frac}${v.heat} − dérive → ${v.first} au début, ${v.last} à la fin → moyenne <b>${v.carbH} g/h</b> → <b>${v.carbTotal} g</b>`,
    r5_heat: (v) => ` + ${v.bonus} points (chaleur > ${v.above} °C)`,
    r5_ref: (v) => `Part des glucides ≈ % de VO2max (« crossover »). +${v.bonus} points au-dessus de ${v.above} °C ; −${v.drift} points par heure écoulée (max −${v.driftMax}) ; entre ${v.min} et ${v.max}. 1 g de glucides = ${v.kpg} kcal.`,
    r6_ref: (v) => `Sans recharge : muscles ${v.m} g/kg, foie ${v.l} g. Avec recharge : muscles ${v.ml} g/kg, foie ${v.ll} g. Sang : ${v.b} g/kg. Suppose un repas normal 2–3 h avant.`,
    r7_plan: (v) => `Ton plan : ${v.planned} g/h.`,
    r7_ref: (v) => `${v.bands} · max ${v.max} g/h`,
    r8_formula: (v) => `Pas de ${v.step}. Pour chaque pas : reste = départ − brûlé (kcal/h × part des glucides ÷ 4 × durée du pas) + apport (${v.planned} g/h × durée du pas), jamais sous 0.`,
    r8_example: (v) => `1er pas : ${v.s} − ${v.b} + ${v.e} = ${v.r} g.`,
    r9_formula: (v) => `Stock final ÷ stock de départ = ${v.final} ÷ ${v.start} = ${v.pct} → ${v.status}.`,
    r9_need: (v) => `Apport pour finir à ${v.target} = (${v.carbTotal} − ${v.keep} × ${v.start}) ÷ ${v.hours} h = ${v.need} g/h (max ${v.max}).`,
    r9_ref: (v) => `≥ ${v.ok} : OK · ${v.tight}–${v.ok} : Juste · < ${v.tight} : Trop bas.`,
    min15: '15 min', hour1: '1 h',

    // ---- V2 ----
    sex: 'Sexe', sex_male: 'Homme', sex_female: 'Femme',
    step1: '1. Ta course : effort, chrono et distance',
    step1_tri: '1. Ta course : chaque sport',
    step2: '2. Ton profil',
    step3: '3. Ta stratégie glucides',
    power: 'Puissance (W)',
    reset_all: 'Effacer mes valeurs',
    sum_power: (v) => `${v.km} km${v.dplus} (${v.kmh} km/h, ≈ ${v.w} W, ${v.wkg} W/kg)`,
    range_title: 'Fourchette d’oxydation des glucides',
    range_low: 'Bas', range_central: 'Central', range_high: 'Haut',
    range_gph: 'Glucides / h', range_total: 'Glucides au total', range_final: 'Stock à l’arrivée',
    range_note: 'Bas = tu brûles moins de glucides que prévu ; Haut = plus. Détail : règle R12.',
    print: 'Imprimer mon plan',
    lp_intro: (v) => `Recharge en glucides sur ${v.days} jours, pour ${v.kg} kg :`,
    lp_day: 'Jour', lp_per_kg: 'g/kg', lp_grams: 'Glucides', lp_what: 'Comment',
    lp_day_n: (v) => `J${v.d}`, lp_day_0: 'Jour J',
    lp_taper: 'Entraînement allégé, repas riches en glucides',
    lp_load: 'Glucides à chaque repas et collation, peu de fibres et de graisses',
    lp_breakfast: 'Petit-déjeuner 3 h avant le départ',
    plan_sodium: (v) => `Sodium : environ ${v.mg} mg par heure (boisson d’effort ou pastilles de sel), soit ${v.total} mg au total.`,
    plan_sodium_none: 'Sodium : pas nécessaire pour un effort court et pas chaud.',
    chart_label: 'Graphique : évolution de ton stock de glucides pendant l’effort',
    chart_central: 'Estimation centrale', chart_range: 'Fourchette (bas – haut)',
    chart_tight: (v) => `Juste (${v.from}–${v.to})`, chart_low: (v) => `Trop bas (< ${v.to})`,
    chart_start: 'Départ', chart_finish: 'Arrivée', colon: ' : ',
    whatif_label: 'Et si je mangeais…',
    whatif_hint: 'Fais glisser : la courbe, le tableau et les alertes se mettent à jour (remplace tes glucides prévus).',
    adv_range: (v) => `Fourchette : selon ton profil, tu brûles entre ${v.lo} et ${v.hi} g/h de glucides. Stock à l’arrivée entre ${v.fHigh} et ${v.fLow} de ton stock de départ.`,
    adv_range_worst: (v) => `Si tu brûles plus de glucides que prévu (scénario haut), ton stock final tomberait à ${v.pct} (${v.status}). Garde un gel de secours.`,
    hyp_title: 'Hypothèses du modèle',
    hyp_intro: 'Tu connais mieux ton profil ? Ajuste les hypothèses : tout se recalcule en direct.',
    hyp_reset: 'Réinitialiser les hypothèses',
    hyp_terrain: 'Facteur de terrain (trail)',
    hyp_terrain_hint: '1,05 par défaut (sentiers). Monte vers 1,15–1,20 pour un terrain très technique (pierriers, boue, neige).',
    hyp_terrain_out: (v) => `× ${v.t} → ${v.pct} de VO2max`,
    hyp_css: 'Effort à la CSS (% de VO2max)',
    hyp_css_hint: '85 % par défaut. Plus bas si ta nage est très économique, plus haut si tu débutes.',
    hyp_css_out: (v) => `${v.c} → ${v.pct} de VO2max`,
    hyp_run: 'Coût de la course (ml O₂/kg/m)',
    hyp_run_hint: 'Économie de course : 0,20 en moyenne. Plus bas = foulée plus économique.',
    hyp_bike: 'Coût du pédalage (ml O₂ par W/kg)',
    hyp_bike_hint: 'Rendement : 10,8 en moyenne. Plus bas = pédalage plus efficace.',
    hyp_cost_out: (v) => `${v.cost} → ${v.pct} de VO2max`,
    hyp_carb: 'Décalage de la part des glucides',
    hyp_carb_hint: 'Plus bas si tu es très endurant ou mange peu de glucides au quotidien ; plus haut si ton alimentation en est très riche.',
    hyp_carb_out: (v) => `${v.pts} pts → ${v.share} de glucides au départ`,
    hyp_adjusted: 'ajusté',
    hyp_result: (v) => `Résultat : <b>${v.gph} g/h</b> de glucides (${v.lo}–${v.hi}) · stock à l’arrivée <b>${v.pct}</b>`,
    r1_sex: (v) => ` × ${v.f} (${v.sex}) = ${v.base} ml/kg/min`,
    r1_sex_ref: (v) => ` Sexe (estimation seulement) : ${v.list}.`,

    // V3 – F19 triathlon by segment
    m_swim_short: 'Allure',
    seg_swim: 'Natation', seg_bike: 'Vélo', seg_run: 'Course', seg_t1: 'T1', seg_t2: 'T2',
    seg_swim_short: 'Nat.', seg_bike_short: 'Vélo', seg_run_short: 'Cap',
    seg_time: 'Temps',
    tri_help: 'Pour chaque sport (Natation, Vélo, Course), renseigne ton temps et ta distance. Le chrono visé total se calcule tout seul.',
    tri_empty: (v) => `Rien n’est rempli pour : ${v.segs}. Renseigne au moins le temps et la mesure d’effort de chaque sport.`,
    tri_t1: 'T1 (min)', tri_t2: 'T2 (min)',
    tri_trans_help: 'Transitions : effort facile (50 % de VO2max), on ne mange pas.',
    tri_total: (v) => `Total : ${v.dur} = ${v.parts} + ${v.trans} min de transitions.`,
    tri_hr_live: (v) => `Soit ${v.pct} de ta réserve cardiaque (FC max ${v.max} bpm si vide).`,
    tri_trans_effort: 'Transition, effort facile',
    err_seg_duration: (v) => `${v.seg} : au moins ${v.min} minutes.`,
    sum_fraction_avg: (v) => `${v.pct} de VO2max en moyenne`,
    seg_title: 'Par segment', seg_th_time: 'Temps', seg_th_vo2: '% VO2max', seg_th_carbs: 'Glucides g/h',
    seg_note: (v) => `Tu manges et bois seulement sur le vélo et la course (${v.eat}).`,
    plan_eat_tri: (v) => `Manger ${v.gph} g de glucides par heure sur le vélo et la course (${v.eat}), soit ${v.total} g au total.`,
    plan_drink_tri: (v) => `Boire environ ${v.ml} ml par heure sur le vélo et la course, soit ${v.total} L au total.`,
    tl_sub_tri: 'Une ligne par segment ; pas d’apport en natation ni en transition.',
    adv_too_fast_seg: (v) => `${v.seg} très ambitieux : ${v.pct} de ta VO2max sur un triathlon de ${v.dur}, au-delà du niveau élite (${v.ceiling} au maximum). Vérifie tes valeurs.`,
    adv_tri_eat: (v) => `Pas de ravitaillement en natation : commence à boire et manger 10–15 min après le début du vélo (${v.start}), puis régulièrement sur le vélo et la course (${v.eat}).`,
    r1_tri: (v) => ` → par segment : ${v.list} ml/kg/min`,
    r2_tri_trans: (v) => `<b>T1, T2</b> : effort facile, ${v.f} de VO2max.`,
    r2_tri_ref: 'Triathlon : la durée de référence (vérification de l’effort) est le temps total de la course ; chaque segment utilise le facteur sport de son sport (R1).',
    r4_tri: (v) => `Oxygène par phase (× ${v.kg} kg × 60 ÷ 1000) : ${v.list} → × (${v.fat} + ${v.diff} × part des glucides) kcal/L × ${v.weather} → moyenne <b>${v.avg} kcal/h</b> → <b>${v.total} kcal</b>`,
    r8_tri: 'Triathlon : l’apport ne compte que sur le vélo et la course.',
    r10_tri: 'vélo + course',

    // V3 – F21 products and feeding schedule
    fuel_title: 'Tes produits',
    shop_title: (v) => ({ gel: 'Gels', bar: 'Barres', drink: 'Boissons d’effort' }[v.k] + ' Maurten chez Deporvillage'),
    shop_open_gel: 'Voir les gels Maurten', shop_open_bar: 'Voir les barres Maurten', shop_open_drink: 'Voir les boissons d’effort Maurten',
    p_gel_use: 'J’utilise des gels', p_bar_use: 'J’utilise des barres', p_drink_use: 'J’utilise une boisson d’effort',
    shop_units: (v) => `${v.n} unités`,
    shop_all: 'Voir toute la gamme chez Deporvillage',
    fuel_intro: 'Coche ce que tu utilises, ajuste les glucides par unité (voir l’emballage) et touche une carte pour voir les produits Maurten.',
    p_gel: 'Gels', p_bar: 'Barres', p_drink: 'Boisson d’effort',
    p_gel_one: 'Gel', p_bar_one: 'Barre',
    p_per_unit: 'g / unité', p_per_bottle: 'g / 500 ml',
    p_gel_g: 'Glucides par gel (g)', p_bar_g: 'Glucides par barre (g)', p_drink_g: 'Glucides par bidon de 500 ml (g)',
    fuel_none: 'Pas d’apport en glucides prévu : rien à emporter, bois selon ton plan.',
    fuel_drink_mix: (v) => `Boisson d’effort (${v.g} g pour ${v.ml} ml) : elle apporte ${v.gph} g/h.`,
    fuel_drink_water: 'Boisson : de l’eau (sans glucides).',
    fuel_rhythm: (v) => `Bois environ ${v.ml} ml toutes les 15 min, dès le début.`,
    fuel_rhythm_tri: (v) => `Bois environ ${v.ml} ml toutes les 15 min sur le vélo et la course.`,
    fuel_solids: (v) => `En gels et barres : ${v.gph} g/h, selon le tableau.`,
    fuel_no_solid: (v) => `Il manque ${v.gph} g/h : coche des gels ou des barres.`,
    fuel_drink_covers: 'La boisson couvre tout ton apport prévu : pas besoin de gel ni de barre.',
    fuel_too_short: 'Effort trop court pour placer une prise : la boisson suffit.',
    fuel_when: 'Quand manger',
    fuel_th_time: 'Heure', fuel_th_what: 'Produit', fuel_th_carbs: 'Glucides', fuel_th_cum: 'Cumul*',
    fuel_total: (v) => `* Cumul avec la boisson. Total : ${v.total} g (${v.solid} g en solide + ${v.drink} g en boisson) pour ${v.planned} g prévus. Rien dans les 10 dernières minutes.`,
    fuel_carry: 'À emporter',
    fuel_n_gels: (v) => `${v.n} gel${v.n > 1 ? 's' : ''}`,
    fuel_n_bars: (v) => `${v.n} barre${v.n > 1 ? 's' : ''}`,
    fuel_n_bottles_mix: (v) => `${v.n} bidon${v.n > 1 ? 's' : ''} de ${v.ml} ml de boisson d’effort`,
    fuel_n_bottles: (v) => `${v.n} bidon${v.n > 1 ? 's' : ''} de ${v.ml} ml d’eau`,
    fuel_carry_note: 'Ou à prendre aux ravitaillements. Garde 1 ou 2 produits de plus en réserve.',

    // V3 – F22 sweat test and saved plans
    sweat_title: 'Test de sudation (option)',
    sweat_help: 'Pèse-toi nu et sec avant et après une sortie d’environ 1 h à allure de course, sans uriner entre les deux. Ton taux de sudation remplace alors l’estimation de l’hydratation.',
    sweat_before: 'Poids avant (kg)', sweat_after: 'Poids après (kg)', sweat_drank: 'Eau bue (ml)',
    sweat_min: 'Durée (min)', sweat_temp: 'Temp. du test (°C)', sweat_clear: 'Vider le test',
    sweat_incomplete: 'Remplis poids avant, poids après, durée et température pour utiliser ton test.',
    sweat_live: (v) => `Taux de sudation : ${v.rate} L/h · perte de poids ${v.loss} %${v.warn}. À ${v.temp} °C : environ ${v.atRace} ml/h de sueur → bois ${v.ml} ml/h.`,
    sweat_warn: ' (plus de 2 % : bois davantage)',
    err_sweat: 'Test de sudation incomplet : remplis poids avant, poids après, durée et température (eau bue : vide = 0), ou vide le test.',
    err_sweat_rate: (v) => `Test de sudation à vérifier : ${v.rate} L/h de sueur (attendu entre 0 et ${v.max} L/h).`,
    plan_drink_sweat: '(d’après ton test de sudation)',
    adv_sweat_loss: (v) => `Pendant ton test, tu as perdu ${v.loss} % de ton poids : au-delà de 2 %, la performance baisse. Bois davantage pendant l’effort.`,
    r10_sweat: (v) => `Test : (${v.before} − ${v.after} kg + ${v.drank} ml) ÷ ${v.min} min = ${v.rate} L/h → ${v.diff} °C × ${v.deg} ml/h → ${v.atRace} ml/h de sueur × ${v.share} = ${v.raw} → <b>${v.ml} ml/h</b>`,
    r10_sweat_ref: (v) => `Taux de sudation = perte de poids + eau bue, par heure (1 kg ≈ 1 L). +${v.deg} ml/h par °C plus chaud que le test ; on boit ${v.share} de la sueur, entre 300 et 1000 ml/h.`,
    plans_title: (v) => `Mes plans de course (${v.n})`,
    plans_name: 'Nom du plan', plans_placeholder: 'Nom (ex. Marathon de Paris)',
    plans_save: 'Enregistrer', plans_open: 'Ouvrir', plans_delete: 'Supprimer', plans_confirm: 'Confirmer ?',
    plans_empty: 'Aucun plan enregistré. Enregistre tes valeurs actuelles pour les retrouver plus tard (dans ce navigateur).',
    plans_saved: (v) => `Plan « ${v.name} » enregistré.`,
    plans_updated: (v) => `Plan « ${v.name} » mis à jour.`,
    plans_opened: (v) => `Plan « ${v.name} » ouvert.`,
    plans_deleted: (v) => `Plan « ${v.name} » supprimé.`,
    plans_error: 'Impossible d’enregistrer : le stockage est bloqué par le navigateur.',
    // F23 – session received from Train2Run or Dress2Run
    link_from_train: 'Séance reprise de Train2Run', link_from_dress: 'Repris de Dress2Run', link_undo: 'Annuler',
    link_undone: 'Valeurs d’avant remises.',
    link_type: { E: 'Footing', L: 'Sortie longue', T: 'Tempo', X: 'Session X', RP: 'Allure course', race: 'Course' },
    link_at: (v) => `${v.h} h${v.m ? ' ' + v.m : ''}`,
    r5_offset: (v) => ` ${v.pts} points (${v.why})`,
    why_sex: 'femme', why_hyp: 'hypothèse',
    r5_sex_ref: (v) => ` Femmes : ${v.pts} points (plus de graisses brûlées à même intensité).`,
    r11: 'Sodium', r12: 'Fourchette',
    r11_formula: (v) => `${v.litres} L/h × ${v.mgl} mg/L = ${v.raw} → <b>${v.mg} mg/h</b>${v.note}`,
    r11_not: ' (pas nécessaire ici)',
    r11_ref: (v) => `Conseillé dès ${v.hours} h d’effort ou au-dessus de ${v.hot} °C : ${v.mgl} mg par litre bu en moyenne, à augmenter si ta sueur est très salée.`,
    r12_formula: (v) => `Bas : ${v.fLo} de VO2max, part des glucides − ${v.c} points → <b>${v.lo} g/h</b> · Central : ${v.fMid} → <b>${v.mid} g/h</b> · Haut : ${v.fHi}, + ${v.c} points → <b>${v.hi} g/h</b>`,
    sources: 'Sources : indice d’endurance de Péronnet & Thibault (1989) ; concept du « crossover » (Brooks & Mercier, 1994 ; van Loon, 2001) ; équivalents énergétiques de l’oxygène (Weir, 1949) ; équations ACSM de coût de la course et du pédalage ; différences hommes-femmes (Tarnopolsky, 2008) ; recommandations glucides en endurance (Burke 2011, Jeukendrup 2014) ; hydratation ACSM (Sawka, 2007) ; sodium (McCubbin, 2020). Valeurs arrondies et simplifiées.',
  },

  en: {
    page_title: 'Fuel2Run – carb and hydration strategy',
    lang_group: 'Language',
    sport: 'Sport',
    sport_running: 'Running', sport_trail: 'Trail', sport_cycling: 'Cycling',
    sport_swimming: 'Swimming', sport_triathlon: 'Triathlon',
    int_easy: 'Easy', int_intense: 'Intense', int_racing: 'Racing',
    duration: 'Target time', duration_total: 'Total target time', minutes_label: 'Minutes', seconds_label: 'Seconds',
    temp: 'Temp. (°C)', weight: 'Weight (kg)', age: 'Age (years)',
    loading: 'Carb loading', no: 'No', yes: 'Yes',

    // Effort metric (R2)
    method: 'Effort measured by',
    m_pace: 'Pace', m_power: 'Distance', m_swim: 'Pace + CSS', m_hr: 'Heart rate',
    distance: 'Distance (km)', dplus: 'Climb D+ (m)',
    pace_help: 'Time + distance → your pace. D+ optional: 100 m = +1 effort-km.',
    pace_live: (v) => `${v.pace}/km${v.extra}`,
    pace_live_effort: (v) => ` · ${v.kmE} effort-km`,
    power_help: 'Time + distance + D+ (optional) → your average power (road bike, no wind).',
    power_live: (v) => `${v.kmh} km/h → ≈ ${v.w} W average · ${v.wkg} W/kg`,
    err_bike_speed: (v) => `Impossible cycling speed: ${v.kmh} km/h (max ${v.max} km/h). Check the distance or the duration.`,
    swim_dist: 'Distance (m)', css: 'CSS pace (/100 m)',
    css_help: 'Time + distance → your pace. CSS = (400 m time − 200 m time, all out) ÷ 2.',
    swim_live: (v) => `Planned pace: ${v.pace}/100 m, i.e. ${v.pct} of your CSS speed.`,
    hr_avg: 'Average HR (bpm)', hr_max: 'Max HR (optional)', hr_rest: 'Resting HR (optional)',
    hr_live: (v) => `Empty = estimated max HR ${v.max} bpm${v.swim}, resting HR ${v.rest} bpm. Your planned HR = ${v.pct} of your heart-rate reserve.`,
    hr_swim: ' (−10 in the water)',

    err_speed: (v) => `Impossible pace: ${v.kmh} km/h (max ${v.max} km/h). Check the distance or the duration.`,
    err_hr: (v) => `Check your heart rate: it must be above your resting HR (${v.rest}) and at most your max HR (${v.max}).`,
    sum_pace: (v) => `${v.km} km${v.dplus} (${v.pace}/km)`,
    sum_dplus: (v) => ` · D+ ${v.m} m`,
    sum_swim: (v) => `${v.m} m (${v.pace}/100 m, CSS ${v.css})`,
    sum_hr: (v) => `HR ${v.hr} bpm (${v.pct} of reserve)`,
    adv_too_fast: (v) => `Very ambitious effort: it needs ${v.pct} of your VO2max for ${v.dur}, beyond elite level (${v.ceiling} at most). Check your values, or your VO2max may be underestimated.`,
    adv_effort: (v) => `${v.what} means ${v.pct} of your VO2max, an endurance index E ≈ ${v.E} (Beginner 10 · Intermediate 8 · Experienced 6 · Elite 5).`,
    what_pace: (v) => `Your pace of ${v.pace}/km`,
    what_pace_climb: (v) => `Your pace of ${v.pace}/km (${v.paceE}/effort-km with the climb)`,
    what_power: (v) => `Your ${v.km} km at ${v.kmh} km/h (≈ ${v.w} W, ${v.wkg} W/kg)`,
    what_swim: (v) => `Your pace of ${v.pace}/100 m`,
    what_hr: (v) => `Your HR of ${v.hr} bpm`,
    vo2max: 'VO2max (ml/kg/min)',
    vo2_hint: (v) => `Your watch VO2max. Empty = ${v.est} (from age and sex).`,
    basis_age: 'your age', basis_age_sex: 'your age and sex',
    planned: 'Planned carbs during the effort (g/h)',
    rec_hint: (v) => `Recommended: ${v.rec} g/h`,
    use_rec: 'Use',
    calculate: 'Calculate',
    welcome_title: 'Ready to fuel up?',
    welcome_text: 'What fueling and hydration strategy for your race or session? Pick your sport, duration and a measure of your effort (pace, distance or heart rate): Fuel2Run estimates your energy spending, your carb reserves and your fueling plan.',
    welcome_button: 'Calculate my strategy',
    footer: 'Estimates, not medical advice.',

    err_range: (v) => `Check “${v.field}”: between ${v.min} and ${v.max}.`,
    err_duration: (v) => `Target time must be at least ${v.min} minutes.`,

    sum_title: 'Your energy spending',
    sum_kcal: 'kcal in total',
    sum_carbs: 'of carbs burned',
    sum_final: 'at the finish',
    sum_fraction: (v) => `${v.pct} of VO2max`,
    status_ok: 'OK', status_tight: 'Tight', status_low: 'Too low',

    plan_title: 'Your plan',
    before: 'Before', during: 'During',
    plan_meal: 'Usual carb-rich meal 2–3 h before the start.',
    plan_loading_on: (v) => `Carb loading: ${v.min}–${v.max} g per day (${v.kmin}–${v.kmax} g/kg) for the ${v.days} days before.`,
    plan_loading_off: 'No carb loading planned.',
    plan_eat: (v) => `Eat ${v.gph} g of carbs per hour, ${v.total} g in total.`,
    plan_eat_none: 'No carbs planned during the effort.',
    plan_rec: (v) => `Recommended: ${v.rec} g/h.`,
    plan_drink: (v) => `Drink about ${v.ml} ml per hour, ${v.total} L in total.`,
    plan_drink_thirst: (v) => `Drink to thirst (guide: ${v.ml} ml/h).`,

    res_title: 'Your carb reserves',
    res_source: 'Reserve', res_usual: 'Usual', res_bonus: 'Loading bonus', res_start: 'At start',
    res_muscle: 'Muscles (glycogen)', res_liver: 'Liver (glycogen)', res_blood: 'Blood (glucose)', res_total: 'Total',
    res_note: (v) => `That is ${v.kcal} kcal of carb energy available at the start.`,

    tl_title: 'How your reserves evolve',
    tl_sub_short: 'In 15-minute steps, in grams of carbs.',
    tl_sub_long: 'Hour by hour, in grams of carbs.',
    tl_period: 'Period', tl_start: 'Start', tl_burned: 'Burned', tl_eaten: 'Eaten', tl_end: 'Left',

    al_title: 'Alerts and advice',
    adv_ok: (v) => `Your plan holds: you finish with ${v.final} g of carbs left (${v.pct} of your starting stock).`,
    adv_tight: (v) => `Your final stock is tight: ${v.final} g (${v.pct} of your starting stock). Aim for at least ${v.target}.`,
    adv_low: (v) => `Your final stock is too low: ${v.final} g (${v.pct} of your starting stock). Risk of hitting the wall.`,
    adv_empty: (v) => `At this rate, your reserves would run out after about ${v.time}.`,
    adv_loading: (v) => `Do carb loading: ${v.min}–${v.max} g of carbs per day (${v.kmin}–${v.kmax} g/kg) for the ${v.days} days before the event.`,
    adv_intake: (v) => `Raise your intake during the effort to about ${v.need} g/h (instead of ${v.planned} g/h) to finish with ${v.target} of your stock.`,
    adv_intake_max: (v) => `Raise your intake to the advised maximum: ${v.max} g/h (gut limit).`,
    adv_lower: (v) => `Even with carb loading and ${v.max} g/h, your stock would stay too low: lower the intensity or shorten the effort.`,
    adv_gut: (v) => `More than ${v.max} g/h is hard to digest: train your gut before trying it in a race.`,
    adv_heat: 'Heat: your body burns more carbs and sweats more. Drink early and regularly.',
    adv_short: 'Effort under one hour: drink to thirst.',

    how_title: 'How is this calculated?',
    how_intro: 'Every number comes from the rules below, applied to your values. These are estimates.',
    r1: 'VO2max', r2: 'Effort held (% of VO2max)', r3: 'Weather factor',
    r4: 'Energy spending', r5: 'Carb share', r6: 'Starting reserves',
    r7: 'Recommended intake', r8: 'Timeline', r9: 'Alerts', r10: 'Hydration',
    r1_est: (v) => `${v.ref} − ${v.per} × (${v.age} − ${v.refAge}) = ${v.base} ml/kg/min (estimated from age)`,
    r1_user: (v) => `${v.base} ml/kg/min (your value)`,
    r1_sport: (v) => ` → × ${v.f} (${v.sport}) = <b>${v.value} ml/kg/min</b>`,
    r1_ref: (v) => `Sport factor: ${v.list}.`,
    r2_pace_formula: (v) => `${v.km} km${v.climb} in ${v.dur} = ${v.speed} m/min on the flat (${v.pace}/effort-km) → O₂ = ${v.cost} × ${v.speed} + ${v.rest}${v.terrain} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} of VO2max</b>`,
    r2_climb: (v) => ` + ${v.dplus} m climb ÷ ${v.per} = ${v.kmE} effort-km`,
    r2_terrain: (v) => ` then × ${v.t} (terrain)`,
    r2_pace_ref: (v) => `Flat running cost (ACSM): ${v.run} ml/kg per metre (walking under ${v.kmh} km/h: ${v.walk}) + ${v.rest} at rest. Climb: ${v.per} m of D+ = 1 effort-km. Terrain: road × ${v.road}, trail × ${v.trail}.`,
    r2_power_formula: (v) => `${v.km} km${v.dplus} in ${v.dur} = ${v.kmh} km/h → power = (rolling + air ${v.flat} W) + climbing ${v.climb} W = ${v.w} W; ${v.w} W ÷ ${v.kg} kg = ${v.wkg} W/kg → O₂ = ${v.cost} × ${v.wkg} + ${v.base} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} of VO2max</b>`,
    r2_power_ref: (v) => `Power: rolling ${v.crr} × (weight + ${v.bike} kg) × 9.81 × v + air ½ × ${v.rho} × CdA ${v.cda} × v³ + climbing (weight + ${v.bike} kg) × 9.81 × D+ ÷ seconds, ÷ efficiency ${v.eff} (average speed, no wind). Cycling cost (ACSM): ${v.cost} ml/kg/min per W/kg + ${v.base}.`,
    r2_swim_formula: (v) => `Pace ${v.pace}/100 m, CSS ${v.css}/100 m → speed = ${v.ratio} of CSS → ${v.cssF} × ${v.ratio}² = <b>${v.frac} of VO2max</b>`,
    r2_swim_ref: (v) => `Hypothesis: swimming at CSS ≈ ${v.cssF} of VO2max, and the cost rises with the square of speed. Speed alone is not enough in swimming (technique changes everything): what counts is pace relative to your CSS.`,
    r2_hr_formula: (v) => `Heart-rate reserve: (${v.hr} − ${v.rest}) ÷ (${v.max} − ${v.rest}) = ${v.res} → ${v.restShare} + ${v.res} × (1 − ${v.restShare}) = <b>${v.frac} of VO2max</b>`,
    r2_hr_ref: (v) => `% of heart-rate reserve ≈ % of VO2 reserve (Swain). Max HR: ${v.maxSrc}. Resting HR: ${v.restSrc}. Rest ${v.restMl} ml/kg/min ÷ VO2max = ${v.restShare}. Heart rate drifts up in long and hot efforts: the result may be slightly overestimated.`,
    hr_max_est: (v) => `estimated ${v.a} − ${v.b} × ${v.age} y${v.swim} = ${v.max} bpm (Tanaka)`,
    hr_max_swim: ' − 10 (in the water)',
    hr_rest_def: (v) => `${v.rest} bpm by default`,
    hr_user: (v) => `${v.v} bpm (your value)`,
    r2_check: (v) => ` Your equivalent endurance index: E ≈ ${v.E}. Check: beyond E = ${v.ceilingE} (${v.ceiling} over this duration), the effort is flagged as too ambitious.`,
    r10_ref: (v) => `Base by effort: Easy (< ${v.i} of VO2max) ${v.easy} · Intense (${v.i}–${v.r}) ${v.intense} · Racing (> ${v.r}) ${v.racing} ml/h for ${v.ref} kg, +${v.deg} ml/h per °C above ${v.above} °C, between ${v.min} and ${v.max} ml/h.`,
    r12_ref: (v) => `± points of VO2max depending on how reliable the measurement is: ${v.list}; ± ${v.c} points of carb share (individual variation: training, diet, sex).`,
    r4_pace_formula: (v) => `Oxygen: ${v.runVo2} × ${v.kg} kg × 60 ÷ 1000 = ${v.litres} L/h → × (${v.fat} + ${v.diff} × carb share) kcal/L × ${v.weather} = ${v.first} kcal/h at the start → average <b>${v.avg} kcal/h</b> → <b>${v.total} kcal</b>`,
    r4_formula: (v) => `Oxygen: ${v.frac} × ${v.vo2} × ${v.kg} kg × 60 ÷ 1000 = ${v.litres} L/h → × (${v.fat} + ${v.diff} × carb share) kcal/L × ${v.weather} = ${v.first} kcal/h at the start → average <b>${v.avg} kcal/h</b> → <b>${v.total} kcal</b>`,
    r4_ref: (v) => `1 litre of oxygen releases ${v.fat} kcal from fat, ${v.carb} kcal from carbs.`,
    r5_formula: (v) => `${v.frac}${v.heat} − drift → ${v.first} at the start, ${v.last} at the end → average <b>${v.carbH} g/h</b> → <b>${v.carbTotal} g</b>`,
    r5_heat: (v) => ` + ${v.bonus} points (heat > ${v.above} °C)`,
    r5_ref: (v) => `Carb share ≈ % of VO2max ("crossover"). +${v.bonus} points above ${v.above} °C; −${v.drift} points per hour elapsed (max −${v.driftMax}); between ${v.min} and ${v.max}. 1 g of carbs = ${v.kpg} kcal.`,
    r6_ref: (v) => `Without loading: muscles ${v.m} g/kg, liver ${v.l} g. With loading: muscles ${v.ml} g/kg, liver ${v.ll} g. Blood: ${v.b} g/kg. Assumes a normal meal 2–3 h before.`,
    r7_plan: (v) => `Your plan: ${v.planned} g/h.`,
    r7_ref: (v) => `${v.bands} · max ${v.max} g/h`,
    r8_formula: (v) => `Steps of ${v.step}. Each step: left = start − burned (kcal/h × carb share ÷ 4 × step length) + eaten (${v.planned} g/h × step length), never below 0.`,
    r8_example: (v) => `1st step: ${v.s} − ${v.b} + ${v.e} = ${v.r} g.`,
    r9_formula: (v) => `Final stock ÷ starting stock = ${v.final} ÷ ${v.start} = ${v.pct} → ${v.status}.`,
    r9_need: (v) => `Intake to finish at ${v.target} = (${v.carbTotal} − ${v.keep} × ${v.start}) ÷ ${v.hours} h = ${v.need} g/h (max ${v.max}).`,
    r9_ref: (v) => `≥ ${v.ok}: OK · ${v.tight}–${v.ok}: Tight · < ${v.tight}: Too low.`,
    min15: '15 min', hour1: '1 h',

    // ---- V2 ----
    sex: 'Sex', sex_male: 'Male', sex_female: 'Female',
    step1: '1. Your race: effort, time and distance',
    step1_tri: '1. Your race: each sport',
    step2: '2. Your profile',
    step3: '3. Your carb strategy',
    power: 'Power (W)',
    reset_all: 'Clear my values',
    sum_power: (v) => `${v.km} km${v.dplus} (${v.kmh} km/h, ≈ ${v.w} W, ${v.wkg} W/kg)`,
    range_title: 'Carb oxidation range',
    range_low: 'Low', range_central: 'Central', range_high: 'High',
    range_gph: 'Carbs / h', range_total: 'Carbs in total', range_final: 'Stock at the finish',
    range_note: 'Low = you burn fewer carbs than expected; High = more. Details: rule R12.',
    print: 'Print my plan',
    lp_intro: (v) => `Carb loading over ${v.days} days, for ${v.kg} kg:`,
    lp_day: 'Day', lp_per_kg: 'g/kg', lp_grams: 'Carbs', lp_what: 'How',
    lp_day_n: (v) => `D${v.d}`, lp_day_0: 'Race day',
    lp_taper: 'Light training, carb-rich meals',
    lp_load: 'Carbs at every meal and snack, low fibre and fat',
    lp_breakfast: 'Breakfast 3 h before the start',
    plan_sodium: (v) => `Sodium: about ${v.mg} mg per hour (sports drink or salt tablets), ${v.total} mg in total.`,
    plan_sodium_none: 'Sodium: not needed for a short, cool effort.',
    chart_label: 'Chart: how your carb stock evolves during the effort',
    chart_central: 'Central estimate', chart_range: 'Range (low – high)',
    chart_tight: (v) => `Tight (${v.from}–${v.to})`, chart_low: (v) => `Too low (< ${v.to})`,
    chart_start: 'Start', chart_finish: 'Finish', colon: ': ',
    whatif_label: 'What if I ate…',
    whatif_hint: 'Drag it: the curve, the table and the alerts update (replaces your planned carbs).',
    adv_range: (v) => `Range: depending on your profile, you burn between ${v.lo} and ${v.hi} g/h of carbs. Stock at the finish between ${v.fHigh} and ${v.fLow} of your starting stock.`,
    adv_range_worst: (v) => `If you burn more carbs than expected (high scenario), your final stock would drop to ${v.pct} (${v.status}). Keep a spare gel.`,
    hyp_title: 'Model hypotheses',
    hyp_intro: 'Know your profile better? Adjust the hypotheses: everything updates live.',
    hyp_reset: 'Reset hypotheses',
    hyp_terrain: 'Terrain factor (trail)',
    hyp_terrain_hint: '1.05 by default (trails). Raise towards 1.15–1.20 for very technical ground (scree, mud, snow).',
    hyp_terrain_out: (v) => `× ${v.t} → ${v.pct} of VO2max`,
    hyp_css: 'Effort at CSS (% of VO2max)',
    hyp_css_hint: '85 % by default. Lower if your stroke is very economical, higher if you are a beginner.',
    hyp_css_out: (v) => `${v.c} → ${v.pct} of VO2max`,
    hyp_run: 'Running cost (ml O₂/kg/m)',
    hyp_run_hint: 'Running economy: 0.20 on average. Lower = more economical stride.',
    hyp_bike: 'Cycling cost (ml O₂ per W/kg)',
    hyp_bike_hint: 'Efficiency: 10.8 on average. Lower = more efficient pedalling.',
    hyp_cost_out: (v) => `${v.cost} → ${v.pct} of VO2max`,
    hyp_carb: 'Carb-share offset',
    hyp_carb_hint: 'Lower if you are very endurance-trained or eat few carbs day to day; higher if your diet is very carb-rich.',
    hyp_carb_out: (v) => `${v.pts} pts → ${v.share} carbs at the start`,
    hyp_adjusted: 'adjusted',
    hyp_result: (v) => `Result: <b>${v.gph} g/h</b> of carbs (${v.lo}–${v.hi}) · stock at the finish <b>${v.pct}</b>`,
    r1_sex: (v) => ` × ${v.f} (${v.sex}) = ${v.base} ml/kg/min`,
    r1_sex_ref: (v) => ` Sex (estimate only): ${v.list}.`,

    // V3 – F19 triathlon by segment
    m_swim_short: 'Pace',
    seg_swim: 'Swim', seg_bike: 'Bike', seg_run: 'Run', seg_t1: 'T1', seg_t2: 'T2',
    seg_swim_short: 'Swim', seg_bike_short: 'Bike', seg_run_short: 'Run',
    seg_time: 'Time',
    tri_help: 'For each sport (Swim, Bike, Run), enter your time and distance. The total target time is worked out for you.',
    tri_empty: (v) => `Nothing filled in for: ${v.segs}. Enter at least the time and the effort measure of each sport.`,
    tri_t1: 'T1 (min)', tri_t2: 'T2 (min)',
    tri_trans_help: 'Transitions: easy effort (50 % of VO2max), no eating.',
    tri_total: (v) => `Total: ${v.dur} = ${v.parts} + ${v.trans} min of transitions.`,
    tri_hr_live: (v) => `That is ${v.pct} of your heart-rate reserve (max HR ${v.max} bpm if empty).`,
    tri_trans_effort: 'Transition, easy effort',
    err_seg_duration: (v) => `${v.seg}: at least ${v.min} minutes.`,
    sum_fraction_avg: (v) => `${v.pct} of VO2max on average`,
    seg_title: 'By segment', seg_th_time: 'Time', seg_th_vo2: '% VO2max', seg_th_carbs: 'Carbs g/h',
    seg_note: (v) => `You eat and drink only on the bike and the run (${v.eat}).`,
    plan_eat_tri: (v) => `Eat ${v.gph} g of carbs per hour on the bike and the run (${v.eat}), ${v.total} g in total.`,
    plan_drink_tri: (v) => `Drink about ${v.ml} ml per hour on the bike and the run, ${v.total} L in total.`,
    tl_sub_tri: 'One row per segment; no eating while swimming or in transitions.',
    adv_too_fast_seg: (v) => `${v.seg} very ambitious: ${v.pct} of your VO2max in a ${v.dur} triathlon, beyond elite level (${v.ceiling} at most). Check your values.`,
    adv_tri_eat: (v) => `No fueling while swimming: start drinking and eating 10–15 min into the bike (${v.start}), then regularly on the bike and the run (${v.eat}).`,
    r1_tri: (v) => ` → by segment: ${v.list} ml/kg/min`,
    r2_tri_trans: (v) => `<b>T1, T2</b>: easy effort, ${v.f} of VO2max.`,
    r2_tri_ref: 'Triathlon: the reference duration (effort check) is the whole race time; each segment uses the sport factor of its sport (R1).',
    r4_tri: (v) => `Oxygen by phase (× ${v.kg} kg × 60 ÷ 1000): ${v.list} → × (${v.fat} + ${v.diff} × carb share) kcal/L × ${v.weather} → average <b>${v.avg} kcal/h</b> → <b>${v.total} kcal</b>`,
    r8_tri: 'Triathlon: food only counts on the bike and the run.',
    r10_tri: 'bike + run',

    // V3 – F21 products and feeding schedule
    fuel_title: 'Your products',
    shop_title: (v) => 'Maurten ' + { gel: 'gels', bar: 'bars', drink: 'sports drinks' }[v.k] + ' at Deporvillage',
    shop_open_gel: 'See Maurten gels', shop_open_bar: 'See Maurten bars', shop_open_drink: 'See Maurten sports drinks',
    p_gel_use: 'I use gels', p_bar_use: 'I use bars', p_drink_use: 'I use a sports drink',
    shop_units: (v) => `${v.n} units`,
    shop_all: 'See the full range at Deporvillage',
    fuel_intro: 'Tick what you use, adjust the carbs per unit (see the pack) and tap a card to see the Maurten products.',
    p_gel: 'Gels', p_bar: 'Bars', p_drink: 'Sports drink',
    p_gel_one: 'Gel', p_bar_one: 'Bar',
    p_per_unit: 'g / unit', p_per_bottle: 'g / 500 ml',
    p_gel_g: 'Carbs per gel (g)', p_bar_g: 'Carbs per bar (g)', p_drink_g: 'Carbs per 500 ml bottle (g)',
    fuel_none: 'No carbs planned: nothing to carry, drink as planned.',
    fuel_drink_mix: (v) => `Sports drink (${v.g} g per ${v.ml} ml): it brings ${v.gph} g/h.`,
    fuel_drink_water: 'Drink: water (no carbs).',
    fuel_rhythm: (v) => `Drink about ${v.ml} ml every 15 min, from the start.`,
    fuel_rhythm_tri: (v) => `Drink about ${v.ml} ml every 15 min on the bike and the run.`,
    fuel_solids: (v) => `From gels and bars: ${v.gph} g/h, as in the table.`,
    fuel_no_solid: (v) => `${v.gph} g/h missing: tick gels or bars.`,
    fuel_drink_covers: 'The drink covers all your planned carbs: no gel or bar needed.',
    fuel_too_short: 'Effort too short to place an intake: the drink is enough.',
    fuel_when: 'When to eat',
    fuel_th_time: 'Time', fuel_th_what: 'Product', fuel_th_carbs: 'Carbs', fuel_th_cum: 'Total*',
    fuel_total: (v) => `* Running total including the drink. Total: ${v.total} g (${v.solid} g solid + ${v.drink} g drink) for ${v.planned} g planned. Nothing in the last 10 minutes.`,
    fuel_carry: 'To carry',
    fuel_n_gels: (v) => `${v.n} gel${v.n > 1 ? 's' : ''}`,
    fuel_n_bars: (v) => `${v.n} bar${v.n > 1 ? 's' : ''}`,
    fuel_n_bottles_mix: (v) => `${v.n} × ${v.ml} ml bottle${v.n > 1 ? 's' : ''} of sports drink`,
    fuel_n_bottles: (v) => `${v.n} × ${v.ml} ml bottle${v.n > 1 ? 's' : ''} of water`,
    fuel_carry_note: 'Or take them at aid stations. Keep 1 or 2 extra products in reserve.',

    // V3 – F22 sweat test and saved plans
    sweat_title: 'Sweat test (optional)',
    sweat_help: 'Weigh yourself naked and dry before and after a ~1 h run or ride at race pace, without peeing in between. Your sweat rate then replaces the hydration estimate.',
    sweat_before: 'Weight before (kg)', sweat_after: 'Weight after (kg)', sweat_drank: 'Water drunk (ml)',
    sweat_min: 'Duration (min)', sweat_temp: 'Test temp. (°C)', sweat_clear: 'Clear the test',
    sweat_incomplete: 'Fill in weight before, weight after, duration and temperature to use your test.',
    sweat_live: (v) => `Sweat rate: ${v.rate} L/h · weight loss ${v.loss} %${v.warn}. At ${v.temp} °C: about ${v.atRace} ml/h of sweat → drink ${v.ml} ml/h.`,
    sweat_warn: ' (over 2 %: drink more)',
    err_sweat: 'Sweat test incomplete: fill in weight before, weight after, duration and temperature (water drunk: empty = 0), or clear the test.',
    err_sweat_rate: (v) => `Check your sweat test: ${v.rate} L/h of sweat (expected between 0 and ${v.max} L/h).`,
    plan_drink_sweat: '(from your sweat test)',
    adv_sweat_loss: (v) => `During your test you lost ${v.loss} % of your weight: above 2 %, performance drops. Drink more during the effort.`,
    r10_sweat: (v) => `Test: (${v.before} − ${v.after} kg + ${v.drank} ml) ÷ ${v.min} min = ${v.rate} L/h → ${v.diff} °C × ${v.deg} ml/h → ${v.atRace} ml/h of sweat × ${v.share} = ${v.raw} → <b>${v.ml} ml/h</b>`,
    r10_sweat_ref: (v) => `Sweat rate = weight lost + water drunk, per hour (1 kg ≈ 1 L). +${v.deg} ml/h per °C warmer than the test; drink ${v.share} of the sweat, between 300 and 1000 ml/h.`,
    plans_title: (v) => `My race plans (${v.n})`,
    plans_name: 'Plan name', plans_placeholder: 'Name (e.g. London Marathon)',
    plans_save: 'Save', plans_open: 'Open', plans_delete: 'Delete', plans_confirm: 'Confirm?',
    plans_empty: 'No saved plan yet. Save your current values to find them again later (in this browser).',
    plans_saved: (v) => `Plan “${v.name}” saved.`,
    plans_updated: (v) => `Plan “${v.name}” updated.`,
    plans_opened: (v) => `Plan “${v.name}” opened.`,
    plans_deleted: (v) => `Plan “${v.name}” deleted.`,
    plans_error: 'Could not save: storage is blocked by the browser.',
    // F23 – session received from Train2Run or Dress2Run
    link_from_train: 'Session from Train2Run', link_from_dress: 'From Dress2Run', link_undo: 'Undo',
    link_undone: 'Previous values restored.',
    link_type: { E: 'Easy run', L: 'Long Run', T: 'Tempo', X: 'X-Session', RP: 'Race pace', race: 'Race' },
    link_at: (v) => `${v.h}:${v.m || '00'}`,
    r5_offset: (v) => ` ${v.pts} points (${v.why})`,
    why_sex: 'female', why_hyp: 'hypothesis',
    r5_sex_ref: (v) => ` Women: ${v.pts} points (more fat burned at the same intensity).`,
    r11: 'Sodium', r12: 'Range',
    r11_formula: (v) => `${v.litres} L/h × ${v.mgl} mg/L = ${v.raw} → <b>${v.mg} mg/h</b>${v.note}`,
    r11_not: ' (not needed here)',
    r11_ref: (v) => `Advised from ${v.hours} h of effort or above ${v.hot} °C: ${v.mgl} mg per litre drunk on average, more if your sweat is very salty.`,
    r12_formula: (v) => `Low: ${v.fLo} of VO2max, carb share − ${v.c} points → <b>${v.lo} g/h</b> · Central: ${v.fMid} → <b>${v.mid} g/h</b> · High: ${v.fHi}, + ${v.c} points → <b>${v.hi} g/h</b>`,
    sources: 'Sources: Péronnet & Thibault endurance index (1989); "crossover" concept (Brooks & Mercier, 1994; van Loon, 2001); energy equivalents of oxygen (Weir, 1949); ACSM running and cycling cost equations; sex differences (Tarnopolsky, 2008); endurance carb guidelines (Burke 2011, Jeukendrup 2014); ACSM hydration (Sawka, 2007); sodium (McCubbin, 2020). Values rounded and simplified.',
  },
};


/* =====================================================================
   3. ICONS — 24×24 line icons
   ===================================================================== */
const ICON_PATHS = {
  running:   '<circle cx="14.5" cy="4" r="2"/><path d="M13 7.5l-2 5.5M7.5 10l5-2.5 3 4h3.5M11 13l3 3-1 5M11 13l-3 3H4.5"/>',
  trail:     '<path d="M2.5 20l6.5-11 4 6 3-4 5.5 9z"/><path d="M7.4 11.7l1.6 1.3 1.6-1.4"/>',
  cycling:   '<circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/><path d="M5.5 16.5l4-7h6.5l2.5 7M9.5 9.5l3.5 7h-7.5M16 9.5l-1.5-4H12"/>',
  swimming:  '<circle cx="17" cy="6" r="2"/><path d="M4 13l5-4 3 3 3-2"/><path d="M2 18c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/>',
  triathlon: '<path d="M7 3l5 7 5-7"/><circle cx="12" cy="15" r="5"/><path d="M12 12.5v5"/>',
  easy:      '<path d="M5 19c0-8 6-14 14-14 0 8-6 14-14 14z"/><path d="M5 19l7-7"/>',
  intense:   '<path d="M12 3c.5 3 4.5 5 4.5 10a4.5 4.5 0 0 1-9 0c0-2 1-3.5 2-4.5 0 1.8.8 3 2 3.5-.5-2.5-.5-5.5.5-9z"/>',
  racing:    '<path d="M5 21V4M5 4h12l-2.5 4L17 12H5"/>',
  clock:     '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  drop:      '<path d="M12 3l5.5 7.5a6.5 6.5 0 1 1-11 0z"/>',
  battery:   '<rect x="2.5" y="7" width="17" height="10" rx="2"/><path d="M22 11v2M6.5 10.5v3M10 10.5v3"/>',
  fork:      '<path d="M7 3v7a2 2 0 0 0 4 0V3M9 12v9M17 3c-2 1-3 4-3 8h3v10"/>',
  calendar:  '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  meal:      '<circle cx="12" cy="13" r="7"/><circle cx="12" cy="13" r="3.5"/><path d="M12 3v2"/>',
  trend:     '<path d="M3 7l6 6 4-4 8 8"/><path d="M21 11v6h-6"/>',
  ok:        '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  tight:     '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.2v.3"/>',
  low:       '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M12 7.5v6M12 16.3v.3"/>',
  info:      '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.7v.3"/>',
  calc:      '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.5 7h7M8.5 11.5h1M14.5 11.5h1M8.5 15.5h1M14.5 15.5h1"/>',
  chevron:   '<path d="M6 9l6 6 6-6"/>',
  thermo:    '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/>',
  heart:     '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/><path d="M5 12h3l1.5-2.5 2 5 1.5-2.5h6"/>',
  sliders:   '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  printer:   '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  salt:      '<path d="M8 9h8l1.4 11a1 1 0 0 1-1 1.1H7.6a1 1 0 0 1-1-1.1z"/><path d="M8.5 9c0-3.5 1.5-6 3.5-6s3.5 2.5 3.5 6"/><path d="M11 6h.01M13 6h.01"/>',
  reset:     '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  bolt:      '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  gel:       '<path d="M9 3h6v3l2 3v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9l2-3z"/><path d="M7 13h10"/>',
  bar:       '<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M8 8v8M16 8v8"/>',
  bottle:    '<path d="M10 2h4v3l1.5 2.5V20a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V7.5L10 5z"/><path d="M8.5 12h7"/>',
  folder:    '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  save:      '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  trash:     '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  open:      '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  arrow:     '<path d="M9 6l6 6-6 6"/>',
};

function icon(name, extraClass) {
  const cls = extraClass ? `icon ${extraClass}` : 'icon';
  return `<span class="${cls}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name] || ''}</svg></span>`;
}


/* =====================================================================
   4. CALCULATOR — pure functions
   ===================================================================== */
function clamp(x, min, max) { return Math.min(max, Math.max(min, x)); }

// R1 – VO2max used for the sport
function vo2maxFor(sport, age, userValue, sex) {
  const v = RULES.vo2max;
  const sexFactor = RULES.sex.vo2Factor[sex];
  const ageEstimate = v.refValue - v.perYear * (age - v.refAge);
  const estimate = ageEstimate * sexFactor;
  const base = userValue === null ? estimate : userValue;
  const factor = v.sportFactor[sport];
  return { ageEstimate, sexFactor, estimate, estimated: userValue === null, base, factor, value: base * factor };
}

// R2b – Share of VO2max you can hold in a race of this duration, for endurance index E
function raceFraction(hours, E) {
  const p = RULES.pace;
  return clamp(1 - (E * Math.log((hours * 60) / p.refMinutes)) / 100, p.min, p.max);
}

// R2a – O2 cost of running at a given speed (ml/kg/min), ACSM equations
function runningVo2(metresPerMin, runCost) {
  const c = RULES.runningCost;
  const running = metresPerMin >= c.runFromMetresPerMin;
  const cost = running ? runCost : c.walkMlPerKgPerMetre;
  return { running, cost, vo2: cost * metresPerMin + c.restMl };
}

// R2c – O2 cost of cycling at a given power (ml/kg/min), ACSM leg ergometry
function cyclingVo2(watts, weight, bikeCost) {
  return bikeCost * (watts / weight) + RULES.cyclingCost.baseMl;
}

// R2b – Average power needed to ride km with D+ metres in hours (rolling + air + climbing)
function bikePowerFor(km, dplus, hours, weight) {
  const b = RULES.bikePower;
  const seconds = hours * 3600;
  const v = (km * 1000) / seconds;                  // m/s
  const mass = weight + b.bikeKg;
  const roll = b.crr * mass * 9.81 * v;
  const air = 0.5 * b.airDensity * b.cda * v * v * v;
  const climb = (mass * 9.81 * dplus) / seconds;
  const flatW = (roll + air) / b.efficiency;
  const climbW = climb / b.efficiency;
  return { kmh: v * 3.6, flatW, climbW, watts: flatW + climbW };
}

// Endurance index matching a given share of VO2max over a duration
function impliedIndex(fraction, hours) {
  return ((1 - fraction) * 100) / Math.log((hours * 60) / RULES.pace.refMinutes);
}

function weatherBand(temp) {
  return RULES.weather.find((b) => b.test(temp));
}

// R5 – Carb share at a given moment of the effort
function carbShareAt(fraction, temp, elapsedHours, offset) {
  const c = RULES.carbShare;
  const hot = temp > c.heatAbove;
  const drift = Math.min(c.driftMax, c.driftPerHour * elapsedHours);
  return clamp(fraction + offset + (hot ? c.heatBonus : 0) - drift, c.min, c.max);
}

// R4 – kcal per litre of oxygen, depending on the fuel mix
function kcalPerLitre(carbShare) {
  const o = RULES.oxygen;
  return o.kcalPerLitreFat + (o.kcalPerLitreCarb - o.kcalPerLitreFat) * carbShare;
}

// R4 + R5 + R8 – energy and carbs burned, step by step (share drifts over time).
// phases = [{ key, from, to, fraction, litresPerHour, canEat }]: one for a single sport,
// five for a triathlon (F19). cuts = extra step boundaries (start of each triathlon segment).
function buildSteps(hours, phases, temp, weatherFactor, carbOffset, cuts = []) {
  const t = RULES.timeline;
  const step = hours < t.shortUnderHours ? t.shortStep : t.longStep;
  const steps = [];
  const byPhase = {};
  phases.forEach((ph) => { byPhase[ph.key] = { kcal: 0, burned: 0, hours: 0 }; });
  let time = 0;
  while (hours - time > 1e-9) {
    const nextCut = cuts.find((c) => c > time + 1e-9);
    const boundary = Math.min(nextCut === undefined ? Infinity : nextCut, hours);
    let end = Math.min(time + step, boundary);
    // Triathlon: no tiny leftover row before a segment change or the finish (< ¼ step → merged)
    if (cuts.length && boundary - end > 1e-9 && boundary - end < step / 4) end = boundary;
    const len = end - time;
    const s = { from: time, to: end, len, kcal: 0, burned: 0, eatHours: 0, shareTime: 0, seg: null };
    let longest = 0;
    phases.forEach((ph) => {
      const a = Math.max(time, ph.from);
      const b = Math.min(end, ph.to);
      const piece = b - a;
      if (piece <= 1e-9) return;
      const share = carbShareAt(ph.fraction, temp, (a + b) / 2, carbOffset);
      const kcalPerHour = ph.litresPerHour * kcalPerLitre(share) * weatherFactor;
      const burned = ((kcalPerHour * share) / RULES.kcalPerGram) * piece;
      s.kcal += kcalPerHour * piece;
      s.burned += burned;
      s.shareTime += share * piece;
      if (ph.canEat) s.eatHours += piece;
      byPhase[ph.key].kcal += kcalPerHour * piece;
      byPhase[ph.key].burned += burned;
      byPhase[ph.key].hours += piece;
      if (piece > longest && ph.effort) { longest = piece; s.seg = ph.key; }
    });
    s.share = s.shareTime / len;
    s.kcalPerHour = s.kcal / len;
    s.carbPerHour = s.burned / len;
    steps.push(s);
    time = end;
  }
  return { step, steps, byPhase };
}

// Time-weighted average of a phase property
function phaseAverage(phases, prop, filter) {
  const list = filter ? phases.filter(filter) : phases;
  const total = list.reduce((sum, p) => sum + (p.to - p.from), 0);
  return total > 0 ? list.reduce((sum, p) => sum + p[prop] * (p.to - p.from), 0) / total : 0;
}

function reservesFor(weight, loading) {
  const r = RULES.reserves;
  const muscle = (loading ? r.musclePerKgLoaded : r.musclePerKg) * weight;
  const liver = loading ? r.liverLoaded : r.liver;
  const blood = r.bloodPerKg * weight;
  return { muscle, liver, blood, total: muscle + liver + blood };
}

function recommendedIntake(hours) {
  return RULES.intake.find((b) => b.test(hours)).gph;
}

function statusFor(ratio) {
  if (ratio >= RULES.alerts.okFrom) return 'ok';
  if (ratio >= RULES.alerts.tightFrom) return 'tight';
  return 'low';
}

// R8 – step-by-step evolution of the carb stock
function simulate(startStock, steps, eatPerHour) {
  const rows = [];
  let stock = startStock;
  let emptyAt = null;
  steps.forEach((s) => {
    const eaten = eatPerHour * s.eatHours; // eating only in phases where it is possible (F19)
    const raw = stock - s.burned + eaten;
    if (raw <= 0 && emptyAt === null && s.burned > eaten) {
      emptyAt = s.from + s.len * (stock / (s.burned - eaten));
    }
    const end = Math.max(0, raw);
    rows.push({ from: s.from, to: s.to, start: stock, burned: s.burned, eaten, end });
    stock = end;
  });
  return { rows, final: stock, emptyAt };
}

function hydrationFor(intensity, weight, temp) {
  const h = RULES.hydration;
  const base = h.base[intensity];
  const degreesAbove = Math.max(0, temp - h.warmAbove);
  const raw = (base * weight) / h.refWeight + h.perDegree * degreesAbove;
  return { base, degreesAbove, raw, mlPerHour: Math.min(h.max, Math.max(h.min, raw)) };
}

// R11 – Sodium per hour, from the drink volume
function sodiumFor(hours, temp, mlPerHour, drinkHours = hours) {
  const s = RULES.sodium;
  const needed = hours >= s.fromHours || temp > s.hotAbove;
  const raw = (mlPerHour / 1000) * s.mgPerLitre;
  const mgPerHour = Math.round(raw / s.roundTo) * s.roundTo;
  return { needed, raw, mgPerHour, total: mgPerHour * drinkHours };
}

// F22 – Personal sweat test → sweat rate, then drink volume for the race
function sweatRateFor(test) {
  const hours = test.minutes / 60;
  const lossKg = test.before - test.after;
  const rate = (lossKg + test.drank / 1000) / hours; // L/h
  return { hours, lossKg, rate, lossShare: lossKg / test.before };
}

function hydrationFromSweat(test, temp) {
  const s = RULES.sweat;
  const h = RULES.hydration;
  const sweat = sweatRateFor(test);
  const tempDiff = temp - test.temp;
  const atRace = Math.max(0, sweat.rate * 1000 + s.perDegree * tempDiff); // ml/h
  const raw = Math.round(atRace * s.replaceShare);
  return { fromSweat: true, sweat, test, tempDiff, atRace, raw, mlPerHour: clamp(raw, h.min, h.max) };
}

// F21 – Feeding schedule: grams → products, and when to take them.
// products = { gel, bar, drink } grams per unit, or null when not used.
function feedingSchedule(r, planned, products) {
  const S = RULES.schedule;
  const eatHours = r.eatHours;
  const bottles = (r.hydration.mlPerHour * eatHours) / S.bottleMl;
  const drinkGph = products.drink ? Math.min(planned, (r.hydration.mlPerHour / S.bottleMl) * products.drink) : 0;
  const solidGph = Math.max(0, planned - drinkGph);
  const out = { drinkGph, solidGph, bottles: Math.ceil(bottles - 0.05), events: [], counts: { gel: 0, bar: 0 }, solidTotal: 0 };
  if (solidGph <= 0 || (!products.gel && !products.bar)) return out;

  const phaseAt = (time) => r.phases.find((p) => time >= p.from - 1e-9 && time < p.to - 1e-9) || r.phases[r.phases.length - 1];
  const eatableBefore = (time) => r.phases.reduce((sum, p) => sum + (p.canEat ? Math.max(0, Math.min(time, p.to) - p.from) : 0), 0);
  const step = S.checkMinutes / 60;
  const last = r.hours - S.stopBeforeEndMinutes / 60;
  let eaten = 0;
  for (let time = S.firstMinutes / 60; time <= last + 1e-9; time += step) {
    const ph = phaseAt(time);
    if (!ph.canEat) continue;
    const barsOk = (ph.sport === 'cycling' || ph.sport === 'trail') && time < S.barsUntilShare * r.hours;
    const kind = products.bar && (barsOk || !products.gel) ? 'bar' : 'gel';
    const g = products[kind];
    if (solidGph * eatableBefore(time) - eaten >= g / 2) {
      eaten += g;
      out.counts[kind] += 1;
      out.events.push({ time, kind, g, seg: ph.key, solid: eaten, drink: drinkGph * eatableBefore(time) });
    }
  }
  out.solidTotal = eaten;
  return out;
}

// F12 – Carb-loading plan in grams for this weight
function loadingPlanFor(weight) {
  return RULES.loadingPlan.map((d) => ({ ...d, gMin: d.min * weight, gMax: d.max * weight }));
}

// Value of a hypothesis: the user's slider value, or the default
function hypValue(hyp, key, fallback) {
  return hyp[key] === null || hyp[key] === undefined ? fallback : hyp[key];
}

// Effort-km on a course with climb: km + D+ ÷ 100
function effortKm(km, dplus) {
  return km + dplus / RULES.climb.metresPerKm;
}

// Estimated max heart rate (Tanaka), lower in the water
function hrMaxEstimate(age, sport) {
  const h = RULES.hr;
  return h.maxBase - h.maxPerYear * age - (sport === 'swimming' ? h.swimOffset : 0);
}

// R2 – Share of VO2max held, from the effort metric (inp.method).
// hyp = adjustable hypotheses (F18); null values mean "use the default".
// hours = time of this effort; raceHours = whole race (differs for a triathlon segment, F19).
function effortFor(inp, hours, vo2, hyp, raceHours = hours) {
  const p = RULES.pace;
  const E = p.defaultE;
  const raceF = raceFraction(raceHours, E);
  const ceilingF = raceFraction(raceHours, p.ceilingIndex);
  const d = { mode: inp.method, E, raceF, ceilingF };

  if (inp.method === 'pace') {
    // (a) running / trail: effort-km → flat-equivalent speed → O2 cost (ACSM) × terrain
    d.runCost = hypValue(hyp, 'runCost', RULES.runningCost.runMlPerKgPerMetre);
    d.terrain = inp.sport === 'trail' ? hypValue(hyp, 'terrain', RULES.terrain.trail) : RULES.terrain[inp.sport];
    d.km = inp.distance;
    d.dplus = inp.dplus;
    d.kmEffort = effortKm(inp.distance, inp.dplus);
    d.metresPerMin = (d.kmEffort * 1000) / (hours * 60);
    const run = runningVo2(d.metresPerMin, d.runCost);
    d.running = run.running;
    d.cost = run.cost;
    d.flatVo2 = run.vo2;
    d.vo2 = run.vo2 * d.terrain;
    d.secPerKm = (hours * 3600) / inp.distance;
    d.secPerKmEffort = (hours * 3600) / d.kmEffort;
    d.fraction = d.vo2 / vo2.value;
  } else if (inp.method === 'power') {
    // (b) cycling: distance + D+ + time → average power → O2 cost (ACSM)
    const bp = bikePowerFor(inp.bikeDist, inp.bikeDplus, hours, inp.weight);
    d.cost = hypValue(hyp, 'bikeCost', RULES.cyclingCost.mlPerWatt);
    d.km = inp.bikeDist;
    d.dplus = inp.bikeDplus;
    d.kmh = bp.kmh;
    d.flatW = bp.flatW;
    d.climbW = bp.climbW;
    d.watts = bp.watts;
    d.wPerKg = bp.watts / inp.weight;
    d.vo2 = cyclingVo2(bp.watts, inp.weight, d.cost);
    d.fraction = d.vo2 / vo2.value;
  } else if (inp.method === 'swim') {
    // (c) swimming pace relative to CSS
    d.cssFraction = hypValue(hyp, 'cssFraction', RULES.swim.cssFraction);
    d.swimDist = inp.swimDist;
    d.cssSec = inp.cssMin * 60 + inp.cssSec;                // per 100 m
    d.paceSec = (hours * 3600) / (inp.swimDist / 100);      // per 100 m
    d.speedRatio = d.cssSec / d.paceSec;
    d.fraction = d.cssFraction * Math.pow(d.speedRatio, RULES.swim.exponent);
  } else if (inp.method === 'hr') {
    // (d) heart rate: % of heart-rate reserve ≈ % of VO2 reserve (Swain)
    d.hr = inp.hr;
    d.hrMaxEstimated = inp.hrMax === null;
    d.hrMax = d.hrMaxEstimated ? hrMaxEstimate(inp.age, inp.sport) : inp.hrMax;
    d.hrRestDefault = inp.hrRest === null;
    d.hrRest = d.hrRestDefault ? RULES.hr.restDefault : inp.hrRest;
    d.reserve = (d.hr - d.hrRest) / (d.hrMax - d.hrRest);
    d.restShare = RULES.hr.restMl / vo2.value;
    d.fraction = d.restShare + d.reserve * (1 - d.restShare);
  }

  d.measured = true;
  d.impliedE = impliedIndex(d.fraction, raceHours);
  d.tooFast = d.fraction > ceilingF;
  const h = RULES.hydration;
  d.effortIntensity = d.fraction >= h.racingFrom ? 'racing' : d.fraction >= h.intenseFrom ? 'intense' : 'easy';
  return d;
}

// R1 + R2 → phases of the effort. One phase for a single sport; for a triathlon (F19)
// swim → T1 → bike → T2 → run, each segment with its own sport factor and effort measure.
function buildPhases(inp, hyp) {
  const g = RULES.range;
  if (inp.sport !== 'triathlon') {
    const hours = inp.hours + inp.minutes / 60;
    const vo2 = vo2maxFor(inp.sport, inp.age, inp.vo2max, inp.sex);
    const effort = effortFor(inp, hours, vo2, hyp);
    return {
      hours, vo2, cuts: [],
      phases: [{ key: 'all', sport: inp.sport, from: 0, to: hours, fraction: effort.fraction, vo2, vo2Value: vo2.value, u: g.fractionPts[effort.mode], canEat: true, effort }],
    };
  }
  const T = RULES.triathlon;
  const tri = inp.tri;
  const isTransition = (k) => k === 't1' || k === 't2';
  const lenOf = (k) => (isTransition(k) ? tri[k] / 60 : tri[k].hours);
  const hours = T.order.reduce((sum, k) => sum + lenOf(k), 0);
  const base = vo2maxFor('running', inp.age, inp.vo2max, inp.sex); // sport factor 1
  const phases = [];
  const cuts = [];
  let time = 0;
  T.order.forEach((k) => {
    const len = lenOf(k);
    if (len > 0) {
      const ph = { key: k, from: time, to: time + len, canEat: T.canEat[k] };
      if (isTransition(k)) {
        Object.assign(ph, { sport: 'transition', fraction: T.transitionFraction, vo2: base, vo2Value: base.value, u: 0, effort: null });
      } else {
        const sport = T.sport[k];
        const vo2 = vo2maxFor(sport, inp.age, inp.vo2max, inp.sex);
        const segInp = { ...tri[k], sport, weight: inp.weight, age: inp.age, hrMax: tri.hrMax, hrRest: tri.hrRest };
        const effort = effortFor(segInp, len, vo2, hyp, hours);
        Object.assign(ph, { sport, fraction: effort.fraction, vo2, vo2Value: vo2.value, u: g.fractionPts[effort.mode], effort });
      }
      phases.push(ph);
      time += len;
    }
    if ((k === 'swim' || k === 'bike') && time < hours - 1e-9) cuts.push(time);
  });
  return { hours, vo2: base, cuts, phases };
}

// R4 → R9 for one scenario. shift: 0 central, −1 low, +1 high (± u points of VO2max per phase, R12)
function scenario(inp, hours, phases, shift, weatherFactor, carbOffset, startTotal, cuts) {
  const ph = phases.map((p) => {
    const fraction = shift < 0 ? Math.max(RULES.pace.min, p.fraction - p.u) : p.fraction + shift * p.u;
    return { ...p, fraction, litresPerHour: (fraction * p.vo2Value * inp.weight * 60) / 1000 };
  });
  const burn = buildSteps(hours, ph, inp.temp, weatherFactor, carbOffset, cuts);
  burn.litresPerHour = phaseAverage(ph, 'litresPerHour');
  const kcalTotal = burn.steps.reduce((sum, s) => sum + s.kcal, 0);
  const carbTotal = burn.steps.reduce((sum, s) => sum + s.burned, 0);
  const sim = simulate(startTotal, burn.steps, inp.planned);
  sim.step = burn.step;
  const ratio = sim.final / startTotal;
  return {
    fraction: phaseAverage(ph, 'fraction'), phases: ph, carbOffset, burn, kcalTotal, carbTotal,
    kcalPerHour: kcalTotal / hours, carbPerHour: carbTotal / hours,
    sim, ratio, status: statusFor(ratio),
  };
}

function calculate(inp) {
  const hyp = inp.hyp;
  const { hours, vo2, cuts, phases } = buildPhases(inp, hyp);           // R1 + R2
  const tri = inp.sport === 'triathlon';
  const p = RULES.pace;
  const h = RULES.hydration;

  // Effort summary: the single sport's effort, or a triathlon wrapper
  let effort = phases[0].effort;
  if (tri) {
    const E = p.defaultE;
    effort = { mode: 'tri', measured: false, E, raceF: raceFraction(hours, E), ceilingF: raceFraction(hours, p.ceilingIndex) };
  }
  const eatHours = phases.reduce((sum, ph) => sum + (ph.canEat ? ph.to - ph.from : 0), 0);
  const hydFraction = phaseAverage(phases, 'fraction', (ph) => ph.canEat);
  const effortIntensity = hydFraction >= h.racingFrom ? 'racing' : hydFraction >= h.intenseFrom ? 'intense' : 'easy';

  const weather = weatherBand(inp.temp);                                 // R3
  const usual = reservesFor(inp.weight, false);                          // R6
  const loaded = reservesFor(inp.weight, true);
  const start = inp.loading ? loaded : usual;

  // R4 + R5 + R8 – central estimate. Carb-share offset = sex + hypothesis.
  const sexOffset = RULES.sex.carbShareOffset[inp.sex];
  const hypOffset = hyp.carbOffset === null ? 0 : hyp.carbOffset;
  const carbOffset = sexOffset + hypOffset;
  const central = scenario(inp, hours, phases, 0, weather.factor, carbOffset, start.total, cuts);
  const fraction = central.fraction;

  // F17 / R12 – range: low and high scenarios
  const g = RULES.range;
  const low = scenario(inp, hours, phases, -1, weather.factor, carbOffset - g.carbSharePts, start.total, cuts);
  const high = scenario(inp, hours, phases, 1, weather.factor, carbOffset + g.carbSharePts, start.total, cuts);

  const burn = central.burn;
  const firstStep = burn.steps[0];
  const lastStep = burn.steps[burn.steps.length - 1];
  const hot = inp.temp > RULES.carbShare.heatAbove;

  const recommended = recommendedIntake(hours);                          // R7

  const keepShare = 1 - RULES.alerts.okFrom;                             // R9
  const neededRaw = (central.carbTotal - keepShare * start.total) / eatHours;
  const needed = Math.min(RULES.intakeMax, Math.max(0, neededRaw));
  const best = simulate(loaded.total, burn.steps, RULES.intakeMax);
  const bestStatus = statusFor(best.final / loaded.total);

  // R10 – hydration: from the sweat test when given (F22), else from the effort band
  const hydration = inp.sweat ? hydrationFromSweat(inp.sweat, inp.temp) : hydrationFor(effortIntensity, inp.weight, inp.temp);
  const sodium = sodiumFor(hours, inp.temp, hydration.mlPerHour, eatHours);    // R11
  const loadingPlan = loadingPlanFor(inp.weight);                              // F12

  return {
    sport: inp.sport, tri, hours, eatHours, vo2, effort, E: effort.E, raceF: effort.raceF, ceilingF: effort.ceilingF,
    fraction, hydFraction, effortIntensity, phases: central.phases, byPhase: burn.byPhase,
    weather, burn, firstStep, lastStep, hot, sexOffset, hypOffset, carbOffset, rangeU: tri ? null : phases[0].u,
    kcalPerHour: central.kcalPerHour, kcalTotal: central.kcalTotal,
    carbPerHour: central.carbPerHour, carbTotal: central.carbTotal,
    usual, loaded, start, recommended,
    sim: central.sim, ratio: central.ratio, status: central.status,
    central, low, high,
    keepShare, neededRaw, needed, bestStatus,
    hydration, sodium, loadingPlan,
  };
}


/* =====================================================================
   5. PAGE
   ===================================================================== */
const HYP_DEFAULT = { runCost: null, terrain: null, bikeCost: null, cssFraction: null, carbOffset: null };

const state = {
  lang: 'fr',
  sport: 'running',
  method: 'pace',            // R2 – how the effort is measured
  loading: 'no',
  sex: 'male',
  calculated: false,
  plannedTouched: false,
  hyp: { ...HYP_DEFAULT },   // F18 – null = default value
  tri: triDefaults(),        // F19 – effort measure per triathlon segment
  triTab: 'swim',            // F19 – sport shown in the triathlon block
};
let lastResult = null;       // kept to redraw the chart when the window is resized
let lastInputs = null;

function triDefaults() {
  return { swim: { method: 'swim' }, bike: { method: 'power' }, run: { method: 'pace' } };
}

// F19 – triathlon fields: segment, effort method (if specific), inp key, limit, label, default
const TRI_SEGMENTS = ['swim', 'bike', 'run'];
const TRI_FIELDS = {
  't-swim-h': { seg: 'swim', key: 'h', limit: 'segHours', label: 'seg_time', zero: true, def: '0' },
  't-swim-m': { seg: 'swim', key: 'm', limit: 'segMinutes', label: 'seg_time', zero: true, def: '40' },
  't-swim-dist': { seg: 'swim', method: 'swim', key: 'swimDist', limit: 'swimDist', label: 'swim_dist', def: '1900' },
  't-swim-cssMin': { seg: 'swim', method: 'swim', key: 'cssMin', limit: 'cssMin', label: 'css', def: '1' },
  't-swim-cssSec': { seg: 'swim', method: 'swim', key: 'cssSec', limit: 'cssSec', label: 'css', zero: true, def: '50' },
  't-swim-hr': { seg: 'swim', method: 'hr', key: 'hr', limit: 'hr', label: 'hr_avg', def: '140' },
  't-bike-h': { seg: 'bike', key: 'h', limit: 'segHours', label: 'seg_time', zero: true, def: '2' },
  't-bike-m': { seg: 'bike', key: 'm', limit: 'segMinutes', label: 'seg_time', zero: true, def: '45' },
  't-bike-dist': { seg: 'bike', method: 'power', key: 'bikeDist', limit: 'bikeDist', label: 'distance', def: '90' },
  't-bike-dplus': { seg: 'bike', method: 'power', key: 'bikeDplus', limit: 'bikeDplus', label: 'dplus', optional: true, def: '' },
  't-bike-hr': { seg: 'bike', method: 'hr', key: 'hr', limit: 'hr', label: 'hr_avg', def: '140' },
  't-run-h': { seg: 'run', key: 'h', limit: 'segHours', label: 'seg_time', zero: true, def: '2' },
  't-run-m': { seg: 'run', key: 'm', limit: 'segMinutes', label: 'seg_time', zero: true, def: '0' },
  't-run-dist': { seg: 'run', method: 'pace', key: 'distance', limit: 'distance', label: 'distance', def: '21.1' },
  't-run-dplus': { seg: 'run', method: 'pace', key: 'dplus', limit: 'dplus', label: 'dplus', optional: true, def: '' },
  't-run-hr': { seg: 'run', method: 'hr', key: 'hr', limit: 'hr', label: 'hr_avg', def: '150' },
  't-t1': { key: 't1', limit: 'transition', label: 'tri_t1', zero: true, def: '4' },
  't-t2': { key: 't2', limit: 'transition', label: 'tri_t2', zero: true, def: '3' },
  't-hrMax': { key: 'hrMax', limit: 'hrMax', label: 'hr_max', optional: true, hrOnly: true, def: '' },
  't-hrRest': { key: 'hrRest', limit: 'hrRest', label: 'hr_rest', optional: true, hrOnly: true, def: '' },
};
// F22 – sweat test fields → limits
const SWEAT_FIELDS = { sweatBefore: 'sweatWeight', sweatAfter: 'sweatWeight', sweatDrank: 'sweatDrank', sweatMin: 'sweatMin', sweatTemp: 'temp' };
// F21 – products
const PRODUCTS = ['gel', 'bar', 'drink'];

// F24 – Where to buy: Maurten references at Deporvillage (same idea as Dress2Run's Fusion cards).
//   A fixed list (the shop has no public catalogue the app can read, and the app works offline):
//   no prices here (they change), the product page shows them. Photos need internet; without it, only the names.
const SHOP = {
  brand: 'https://www.deporvillage.fr/maurten',
  img: 'https://cdn.deporvillage.com/cdn-cgi/image/h=300,w=240,dpr=1,f=auto,q=75,fit=contain,background=white/product-vertical/',
  items: {
    gel: {
      range: 'https://www.deporvillage.fr/gel-energetique:maurten',
      products: [
        { name: 'Gel 100', n: 12, url: 'https://www.deporvillage.fr/maurten-energy-gel-100-40g-12-unites', img: 'MAU-12002_0001.jpg' },
        { name: 'Gel 100 CAF', n: 12, url: 'https://www.deporvillage.fr/gel-energetique-maurten-energy-gel-100-12-unites', img: 'MAU-13002_0001.jpg' },
        { name: 'Gel 160', n: 12, url: 'https://www.deporvillage.fr/gel-energetique-maurten-box-gel160-12x65g-saveur-neutre', img: 'MAU-12103-U_0001.jpg' },
        { name: 'GelMix 480', n: 6, url: 'https://www.deporvillage.fr/gelmix-maurten-480-boite-de-6-unites', img: 'MAU-17002-C-U_001.jpg' },
      ],
    },
    bar: {
      range: 'https://www.deporvillage.fr/barres-alimentaires:maurten',
      products: [
        { name: 'Solid 160', n: 12, url: 'https://www.deporvillage.fr/barre-energetique-maurten-solid-160-55g-12-unites', img: 'MAU-14108-U_100.jpg' },
        { name: 'Solid C 160', n: 12, url: 'https://www.deporvillage.fr/barre-energetique-maurten-solid-c-160-55-g-12-unites-101820', img: 'MAU-142051-U_100.jpg' },
        { name: 'Solid Mix 160', n: 12, url: 'https://www.deporvillage.fr/barre-energetique-maurten-solid-160-mix-55g-12-unites-102001', img: 'MAU-14304-U_100.jpg' },
      ],
    },
    drink: {
      range: 'https://www.deporvillage.fr/boissons:maurten',
      products: [
        { name: 'Drink Mix 160', n: 18, url: 'https://www.deporvillage.fr/maurten-drink-mix-160-40g-18-unites', img: 'MAU-10102_0001.jpg' },
        { name: 'Drink Mix 320', n: 14, url: 'https://www.deporvillage.fr/maurten-drink-mix-320-80g-14-unites', img: 'MAU-10202_0001.jpg' },
        { name: 'Drink Mix 320 CAF', n: 14, url: 'https://www.deporvillage.fr/maurten-drink-mix-320-caf100-14-unites', img: 'MAU-10402_0001.jpg' },
      ],
    },
  },
};
const SHOP_ICON = { gel: 'gel', bar: 'bar', drink: 'bottle' }; // icon in the open panel's title
let shopOpen = null; // the card whose products are shown (one at a time)
const PLANS_KEY = 'fuel2run.plans';

const $ = (id) => document.getElementById(id);
const FIELDS = ['hours', 'minutes', 'temp', 'distance', 'dplus', 'bikeDist', 'bikeDplus', 'swimDist', 'cssMin', 'cssSec',
  'hr', 'hrMax', 'hrRest', 'weight', 'age', 'vo2max', 'planned'];
const OPTIONAL = ['vo2max', 'dplus', 'bikeDplus', 'hrMax', 'hrRest'];
const ZERO_IF_EMPTY = ['hours', 'minutes', 'cssSec'];
// Fields that belong to one effort method (ignored with the others)
const FIELD_METHOD = { distance: 'pace', dplus: 'pace', bikeDist: 'power', bikeDplus: 'power', swimDist: 'swim', cssMin: 'swim', cssSec: 'swim', hr: 'hr', hrMax: 'hr', hrRest: 'hr' };
const TOGGLES = ['sport', 'method', 'loading', 'sex'];
const STORAGE_KEY = 'fuel2run.v2';
const SAVED_FIELDS = [...FIELDS, ...Object.keys(TRI_FIELDS), ...Object.keys(SWEAT_FIELDS), ...PRODUCTS.map((k) => 'p-' + k)];
const RANK = { ok: 0, tight: 1, low: 2 };

/* ---------- Text helpers ---------- */
function t(key, vars) {
  const value = TEXT[state.lang][key];
  if (typeof value === 'function') return value(vars || {});
  return value === undefined ? key : value;
}

function localeCode() { return state.lang === 'fr' ? 'fr-FR' : 'en-GB'; }

// Fixed number of decimals
function num(n, decimals = 0) {
  return new Intl.NumberFormat(localeCode(), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

// Up to n decimals (10.5 → "10,5", 9 → "9")
function numUpTo(n, decimals = 2) {
  return new Intl.NumberFormat(localeCode(), { maximumFractionDigits: decimals }).format(n);
}

function pct(ratio) {
  return new Intl.NumberFormat(localeCode(), { style: 'percent', maximumFractionDigits: 0 }).format(ratio);
}

// Share as signed points: 0.05 → "+5", −0.05 → "−5"
function signedPts(x) {
  const p = Math.round(x * 100);
  if (p === 0) return '0';
  return (p > 0 ? '+' : '−') + num(Math.abs(p));
}

function duration(hours) {
  const total = Math.round(hours * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

function clock(hours) {
  const total = Math.round(hours * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/* ---------- Static texts / language ---------- */
function applyStaticTexts() {
  document.documentElement.lang = state.lang;
  document.title = t('page_title');
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nLabel));
  });
  renderShop();
}

/* ---------- F24 – Where to buy (Maurten at Deporvillage) ---------- */
// The three product cards (gel, bar, sports drink) open their Maurten products in one panel
// under the row, with a link to the whole range; the open card has a green outline.
// Tapping it again closes it. Links open in a new tab.
function renderShop() {
  document.querySelectorAll('#products .product').forEach((card) => {
    const open = shopOpen === card.dataset.shop;
    card.classList.toggle('is-open', open);
    card.querySelector('.shop-btn').setAttribute('aria-expanded', String(open));
  });
  const panel = $('shop-panel');
  panel.hidden = !shopOpen;
  if (!shopOpen) { panel.innerHTML = ''; return; }
  const item = SHOP.items[shopOpen];
  const ext = (href, cls, inner) => `<a class="${cls}" href="${href}" target="_blank" rel="noopener">${inner}</a>`;
  const products = item.products.map((p) => ext(p.url, 'shop-item',
    `<img class="shop-img" src="${SHOP.img}${p.img}" alt="" loading="lazy" onerror="this.remove()">`
    + `<span class="shop-name">Maurten ${p.name}</span><span class="shop-units">${t('shop_units', { n: p.n })}</span>`)).join('');
  panel.innerHTML = `<h3 class="shop-title">${icon(SHOP_ICON[shopOpen])}<span>${t('shop_title', { k: shopOpen })}</span></h3>
    <div class="shop-grid">${products}</div>
    ${ext(item.range, 'shop-all', `<span>${t('shop_all')}</span>${icon('open')}`)}`;
}

function setupShop() {
  // A click anywhere on a card opens/closes its products, except on the tick box and the grams field
  $('products').addEventListener('click', (e) => {
    const card = e.target.closest('.product');
    if (!card || e.target.closest('input, .unit')) return;
    shopOpen = shopOpen === card.dataset.shop ? null : card.dataset.shop;
    renderShop();
  });
}

function fillStaticIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    const extra = [...el.classList].filter((c) => c !== 'icon').join(' ');
    el.outerHTML = icon(el.dataset.icon, extra);
  });
}

/* ---------- Reading inputs ---------- */
function fieldUnused(id) {
  if (FIELD_METHOD[id] === undefined) return false;
  return state.sport === 'triathlon' || FIELD_METHOD[id] !== state.method;
}

function triUsesHr() {
  return TRI_SEGMENTS.some((seg) => state.tri[seg].method === 'hr');
}

function triFieldUnused(id) {
  const f = TRI_FIELDS[id];
  if (f.method) return state.tri[f.seg].method !== f.method;
  if (f.hrOnly) return !triUsesHr();
  return false;
}

// Generic field check: value, or null (unused / optional empty); pushes an error when out of range
function checkField(id, limitKey, opts, label, errors) {
  const el = $(id);
  const raw = el.value.trim().replace(',', '.');
  if (opts.unused || (raw === '' && opts.optional)) {
    el.setAttribute('aria-invalid', 'false');
    return null;
  }
  const value = raw === '' && opts.zero ? 0 : Number(raw);
  const [min, max] = RULES.limits[limitKey];
  const bad = (raw === '' && !opts.zero) || !Number.isFinite(value) || value < min || value > max;
  el.setAttribute('aria-invalid', bad ? 'true' : 'false');
  if (bad) errors.push(t('err_range', { field: label, min: num(min), max: num(max) }));
  return value;
}

// F19 – triathlon segments
function readTri(errors) {
  const T = RULES.triathlon;
  const tri = { t1: 0, t2: 0, hrMax: null, hrRest: null, errSeg: null };
  TRI_SEGMENTS.forEach((seg) => { tri[seg] = { method: state.tri[seg].method }; });

  // Alert: a sport with nothing filled in
  const empty = TRI_SEGMENTS.filter(triSegmentEmpty);
  if (empty.length) {
    errors.push(t('tri_empty', { segs: empty.map((s) => t('seg_' + s)).join(', ') }));
    tri.errSeg = empty[0];
    return tri;
  }

  Object.keys(TRI_FIELDS).forEach((id) => {
    const f = TRI_FIELDS[id];
    const label = f.seg ? `${t('seg_' + f.seg)} – ${t(f.label)}` : t(f.label);
    const before = errors.length;
    let value = checkField(id, f.limit, { unused: triFieldUnused(id), optional: f.optional, zero: f.zero }, label, errors);
    if (errors.length > before && f.seg && !tri.errSeg) tri.errSeg = f.seg;
    if (value === null && (f.key === 'dplus' || f.key === 'bikeDplus')) value = 0;
    if (f.seg) tri[f.seg][f.key] = value;
    else tri[f.key] = value;
  });
  if (errors.length) return tri;

  TRI_SEGMENTS.forEach((seg) => {
    const s = tri[seg];
    s.hours = s.h + s.m / 60;
    const fail = (msg, id) => {
      if (errors.length) return;
      errors.push(msg);
      $(id).setAttribute('aria-invalid', 'true');
      tri.errSeg = seg;
    };
    if (s.h * 60 + s.m < T.minSegmentMinutes) {
      fail(t('err_seg_duration', { seg: t('seg_' + seg), min: T.minSegmentMinutes }), `t-${seg}-m`);
    } else if (s.method === 'pace') {
      const kmh = effortKm(s.distance, s.dplus) / s.hours;
      if (kmh > RULES.runningCost.maxKmh) fail(t('err_speed', { kmh: num(kmh, 1), max: RULES.runningCost.maxKmh }), 't-run-dist');
    } else if (s.method === 'power' && s.bikeDist / s.hours > RULES.bikePower.maxKmh) {
      fail(t('err_bike_speed', { kmh: num(s.bikeDist / s.hours, 1), max: RULES.bikePower.maxKmh }), 't-bike-dist');
    } else if (s.method === 'swim' && s.cssMin * 60 + s.cssSec < 30) {
      fail(t('err_range', { field: `${t('seg_swim')} – ${t('css')}`, min: '0:30', max: '5:59' }), 't-swim-cssMin');
    } else if (s.method === 'hr') {
      const max = tri.hrMax === null ? hrMaxEstimate(Number($('age').value) || 35, T.sport[seg]) : tri.hrMax;
      const rest = tri.hrRest === null ? RULES.hr.restDefault : tri.hrRest;
      if (s.hr <= rest || s.hr > max || max <= rest) fail(`${t('seg_' + seg)} – ${t('err_hr', { rest: num(rest), max: num(max) })}`, `t-${seg}-hr`);
    }
  });
  return tri;
}

// F22 – sweat test: all empty → null (not used); otherwise every field is needed (water drunk: empty = 0)
function readSweat(errors) {
  const ids = Object.keys(SWEAT_FIELDS);
  const raws = ids.map((id) => $(id).value.trim());
  ids.forEach((id) => $(id).setAttribute('aria-invalid', 'false'));
  if (raws.every((r) => r === '')) return null;
  const local = [];
  const v = {};
  ids.forEach((id) => {
    v[id] = checkField(id, SWEAT_FIELDS[id], { zero: id === 'sweatDrank' }, t(id === 'sweatTemp' ? 'sweat_temp' : 'sweat_' + id.slice(5).toLowerCase()), local);
  });
  if (local.length) {
    errors.push(t('err_sweat'));
    return null;
  }
  const test = { before: v.sweatBefore, after: v.sweatAfter, drank: v.sweatDrank, minutes: v.sweatMin, temp: v.sweatTemp };
  const rate = sweatRateFor(test).rate;
  if (rate <= 0 || rate > RULES.sweat.maxRate) {
    errors.push(t('err_sweat_rate', { rate: num(rate, 2), max: RULES.sweat.maxRate }));
    $('sweatAfter').setAttribute('aria-invalid', 'true');
    return null;
  }
  return test;
}

// Raw number from a field (comma accepted), NaN if empty
function fieldNumber(id) {
  const raw = $(id).value.trim().replace(',', '.');
  return raw === '' ? NaN : Number(raw);
}

function readInputs() {
  const values = {};
  const errors = [];
  const labels = {
    hours: 'duration', minutes: 'duration', temp: 'temp', distance: 'distance', dplus: 'dplus', bikeDist: 'distance', bikeDplus: 'dplus',
    swimDist: 'swim_dist', cssMin: 'css', cssSec: 'css', hr: 'hr_avg', hrMax: 'hr_max', hrRest: 'hr_rest',
    weight: 'weight', age: 'age', vo2max: 'vo2max', planned: 'planned',
  };

  FIELDS.forEach((id) => {
    const el = $(id);
    const raw = el.value.trim().replace(',', '.');
    if (fieldUnused(id) || (raw === '' && OPTIONAL.includes(id))) {
      el.setAttribute('aria-invalid', 'false');
      values[id] = id === 'dplus' || id === 'bikeDplus' ? 0 : null;
      return;
    }
    const value = raw === '' && ZERO_IF_EMPTY.includes(id) ? 0 : Number(raw);
    const [min, max] = RULES.limits[id];
    const bad = (raw === '' && !ZERO_IF_EMPTY.includes(id)) || !Number.isFinite(value) || value < min || value > max;
    el.setAttribute('aria-invalid', bad ? 'true' : 'false');
    if (bad) errors.push(t('err_range', { field: t(labels[id]), min: num(min), max: num(max) }));
    values[id] = value;
  });

  if (!errors.length && values.hours * 60 + values.minutes < RULES.minDurationMinutes) {
    errors.push(t('err_duration', { min: RULES.minDurationMinutes }));
    $('hours').setAttribute('aria-invalid', 'true');
    $('minutes').setAttribute('aria-invalid', 'true');
  }

  const tri = state.sport === 'triathlon' ? readTri(errors) : null;
  const sweat = readSweat(errors);

  if (!errors.length && !tri && state.method === 'pace') {
    const kmh = effortKm(values.distance, values.dplus) / (values.hours + values.minutes / 60);
    if (kmh > RULES.runningCost.maxKmh) {
      errors.push(t('err_speed', { kmh: num(kmh, 1), max: RULES.runningCost.maxKmh }));
      $('distance').setAttribute('aria-invalid', 'true');
    }
  }

  if (!errors.length && !tri && state.method === 'power') {
    const kmh = values.bikeDist / (values.hours + values.minutes / 60);
    if (kmh > RULES.bikePower.maxKmh) {
      errors.push(t('err_bike_speed', { kmh: num(kmh, 1), max: RULES.bikePower.maxKmh }));
      $('bikeDist').setAttribute('aria-invalid', 'true');
    }
  }

  if (!errors.length && !tri && state.method === 'swim' && values.cssMin * 60 + values.cssSec < 30) {
    errors.push(t('err_range', { field: t('css'), min: '0:30', max: '5:59' }));
    $('cssMin').setAttribute('aria-invalid', 'true');
  }

  if (!errors.length && !tri && state.method === 'hr') {
    const max = values.hrMax === null ? hrMaxEstimate(values.age, state.sport) : values.hrMax;
    const rest = values.hrRest === null ? RULES.hr.restDefault : values.hrRest;
    if (values.hr <= rest || values.hr > max || max <= rest) {
      errors.push(t('err_hr', { rest: num(rest), max: num(max) }));
      $('hr').setAttribute('aria-invalid', 'true');
    }
  }

  return {
    errors,
    inp: {
      sport: state.sport,
      method: state.method,
      sex: state.sex,
      distance: values.distance,
      dplus: values.dplus,
      bikeDist: values.bikeDist,
      bikeDplus: values.bikeDplus,
      swimDist: values.swimDist,
      cssMin: values.cssMin,
      cssSec: values.cssSec,
      hr: values.hr,
      hrMax: values.hrMax,
      hrRest: values.hrRest,
      loading: state.loading === 'yes',
      hours: values.hours,
      minutes: values.minutes,
      temp: values.temp,
      weight: values.weight,
      age: values.age,
      vo2max: values.vo2max,
      planned: values.planned,
      hyp: { ...state.hyp },
      tri,
      sweat,
    },
  };
}

// F21 – products ticked, with their grams per unit (null = not used or invalid)
function readProducts() {
  const [min, max] = RULES.limits.productGrams;
  const out = {};
  PRODUCTS.forEach((k) => {
    const used = $('use-' + k).checked;
    const g = fieldNumber('p-' + k);
    const ok = Number.isFinite(g) && g >= min && g <= max;
    $('p-' + k).setAttribute('aria-invalid', String(used && !ok));
    $('p-' + k).disabled = !used;
    out[k] = used && ok ? g : null;
  });
  return out;
}

/* ---------- Form helpers: planned carbs (R7), VO2max hint, optional rows ---------- */
function currentHours() {
  const h = Number($('hours').value.replace(',', '.')) || 0;
  const m = Number($('minutes').value.replace(',', '.')) || 0;
  return h + m / 60;
}

function syncPlanned() {
  syncMethod(); // first: a triathlon fills the target time from its segments
  syncSweat();
  const rec = recommendedIntake(currentHours());
  if (!state.plannedTouched) $('planned').value = rec;
  $('planned-hint').textContent = t('rec_hint', { rec });
  $('use-rec').hidden = Number($('planned').value) === rec;

  // VO2max: empty = estimated from age (and sex) (R1)
  const age = Number($('age').value.replace(',', '.'));
  const r = RULES.vo2max;
  const ageEstimate = Number.isFinite(age) && age > 0 ? r.refValue - r.perYear * (age - r.refAge) : r.refValue;
  const estimate = ageEstimate * RULES.sex.vo2Factor[state.sex];
  $('vo2max').placeholder = num(estimate, 0);
  $('vo2max-hint').textContent = t('vo2_hint', {
    est: num(estimate, 0), basis: t('basis_age_sex'),
  });
}

// R2 – effort methods offered for the sport, the matching panel, and live hints
let soloTime = null;
let pendingSoloTime = null;  // single-sport chrono from a saved triathlon snapshot
function syncMethod() {
  const tri = state.sport === 'triathlon';
  $('effort-box').hidden = tri;
  $('tri-panel').hidden = !tri;
  $('step1-title').dataset.i18n = tri ? 'step1_tri' : 'step1';
  $('step1-title').textContent = t($('step1-title').dataset.i18n);
  const timeLabel = document.querySelector('label[for="hours"]');
  timeLabel.dataset.i18n = tri ? 'duration_total' : 'duration';
  timeLabel.textContent = t(timeLabel.dataset.i18n);
  // Target-time row: inside the white box for a single sport; for a triathlon, in the
  // transitions box, just above the green "Total" line.
  // The triathlon total overwrites the chrono: keep the single-sport one and give it back on return
  if (tri && $('time-row').parentElement === $('effort-box')) {
    soloTime = pendingSoloTime || { h: $('hours').value, m: $('minutes').value };
    pendingSoloTime = null;
    $('tri-total').before($('time-row'));
  }
  if (!tri && $('time-row').parentElement !== $('effort-box')) {
    $('method-field').after($('time-row'));
    if (soloTime) { $('hours').value = soloTime.h; $('minutes').value = soloTime.m; }
  }
  $('hours').readOnly = tri;
  $('minutes').readOnly = tri;
  if (tri) {
    document.querySelectorAll('.metric[data-method]').forEach((el) => { el.hidden = true; });
    syncTri();
    return;
  }
  const allowed = RULES.methods[state.sport];
  if (!allowed.includes(state.method)) state.method = allowed[0];
  document.querySelectorAll('.pill-toggle[data-name="method"] button').forEach((b) => {
    b.hidden = !allowed.includes(b.dataset.value);
    b.setAttribute('aria-pressed', String(b.dataset.value === state.method));
  });
  document.querySelectorAll('.metric[data-method]').forEach((el) => {
    el.hidden = el.dataset.method !== state.method;
  });

  const hours = currentHours();
  const ok = (x) => Number.isFinite(x) && x > 0;

  // Pace: min/km and effort-km
  const km = fieldNumber('distance');
  const dplus = fieldNumber('dplus') || 0;
  let paceHint = '';
  if (ok(km) && ok(hours)) {
    const kmE = effortKm(km, dplus);
    paceHint = t('pace_live', {
      pace: paceText((hours * 3600) / km),
      extra: dplus > 0 ? t('pace_live_effort', { kmE: numUpTo(kmE, 1) }) : '',
    });
  }
  $('pace-hint').textContent = paceHint;

  // Cycling: average power and W/kg from distance, D+ and time
  $('power-hint').textContent = bikeHint(fieldNumber('bikeDist'), fieldNumber('bikeDplus') || 0, hours, fieldNumber('weight'));

  // Swim: pace per 100 m vs CSS
  const metres = fieldNumber('swimDist');
  const css = (fieldNumber('cssMin') || 0) * 60 + (fieldNumber('cssSec') || 0);
  let swimHint = '';
  if (ok(metres) && ok(hours) && css > 0) {
    const pace100 = (hours * 3600) / (metres / 100);
    swimHint = t('swim_live', { pace: paceText(pace100), pct: pct(css / pace100) });
  }
  $('swim-hint').textContent = swimHint;

  // Heart rate: estimated max and reserve
  const age = fieldNumber('age');
  const hrMax = ok(fieldNumber('hrMax')) ? fieldNumber('hrMax') : hrMaxEstimate(ok(age) ? age : 35, state.sport);
  const hrRest = ok(fieldNumber('hrRest')) ? fieldNumber('hrRest') : RULES.hr.restDefault;
  const hr = fieldNumber('hr');
  $('hrMax').placeholder = num(hrMaxEstimate(ok(age) ? age : 35, state.sport));
  $('hrRest').placeholder = num(RULES.hr.restDefault);
  $('hr-hint').textContent = t('hr_live', {
    max: num(hrMax), rest: num(hrRest), swim: state.sport === 'swimming' ? t('hr_swim') : '',
    pct: ok(hr) && hrMax > hrRest ? pct((hr - hrRest) / (hrMax - hrRest)) : '–',
  });
}

// R2b – live hint: speed, estimated average power and W/kg
function bikeHint(km, dplus, hours, kg) {
  const ok = (x) => Number.isFinite(x) && x > 0;
  if (!ok(km) || !ok(hours) || !ok(kg)) return '';
  const bp = bikePowerFor(km, dplus, hours, kg);
  return t('power_live', { kmh: num(bp.kmh, 1), w: num(bp.watts), wkg: num(bp.watts / kg, 1) });
}

/* ---------- F19 – Triathlon panel ---------- */
function buildTriPanel() {
  const input = (id, extra = '') => {
    const f = TRI_FIELDS[id];
    const [min, max] = RULES.limits[f.limit];
    // km fields: text input so both "21,1" and "21.1" are accepted (read by fieldNumber / checkField)
    if (f.key === 'distance' || f.key === 'bikeDist') {
      return `<input id="${id}" class="decimal" type="text" inputmode="decimal" autocomplete="off" value="${f.def}" ${extra}>`;
    }
    const step = f.key === 'swimDist' ? '100' : f.key === 'm' ? '5' : '1';
    return `<input id="${id}" type="number" inputmode="decimal" min="${min}" max="${max}" step="${step}" value="${f.def}" ${extra}>`;
  };
  const field = (id, cls = '') => `<div class="field ${cls}"><label class="label" for="${id}" data-i18n="${TRI_FIELDS[id].label}"></label>${input(id)}</div>`;
  const time = (seg) => `<div class="field"><label class="label" for="t-${seg}-h" data-i18n="seg_time"></label>
      <div class="duo">${input(`t-${seg}-h`)}<span class="unit">h</span>${input(`t-${seg}-m`, 'data-i18n-label="minutes_label"')}<span class="unit">min</span></div></div>`;
  const methods = (seg) => `<div class="field"><span class="label" data-i18n="method"></span>
      <div class="pill-toggle" data-tri="${seg}" role="group" data-i18n-label="method">
      ${RULES.methods[RULES.triathlon.sport[seg]].map((m) => `<button type="button" data-value="${m}" aria-pressed="false" data-i18n="m_${m === 'swim' ? 'swim_short' : m}"></button>`).join('')}
      </div></div>`;
  const panel = (seg, method, inner) => `<div class="row seg-metric" data-seg="${seg}" data-method="${method}" hidden>${inner}</div>`;
  const hr = (seg) => panel(seg, 'hr', field(`t-${seg}-hr`));
  const css = `<div class="field span-2"><label class="label" for="t-swim-cssMin" data-i18n="css"></label>
      <div class="duo">${input('t-swim-cssMin')}<span class="unit">min</span>${input('t-swim-cssSec', 'data-i18n-label="seconds_label"')}<span class="unit">s</span></div></div>`;
  const seg = (key, metrics) => `
    <div class="seg-pane" data-seg="${key}" role="tabpanel" hidden>
      <div class="seg-top">${time(key)}${methods(key)}</div>
      ${metrics}${hr(key)}
      <p class="hint seg-hint" id="t-${key}-hint"></p>
    </div>`;
  const tab = (key, iconName) => `<button type="button" role="tab" data-value="${key}" aria-pressed="false">
      ${icon(iconName)}<span data-i18n="seg_${key}"></span><span class="tab-dot" hidden></span></button>`;

  $('tri-panel').innerHTML = `
    <p class="hint" data-i18n="tri_help"></p>
    <div class="seg">
      <div class="pill-toggle seg-tabs" data-tri-tab role="tablist">${tab('swim', 'swimming')}${tab('bike', 'cycling')}${tab('run', 'running')}</div>
      ${seg('swim', panel('swim', 'swim', field('t-swim-dist') + css))}
      ${seg('bike', panel('bike', 'power', field('t-bike-dist') + field('t-bike-dplus')))}
      ${seg('run', panel('run', 'pace', field('t-run-dist') + field('t-run-dplus')))}
      <div class="tri-trans" id="t-hr-opts" hidden>${field('t-hrMax')}${field('t-hrRest')}</div>
      <p class="seg-alert" id="tri-alert" role="alert" hidden></p>
    </div>
    <div class="seg tri-time-box" id="tri-time-box">
      <div class="tri-trans">${field('t-t1')}${field('t-t2')}</div>
      <p class="hint" data-i18n="tri_trans_help"></p>
      <!-- syncMethod() puts the target-time row here, between the transitions and the total -->
      <p class="hint tri-total" id="tri-total"></p>
    </div>`;
}

// Segment hours read live from the fields (for hints and the total)
function triSegHours(seg) {
  return (fieldNumber(`t-${seg}-h`) || 0) + (fieldNumber(`t-${seg}-m`) || 0) / 60;
}

// F19 – a sport where nothing is filled in: no time and none of its measure fields
function triSegmentEmpty(seg) {
  return Object.keys(TRI_FIELDS).every((id) => {
    const f = TRI_FIELDS[id];
    if (f.seg !== seg || f.optional || (f.method && f.method !== state.tri[seg].method)) return true;
    const v = fieldNumber(id);
    return !Number.isFinite(v) || v === 0;
  });
}

function syncTri() {
  const T = RULES.triathlon;
  const ok = (x) => Number.isFinite(x) && x > 0;

  // Tabs: one sport shown at a time; orange dot + alert for sports with nothing filled in
  const empty = TRI_SEGMENTS.filter(triSegmentEmpty);
  document.querySelectorAll('#tri-panel [data-tri-tab] button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.value === state.triTab));
    b.querySelector('.tab-dot').hidden = !empty.includes(b.dataset.value);
  });
  document.querySelectorAll('#tri-panel .seg-pane').forEach((p) => { p.hidden = p.dataset.seg !== state.triTab; });
  $('tri-alert').hidden = !empty.length;
  $('tri-alert').innerHTML = empty.length
    ? `${icon('tight')}<span>${t('tri_empty', { segs: empty.map((s) => t('seg_' + s)).join(', ') })}</span>` : '';

  document.querySelectorAll('#tri-panel [data-tri]').forEach((g) => {
    g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === state.tri[g.dataset.tri].method)));
  });
  document.querySelectorAll('#tri-panel .seg-metric').forEach((el) => {
    el.hidden = el.dataset.method !== state.tri[el.dataset.seg].method;
  });
  $('t-hr-opts').hidden = !triUsesHr();

  // Total time → target time field (read-only for a triathlon)
  const trans = ((fieldNumber('t-t1') || 0) + (fieldNumber('t-t2') || 0)) / 60;
  const total = TRI_SEGMENTS.reduce((sum, seg) => sum + triSegHours(seg), 0) + trans;
  const minutes = Math.round(total * 60);
  $('hours').value = String(Math.floor(minutes / 60));
  $('minutes').value = String(minutes % 60);
  $('tri-total').textContent = t('tri_total', {
    dur: duration(total), parts: TRI_SEGMENTS.map((seg) => `${t('seg_' + seg)} ${clock(triSegHours(seg))}`).join(' + '),
    trans: num(Math.round(trans * 60)),
  });

  // Live hints per segment
  const age = ok(fieldNumber('age')) ? fieldNumber('age') : 35;
  const kg = fieldNumber('weight');
  TRI_SEGMENTS.forEach((seg) => {
    const s = state.tri[seg];
    const h = triSegHours(seg);
    let text = '';
    if (s.method === 'swim') {
      const metres = fieldNumber('t-swim-dist');
      const cssSec = (fieldNumber('t-swim-cssMin') || 0) * 60 + (fieldNumber('t-swim-cssSec') || 0);
      if (ok(metres) && ok(h) && cssSec > 0) {
        const pace100 = (h * 3600) / (metres / 100);
        text = t('swim_live', { pace: paceText(pace100), pct: pct(cssSec / pace100) });
      }
    } else if (s.method === 'power') {
      text = bikeHint(fieldNumber('t-bike-dist'), fieldNumber('t-bike-dplus') || 0, h, kg);
    } else if (s.method === 'pace') {
      const km = fieldNumber('t-run-dist');
      const dplus = fieldNumber('t-run-dplus') || 0;
      if (ok(km) && ok(h)) {
        text = t('pace_live', {
          pace: paceText((h * 3600) / km),
          extra: dplus > 0 ? t('pace_live_effort', { kmE: numUpTo(effortKm(km, dplus), 1) }) : '',
        });
      }
    } else if (s.method === 'hr') {
      const max = ok(fieldNumber('t-hrMax')) ? fieldNumber('t-hrMax') : hrMaxEstimate(age, T.sport[seg]);
      const rest = ok(fieldNumber('t-hrRest')) ? fieldNumber('t-hrRest') : RULES.hr.restDefault;
      const hr = fieldNumber(`t-${seg}-hr`);
      text = t('tri_hr_live', { max: num(max), pct: ok(hr) && max > rest ? pct((hr - rest) / (max - rest)) : '–' });
    }
    $(`t-${seg}-hint`).textContent = text;
  });
  $('t-hrMax').placeholder = num(hrMaxEstimate(age, 'running'));
  $('t-hrRest').placeholder = num(RULES.hr.restDefault);
}

/* ---------- F22 – Sweat test hint ---------- */
function syncSweat() {
  const hint = $('sweat-hint');
  hint.classList.remove('warn');
  const ids = Object.keys(SWEAT_FIELDS);
  const filled = ids.filter((id) => $(id).value.trim() !== '');
  $('sweat-clear').hidden = filled.length === 0;
  if (!filled.length) {
    hint.textContent = '';
    return;
  }
  const v = {};
  ids.forEach((id) => { v[id] = fieldNumber(id); });
  if (!Number.isFinite(v.sweatDrank)) v.sweatDrank = 0;
  const complete = ['sweatBefore', 'sweatAfter', 'sweatMin', 'sweatTemp'].every((id) => Number.isFinite(v[id])) && v.sweatMin > 0 && v.sweatBefore > 0;
  if (!complete) {
    hint.textContent = t('sweat_incomplete');
    return;
  }
  const test = { before: v.sweatBefore, after: v.sweatAfter, drank: v.sweatDrank, minutes: v.sweatMin, temp: v.sweatTemp };
  const s = sweatRateFor(test);
  if (s.rate <= 0 || s.rate > RULES.sweat.maxRate) {
    hint.classList.add('warn');
    hint.textContent = t('err_sweat_rate', { rate: num(s.rate, 2), max: RULES.sweat.maxRate });
    return;
  }
  const raceTemp = Number.isFinite(fieldNumber('temp')) ? fieldNumber('temp') : test.temp;
  const hyd = hydrationFromSweat(test, raceTemp);
  const warn = s.lossShare > RULES.sweat.warnLossShare;
  if (warn) hint.classList.add('warn');
  hint.textContent = t('sweat_live', {
    rate: num(s.rate, 2), loss: numUpTo(s.lossShare * 100, 1), warn: warn ? t('sweat_warn') : '',
    temp: numUpTo(raceTemp, 1), atRace: num(Math.round(hyd.atRace / 10) * 10), ml: num(Math.round(hyd.mlPerHour / 10) * 10),
  });
}

/* ---------- Rendering ---------- */
function badge(status) {
  return `<span class="badge ${status}">${icon(status)}${t('status_' + status)}</span>`;
}

function paceText(secPerKm) {
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Short text of an effort measure (summary line, triathlon segments)
function effortText(e) {
  if (e.mode === 'pace') {
    return t('sum_pace', {
      km: numUpTo(e.km, 3), pace: paceText(e.secPerKm),
      dplus: e.dplus > 0 ? t('sum_dplus', { m: num(e.dplus) }) : '',
    });
  }
  if (e.mode === 'power') {
    return t('sum_power', {
      km: numUpTo(e.km, 1), dplus: e.dplus > 0 ? t('sum_dplus', { m: num(e.dplus) }) : '',
      kmh: num(e.kmh, 1), w: num(e.watts), wkg: num(e.wPerKg, 1),
    });
  }
  if (e.mode === 'swim') return t('sum_swim', { m: num(e.swimDist), pace: paceText(e.paceSec), css: paceText(e.cssSec) });
  return t('sum_hr', { hr: num(e.hr), pct: pct(e.reserve) });
}

function phaseName(key) {
  return key === 'all' ? '' : t('seg_' + key);
}

function summaryLine(r, inp) {
  const parts = [t('sport_' + inp.sport), duration(r.hours)];
  if (!r.tri) parts.push(effortText(r.effort));
  parts.push(t('sex_' + inp.sex));
  parts.push(`${numUpTo(inp.temp, 1)} °C`, t(r.tri ? 'sum_fraction_avg' : 'sum_fraction', { pct: pct(r.fraction) }));
  return parts.join(' · ');
}

// F19 – one row per triathlon segment (and transition)
function segTable(r) {
  const rows = r.phases.map((ph) => {
    const b = r.byPhase[ph.key];
    const len = ph.to - ph.from;
    const trans = !ph.effort;
    const what = trans ? t('tri_trans_effort') : effortText(ph.effort);
    return `<tr class="${trans ? 'trans' : ''}">
      <td><b>${phaseName(ph.key)}</b><span class="muted">${what}</span></td>
      <td>${clock(len)}</td>
      <td>${pct(ph.fraction)}</td>
      <td>${num(b.kcal / len)}</td>
      <td>${num(b.burned / len)}</td>
    </tr>`;
  }).join('');
  return `
    <div class="range">
      <h3>${t('seg_title')}</h3>
      <div class="table-wrap"><table class="seg-table">
        <thead><tr><th></th><th>${t('seg_th_time')}</th><th>${t('seg_th_vo2')}</th><th>kcal/h</th><th>${t('seg_th_carbs')}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="hint">${t('seg_note', { eat: duration(r.eatHours) })}</p>
    </div>`;
}

// F17 – low / central / high table
function rangeTable(r) {
  const sc = [r.low, r.central, r.high];
  const cells = (fn) => sc.map((s, i) => `<td class="${i === 1 ? 'mid' : ''}">${fn(s)}</td>`).join('');
  const final = (s) => `<span class="c-${s.status}" title="${t('status_' + s.status)}">${icon(s.status)} ${pct(s.ratio)}</span>`;
  return `
    <div class="range">
      <h3>${t('range_title')}</h3>
      <div class="table-wrap"><table class="range-table">
        <thead><tr><th></th><th>${t('range_low')}</th><th class="mid">${t('range_central')}</th><th>${t('range_high')}</th></tr></thead>
        <tbody>
          <tr><td>${t('range_gph')}</td>${cells((s) => `${num(s.carbPerHour)} g`)}</tr>
          <tr><td>${t('range_total')}</td>${cells((s) => `${num(s.carbTotal)} g`)}</tr>
          <tr><td>${t('range_final')}</td>${cells(final)}</tr>
        </tbody>
      </table></div>
      <p class="hint">${t('range_note')}</p>
    </div>`;
}

function renderSummary(r, inp) {
  const s = r.status;
  $('summary').innerHTML = `
    <div class="card-head">
      <h2>${icon('intense')}${t('sum_title')}</h2>
      ${badge(s)}
    </div>
    <p class="sub">${summaryLine(r, inp)}</p>
    <div class="big-stats">
      <div class="big">${icon('intense')}<div><span class="big-num">${num(r.kcalTotal)}</span><span class="big-label">${t('sum_kcal')}</span></div></div>
      <div class="big">${icon('battery')}<div><span class="big-num">${num(r.carbTotal)}<small>g</small></span><span class="big-label">${t('sum_carbs')}</span></div></div>
    </div>
    <ul class="stats">
      <li>${icon('clock')}<span><b>${num(r.kcalPerHour)}</b> kcal/h</span></li>
      <li>${icon('clock')}<span><b>${num(r.carbPerHour)}</b> g/h</span></li>
      <li class="c-${s}">${icon(s)}<span><b>${pct(r.ratio)}</b> ${t('sum_final')}</span></li>
    </ul>
    ${r.tri ? segTable(r) : ''}
    ${rangeTable(r)}`;
}

function loadingVars(weight) {
  const a = RULES.alerts;
  return {
    min: num(a.loadingMinPerKg * weight), max: num(a.loadingMaxPerKg * weight),
    kmin: a.loadingMinPerKg, kmax: a.loadingMaxPerKg, days: a.loadingDays,
  };
}

// F12 – day-by-day loading table
function loadingTable(r, inp) {
  const round10 = (g) => Math.round(g / 10) * 10;
  const rows = r.loadingPlan.map((d) => `<tr>
      <td>${d.day === 0 ? t('lp_day_0') : t('lp_day_n', { d: d.day })}</td>
      <td>${d.min}–${d.max}</td>
      <td><b>${num(round10(d.gMin))}–${num(round10(d.gMax))} g</b></td>
      <td>${t(d.key)}</td>
    </tr>`).join('');
  const days = r.loadingPlan.filter((d) => d.day < 0).length;
  return `
    <ul><li>${icon('calendar')}<span>${t('lp_intro', { days, kg: numUpTo(inp.weight, 1) })}</span></li></ul>
    <div class="table-wrap lp"><table>
      <thead><tr><th>${t('lp_day')}</th><th>${t('lp_per_kg')}</th><th>${t('lp_grams')}</th><th>${t('lp_what')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

function renderPlan(r, inp) {
  const before = inp.loading
    ? loadingTable(r, inp)
    : `<ul>
        <li>${icon('meal')}<span>${t('plan_meal')}</span></li>
        <li>${icon('calendar')}<span class="muted">${t('plan_loading_off')}</span></li>
      </ul>`;

  const recNote = inp.planned !== r.recommended ? ` <span class="muted">${t('plan_rec', { rec: r.recommended })}</span>` : '';
  let eat = t('plan_eat_none');
  if (inp.planned > 0) {
    eat = r.tri
      ? t('plan_eat_tri', { gph: num(inp.planned), eat: duration(r.eatHours), total: num(inp.planned * r.eatHours) })
      : t('plan_eat', { gph: num(inp.planned), total: num(inp.planned * r.hours) });
  }
  const ml = num(Math.round(r.hydration.mlPerHour / 10) * 10);
  let drink = r.hours < RULES.hydration.thirstUnderHours
    ? t('plan_drink_thirst', { ml })
    : t(r.tri ? 'plan_drink_tri' : 'plan_drink', { ml, total: num((r.hydration.mlPerHour * r.eatHours) / 1000, 1) });
  if (r.hydration.fromSweat) drink += ` <span class="muted">${t('plan_drink_sweat')}</span>`;
  const sodium = r.sodium.needed
    ? `<span>${t('plan_sodium', { mg: num(r.sodium.mgPerHour), total: num(Math.round(r.sodium.total / 50) * 50) })}</span>`
    : `<span class="muted">${t('plan_sodium_none')}</span>`;

  $('plan').innerHTML = `
    <div class="card-head">
      <h2>${icon('fork')}${t('plan_title')}</h2>
      <div class="head-actions">
        <button type="button" class="link print-btn" data-action="print">${icon('printer')}<span>${t('print')}</span></button>
        ${badge(r.status)}
      </div>
    </div>
    <div class="groups">
      <div class="group"><h3>${t('before')}</h3>${before}</div>
      <div class="group"><h3>${t('during')}</h3><ul>
        <li>${icon('fork')}<span>${eat}${recNote}</span></li>
        <li>${icon('drop')}<span>${drink}</span></li>
        <li>${icon('salt')}${sodium}</li>
      </ul></div>
    </div>`;
}

function renderReserves(r, inp) {
  const rows = [
    ['res_muscle', 'muscle'],
    ['res_liver', 'liver'],
    ['res_blood', 'blood'],
    ['res_total', 'total'],
  ];
  const kcal = (g) => `<span class="kcal">${num(g * RULES.kcalPerGram)} kcal</span>`;
  const body = rows.map(([label, key]) => {
    const usual = r.usual[key];
    const bonus = inp.loading ? r.loaded[key] - r.usual[key] : 0;
    const start = r.start[key];
    const dec = key === 'blood' ? 1 : 0;
    return `<tr class="${key === 'total' ? 'total' : ''}">
      <td>${t(label)}</td>
      <td>${num(usual, dec)} g</td>
      <td class="${bonus > 0 ? 'plus' : 'minus'}">${bonus > 0 ? '+' + num(bonus) : '0'} g</td>
      <td>${num(start, dec)} g${kcal(start)}</td>
    </tr>`;
  }).join('');

  $('reserves').innerHTML = `
    <h2>${icon('battery')}${t('res_title')}</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>${t('res_source')}</th><th>${t('res_usual')}</th><th>${t('res_bonus')}</th><th>${t('res_start')}</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <p class="sub">${t('res_note', { kcal: num(r.start.total * RULES.kcalPerGram) })}</p>`;
}

// Timeline card: head, what-if slider value and table (the chart is drawn by renderChart)
function renderTimeline(r, inp) {
  const startTotal = r.start.total;
  const last = r.sim.rows.length - 1;
  const dec = r.sim.step < 1 ? 1 : 0; // short steps: show 1 decimal so rows add up
  const body = r.sim.rows.map((row, i) => {
    const st = statusFor(row.end / startTotal);
    const width = Math.max(0, Math.min(100, (row.end / startTotal) * 100));
    const step = r.burn.steps[i];
    const tag = r.tri && step.seg ? `<span class="seg-tag">${phaseName(step.seg)}</span>` : '';
    return `<tr class="${i === last ? 'final ' + st : ''}">
      <td>${clock(row.from)}–${clock(row.to)}${tag}</td>
      <td>${num(row.start)}</td>
      <td class="minus">−${num(row.burned, dec)}</td>
      <td class="plus">+${num(row.eaten, dec)}</td>
      <td class="end-cell"><span class="c-${st}">${num(row.end)} g</span><div class="bar"><div class="bar-fill ${st}" style="width:${width.toFixed(1)}%"></div></div></td>
    </tr>`;
  }).join('');

  let sub = r.sim.step < 1 ? t('tl_sub_short') : t('tl_sub_long');
  if (r.tri) sub += ' ' + t('tl_sub_tri');
  $('tl-head').innerHTML = `
    <div class="card-head"><h2>${icon('trend')}${t('tl_title')}</h2>${badge(r.status)}</div>
    <p class="sub">${sub}</p>`;
  $('tl-table').innerHTML = `
    <div class="table-wrap"><table>
      <thead><tr><th>${t('tl_period')}</th><th>${t('tl_start')}</th><th>${t('tl_burned')}</th><th>${t('tl_eaten')}</th><th>${t('tl_end')}</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>`;

  // F13 – what-if slider mirrors the planned carbs
  const slider = $('whatif');
  const wanted = String(Math.min(Number(slider.max), inp.planned));
  if (slider.value !== wanted) slider.value = wanted;
  $('whatif-out').textContent = `${num(inp.planned)} g/h`;

  const a = RULES.alerts;
  $('chart-legend').innerHTML = `
    <span class="lg"><span class="sw line"></span>${t('chart_central')}</span>
    <span class="lg"><span class="sw band"></span>${t('chart_range')}</span>
    <span class="lg"><span class="sw tight"></span>${t('chart_tight', { from: pct(a.tightFrom), to: pct(a.okFrom) })}</span>
    <span class="lg"><span class="sw low"></span>${t('chart_low', { to: pct(a.tightFrom) })}</span>`;
}

/* ---------- F11 – Chart of the carb stock ---------- */
function chartSeries(sc) {
  const pts = [{ t: 0, g: sc.sim.rows[0].start }];
  sc.sim.rows.forEach((row) => pts.push({ t: row.to, g: row.end }));
  return pts;
}

function niceStep(max, target) {
  const raw = max / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * mag;
}

function renderChart(r) {
  const box = $('chart');
  const W = Math.max(280, Math.round(box.clientWidth) || 600);
  const narrow = W < 480;
  const H = narrow ? 210 : 250;
  const m = { l: 50, r: narrow ? 46 : 60, t: r.tri ? 26 : 16, b: 26 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;

  const mid = chartSeries(r.central);
  const lo = chartSeries(r.low);   // burns less → more stock left
  const hi = chartSeries(r.high);  // burns more → less stock left
  const start = r.start.total;
  const maxG = Math.max(start, ...lo.map((p) => p.g), ...mid.map((p) => p.g));
  const yStep = niceStep(maxG, 4);
  const yMax = Math.ceil(maxG / yStep) * yStep;
  const x = (h) => m.l + (h / r.hours) * iw;
  const y = (g) => m.t + ih - (g / yMax) * ih;
  const f = (n) => n.toFixed(1);

  // Status zones (R9): < 25 % red, 25–40 % orange
  const a = RULES.alerts;
  const y0 = y(0);
  const yLowTop = y(a.tightFrom * start);
  const yTightTop = y(a.okFrom * start);
  let svg = `
    <rect class="z-low" x="${m.l}" y="${f(yLowTop)}" width="${iw}" height="${f(y0 - yLowTop)}"/>
    <rect class="z-tight" x="${m.l}" y="${f(yTightTop)}" width="${iw}" height="${f(yLowTop - yTightTop)}"/>`;

  // Grid + y axis (grams)
  for (let g = 0; g <= yMax + 1e-9; g += yStep) {
    svg += `<line class="grid" x1="${m.l}" x2="${m.l + iw}" y1="${f(y(g))}" y2="${f(y(g))}"/>
      <text class="tick" x="${m.l - 6}" y="${f(y(g) + 4)}" text-anchor="end">${num(g)} g</text>`;
  }

  // x axis (time)
  const xStep = r.hours <= 1 ? 0.25 : r.hours <= 2 ? 0.5 : Math.max(1, Math.round(niceStep(r.hours, narrow ? 4 : 6)));
  for (let h = 0; h <= r.hours + 1e-9; h += xStep) {
    const label = xStep < 1 ? clock(h) : `${num(h)} h`;
    const anchor = h === 0 ? 'start' : 'middle';
    svg += `<text class="tick" x="${f(x(h))}" y="${H - 8}" text-anchor="${anchor}">${label}</text>`;
  }

  // F19 – triathlon segments: dashed boundaries + names above the plot
  if (r.tri) {
    r.phases.filter((ph) => ph.effort).forEach((ph, i) => {
      const x0 = x(ph.from);
      const x1 = x(ph.to);
      if (i > 0) svg += `<line class="seg-line" x1="${f(x0)}" x2="${f(x0)}" y1="${m.t - 4}" y2="${m.t + ih}"/>`;
      const full = phaseName(ph.key);
      const label = (x1 - x0) < full.length * 7.5 + 6 ? t('seg_' + ph.key + '_short') : full;
      svg += `<text class="seg-label" x="${f((x0 + x1) / 2)}" y="${m.t - 9}" text-anchor="middle">${label}</text>`;
    });
  }

  // Range band (low → high) and central line
  const path = (pts) => pts.map((p) => `${f(x(p.t))},${f(y(p.g))}`).join(' L');
  svg += `<path class="band" d="M${path(lo)} L${path(hi.slice().reverse())} Z"/>`;
  svg += `<path class="line" d="M${path(mid)}"/>`;
  if (mid.length <= 14) {
    svg += mid.map((p) => `<circle class="dot" cx="${f(x(p.t))}" cy="${f(y(p.g))}" r="4"/>`).join('');
  }

  // Direct labels: start and finish values
  const end = mid[mid.length - 1];
  const endStatus = statusFor(end.g / start);
  svg += `<text class="val" x="${f(x(0) + 8)}" y="${f(y(mid[0].g) - 8)}">${num(mid[0].g)} g</text>`;
  svg += `<text class="val" x="${f(x(end.t) + 7)}" y="${f(y(end.g) - 2)}">${num(end.g)} g</text>
    <text class="val-sub c-${endStatus}" x="${f(x(end.t) + 7)}" y="${f(y(end.g) + 12)}">${pct(end.g / start)}</text>`;

  // Hover layer
  svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" visibility="hidden"/>
    <circle class="cross-dot" r="5" visibility="hidden"/>
    <rect class="hit" x="${m.l}" y="0" width="${iw}" height="${H}"/>`;

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${t('chart_label')}">${svg}</svg>
    <div class="chart-tip" hidden></div>`;

  // Crosshair + tooltip, snapped to the nearest step
  const el = box.querySelector('svg');
  const cross = el.querySelector('.cross');
  const dot = el.querySelector('.cross-dot');
  const tip = box.querySelector('.chart-tip');
  const show = (evt) => {
    const rect = el.getBoundingClientRect();
    const px = ((evt.clientX - rect.left) / rect.width) * W;
    const h = clamp(((px - m.l) / iw) * r.hours, 0, r.hours);
    let i = 0;
    mid.forEach((p, k) => { if (Math.abs(p.t - h) < Math.abs(mid[i].t - h)) i = k; });
    const p = mid[i];
    const cx = x(p.t);
    cross.setAttribute('x1', f(cx));
    cross.setAttribute('x2', f(cx));
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', f(cx));
    dot.setAttribute('cy', f(y(p.g)));
    dot.setAttribute('visibility', 'visible');
    const st = statusFor(p.g / start);
    const ph = r.tri ? r.phases.find((q) => p.t > q.from - 1e-9 && p.t <= q.to + 1e-9 && (p.t > 0 || q.from === 0)) : null;
    tip.innerHTML = `
      <b>${clock(p.t)}${ph ? ` · ${phaseName(ph.key)}` : ''}</b>
      <span>${t('chart_central')}${t('colon')}<b>${num(p.g)} g</b> <span class="c-${st}">${icon(st)} ${pct(p.g / start)}</span></span>
      <span class="muted">${t('chart_range')}${t('colon')}${num(hi[i].g)}–${num(lo[i].g)} g</span>`;
    tip.hidden = false;
    const scale = rect.width / W;
    const tipW = tip.offsetWidth;
    let left = cx * scale + 12;
    if (left + tipW > rect.width) left = cx * scale - tipW - 12;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${m.t * scale}px`;
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  };
  const hit = el.querySelector('.hit');
  hit.addEventListener('pointermove', show);
  hit.addEventListener('pointerdown', show);
  hit.addEventListener('pointerleave', hide);
}

function buildAdvice(r, inp) {
  const items = [];
  const target = pct(RULES.alerts.okFrom);
  const base = { final: num(r.sim.final), pct: pct(r.ratio), target };
  const e = r.effort;
  if (e.measured && e.tooFast) {
    items.push({ kind: 'tight', icon: 'tight', text: t('adv_too_fast', {
      pct: pct(r.fraction), dur: duration(r.hours), ceiling: pct(r.ceilingF),
    }) });
  }
  if (r.tri) {
    r.phases.filter((ph) => ph.effort && ph.effort.measured && ph.effort.tooFast).forEach((ph) => {
      items.push({ kind: 'tight', icon: 'tight', text: t('adv_too_fast_seg', {
        seg: phaseName(ph.key), pct: pct(ph.fraction), dur: duration(r.hours), ceiling: pct(r.ceilingF),
      }) });
    });
  }

  items.push({ kind: r.status, icon: r.status, text: t('adv_' + r.status, base) });

  // F17 – range, and the worst case when it is worse than the central estimate
  if (RANK[r.high.status] > RANK[r.status]) {
    items.push({ kind: r.high.status, icon: r.high.status, text: t('adv_range_worst', {
      pct: pct(r.high.ratio), status: t('status_' + r.high.status),
    }) });
  }
  items.push({ kind: 'info', icon: 'sliders', text: t('adv_range', {
    lo: num(r.low.carbPerHour), hi: num(r.high.carbPerHour), fHigh: pct(r.high.ratio), fLow: pct(r.low.ratio),
  }) });

  // What the effort means, as an equivalent endurance index (only near race intensity: E up to 12)
  if (e.measured && !e.tooFast && e.impliedE > 0 && e.impliedE <= RULES.pace.maxAdviceE) {
    let what;
    let ic;
    if (e.mode === 'pace') {
      what = e.dplus > 0
        ? t('what_pace_climb', { pace: paceText(e.secPerKm), paceE: paceText(e.secPerKmEffort) })
        : t('what_pace', { pace: paceText(e.secPerKm) });
      ic = inp.sport === 'trail' ? 'trail' : 'running';
    } else if (e.mode === 'power') {
      what = t('what_power', { km: numUpTo(e.km, 1), kmh: num(e.kmh, 1), w: num(e.watts), wkg: num(e.wPerKg, 1) });
      ic = 'bolt';
    } else if (e.mode === 'swim') {
      what = t('what_swim', { pace: paceText(e.paceSec) });
      ic = 'swimming';
    } else {
      what = t('what_hr', { hr: num(e.hr) });
      ic = 'heart';
    }
    items.push({ kind: 'info', icon: ic, text: t('adv_effort', { what, pct: pct(r.fraction), E: num(e.impliedE, 1) }) });
  }

  if (r.tri) {
    const bike = r.phases.find((ph) => ph.key === 'bike');
    items.push({ kind: 'info', icon: 'triathlon', text: t('adv_tri_eat', {
      eat: duration(r.eatHours), start: bike ? clock(bike.from) : '',
    }) });
  }

  if (r.sim.emptyAt !== null) {
    items.push({ kind: 'low', icon: 'clock', text: t('adv_empty', { time: duration(r.sim.emptyAt) }) });
  }

  if (r.status !== 'ok') {
    if (!inp.loading && r.hours >= RULES.alerts.loadingFromHours) {
      items.push({ kind: r.status, icon: 'calendar', text: t('adv_loading', loadingVars(inp.weight)) });
    }
    if (r.neededRaw > RULES.intakeMax) {
      if (inp.planned < RULES.intakeMax) {
        items.push({ kind: r.status, icon: 'fork', text: t('adv_intake_max', { max: RULES.intakeMax }) });
      }
    } else if (Math.round(r.needed) > inp.planned) {
      items.push({ kind: r.status, icon: 'fork', text: t('adv_intake', { need: num(r.needed), planned: num(inp.planned), target }) });
    }
    if (r.bestStatus === 'low') {
      items.push({ kind: 'low', icon: 'easy', text: t('adv_lower', { max: RULES.intakeMax }) });
    }
  }

  if (inp.planned > RULES.intakeMax) {
    items.push({ kind: 'tight', icon: 'tight', text: t('adv_gut', { max: RULES.intakeMax }) });
  }
  if (r.hot) items.push({ kind: 'info', icon: 'thermo', text: t('adv_heat') });
  if (r.hydration.fromSweat && r.hydration.sweat.lossShare > RULES.sweat.warnLossShare) {
    items.push({ kind: 'tight', icon: 'drop', text: t('adv_sweat_loss', { loss: numUpTo(r.hydration.sweat.lossShare * 100, 1) }) });
  }
  if (r.hours < RULES.hydration.thirstUnderHours) items.push({ kind: 'info', icon: 'drop', text: t('adv_short') });

  return items;
}

function renderAlerts(r, inp) {
  const list = buildAdvice(r, inp)
    .map((a) => `<li class="${a.kind}">${icon(a.icon)}<span>${a.text}</span></li>`)
    .join('');
  $('alerts').innerHTML = `<h2>${icon('info')}${t('al_title')}</h2><ul class="tips-list">${list}</ul>`;
}

/* ---------- F18 – Hypotheses panel (static HTML, values updated here) ---------- */
function setSlider(id, value) {
  const el = $(id);
  if (Number(el.value) !== value) el.value = String(value);
}

function renderHyp(r) {
  const adj = (k) => (state.hyp[k] !== null ? ` · ${t('hyp_adjusted')}` : '');
  // The effort(s) each hypothesis acts on (several segments for a triathlon)
  const efforts = r.phases.filter((ph) => ph.effort).map((ph) => ({ ...ph.effort, phFraction: ph.fraction, seg: phaseName(ph.key) }));
  const find = (mode) => efforts.find((e) => e.mode === mode);
  const ePace = find('pace');
  const ePower = find('power');
  const eSwim = find('swim');
  const show = {
    runCost: Boolean(ePace),
    terrain: Boolean(ePace) && r.sport === 'trail',
    bikeCost: Boolean(ePower),
    cssFraction: Boolean(eSwim),
  };
  Object.keys(show).forEach((k) => { $(`hyp-${k}-box`).hidden = !show[k]; });
  const f = (e) => (r.tri ? `${pct(e.phFraction)} (${e.seg})` : pct(r.fraction));

  if (show.runCost) {
    setSlider('hyp-runCost', ePace.runCost);
    $('hyp-runCost-out').textContent = t('hyp_cost_out', { cost: num(ePace.runCost, 3), pct: f(ePace) }) + adj('runCost');
    setSlider('hyp-terrain', ePace.terrain);
    $('hyp-terrain-out').textContent = t('hyp_terrain_out', { t: num(ePace.terrain, 2), pct: f(ePace) }) + adj('terrain');
  }
  if (show.bikeCost) {
    setSlider('hyp-bikeCost', ePower.cost);
    $('hyp-bikeCost-out').textContent = t('hyp_cost_out', { cost: num(ePower.cost, 1), pct: f(ePower) }) + adj('bikeCost');
  }
  if (show.cssFraction) {
    setSlider('hyp-cssFraction', eSwim.cssFraction);
    $('hyp-cssFraction-out').textContent = t('hyp_css_out', { c: pct(eSwim.cssFraction), pct: f(eSwim) }) + adj('cssFraction');
  }
  setSlider('hyp-carbOffset', r.hypOffset);
  $('hyp-carbOffset-out').textContent = t('hyp_carb_out', { pts: signedPts(r.hypOffset), share: pct(r.firstStep.share) }) + adj('carbOffset');

  $('hyp-reset').disabled = Object.values(state.hyp).every((v) => v === null);
  $('hyp-result').innerHTML = `<span>${t('hyp_result', {
    gph: num(r.carbPerHour), lo: num(r.low.carbPerHour), hi: num(r.high.carbPerHour), pct: pct(r.ratio),
  })}</span>${badge(r.status)}`;
}

function renderHow(r, inp) {
  const R = RULES;
  const wasOpen = $('how').querySelector('details')?.open || false;
  const ruleItem = (code, name, formula, ref) =>
    `<li><span class="code">${code}</span><span class="name">${name}</span>
      <div class="formula">${formula}</div>${ref ? `<div class="ref">${ref}</div>` : ''}</li>`;

  const pct1 = (x) => new Intl.NumberFormat(localeCode(), { style: 'percent', maximumFractionDigits: 1 }).format(x);
  const points = (x) => num(x * 100);
  const e = r.effort;

  // R1 – VO2max
  const v = R.vo2max;
  let r1;
  if (r.vo2.estimated) {
    r1 = t('r1_est', { ref: num(v.refValue), per: numUpTo(v.perYear), age: num(inp.age), refAge: v.refAge, base: numUpTo(r.vo2.ageEstimate, 1) });
    r1 += t('r1_sex', { f: num(r.vo2.sexFactor, 2), sex: t('sex_' + inp.sex), base: numUpTo(r.vo2.base, 1) });
  } else {
    r1 = t('r1_user', { base: numUpTo(r.vo2.base, 1) });
  }
  if (r.tri) {
    r1 += t('r1_tri', {
      list: r.phases.filter((ph) => ph.effort).map((ph) => `${phaseName(ph.key)} × ${num(ph.vo2.factor, 2)} = <b>${numUpTo(ph.vo2.value, 1)}</b>`).join(' · '),
    });
  } else {
    r1 += t('r1_sport', { f: num(r.vo2.factor, 2), sport: t('sport_' + inp.sport), value: numUpTo(r.vo2.value, 1) });
  }
  const r1ref = t('r1_ref', {
    list: Object.keys(v.sportFactor).map((s) => `${t('sport_' + s)} × ${num(v.sportFactor[s], 2)}`).join(' · '),
  }) + t('r1_sex_ref', {
    list: ['male', 'female'].map((s) => `${t('sex_' + s)} × ${num(R.sex.vo2Factor[s], 2)}`).join(' · '),
  });

  // R2 – sustainable effort (one formula per triathlon segment)
  const p = R.pace;
  // e = effort; segHours = time of this effort; sport; vo2Value = VO2max for this sport
  const r2For = (ef, segHours, sport, vo2Value) => {
    const vo2max = numUpTo(vo2Value, 1);
    const frac = pct1(ef.fraction);
    let formula;
    let ref;
    if (ef.mode === 'pace') {
      const rc = R.runningCost;
      formula = t('r2_pace_formula', {
        km: numUpTo(ef.km, 3), dur: duration(segHours), speed: num(ef.metresPerMin, 1), pace: paceText(ef.secPerKmEffort),
        climb: ef.dplus > 0 ? t('r2_climb', { dplus: num(ef.dplus), per: R.climb.metresPerKm, kmE: numUpTo(ef.kmEffort, 2) }) : '',
        cost: numUpTo(ef.cost, 3), rest: numUpTo(rc.restMl, 1),
        terrain: ef.terrain !== 1 ? t('r2_terrain', { t: num(ef.terrain, 2) }) : '',
        vo2: num(ef.vo2, 1), vo2max, frac,
      });
      ref = t('r2_pace_ref', {
        run: numUpTo(rc.runMlPerKgPerMetre, 2), walk: numUpTo(rc.walkMlPerKgPerMetre, 2), rest: numUpTo(rc.restMl, 1),
        kmh: num((rc.runFromMetresPerMin * 60) / 1000, 0), per: R.climb.metresPerKm,
        road: num(R.terrain.running, 2), trail: num(R.terrain.trail, 2),
      });
    } else if (ef.mode === 'power') {
      const cc = R.cyclingCost;
      formula = t('r2_power_formula', {
        km: numUpTo(ef.km, 1), dplus: ef.dplus > 0 ? t('sum_dplus', { m: num(ef.dplus) }) : '', dur: duration(segHours),
        kmh: num(ef.kmh, 1), flat: num(ef.flatW), climb: num(ef.climbW),
        w: num(ef.watts), kg: numUpTo(inp.weight, 1), wkg: num(ef.wPerKg, 2), cost: numUpTo(ef.cost, 1),
        base: numUpTo(cc.baseMl, 1), vo2: num(ef.vo2, 1), vo2max, frac,
      });
      const bk = R.bikePower;
      ref = t('r2_power_ref', {
        cost: numUpTo(cc.mlPerWatt, 1), base: numUpTo(cc.baseMl, 1),
        crr: numUpTo(bk.crr, 3), bike: bk.bikeKg, rho: numUpTo(bk.airDensity, 1), cda: numUpTo(bk.cda, 2), eff: numUpTo(bk.efficiency, 2),
      });
    } else if (ef.mode === 'swim') {
      formula = t('r2_swim_formula', {
        pace: paceText(ef.paceSec), css: paceText(ef.cssSec), ratio: num(ef.speedRatio, 3), cssF: num(ef.cssFraction, 2), frac,
      });
      ref = t('r2_swim_ref', { cssF: pct(ef.cssFraction) });
    } else if (ef.mode === 'hr') {
      const hr = R.hr;
      formula = t('r2_hr_formula', {
        hr: num(ef.hr), rest: num(ef.hrRest), max: num(ef.hrMax), res: num(ef.reserve, 3), restShare: num(ef.restShare, 3), frac,
      });
      ref = t('r2_hr_ref', {
        maxSrc: ef.hrMaxEstimated
          ? t('hr_max_est', { a: hr.maxBase, b: numUpTo(hr.maxPerYear, 1), age: num(inp.age), swim: sport === 'swimming' ? t('hr_max_swim') : '', max: num(ef.hrMax) })
          : t('hr_user', { v: num(ef.hrMax) }),
        restSrc: ef.hrRestDefault ? t('hr_rest_def', { rest: hr.restDefault }) : t('hr_user', { v: num(ef.hrRest) }),
        restMl: numUpTo(hr.restMl, 1), restShare: num(ef.restShare, 3),
      });
    }
    ref += t('r2_check', { E: num(ef.impliedE, 1), ceilingE: p.ceilingIndex, ceiling: pct(r.ceilingF) });
    return { formula, ref };
  };
  let r2;
  let r2ref;
  if (r.tri) {
    const parts = r.phases.filter((ph) => ph.effort).map((ph) => ({ ph, ...r2For(ph.effort, ph.to - ph.from, ph.sport, ph.vo2Value) }));
    r2 = parts.map((x) => `<b>${phaseName(x.ph.key)}</b>${t('colon')}${x.formula}`).join('<br>')
      + '<br>' + t('r2_tri_trans', { f: pct(R.triathlon.transitionFraction) });
    const seen = new Set();
    r2ref = parts.filter((x) => !seen.has(x.ph.effort.mode) && seen.add(x.ph.effort.mode)).map((x) => x.ref).join('<br>')
      + '<br>' + t('r2_tri_ref');
  } else {
    ({ formula: r2, ref: r2ref } = r2For(e, r.hours, inp.sport, r.vo2.value));
  }

  // R3 – weather
  const r3 = `${numUpTo(inp.temp, 1)} °C → <b>× ${num(r.weather.factor, 2)}</b>`;
  const r3ref = R.weather.map((b) => `${b.label} × ${num(b.factor, 2)}`).join(' · ');

  // R4 – energy
  const o = R.oxygen;
  const fromCost = e.mode === 'pace' || e.mode === 'power'; // O2 comes straight from the cost equation
  const r4 = r.tri
    ? t('r4_tri', {
      kg: numUpTo(inp.weight, 1),
      list: r.phases.map((ph) => `${phaseName(ph.key)} ${pct1(ph.fraction)} × ${numUpTo(ph.vo2Value, 1)} → ${num(ph.litresPerHour)} L/h`).join(' · '),
      fat: num(o.kcalPerLitreFat, 2), diff: num(o.kcalPerLitreCarb - o.kcalPerLitreFat, 2),
      weather: num(r.weather.factor, 2), avg: num(r.kcalPerHour), total: num(r.kcalTotal),
    })
    : t(fromCost ? 'r4_pace_formula' : 'r4_formula', {
      frac: pct1(r.fraction), vo2: numUpTo(r.vo2.value, 1), kg: numUpTo(inp.weight, 1), runVo2: fromCost ? num(e.vo2, 1) : '',
      litres: num(r.burn.litresPerHour), fat: num(o.kcalPerLitreFat, 2), diff: num(o.kcalPerLitreCarb - o.kcalPerLitreFat, 2),
      weather: num(r.weather.factor, 2), first: num(r.firstStep.kcalPerHour), avg: num(r.kcalPerHour), total: num(r.kcalTotal),
    });
  const r4ref = t('r4_ref', { fat: num(o.kcalPerLitreFat, 2), carb: num(o.kcalPerLitreCarb, 2) });

  // R5 – carb share with offsets and drift
  const c = R.carbShare;
  const heatPart = r.hot ? t('r5_heat', { bonus: points(c.heatBonus), above: c.heatAbove }) : '';
  let offsetPart = '';
  if (Math.abs(r.carbOffset) > 1e-9) {
    const why = [];
    if (r.sexOffset) why.push(t('why_sex'));
    if (r.hypOffset) why.push(t('why_hyp'));
    offsetPart = t('r5_offset', { pts: signedPts(r.carbOffset), why: why.join(' + ') });
  }
  const r5 = t('r5_formula', {
    frac: pct1(r.fraction) + offsetPart, heat: heatPart, first: pct(r.firstStep.share), last: pct(r.lastStep.share),
    carbH: num(r.carbPerHour), carbTotal: num(r.carbTotal),
  });
  const r5ref = t('r5_ref', {
    bonus: points(c.heatBonus), above: c.heatAbove, drift: points(c.driftPerHour), driftMax: points(c.driftMax),
    min: pct(c.min), max: pct(c.max), kpg: R.kcalPerGram,
  }) + t('r5_sex_ref', { pts: signedPts(R.sex.carbShareOffset.female) });

  // R6
  const mpk = inp.loading ? R.reserves.musclePerKgLoaded : R.reserves.musclePerKg;
  const r6 = `${t('res_muscle')} ${num(mpk)} × ${numUpTo(inp.weight, 1)} = ${num(r.start.muscle)} g + ${t('res_liver')} ${num(r.start.liver)} g + ${t('res_blood')} ${numUpTo(R.reserves.bloodPerKg)} × ${numUpTo(inp.weight, 1)} = ${num(r.start.blood, 1)} g = <b>${num(r.start.total)} g</b> × ${R.kcalPerGram} = <b>${num(r.start.total * R.kcalPerGram)} kcal</b>`;
  const r6ref = t('r6_ref', {
    m: R.reserves.musclePerKg, l: R.reserves.liver, ml: R.reserves.musclePerKgLoaded,
    ll: R.reserves.liverLoaded, b: numUpTo(R.reserves.bloodPerKg),
  });

  // R7
  const r7 = `${duration(r.hours)} → <b>${r.recommended} g/h</b>. ${t('r7_plan', { planned: num(inp.planned) })}`;
  const r7ref = t('r7_ref', { bands: R.intake.map((b) => `${b.label} → ${b.gph}`).join(' · '), max: R.intakeMax });

  // R8
  const first = r.sim.rows[0];
  const r8 = t('r8_formula', { step: r.sim.step < 1 ? t('min15') : t('hour1'), carbH: num(r.carbPerHour, 1), planned: num(inp.planned) })
    + (r.tri ? ' ' + t('r8_tri') : '')
    + ' ' + t('r8_example', { s: num(first.start), b: num(first.burned, 1), e: num(first.eaten, 1), r: num(first.end) });

  // R9
  const r9 = t('r9_formula', { final: num(r.sim.final), start: num(r.start.total), pct: pct(r.ratio), status: `<b class="c-${r.status}">${t('status_' + r.status)}</b>` })
    + '<br>' + t('r9_need', {
      target: pct(R.alerts.okFrom), carbTotal: num(r.carbTotal), keep: pct(r.keepShare),
      start: num(r.start.total), hours: numUpTo(r.hours, 2), need: num(r.needed), max: R.intakeMax,
    });
  const r9ref = t('r9_ref', { ok: pct(R.alerts.okFrom), tight: pct(R.alerts.tightFrom) });

  // R10
  const h = r.hydration;
  const r10 = h.fromSweat
    ? t('r10_sweat', {
      before: numUpTo(h.test.before, 1), after: numUpTo(h.test.after, 1), drank: num(h.test.drank), min: num(h.test.minutes),
      rate: num(h.sweat.rate, 2), deg: R.sweat.perDegree, diff: (h.tempDiff >= 0 ? '+' : '−') + numUpTo(Math.abs(h.tempDiff), 1),
      atRace: num(h.atRace), share: pct(R.sweat.replaceShare), raw: num(h.raw), ml: num(h.mlPerHour),
    })
    : `${pct(r.hydFraction)}${r.tri ? ` (${t('r10_tri')})` : ''} → ${t('int_' + r.effortIntensity)}${t('colon')}${num(h.base)} × ${numUpTo(inp.weight, 1)} ÷ ${R.hydration.refWeight} + ${R.hydration.perDegree} × ${numUpTo(h.degreesAbove, 1)} °C = ${num(h.raw)} → <b>${num(h.mlPerHour)} ml/h</b>`;
  const r10ref = h.fromSweat ? t('r10_sweat_ref', { deg: R.sweat.perDegree, share: pct(R.sweat.replaceShare) }) : t('r10_ref', {
    easy: R.hydration.base.easy, intense: R.hydration.base.intense, racing: R.hydration.base.racing,
    ref: R.hydration.refWeight, deg: R.hydration.perDegree, above: R.hydration.warmAbove,
    min: num(R.hydration.min), max: num(R.hydration.max),
    i: pct(R.hydration.intenseFrom), r: pct(R.hydration.racingFrom),
  });

  // R11 – sodium
  const s = r.sodium;
  const r11 = t('r11_formula', {
    litres: num(h.mlPerHour / 1000, 2), mgl: R.sodium.mgPerLitre, raw: num(s.raw), mg: num(s.mgPerHour),
    note: s.needed ? '' : t('r11_not'),
  });
  const r11ref = t('r11_ref', { hours: R.sodium.fromHours, hot: R.sodium.hotAbove, mgl: R.sodium.mgPerLitre });

  // R12 – range
  const r12 = t('r12_formula', {
    fLo: pct1(r.low.fraction), lo: num(r.low.carbPerHour), fMid: pct1(r.fraction), mid: num(r.carbPerHour),
    fHi: pct1(r.high.fraction), hi: num(r.high.carbPerHour), c: points(R.range.carbSharePts),
  });
  const r12ref = t('r12_ref', {
    list: Object.keys(R.range.fractionPts).map((k) => `${t('m_' + k)} ± ${points(R.range.fractionPts[k])}`).join(' · '),
    c: points(R.range.carbSharePts),
  });

  $('how').innerHTML = `
    <details${wasOpen ? ' open' : ''}>
      <summary>${icon('calc')}<span>${t('how_title')}</span>${icon('chevron', 'chev')}</summary>
      <p class="sub">${t('how_intro')}</p>
      <ol class="rules">
        ${ruleItem('R1', t('r1'), r1, r1ref)}
        ${ruleItem('R2', t('r2'), r2, r2ref)}
        ${ruleItem('R3', t('r3'), r3, r3ref)}
        ${ruleItem('R4', t('r4'), r4, r4ref)}
        ${ruleItem('R5', t('r5'), r5, r5ref)}
        ${ruleItem('R6', t('r6'), r6, r6ref)}
        ${ruleItem('R7', t('r7'), r7, r7ref)}
        ${ruleItem('R8', t('r8'), r8)}
        ${ruleItem('R9', t('r9'), r9, r9ref)}
        ${ruleItem('R10', t('r10'), r10, r10ref)}
        ${ruleItem('R11', t('r11'), r11, r11ref)}
        ${ruleItem('R12', t('r12'), r12, r12ref)}
      </ol>
      <p class="sources">${t('sources')}</p>
    </details>`;
}

/* ---------- F21 – Products and feeding schedule ---------- */
function renderFuel(r, inp) {
  const products = readProducts();
  const out = $('fuel-out');
  if (inp.planned <= 0) {
    out.innerHTML = `<ul class="fuel-list"><li class="muted">${icon('info')}<span>${t('fuel_none')}</span></li></ul>`;
    return;
  }
  const f = feedingSchedule(r, inp.planned, products);
  const S = RULES.schedule;
  const ml15 = Math.round(r.hydration.mlPerHour / 4 / 10) * 10;
  const drinkTotal = f.drinkGph * r.eatHours;

  const lines = [];
  lines.push({ ic: 'bottle', text: products.drink
    ? t('fuel_drink_mix', { gph: num(f.drinkGph), g: num(products.drink), ml: num(S.bottleMl) })
    : t('fuel_drink_water') });
  lines.push({ ic: 'drop', text: t(r.tri ? 'fuel_rhythm_tri' : 'fuel_rhythm', { ml: num(ml15) }) });
  if (f.solidGph > 0 && !products.gel && !products.bar) {
    lines.push({ ic: 'tight', text: t('fuel_no_solid', { gph: num(f.solidGph) }), muted: true });
  } else if (f.solidGph > 0) {
    lines.push({ ic: 'gel', text: t('fuel_solids', { gph: num(f.solidGph) }) });
  } else {
    lines.push({ ic: 'ok', text: t('fuel_drink_covers') });
  }
  if (f.solidGph > 0 && (products.gel || products.bar) && !f.events.length) {
    lines.push({ ic: 'info', text: t('fuel_too_short'), muted: true });
  }

  const name = (k) => t('p_' + k + '_one');
  const rows = f.events.map((ev) => `<tr>
      <td>${clock(ev.time)}${r.tri ? `<span class="seg-tag">${phaseName(ev.seg)}</span>` : ''}</td>
      <td>${icon(ev.kind)}${name(ev.kind)}</td>
      <td>+${num(ev.g)} g</td>
      <td>${num(ev.solid + ev.drink)} g</td>
    </tr>`).join('');
  const table = rows ? `
    <div>
      <h3>${t('fuel_when')}</h3>
      <div class="table-wrap schedule-wrap"><table class="schedule">
        <thead><tr><th>${t('fuel_th_time')}</th><th>${t('fuel_th_what')}</th><th>${t('fuel_th_carbs')}</th><th>${t('fuel_th_cum')}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="hint">${t('fuel_total', { total: num(f.solidTotal + drinkTotal), solid: num(f.solidTotal), drink: num(drinkTotal), planned: num(inp.planned * r.eatHours) })}</p>
    </div>` : '';

  const carry = [];
  if (f.counts.gel) carry.push(`<span>${icon('gel')}${t('fuel_n_gels', { n: f.counts.gel })}</span>`);
  if (f.counts.bar) carry.push(`<span>${icon('bar')}${t('fuel_n_bars', { n: f.counts.bar })}</span>`);
  if (r.hours >= RULES.hydration.thirstUnderHours) {
    carry.push(`<span>${icon('bottle')}${t(products.drink ? 'fuel_n_bottles_mix' : 'fuel_n_bottles', { n: f.bottles, ml: num(S.bottleMl) })}</span>`);
  }

  out.innerHTML = `
    <div class="fuel-grid">
      <div>
        <ul class="fuel-list">${lines.map((l) => `<li class="${l.muted ? 'muted' : ''}">${icon(l.ic)}<span>${l.text}</span></li>`).join('')}</ul>
        ${carry.length ? `<div class="carry"><h3>${t('fuel_carry')}</h3><div class="carry-items">${carry.join('')}</div>
          <p class="hint">${t('fuel_carry_note')}</p></div>` : ''}
      </div>
      ${table}
    </div>`;
}

/* ---------- F22 – Saved race plans (this browser only) ---------- */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function loadPlans() {
  try {
    const list = JSON.parse(localStorage.getItem(PLANS_KEY));
    return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string' && p.data) : [];
  } catch (e) {
    return [];
  }
}

function storePlans(list) {
  try {
    localStorage.setItem(PLANS_KEY, JSON.stringify(list));
    return true;
  } catch (e) {
    return false;
  }
}

function renderPlans(message) {
  const list = loadPlans();
  $('plans-title').textContent = t('plans_title', { n: list.length });
  $('plan-name').placeholder = t('plans_placeholder');
  if (message !== undefined) $('plans-hint').textContent = message;
  const date = (ms) => new Intl.DateTimeFormat(localeCode(), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ms));
  $('plans-list').innerHTML = list.length
    ? list.map((p, i) => {
      const sport = p.data.toggles && TEXT[state.lang]['sport_' + p.data.toggles.sport] ? t('sport_' + p.data.toggles.sport) : '';
      const f = p.data.fields || {};
      const time = f.hours !== undefined ? `${f.hours || 0}:${String(f.minutes || 0).padStart(2, '0')}` : '';
      return `<li>
        <span class="plan-meta"><b>${escapeHtml(p.name)}</b><span class="muted">${[sport, time, date(p.savedAt)].filter(Boolean).join(' · ')}</span></span>
        <span class="plan-actions">
          <button type="button" class="link" data-plan-open="${i}">${icon('open')}<span>${t('plans_open')}</span></button>
          <button type="button" class="link danger" data-plan-del="${i}">${icon('trash')}<span>${t('plans_delete')}</span></button>
        </span>
      </li>`;
    }).join('')
    : `<li class="muted">${t('plans_empty')}</li>`;
}

function savePlan() {
  const list = loadPlans();
  const typed = $('plan-name').value.trim();
  const name = typed || `${t('sport_' + state.sport)} ${clock(currentHours())}`;
  const entry = { name, savedAt: Date.now(), data: snapshot() };
  const at = list.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
  if (at >= 0) list.splice(at, 1);
  list.unshift(entry);
  list.length = Math.min(list.length, RULES.savedPlansMax);
  const ok = storePlans(list);
  $('plan-name').value = '';
  renderPlans(ok ? t(at >= 0 ? 'plans_updated' : 'plans_saved', { name }) : t('plans_error'));
}

function openPlan(i) {
  const p = loadPlans()[i];
  if (!p) return;
  applySnapshot(p.data, true);
  syncToggleButtons();
  applyStaticTexts();
  syncPlanned();
  run();
  renderPlans(t('plans_opened', { name: p.name }));
}

function deletePlan(i, btn) {
  // Two clicks: the first arms the button, the second deletes
  if (!btn.classList.contains('armed')) {
    document.querySelectorAll('[data-plan-del].armed').forEach((b) => { b.classList.remove('armed'); b.lastElementChild.textContent = t('plans_delete'); });
    btn.classList.add('armed');
    btn.lastElementChild.textContent = t('plans_confirm');
    return;
  }
  const list = loadPlans();
  const [gone] = list.splice(i, 1);
  storePlans(list);
  renderPlans(gone ? t('plans_deleted', { name: gone.name }) : '');
}

function showMessage(text) {
  const box = $('message');
  box.textContent = text || '';
  box.hidden = !text;
}

function run() {
  const { errors, inp } = readInputs();
  if (errors.length) {
    // Triathlon: show the sport that has the problem
    if (inp.tri && inp.tri.errSeg && inp.tri.errSeg !== state.triTab) {
      state.triTab = inp.tri.errSeg;
      syncTri();
    }
    showMessage(errors[0]);
    $('results').hidden = true;
    $('welcome').hidden = state.calculated;
    save();
    return;
  }
  showMessage('');
  const r = calculate(inp);
  $('welcome').hidden = true;
  $('results').hidden = false;
  renderSummary(r, inp);
  renderPlan(r, inp);
  renderFuel(r, inp);
  renderTimeline(r, inp);
  renderReserves(r, inp);
  renderAlerts(r, inp);
  renderHyp(r);
  renderHow(r, inp);
  renderChart(r); // after the results are visible, so the chart knows its width
  lastResult = r;
  lastInputs = inp;
  state.calculated = true;
  save();
}

function refresh() {
  syncPlanned();
  if (state.calculated) run();
  else save();
}

/* ---------- F15 – Remember the last inputs (this browser only) ---------- */
// Everything the user entered: used for F15 (last inputs) and F22 (saved plans)
function snapshot() {
  const fields = {};
  SAVED_FIELDS.forEach((id) => { fields[id] = $(id).value; });
  const toggles = {};
  TOGGLES.forEach((k) => { toggles[k] = state[k]; });
  const products = {};
  PRODUCTS.forEach((k) => { products[k] = $('use-' + k).checked; });
  return {
    lang: state.lang, toggles, fields, products,
    plannedTouched: state.plannedTouched, calculated: state.calculated, hyp: { ...state.hyp },
    tri: JSON.parse(JSON.stringify(state.tri)),
    // In a triathlon the chrono fields hold the total: keep the single-sport chrono aside
    soloTime: state.sport === 'triathlon' ? soloTime : null,
  };
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot()));
  } catch (e) {
    // Storage blocked (private mode…): the app still works, it just won't remember.
  }
}

// keepLang: opening a saved plan does not switch the language
function applySnapshot(saved, keepLang) {
  if (!keepLang && saved.lang && TEXT[saved.lang]) state.lang = saved.lang;
  TOGGLES.forEach((k) => {
    const value = saved.toggles && saved.toggles[k];
    if (value && document.querySelector(`.pill-toggle[data-name="${k}"] button[data-value="${value}"]`)) state[k] = value;
  });
  SAVED_FIELDS.forEach((id) => {
    const value = saved.fields && saved.fields[id];
    if (typeof value === 'string') $(id).value = value;
    else if (keepLang && TRI_FIELDS[id]) $(id).value = TRI_FIELDS[id].def;   // older plan: defaults
    else if (keepLang && SWEAT_FIELDS[id]) $(id).value = '';
  });
  PRODUCTS.forEach((k) => {
    const value = saved.products && saved.products[k];
    $('use-' + k).checked = typeof value === 'boolean' ? value : true;
  });
  state.plannedTouched = Boolean(saved.plannedTouched);
  state.hyp = { ...HYP_DEFAULT };
  if (saved.hyp) {
    Object.keys(HYP_DEFAULT).forEach((k) => {
      const value = saved.hyp[k];
      state.hyp[k] = typeof value === 'number' && Number.isFinite(value) ? value : null;
    });
  }
  const st = saved.soloTime;
  if (st && typeof st.h === 'string' && typeof st.m === 'string') {
    // Not yet in triathlon on screen: syncMethod() takes it when it moves the chrono row
    if ($('time-row').parentElement === $('effort-box')) pendingSoloTime = st;
    else soloTime = st;
  }
  state.tri = triDefaults();
  if (saved.tri) {
    TRI_SEGMENTS.forEach((seg) => {
      const s = saved.tri[seg] || {};
      if (RULES.methods[RULES.triathlon.sport[seg]].includes(s.method)) state.tri[seg].method = s.method;
    });
  }
}

function restore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { return false; }
  if (!saved || typeof saved !== 'object') return false;
  applySnapshot(saved, false);
  return Boolean(saved.calculated);
}

function syncToggleButtons() {
  TOGGLES.forEach((k) => {
    document.querySelectorAll(`.pill-toggle[data-name="${k}"] button`).forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.value === state[k]));
    });
  });
  $('lang').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === state.lang)));
}

/* ---------- Events ---------- */
function setupToggles() {
  document.querySelectorAll('.pill-toggle[data-name]').forEach((group) => {
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      state[group.dataset.name] = btn.dataset.value;
      refresh();
    });
  });

  $('lang').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.dataset.value === state.lang) return;
    $('lang').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    state.lang = btn.dataset.value;
    applyStaticTexts();
    renderPlans('');
    refresh();
  });

  // F19 – triathlon: effort measure per segment
  $('tri-panel').addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tri-tab] button');
    if (tabBtn) {
      state.triTab = tabBtn.dataset.value;
      syncTri();
      save();
      return;
    }
    const btn = e.target.closest('button[data-value]');
    const group = btn && btn.closest('[data-tri]');
    if (!group) return;
    state.tri[group.dataset.tri].method = btn.dataset.value;
    refresh();
  });
}

function setupInputs() {
  [...FIELDS, ...Object.keys(TRI_FIELDS), ...Object.keys(SWEAT_FIELDS)].forEach((id) => {
    $(id).addEventListener('input', () => {
      if (id === 'planned') state.plannedTouched = true;
      refresh();
    });
  });

  // F21 – products: only the schedule changes
  PRODUCTS.forEach((k) => {
    ['use-' + k, 'p-' + k].forEach((id) => {
      $(id).addEventListener(id.startsWith('use') ? 'change' : 'input', () => {
        if (lastResult && !$('results').hidden) renderFuel(lastResult, lastInputs);
        save();
      });
    });
  });

  // F22 – sweat test
  $('sweat-clear').addEventListener('click', () => {
    Object.keys(SWEAT_FIELDS).forEach((id) => { $(id).value = ''; });
    refresh();
  });

  // F22 – saved plans
  $('plan-save').addEventListener('click', savePlan);
  $('plan-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      savePlan();
    }
  });
  $('plans-list').addEventListener('click', (e) => {
    const open = e.target.closest('[data-plan-open]');
    const del = e.target.closest('[data-plan-del]');
    if (open) openPlan(Number(open.dataset.planOpen));
    if (del) deletePlan(Number(del.dataset.planDel), del);
  });

  $('use-rec').addEventListener('click', () => {
    state.plannedTouched = false;
    refresh();
  });

  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    syncPlanned();
    run();
  });

  $('welcome-go').addEventListener('click', () => {
    syncPlanned();
    run();
  });

  $('reset-all').addEventListener('click', () => {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    window.location.reload();
  });

  // F13 – what-if slider: live update of the planned carbs
  $('whatif').addEventListener('input', () => {
    $('planned').value = $('whatif').value;
    state.plannedTouched = true;
    refresh();
  });

  // F16 – print
  $('plan').addEventListener('click', (e) => {
    if (e.target.closest('[data-action="print"]')) window.print();
  });

  // Redraw the chart at its new width
  let timer = null;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (lastResult && !$('results').hidden) renderChart(lastResult);
    }, 120);
  });
}

function setupHyp() {
  Object.keys(RULES.hypotheses).forEach((k) => {
    const [min, max, step] = RULES.hypotheses[k];
    const el = $('hyp-' + k);
    el.min = min;
    el.max = max;
    el.step = step;
    el.addEventListener('input', () => {
      state.hyp[k] = Number(el.value);
      refresh();
    });
  });
  $('hyp-reset').addEventListener('click', () => {
    state.hyp = { ...HYP_DEFAULT };
    refresh();
  });
}

/* ---------- F23 – Session received from Train2Run or Dress2Run ----------
   The link carries "#src=train&date=…&time=…&type=L&dur=105&km=18.2&temp=6&weight=70&age=42&vo2=55&hrMax=185&lang=fr".
   Each value is checked with the form limits; an invalid or missing one is skipped. */
let linkUndo = null; // the inputs before the link was applied

function readLink() {
  const hash = window.location.hash.slice(1);
  if (!hash) return null;
  const p = new URLSearchParams(hash);
  // Remove it from the address, so a reload applies nothing again
  history.replaceState(null, '', window.location.pathname + window.location.search);
  const src = p.get('src');
  return src === 'train' || src === 'dress' ? p : null;
}

// A number from the link, or null when absent or outside the form limits
function linkNumber(p, key, limit) {
  const raw = (p.get(key) || '').trim().replace(',', '.');
  if (raw === '') return null;
  const value = Number(raw);
  const [min, max] = RULES.limits[limit];
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

function linkSummary(p, dur) {
  const parts = [];
  const date = p.get('date');
  if (/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    const [y, m, d] = date.split('-').map(Number);
    const day = new Intl.DateTimeFormat(localeCode(), { weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d));
    const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(p.get('time') || '');
    parts.push(day.charAt(0).toUpperCase() + day.slice(1) +
      (time ? ` · ${t('link_at', { h: Number(time[1]), m: time[2] === '00' ? '' : time[2] })}` : ''));
  }
  const type = t('link_type')[p.get('type')];
  const what = [type, dur ? duration(dur / 60) : ''].filter(Boolean).join(' ');
  if (what) parts.push(what);
  const temp = linkNumber(p, 'temp', 'temp');
  if (temp !== null) parts.push(`${num(temp)} °C`);
  return parts.join(' · ');
}

function applyLink(p) {
  linkUndo = snapshot();
  if (p.get('lang') === 'fr' || p.get('lang') === 'en') state.lang = p.get('lang');
  // A run: Train2Run and Dress2Run only send running sessions
  state.sport = 'running';
  syncMethod(); // gives back the single-sport chrono if a triathlon was on screen
  const set = (id, value) => { if (value !== null) $(id).value = String(value); };

  const dur = linkNumber(p, 'dur', 'linkMinutes');
  if (dur !== null && dur >= RULES.minDurationMinutes) {
    $('hours').value = String(Math.floor(dur / 60));
    $('minutes').value = String(Math.round(dur % 60));
  }
  const km = linkNumber(p, 'km', 'distance');
  if (km !== null) {
    state.method = 'pace';
    $('distance').value = String(km);
    // A training session has no known D+: never keep an old one by mistake
    const dplus = linkNumber(p, 'dplus', 'dplus');
    $('dplus').value = dplus === null ? '' : String(dplus);
  }
  set('temp', linkNumber(p, 'temp', 'temp'));
  set('weight', linkNumber(p, 'weight', 'weight'));
  set('age', linkNumber(p, 'age', 'age'));
  set('vo2max', linkNumber(p, 'vo2', 'vo2max'));
  set('hrMax', linkNumber(p, 'hrMax', 'hrMax'));

  syncToggleButtons();
  applyStaticTexts();
  syncPlanned();
  run();
  renderPlans('');
  const summary = linkSummary(p, dur !== null && dur >= RULES.minDurationMinutes ? dur : null);
  showLinkBanner(t('link_from_' + p.get('src')) + (summary ? (state.lang === 'fr' ? ' : ' : ': ') + summary : ''));
}

function showLinkBanner(text) {
  const box = $('link-banner');
  box.replaceChildren();
  document.querySelector('.page').classList.toggle('has-link', Boolean(text));
  if (!text) { box.hidden = true; return; }
  const label = document.createElement('span');
  label.textContent = text;
  const undo = document.createElement('button');
  undo.type = 'button';
  undo.className = 'link-undo';
  undo.textContent = t('link_undo');
  undo.addEventListener('click', undoLink);
  box.append(label, undo);
  box.hidden = false;
}

function undoLink() {
  if (!linkUndo) return;
  const before = linkUndo;
  linkUndo = null;
  applySnapshot(before, false);
  syncToggleButtons();
  applyStaticTexts();
  syncPlanned();
  if (before.calculated) {
    run();
  } else {
    state.calculated = false;
    showMessage('');
    $('results').hidden = true;
    $('welcome').hidden = false;
    save();
  }
  renderPlans(t('link_undone'));
  showLinkBanner('');
}

function init() {
  fillStaticIcons();
  buildTriPanel();
  const wasCalculated = restore();
  const link = readLink();
  syncToggleButtons();
  applyStaticTexts();
  setupToggles();
  setupInputs();
  setupHyp();
  setupShop();
  syncPlanned();
  renderPlans('');
  if (link) applyLink(link);
  else if (wasCalculated) run();
}

init();
