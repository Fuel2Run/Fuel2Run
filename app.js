'use strict';

/* =====================================================================
   FUEL2RUN — Version 2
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
    sportFactor: { running: 1.00, trail: 1.00, cycling: 0.93, swimming: 0.85, triathlon: 0.95 },
  },

  // R2 – Share of VO2max held. Best information first:
  //  (a) running distance given → pace → O2 cost (ACSM) → % of VO2max
  //  (b) otherwise level → endurance index E (Péronnet):
  //      racing = 1 − E × ln(minutes ÷ 7) ÷ 100, then × intensity factor
  //  Coherence check: a pace above what E = ceilingIndex allows triggers an alert.
  pace: {
    levels: { beginner: 10, intermediate: 8, experienced: 6, elite: 5 },
    ceilingIndex: 4,
    refMinutes: 7, min: 0.30, max: 0.95,
    intensity: { easy: 0.70, intense: 0.88, racing: 1.00 },
    landmarksHours: [1, 3, 6, 12],
  },

  // R2a – O2 cost of running on flat ground (ACSM): ml/kg/min = cost × speed (m/min) + rest
  runningCost: { runMlPerKgPerMetre: 0.2, walkMlPerKgPerMetre: 0.1, restMl: 3.5, runFromMetresPerMin: 134, maxKmh: 25 },

  // R2c – O2 cost of cycling (ACSM leg ergometry): ml/kg/min = cost × watts ÷ kg + base
  cyclingCost: { mlPerWatt: 10.8, baseMl: 7 },

  // F14 – Sex (optional): VO2max estimate factor, carb-share offset (women burn more fat)
  sex: {
    vo2Factor: { none: 1.00, male: 1.05, female: 0.88 },
    carbShareOffset: { none: 0, male: 0, female: -0.05 },
  },

  // F17 / R12 – Uncertainty range around the central estimate
  range: { carbSharePts: 0.10, fractionPtsLevel: 0.06, fractionPtsMeasured: 0.03 },

  // F18 – Adjustable hypotheses: [min, max, step]
  hypotheses: {
    E: [3, 12, 0.5],
    runCost: [0.16, 0.24, 0.005],
    bikeCost: [9.5, 12, 0.1],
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

  // R10 – Hydration
  hydration: {
    base: { easy: 400, intense: 550, racing: 700 },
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
    weight: [30, 200], age: [10, 100], planned: [0, 150], vo2max: [25, 90], distance: [1, 300], power: [30, 600],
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
    intensity: 'Intensité',
    int_easy: 'Facile', int_intense: 'Intense', int_racing: 'Compétition',
    duration: 'Durée', minutes_label: 'Minutes',
    temp: 'Temp. (°C)', weight: 'Poids (kg)', age: 'Âge (ans)',
    loading: 'Recharge avant', no: 'Non', yes: 'Oui',
    level: 'Niveau',
    lvl_beginner: 'Débutant', lvl_intermediate: 'Intermédiaire', lvl_experienced: 'Confirmé', lvl_elite: 'Élite',
    distance: 'Distance (km)',
    distance_hint: 'Optionnel. Avec ta distance, l’app calcule ton allure réelle : elle remplace l’intensité et le niveau.',
    err_speed: (v) => `Allure impossible : ${v.kmh} km/h (max ${v.max} km/h). Vérifie la distance ou la durée.`,
    sum_pace: (v) => `${v.km} km (${v.pace}/km)`,
    adv_too_fast: (v) => `Allure très ambitieuse : elle demande ${v.pct} de ta VO2max pendant ${v.dur}, au-delà du niveau élite (${v.ceiling} au maximum). Vérifie ta distance, ou ta VO2max est peut-être sous-estimée.`,
    adv_pace: (v) => `Ton allure de ${v.pace}/km représente ${v.pct} de ta VO2max, soit un indice d’endurance E ≈ ${v.E} (Débutant 10 · Intermédiaire 8 · Confirmé 6 · Élite 5).`,
    vo2max: 'VO2max (option)',
    vo2_hint: (v) => `VO2max de course de ta montre, en ml/kg/min. Vide = estimée selon ${v.basis} : ${v.est}.`,
    basis_age: 'ton âge', basis_age_sex: 'ton âge et ton sexe',
    planned: 'Glucides prévus pendant l’effort (g/h)',
    rec_hint: (v) => `Recommandé : ${v.rec} g/h`,
    use_rec: 'Utiliser',
    calculate: 'Calculer',
    welcome_title: 'Prêt à faire le plein ?',
    welcome_text: 'Quelle stratégie d’alimentation et d’hydratation pour ta course ou ta séance ? Choisis ton sport, ta durée et ton intensité : Fuel2Run estime ta dépense, tes réserves de glucides et ton plan de ravitaillement.',
    welcome_button: 'Calculer ma stratégie',
    footer: 'Estimations, pas un avis médical.',

    err_range: (v) => `Vérifie « ${v.field} » : entre ${v.min} et ${v.max}.`,
    err_duration: (v) => `La durée doit être d’au moins ${v.min} minutes.`,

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
    r1: 'VO2max', r2: 'Allure tenable (% de VO2max)', r3: 'Facteur météo',
    r4: 'Dépense d’énergie', r5: 'Part des glucides', r6: 'Réserves au départ',
    r7: 'Apport recommandé', r8: 'Évolution', r9: 'Alertes', r10: 'Hydratation',
    r1_est: (v) => `${v.ref} − ${v.per} × (${v.age} − ${v.refAge}) = ${v.base} ml/kg/min (estimée selon l’âge)`,
    r1_user: (v) => `${v.base} ml/kg/min (ta valeur)`,
    r1_sport: (v) => ` → × ${v.f} (${v.sport}) = <b>${v.value} ml/kg/min</b>`,
    r1_ref: (v) => `Facteur sport : ${v.list}.`,
    r2_formula: (v) => `Compétition sur ${v.dur} : 100 − ${v.E} × ln(${v.min} min ÷ ${v.ref}) = ${v.race} → × ${v.k} (${v.int}) = <b>${v.frac} de VO2max</b>`,
    r2_ref: (v) => `${v.ints} de l’allure compétition. Niveau ${v.level} : indice d’endurance E = ${v.E} (${v.levels}). Repères en compétition à ce niveau : ${v.marks}.`,
    r2_pace_formula: (v) => `Allure réelle : ${v.km} km en ${v.dur} = ${v.speed} m/min (${v.pace}/km) → O₂ = ${v.cost} × ${v.speed} + ${v.rest} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} de VO2max</b>`,
    r2_pace_ref: (v) => `Coût de la course à plat (ACSM) : ${v.run} ml/kg par mètre (marche sous ${v.kmh} km/h : ${v.walk}) + ${v.rest} de repos. Ton indice d’endurance équivalent : E ≈ ${v.E}. Contrôle : au-delà de E = ${v.ceilingE} (${v.ceiling} sur cette durée), l’allure est jugée trop ambitieuse. Repères : ${v.levels}.`,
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
    r10_ref: (v) => `Base : Facile ${v.easy} · Intense ${v.intense} · Compétition ${v.racing} ml/h pour ${v.ref} kg, +${v.deg} ml/h par °C au-dessus de ${v.above} °C, entre ${v.min} et ${v.max} ml/h.`,
    min15: '15 min', hour1: '1 h',

    // ---- V2 ----
    sex: 'Sexe (option)', sex_none: 'Non précisé', sex_male: 'Homme', sex_female: 'Femme',
    power: 'Puissance (W)',
    power_hint: 'Optionnel. Ta puissance moyenne prévue (capteur) : elle remplace l’intensité et le niveau.',
    reset_all: 'Effacer mes valeurs',
    sum_power: (v) => `${v.w} W (${v.wkg} W/kg)`,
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
    adv_power: (v) => `Ta puissance de ${v.w} W (${v.wkg} W/kg) représente ${v.pct} de ta VO2max, soit un indice d’endurance E ≈ ${v.E} (Débutant 10 · Intermédiaire 8 · Confirmé 6 · Élite 5).`,
    adv_too_strong: (v) => `Puissance très ambitieuse : elle demande ${v.pct} de ta VO2max pendant ${v.dur}, au-delà du niveau élite (${v.ceiling} au maximum). Vérifie ta puissance, ou ta VO2max est peut-être sous-estimée.`,
    hyp_title: 'Hypothèses du modèle',
    hyp_intro: 'Tu connais mieux ton profil ? Ajuste les hypothèses : tout se recalcule en direct.',
    hyp_reset: 'Réinitialiser les hypothèses',
    hyp_E: 'Indice d’endurance E',
    hyp_E_hint: 'Fixe le % de VO2max tenu. Plus petit = plus endurant. Débutant 10 · Intermédiaire 8 · Confirmé 6 · Élite 5.',
    hyp_E_out: (v) => `E = ${v.E} → ${v.pct} de VO2max`,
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
    r2_power_formula: (v) => `Puissance : ${v.w} W ÷ ${v.kg} kg = ${v.wkg} W/kg → O₂ = ${v.cost} × ${v.wkg} + ${v.base} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} de VO2max</b>`,
    r2_power_ref: (v) => `Coût du pédalage (ACSM) : ${v.cost} ml/kg/min par W/kg + ${v.base}. Ton indice d’endurance équivalent : E ≈ ${v.E}. Contrôle : au-delà de E = ${v.ceilingE} (${v.ceiling} sur cette durée), la puissance est jugée trop ambitieuse. Repères : ${v.levels}.`,
    r2_adjusted: (v) => ` Hypothèse ajustée : E = ${v.E} (au lieu de ${v.def}).`,
    r5_offset: (v) => ` ${v.pts} points (${v.why})`,
    why_sex: 'femme', why_hyp: 'hypothèse',
    r5_sex_ref: (v) => ` Femmes : ${v.pts} points (plus de graisses brûlées à même intensité).`,
    r11: 'Sodium', r12: 'Fourchette',
    r11_formula: (v) => `${v.litres} L/h × ${v.mgl} mg/L = ${v.raw} → <b>${v.mg} mg/h</b>${v.note}`,
    r11_not: ' (pas nécessaire ici)',
    r11_ref: (v) => `Conseillé dès ${v.hours} h d’effort ou au-dessus de ${v.hot} °C : ${v.mgl} mg par litre bu en moyenne, à augmenter si ta sueur est très salée.`,
    r12_formula: (v) => `Bas : ${v.fLo} de VO2max, part des glucides − ${v.c} points → <b>${v.lo} g/h</b> · Central : ${v.fMid} → <b>${v.mid} g/h</b> · Haut : ${v.fHi}, + ${v.c} points → <b>${v.hi} g/h</b>`,
    r12_ref: (v) => `± ${v.uLevel} points de VO2max quand l’effort vient du niveau, ± ${v.uMeasured} quand il vient de ta distance ou de ta puissance ; ± ${v.c} points de part des glucides (variabilité individuelle : entraînement, alimentation, sexe).`,
    sources: 'Sources : indice d’endurance de Péronnet & Thibault (1989) ; concept du « crossover » (Brooks & Mercier, 1994 ; van Loon, 2001) ; équivalents énergétiques de l’oxygène (Weir, 1949) ; équations ACSM de coût de la course et du pédalage ; différences hommes-femmes (Tarnopolsky, 2008) ; recommandations glucides en endurance (Burke 2011, Jeukendrup 2014) ; hydratation ACSM (Sawka, 2007) ; sodium (McCubbin, 2020). Valeurs arrondies et simplifiées.',
  },

  en: {
    page_title: 'Fuel2Run – carb and hydration strategy',
    lang_group: 'Language',
    sport: 'Sport',
    sport_running: 'Running', sport_trail: 'Trail', sport_cycling: 'Cycling',
    sport_swimming: 'Swimming', sport_triathlon: 'Triathlon',
    intensity: 'Intensity',
    int_easy: 'Easy', int_intense: 'Intense', int_racing: 'Racing',
    duration: 'Duration', minutes_label: 'Minutes',
    temp: 'Temp. (°C)', weight: 'Weight (kg)', age: 'Age (years)',
    loading: 'Carb loading', no: 'No', yes: 'Yes',
    level: 'Level',
    lvl_beginner: 'Beginner', lvl_intermediate: 'Intermediate', lvl_experienced: 'Experienced', lvl_elite: 'Elite',
    distance: 'Distance (km)',
    distance_hint: 'Optional. With your distance, the app works out your real pace: it replaces intensity and level.',
    err_speed: (v) => `Impossible pace: ${v.kmh} km/h (max ${v.max} km/h). Check the distance or the duration.`,
    sum_pace: (v) => `${v.km} km (${v.pace}/km)`,
    adv_too_fast: (v) => `Very ambitious pace: it needs ${v.pct} of your VO2max for ${v.dur}, beyond elite level (${v.ceiling} at most). Check your distance, or your VO2max may be underestimated.`,
    adv_pace: (v) => `Your pace of ${v.pace}/km means ${v.pct} of your VO2max, an endurance index E ≈ ${v.E} (Beginner 10 · Intermediate 8 · Experienced 6 · Elite 5).`,
    vo2max: 'VO2max (optional)',
    vo2_hint: (v) => `Your running VO2max from your watch, in ml/kg/min. Empty = estimated from ${v.basis}: ${v.est}.`,
    basis_age: 'your age', basis_age_sex: 'your age and sex',
    planned: 'Planned carbs during the effort (g/h)',
    rec_hint: (v) => `Recommended: ${v.rec} g/h`,
    use_rec: 'Use',
    calculate: 'Calculate',
    welcome_title: 'Ready to fuel up?',
    welcome_text: 'What fueling and hydration strategy for your race or session? Pick your sport, duration and intensity: Fuel2Run estimates your energy spending, your carb reserves and your fueling plan.',
    welcome_button: 'Calculate my strategy',
    footer: 'Estimates, not medical advice.',

    err_range: (v) => `Check “${v.field}”: between ${v.min} and ${v.max}.`,
    err_duration: (v) => `Duration must be at least ${v.min} minutes.`,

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
    r1: 'VO2max', r2: 'Sustainable pace (% of VO2max)', r3: 'Weather factor',
    r4: 'Energy spending', r5: 'Carb share', r6: 'Starting reserves',
    r7: 'Recommended intake', r8: 'Timeline', r9: 'Alerts', r10: 'Hydration',
    r1_est: (v) => `${v.ref} − ${v.per} × (${v.age} − ${v.refAge}) = ${v.base} ml/kg/min (estimated from age)`,
    r1_user: (v) => `${v.base} ml/kg/min (your value)`,
    r1_sport: (v) => ` → × ${v.f} (${v.sport}) = <b>${v.value} ml/kg/min</b>`,
    r1_ref: (v) => `Sport factor: ${v.list}.`,
    r2_formula: (v) => `Race over ${v.dur}: 100 − ${v.E} × ln(${v.min} min ÷ ${v.ref}) = ${v.race} → × ${v.k} (${v.int}) = <b>${v.frac} of VO2max</b>`,
    r2_ref: (v) => `${v.ints} of race pace. Level ${v.level}: endurance index E = ${v.E} (${v.levels}). Race landmarks at this level: ${v.marks}.`,
    r2_pace_formula: (v) => `Real pace: ${v.km} km in ${v.dur} = ${v.speed} m/min (${v.pace}/km) → O₂ = ${v.cost} × ${v.speed} + ${v.rest} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} of VO2max</b>`,
    r2_pace_ref: (v) => `Flat running cost (ACSM): ${v.run} ml/kg per metre (walking under ${v.kmh} km/h: ${v.walk}) + ${v.rest} at rest. Your equivalent endurance index: E ≈ ${v.E}. Check: beyond E = ${v.ceilingE} (${v.ceiling} over this duration), the pace is flagged as too ambitious. Landmarks: ${v.levels}.`,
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
    r10_ref: (v) => `Base: Easy ${v.easy} · Intense ${v.intense} · Racing ${v.racing} ml/h for ${v.ref} kg, +${v.deg} ml/h per °C above ${v.above} °C, between ${v.min} and ${v.max} ml/h.`,
    min15: '15 min', hour1: '1 h',

    // ---- V2 ----
    sex: 'Sex (optional)', sex_none: 'Not set', sex_male: 'Male', sex_female: 'Female',
    power: 'Power (W)',
    power_hint: 'Optional. Your planned average power (power meter): it replaces intensity and level.',
    reset_all: 'Clear my values',
    sum_power: (v) => `${v.w} W (${v.wkg} W/kg)`,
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
    adv_power: (v) => `Your power of ${v.w} W (${v.wkg} W/kg) means ${v.pct} of your VO2max, an endurance index E ≈ ${v.E} (Beginner 10 · Intermediate 8 · Experienced 6 · Elite 5).`,
    adv_too_strong: (v) => `Very ambitious power: it needs ${v.pct} of your VO2max for ${v.dur}, beyond elite level (${v.ceiling} at most). Check your power, or your VO2max may be underestimated.`,
    hyp_title: 'Model hypotheses',
    hyp_intro: 'Know your profile better? Adjust the hypotheses: everything updates live.',
    hyp_reset: 'Reset hypotheses',
    hyp_E: 'Endurance index E',
    hyp_E_hint: 'Sets the % of VO2max you hold. Lower = more enduring. Beginner 10 · Intermediate 8 · Experienced 6 · Elite 5.',
    hyp_E_out: (v) => `E = ${v.E} → ${v.pct} of VO2max`,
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
    r2_power_formula: (v) => `Power: ${v.w} W ÷ ${v.kg} kg = ${v.wkg} W/kg → O₂ = ${v.cost} × ${v.wkg} + ${v.base} = ${v.vo2} ml/kg/min → ÷ ${v.vo2max} = <b>${v.frac} of VO2max</b>`,
    r2_power_ref: (v) => `Cycling cost (ACSM): ${v.cost} ml/kg/min per W/kg + ${v.base}. Your equivalent endurance index: E ≈ ${v.E}. Check: beyond E = ${v.ceilingE} (${v.ceiling} over this duration), the power is flagged as too ambitious. Landmarks: ${v.levels}.`,
    r2_adjusted: (v) => ` Adjusted hypothesis: E = ${v.E} (instead of ${v.def}).`,
    r5_offset: (v) => ` ${v.pts} points (${v.why})`,
    why_sex: 'female', why_hyp: 'hypothesis',
    r5_sex_ref: (v) => ` Women: ${v.pts} points (more fat burned at the same intensity).`,
    r11: 'Sodium', r12: 'Range',
    r11_formula: (v) => `${v.litres} L/h × ${v.mgl} mg/L = ${v.raw} → <b>${v.mg} mg/h</b>${v.note}`,
    r11_not: ' (not needed here)',
    r11_ref: (v) => `Advised from ${v.hours} h of effort or above ${v.hot} °C: ${v.mgl} mg per litre drunk on average, more if your sweat is very salty.`,
    r12_formula: (v) => `Low: ${v.fLo} of VO2max, carb share − ${v.c} points → <b>${v.lo} g/h</b> · Central: ${v.fMid} → <b>${v.mid} g/h</b> · High: ${v.fHi}, + ${v.c} points → <b>${v.hi} g/h</b>`,
    r12_ref: (v) => `± ${v.uLevel} points of VO2max when the effort comes from the level, ± ${v.uMeasured} when it comes from your distance or power; ± ${v.c} points of carb share (individual variation: training, diet, sex).`,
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
  sliders:   '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  printer:   '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  salt:      '<path d="M8 9h8l1.4 11a1 1 0 0 1-1 1.1H7.6a1 1 0 0 1-1-1.1z"/><path d="M8.5 9c0-3.5 1.5-6 3.5-6s3.5 2.5 3.5 6"/><path d="M11 6h.01M13 6h.01"/>',
  reset:     '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  bolt:      '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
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

// R4 + R5 + R8 – energy and carbs burned, step by step (share drifts over time)
function buildSteps(hours, fraction, litresPerHour, temp, weatherFactor, carbOffset) {
  const t = RULES.timeline;
  const step = hours < t.shortUnderHours ? t.shortStep : t.longStep;
  const steps = [];
  let time = 0;
  while (hours - time > 1e-9) {
    const len = Math.min(step, hours - time);
    const share = carbShareAt(fraction, temp, time + len / 2, carbOffset);
    const kcalPerHour = litresPerHour * kcalPerLitre(share) * weatherFactor;
    const carbPerHour = (kcalPerHour * share) / RULES.kcalPerGram;
    steps.push({ from: time, to: time + len, len, share, kcalPerHour, carbPerHour, kcal: kcalPerHour * len, burned: carbPerHour * len });
    time += len;
  }
  return { step, litresPerHour, steps };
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
    const eaten = eatPerHour * s.len;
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
function sodiumFor(hours, temp, mlPerHour) {
  const s = RULES.sodium;
  const needed = hours >= s.fromHours || temp > s.hotAbove;
  const raw = (mlPerHour / 1000) * s.mgPerLitre;
  const mgPerHour = Math.round(raw / s.roundTo) * s.roundTo;
  return { needed, raw, mgPerHour, total: mgPerHour * hours };
}

// F12 – Carb-loading plan in grams for this weight
function loadingPlanFor(weight) {
  return RULES.loadingPlan.map((d) => ({ ...d, gMin: d.min * weight, gMax: d.max * weight }));
}

// R2 – Share of VO2max held. Best information first: power (cycling) > pace (running) > level.
// hyp = adjustable hypotheses (F18); null values mean "use the default".
function effortFor(inp, hours, vo2, hyp) {
  const p = RULES.pace;
  const levelE = p.levels[inp.level];
  const E = hyp.E === null ? levelE : hyp.E;
  const runCost = hyp.runCost === null ? RULES.runningCost.runMlPerKgPerMetre : hyp.runCost;
  const bikeCost = hyp.bikeCost === null ? RULES.cyclingCost.mlPerWatt : hyp.bikeCost;
  const raceF = raceFraction(hours, E);
  const ceilingF = raceFraction(hours, p.ceilingIndex);
  const intensityFactor = p.intensity[inp.intensity];

  let fraction;
  let measured = null;
  if (inp.power !== null) {
    // (c) from the cycling power
    const o2 = cyclingVo2(inp.power, inp.weight, bikeCost);
    fraction = o2 / vo2.value;
    measured = { mode: 'power', watts: inp.power, wPerKg: inp.power / inp.weight, cost: bikeCost, vo2: o2 };
  } else if (inp.distance !== null) {
    // (a) from the running pace
    const metresPerMin = (inp.distance * 1000) / (hours * 60);
    const run = runningVo2(metresPerMin, runCost);
    fraction = run.vo2 / vo2.value;
    measured = { mode: 'pace', metresPerMin, ...run, secPerKm: (hours * 3600) / inp.distance };
  } else {
    // (b) from level + intensity
    fraction = raceF * intensityFactor;
  }

  let effortIntensity = inp.intensity;
  if (measured) {
    measured.impliedE = impliedIndex(fraction, hours);
    measured.tooFast = fraction > ceilingF;
    // Intensity used for hydration, deduced from the effort vs this level's race pace
    const k = fraction / raceF;
    effortIntensity = k >= 0.94 ? 'racing' : k >= 0.79 ? 'intense' : 'easy';
  }

  return {
    mode: measured ? measured.mode : 'level',
    levelE, E, eAdjusted: hyp.E !== null, runCost, bikeCost, raceF, ceilingF, intensityFactor,
    fraction, measured, effortIntensity,
  };
}

// R4 → R9 for one scenario (central, low or high)
function scenario(inp, hours, fraction, vo2Value, weatherFactor, carbOffset, startTotal) {
  const litresPerHour = (fraction * vo2Value * inp.weight * 60) / 1000;
  const burn = buildSteps(hours, fraction, litresPerHour, inp.temp, weatherFactor, carbOffset);
  const kcalTotal = burn.steps.reduce((sum, s) => sum + s.kcal, 0);
  const carbTotal = burn.steps.reduce((sum, s) => sum + s.burned, 0);
  const sim = simulate(startTotal, burn.steps, inp.planned);
  sim.step = burn.step;
  const ratio = sim.final / startTotal;
  return {
    fraction, carbOffset, burn, kcalTotal, carbTotal,
    kcalPerHour: kcalTotal / hours, carbPerHour: carbTotal / hours,
    sim, ratio, status: statusFor(ratio),
  };
}

function calculate(inp) {
  const hours = inp.hours + inp.minutes / 60;
  const hyp = inp.hyp;

  const vo2 = vo2maxFor(inp.sport, inp.age, inp.vo2max, inp.sex);        // R1
  const effort = effortFor(inp, hours, vo2, hyp);                        // R2
  const fraction = effort.fraction;

  const weather = weatherBand(inp.temp);                                 // R3
  const usual = reservesFor(inp.weight, false);                          // R6
  const loaded = reservesFor(inp.weight, true);
  const start = inp.loading ? loaded : usual;

  // R4 + R5 + R8 – central estimate. Carb-share offset = sex + hypothesis.
  const sexOffset = RULES.sex.carbShareOffset[inp.sex];
  const hypOffset = hyp.carbOffset === null ? 0 : hyp.carbOffset;
  const carbOffset = sexOffset + hypOffset;
  const central = scenario(inp, hours, fraction, vo2.value, weather.factor, carbOffset, start.total);

  // F17 / R12 – range: low and high scenarios
  const g = RULES.range;
  const u = effort.mode === 'level' ? g.fractionPtsLevel : g.fractionPtsMeasured;
  const low = scenario(inp, hours, Math.max(RULES.pace.min, fraction - u), vo2.value, weather.factor, carbOffset - g.carbSharePts, start.total);
  const high = scenario(inp, hours, fraction + u, vo2.value, weather.factor, carbOffset + g.carbSharePts, start.total);

  const burn = central.burn;
  const firstStep = burn.steps[0];
  const lastStep = burn.steps[burn.steps.length - 1];
  const hot = inp.temp > RULES.carbShare.heatAbove;

  const recommended = recommendedIntake(hours);                          // R7

  const keepShare = 1 - RULES.alerts.okFrom;                             // R9
  const neededRaw = (central.carbTotal - keepShare * start.total) / hours;
  const needed = Math.min(RULES.intakeMax, Math.max(0, neededRaw));
  const best = simulate(loaded.total, burn.steps, RULES.intakeMax);
  const bestStatus = statusFor(best.final / loaded.total);

  const hydration = hydrationFor(effort.effortIntensity, inp.weight, inp.temp); // R10
  const sodium = sodiumFor(hours, inp.temp, hydration.mlPerHour);              // R11
  const loadingPlan = loadingPlanFor(inp.weight);                              // F12

  return {
    hours, vo2, effort, E: effort.E, raceF: effort.raceF, ceilingF: effort.ceilingF,
    intensityFactor: effort.intensityFactor, fraction, measured: effort.measured,
    effortIntensity: effort.effortIntensity,
    weather, burn, firstStep, lastStep, hot, sexOffset, hypOffset, carbOffset, rangeU: u,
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
const HYP_DEFAULT = { E: null, runCost: null, bikeCost: null, carbOffset: null };

const state = {
  lang: 'fr',
  sport: 'running',
  intensity: 'easy',
  level: 'intermediate',
  loading: 'no',
  sex: 'none',
  calculated: false,
  plannedTouched: false,
  hyp: { ...HYP_DEFAULT },   // F18 – null = default value
};
let lastResult = null;       // kept to redraw the chart when the window is resized

const $ = (id) => document.getElementById(id);
const FIELDS = ['hours', 'minutes', 'temp', 'distance', 'power', 'weight', 'age', 'vo2max', 'planned'];
const OPTIONAL = ['vo2max', 'distance', 'power'];
const TOGGLES = ['sport', 'intensity', 'level', 'loading', 'sex'];
const DISTANCE_SPORTS = ['running']; // a distance gives the pace (flat running)
const POWER_SPORTS = ['cycling'];    // a power gives the effort
const STORAGE_KEY = 'fuel2run.v2';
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
}

function fillStaticIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.outerHTML = icon(el.dataset.icon);
  });
}

/* ---------- Reading inputs ---------- */
function fieldUnused(id) {
  return (id === 'distance' && !DISTANCE_SPORTS.includes(state.sport))
    || (id === 'power' && !POWER_SPORTS.includes(state.sport));
}

function readInputs() {
  const values = {};
  const errors = [];
  const labels = { hours: 'duration', minutes: 'duration', temp: 'temp', distance: 'distance', power: 'power', weight: 'weight', age: 'age', vo2max: 'vo2max', planned: 'planned' };

  FIELDS.forEach((id) => {
    const el = $(id);
    const raw = el.value.trim().replace(',', '.');
    if ((raw === '' && OPTIONAL.includes(id)) || fieldUnused(id)) {
      el.setAttribute('aria-invalid', 'false');
      values[id] = null;
      return;
    }
    const value = raw === '' && (id === 'hours' || id === 'minutes') ? 0 : Number(raw);
    const [min, max] = RULES.limits[id];
    const bad = (raw === '' && id !== 'hours' && id !== 'minutes') || !Number.isFinite(value) || value < min || value > max;
    el.setAttribute('aria-invalid', bad ? 'true' : 'false');
    if (bad) errors.push(t('err_range', { field: t(labels[id]), min: num(min), max: num(max) }));
    values[id] = value;
  });

  if (!errors.length && values.hours * 60 + values.minutes < RULES.minDurationMinutes) {
    errors.push(t('err_duration', { min: RULES.minDurationMinutes }));
    $('hours').setAttribute('aria-invalid', 'true');
    $('minutes').setAttribute('aria-invalid', 'true');
  }

  if (!errors.length && values.distance !== null) {
    const kmh = values.distance / (values.hours + values.minutes / 60);
    if (kmh > RULES.runningCost.maxKmh) {
      errors.push(t('err_speed', { kmh: num(kmh, 1), max: RULES.runningCost.maxKmh }));
      $('distance').setAttribute('aria-invalid', 'true');
    }
  }

  return {
    errors,
    inp: {
      sport: state.sport,
      intensity: state.intensity,
      level: state.level,
      sex: state.sex,
      distance: values.distance,
      power: values.power,
      loading: state.loading === 'yes',
      hours: values.hours,
      minutes: values.minutes,
      temp: values.temp,
      weight: values.weight,
      age: values.age,
      vo2max: values.vo2max,
      planned: values.planned,
      hyp: { ...state.hyp },
    },
  };
}

/* ---------- Form helpers: planned carbs (R7), VO2max hint, optional rows ---------- */
function currentHours() {
  const h = Number($('hours').value.replace(',', '.')) || 0;
  const m = Number($('minutes').value.replace(',', '.')) || 0;
  return h + m / 60;
}

function syncPlanned() {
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
    est: num(estimate, 0), basis: t(state.sex === 'none' ? 'basis_age' : 'basis_age_sex'),
  });

  // Distance (running) or power (cycling): when filled, replaces intensity and level (R2)
  const distanceOn = DISTANCE_SPORTS.includes(state.sport);
  const powerOn = POWER_SPORTS.includes(state.sport);
  $('distance-row').hidden = !distanceOn;
  $('power-row').hidden = !powerOn;
  const measured = (distanceOn && $('distance').value.trim() !== '') || (powerOn && $('power').value.trim() !== '');
  $('intensity-field').classList.toggle('is-ignored', measured);
  $('level-field').classList.toggle('is-ignored', measured);
}

/* ---------- Rendering ---------- */
function badge(status) {
  return `<span class="badge ${status}">${icon(status)}${t('status_' + status)}</span>`;
}

function paceText(secPerKm) {
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function summaryLine(r, inp) {
  const parts = [t('sport_' + inp.sport)];
  const m = r.measured;
  if (m && m.mode === 'pace') {
    parts.push(duration(r.hours), t('sum_pace', { km: numUpTo(inp.distance, 3), pace: paceText(m.secPerKm) }));
  } else if (m && m.mode === 'power') {
    parts.push(duration(r.hours), t('sum_power', { w: num(m.watts), wkg: num(m.wPerKg, 1) }));
  } else {
    parts.push(t('int_' + inp.intensity), t('lvl_' + inp.level), duration(r.hours));
  }
  if (inp.sex !== 'none') parts.push(t('sex_' + inp.sex));
  parts.push(`${numUpTo(inp.temp, 1)} °C`, t('sum_fraction', { pct: pct(r.fraction) }));
  return parts.join(' · ');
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
  const eat = inp.planned > 0
    ? t('plan_eat', { gph: num(inp.planned), total: num(inp.planned * r.hours) })
    : t('plan_eat_none');
  const ml = num(Math.round(r.hydration.mlPerHour / 10) * 10);
  const drink = r.hours < RULES.hydration.thirstUnderHours
    ? t('plan_drink_thirst', { ml })
    : t('plan_drink', { ml, total: num((r.hydration.mlPerHour * r.hours) / 1000, 1) });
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
    return `<tr class="${i === last ? 'final ' + st : ''}">
      <td>${clock(row.from)}–${clock(row.to)}</td>
      <td>${num(row.start)}</td>
      <td class="minus">−${num(row.burned, dec)}</td>
      <td class="plus">+${num(row.eaten, dec)}</td>
      <td class="end-cell"><span class="c-${st}">${num(row.end)} g</span><div class="bar"><div class="bar-fill ${st}" style="width:${width.toFixed(1)}%"></div></div></td>
    </tr>`;
  }).join('');

  const sub = r.sim.step < 1 ? t('tl_sub_short') : t('tl_sub_long');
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
  const m = { l: 50, r: narrow ? 46 : 60, t: 16, b: 26 };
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
    tip.innerHTML = `
      <b>${clock(p.t)}</b>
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
  const m = r.measured;
  if (m && m.tooFast) {
    items.push({ kind: 'tight', icon: 'tight', text: t(m.mode === 'power' ? 'adv_too_strong' : 'adv_too_fast', {
      pct: pct(r.fraction), dur: duration(r.hours), ceiling: pct(r.ceilingF),
    }) });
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

  if (m && !m.tooFast && m.mode === 'pace') {
    items.push({ kind: 'info', icon: 'running', text: t('adv_pace', {
      pace: paceText(m.secPerKm), pct: pct(r.fraction), E: num(m.impliedE, 1),
    }) });
  }
  if (m && !m.tooFast && m.mode === 'power') {
    items.push({ kind: 'info', icon: 'bolt', text: t('adv_power', {
      w: num(m.watts), wkg: num(m.wPerKg, 1), pct: pct(r.fraction), E: num(m.impliedE, 1),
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
  const e = r.effort;
  const adj = (k) => (state.hyp[k] !== null ? ` · ${t('hyp_adjusted')}` : '');
  $('hyp-E-box').hidden = e.mode !== 'level';
  $('hyp-runCost-box').hidden = e.mode !== 'pace';
  $('hyp-bikeCost-box').hidden = e.mode !== 'power';

  setSlider('hyp-E', e.E);
  $('hyp-E-out').textContent = t('hyp_E_out', { E: numUpTo(e.E, 1), pct: pct(r.fraction) }) + adj('E');
  setSlider('hyp-runCost', e.runCost);
  $('hyp-runCost-out').textContent = t('hyp_cost_out', { cost: num(e.runCost, 3), pct: pct(r.fraction) }) + adj('runCost');
  setSlider('hyp-bikeCost', e.bikeCost);
  $('hyp-bikeCost-out').textContent = t('hyp_cost_out', { cost: num(e.bikeCost, 1), pct: pct(r.fraction) }) + adj('bikeCost');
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
  const m = r.measured;

  // R1 – VO2max
  const v = R.vo2max;
  let r1;
  if (r.vo2.estimated) {
    r1 = t('r1_est', { ref: num(v.refValue), per: numUpTo(v.perYear), age: num(inp.age), refAge: v.refAge, base: numUpTo(r.vo2.ageEstimate, 1) });
    if (inp.sex !== 'none') r1 += t('r1_sex', { f: num(r.vo2.sexFactor, 2), sex: t('sex_' + inp.sex), base: numUpTo(r.vo2.base, 1) });
  } else {
    r1 = t('r1_user', { base: numUpTo(r.vo2.base, 1) });
  }
  r1 += t('r1_sport', { f: num(r.vo2.factor, 2), sport: t('sport_' + inp.sport), value: numUpTo(r.vo2.value, 1) });
  const r1ref = t('r1_ref', {
    list: Object.keys(v.sportFactor).map((s) => `${t('sport_' + s)} × ${num(v.sportFactor[s], 2)}`).join(' · '),
  }) + t('r1_sex_ref', {
    list: ['male', 'female'].map((s) => `${t('sex_' + s)} × ${num(R.sex.vo2Factor[s], 2)}`).join(' · '),
  });

  // R2 – sustainable effort
  const p = R.pace;
  const levelsList = Object.keys(p.levels).map((l) => `${t('lvl_' + l)} E = ${p.levels[l]}`).join(' · ');
  let r2;
  let r2ref;
  if (m && m.mode === 'pace') {
    const rc = R.runningCost;
    r2 = t('r2_pace_formula', {
      km: numUpTo(inp.distance, 3), dur: duration(r.hours), speed: num(m.metresPerMin, 1), pace: paceText(m.secPerKm),
      cost: numUpTo(m.cost, 3), rest: numUpTo(rc.restMl, 1), vo2: num(m.vo2, 1),
      vo2max: numUpTo(r.vo2.value, 1), frac: pct1(r.fraction),
    });
    r2ref = t('r2_pace_ref', {
      run: numUpTo(rc.runMlPerKgPerMetre, 2), walk: numUpTo(rc.walkMlPerKgPerMetre, 2), rest: numUpTo(rc.restMl, 1),
      kmh: num((rc.runFromMetresPerMin * 60) / 1000, 0), E: num(m.impliedE, 1),
      ceilingE: p.ceilingIndex, ceiling: pct(r.ceilingF), levels: levelsList,
    });
  } else if (m && m.mode === 'power') {
    const cc = R.cyclingCost;
    r2 = t('r2_power_formula', {
      w: num(m.watts), kg: numUpTo(inp.weight, 1), wkg: num(m.wPerKg, 2), cost: numUpTo(m.cost, 1),
      base: numUpTo(cc.baseMl, 1), vo2: num(m.vo2, 1), vo2max: numUpTo(r.vo2.value, 1), frac: pct1(r.fraction),
    });
    r2ref = t('r2_power_ref', {
      cost: numUpTo(cc.mlPerWatt, 1), base: numUpTo(cc.baseMl, 1), E: num(m.impliedE, 1),
      ceilingE: p.ceilingIndex, ceiling: pct(r.ceilingF), levels: levelsList,
    });
  } else {
    r2 = t('r2_formula', {
      dur: duration(r.hours), E: numUpTo(r.E, 1), min: numUpTo(r.hours * 60, 0), ref: p.refMinutes,
      race: pct1(r.raceF), k: num(r.intensityFactor, 2), int: t('int_' + inp.intensity), frac: pct1(r.fraction),
    });
    r2ref = t('r2_ref', {
      ints: ['easy', 'intense', 'racing'].map((i) => `${t('int_' + i)} ${pct(p.intensity[i])}`).join(' · '),
      level: t('lvl_' + inp.level), E: r.effort.levelE, levels: levelsList,
      marks: p.landmarksHours.map((h) => `${h} h → ${pct(raceFraction(h, r.E))}`).join(' · '),
    });
    if (r.effort.eAdjusted) r2ref += t('r2_adjusted', { E: numUpTo(r.E, 1), def: r.effort.levelE });
  }

  // R3 – weather
  const r3 = `${numUpTo(inp.temp, 1)} °C → <b>× ${num(r.weather.factor, 2)}</b>`;
  const r3ref = R.weather.map((b) => `${b.label} × ${num(b.factor, 2)}`).join(' · ');

  // R4 – energy
  const o = R.oxygen;
  const r4 = t(m ? 'r4_pace_formula' : 'r4_formula', {
    frac: pct1(r.fraction), vo2: numUpTo(r.vo2.value, 1), kg: numUpTo(inp.weight, 1), runVo2: m ? num(m.vo2, 1) : '',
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
  const r10 = `${num(h.base)} × ${numUpTo(inp.weight, 1)} ÷ ${R.hydration.refWeight} + ${R.hydration.perDegree} × ${numUpTo(h.degreesAbove, 1)} °C = ${num(h.raw)} → <b>${num(h.mlPerHour)} ml/h</b>`;
  const r10ref = t('r10_ref', {
    easy: R.hydration.base.easy, intense: R.hydration.base.intense, racing: R.hydration.base.racing,
    ref: R.hydration.refWeight, deg: R.hydration.perDegree, above: R.hydration.warmAbove,
    min: num(R.hydration.min), max: num(R.hydration.max),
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
    uLevel: points(R.range.fractionPtsLevel), uMeasured: points(R.range.fractionPtsMeasured), c: points(R.range.carbSharePts),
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

function showMessage(text) {
  const box = $('message');
  box.textContent = text || '';
  box.hidden = !text;
}

function run() {
  const { errors, inp } = readInputs();
  if (errors.length) {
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
  renderTimeline(r, inp);
  renderReserves(r, inp);
  renderAlerts(r, inp);
  renderHyp(r);
  renderHow(r, inp);
  renderChart(r); // after the results are visible, so the chart knows its width
  lastResult = r;
  state.calculated = true;
  save();
}

function refresh() {
  syncPlanned();
  if (state.calculated) run();
  else save();
}

/* ---------- F15 – Remember the last inputs (this browser only) ---------- */
function save() {
  try {
    const fields = {};
    FIELDS.forEach((id) => { fields[id] = $(id).value; });
    const toggles = {};
    TOGGLES.forEach((k) => { toggles[k] = state[k]; });
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      lang: state.lang, toggles, fields,
      plannedTouched: state.plannedTouched, calculated: state.calculated, hyp: state.hyp,
    }));
  } catch (e) {
    // Storage blocked (private mode…): the app still works, it just won't remember.
  }
}

function restore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { return false; }
  if (!saved || typeof saved !== 'object') return false;
  if (saved.lang && TEXT[saved.lang]) state.lang = saved.lang;
  TOGGLES.forEach((k) => {
    const value = saved.toggles && saved.toggles[k];
    if (value && document.querySelector(`.pill-toggle[data-name="${k}"] button[data-value="${value}"]`)) state[k] = value;
  });
  FIELDS.forEach((id) => {
    const value = saved.fields && saved.fields[id];
    if (typeof value === 'string') $(id).value = value;
  });
  state.plannedTouched = Boolean(saved.plannedTouched);
  if (saved.hyp) {
    Object.keys(HYP_DEFAULT).forEach((k) => {
      const value = saved.hyp[k];
      state.hyp[k] = typeof value === 'number' && Number.isFinite(value) ? value : null;
    });
  }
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
      if (group.dataset.name === 'level') state.hyp.E = null; // a new level resets the E hypothesis
      refresh();
    });
  });

  $('lang').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.dataset.value === state.lang) return;
    $('lang').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    state.lang = btn.dataset.value;
    applyStaticTexts();
    refresh();
  });
}

function setupInputs() {
  FIELDS.forEach((id) => {
    $(id).addEventListener('input', () => {
      if (id === 'planned') state.plannedTouched = true;
      refresh();
    });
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

function init() {
  fillStaticIcons();
  const wasCalculated = restore();
  syncToggleButtons();
  applyStaticTexts();
  setupToggles();
  setupInputs();
  setupHyp();
  syncPlanned();
  if (wasCalculated) run();
}

init();
