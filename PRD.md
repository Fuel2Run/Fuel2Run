# Fuel2Run — Product Requirements Document

*"Quelle stratégie d'alimentation et d'hydratation pour ma course ou mon épreuve ?"*

## Problem
Endurance athletes often don't know how much energy a race or training session will burn, how much carbohydrate they have stored, or how much they need to eat and drink along the way. They guess, then "hit the wall" or get stomach trouble. Existing calculators are hidden behind apps, give one number with no explanation, or are English-only.

## Who it's for
Amateur endurance athletes (running, trail, triathlon, cycling, swimming), in French or English, who are preparing a race or a long session of about 1 hour or more and want a clear, explained plan. No sports science knowledge needed.

## What it does (one sentence)
From your sport, duration, intensity, body and weather, Fuel2Run estimates your energy and carbohydrate needs, compares them with your carb reserves hour by hour, and tells you how much to eat and drink before and during the effort.

## Features

**Version 1 — the smallest useful calculator**
- **F1 – Inputs form:** sport (running, trail, triathlon, cycling, swimming), duration (hours + minutes), intensity (easy, intense, racing), weight, age, temperature (°C), optional VO2max (from a watch; estimated from age if empty), and planned carbs per hour (pre-filled with the recommendation from F5).
- **F2 – Energy spending:** total and hourly expenditure, in kcal and grams of carbs.
- **F3 – Carb reserves:** capacity of muscle glycogen, liver glycogen and blood glucose, in kcal and grams.
- **F4 – Carb loading (simple):** a yes/no switch; "yes" raises starting muscle stores. Shows the starting reserve = usual reserve + loading bonus.
- **F5 – In-race carb plan:** recommended grams of carbs per hour, based on duration and intensity.
- **F6 – Hour-by-hour table:** for each hour (or shorter period if under 2 h): starting stock, carbs burned, carbs eaten, remaining stock.
- **F7 – Alerts:** if the final stock falls below a safety level, show a clear warning and advice (e.g. "Your final stock is too low: do carb loading and raise intake to X g/h").
- **F8 – Simple hydration:** recommended ml per hour, adjusted for temperature.
- **F9 – Transparency:** a "How is this calculated?" panel listing every formula and number used.
- **F10 – Language switch:** FR / EN toggle that changes all text instantly.

**Version 2 — richer planning**
- **F11 –** Chart of the carb reserve curve over time, with a red "danger zone".
- **F12 –** Detailed carb-loading plan: grams per day for the 1–3 days before the event.
- **F13 –** "What if" slider: change carbs per hour and see the curve update live.
- **F14 –** Sex and level (beginner / intermediate / experienced → endurance index E = 10 / 8 / 6) as optional inputs for more accurate estimates.
- **F15 –** Sodium advice and remember last inputs in the browser.
- **F16 –** Print-friendly plan (one page to take to the race).

**Version 3 — race-day tool**
- **F17 –** Triathlon split by segment (swim / bike / run) with different durations.
- **F18 –** Trail elevation gain as an input.
- **F19 –** Translate grams into real products (gels, bars, drink mix) and a timed feeding schedule.
- **F20 –** Personal sweat-rate test helper and save several race plans.

## Data
- **User inputs:** the F1 fields and the carb-loading switch. Nothing is sent anywhere; in V1 nothing is saved.
- **Reference values (built into the app, shown in F9):** see "Energy Spending Calculator rules" below.
- All values are estimates from common sports-nutrition guidelines and will be listed with their source in the transparency panel.

## Energy Spending Calculator rules
Every number below is a starting estimate, kept in one place in the code, shown in the "How is this calculated?" panel (F9), and easy to tune.

The energy model starts from the pace you can hold in a race: the longer the effort, the lower the sustainable share of VO2max. The other intensities are derived from it.

- **R1 – VO2max (optional VO2max, age, sport):** the user's running VO2max if entered, otherwise 50 − 0.35 × (age − 35) ml/kg/min. Then × sport factor: running 1.00 · trail 1.00 · triathlon 0.95 · cycling 0.93 · swimming 0.85.
- **R2 – Sustainable pace (duration + intensity):** race share of VO2max = 100 % − E × ln(minutes ÷ 7), with E = 8 (Péronnet endurance index, amateur level), kept between 30 % and 95 %. Landmarks: 1 h → 83 % · 3 h → 74 % · 6 h → 68 % · 12 h → 63 %. Then × intensity factor: easy 0.70 · intense 0.88 · racing 1.00.
- **R3 – Weather factor (temperature):** below 5 °C ×1.05 · 5–20 °C ×1.00 · 21–25 °C ×1.03 · 26–30 °C ×1.06 · above 30 °C ×1.10.
- **R4 – Energy spending (weight):** oxygen (L/h) = share of VO2max × VO2max × weight × 60 ÷ 1000. kcal/h = oxygen × (4.69 + 0.36 × carb share) × weather factor (1 L of oxygen gives 4.69 kcal from fat, 5.05 kcal from carbs). Computed for each timeline step; total = sum of the steps.
- **R5 – Carb share (pace, temperature, time elapsed):** carb share ≈ share of VO2max ("crossover" rule), +5 points above 25 °C, −2 points per hour already done (max −12 points), kept between 20 % and 95 %. Carbs burned (g/h) = kcal/h × carb share ÷ 4. The rest comes from fat.

  Result for running, 70 kg, VO2max 50, 15 °C (% of VO2max · kcal/h · carbs g/h, averaged over the effort):

  | Duration | Easy | Intense | Racing |
  |---|---|---|---|
  | 1 h | 58 % · 596 · 85 | 73 % · 757 · 136 | 83 % · 867 · 177 |
  | 2 h | 54 % · 554 · 72 | 68 % · 704 · 116 | 77 % · 805 · 151 |
  | 3 h | 52 % · 529 · 65 | 65 % · 672 · 104 | 74 % · 769 · 137 |
  | 6 h | 48 % · 487 · 51 | 60 % · 618 · 84 | 68 % · 707 · 110 |
  | 12 h | 44 % · 446 · 39 | 55 % · 565 · 66 | 63 % · 645 · 87 |
- **R6 – Starting reserves (weight + carb loading):** muscle 6 g/kg (9 g/kg with loading) + liver 100 g (120 g with loading) + blood 0.07 g/kg. In kcal: grams × 4. Assumes a normal meal 2–3 h before the start. Example, 70 kg: 525 g (2,100 kcal); with loading 755 g (3,020 kcal).
- **R7 – Carbs to eat during the effort (duration):** under 1 h: 0 g/h · 1–2 h: 30 · 2–3 h: 60 · over 3 h: 75. Never more than 90 g/h (gut limit). This pre-fills the user's "planned carbs per hour", which they can change.
- **R8 – Timeline:** 15-minute steps if under 2 h, otherwise 1-hour steps (the last step may be shorter). Each step: remaining = starting stock − carbs burned (from R4–R5, using the time at the middle of the step) + carbs eaten. Remaining never drops below 0.
- **R9 – Alerts (final vs starting stock):** 40 % or more = green "OK" · 25–40 % = orange "Tight" · under 25 % = red "Too low". When orange or red, advise: (a) carb loading of 8–10 g/kg/day for the 2 days before, if it is off and the effort lasts 1 h 30 or more; (b) the intake needed to finish at 40 % = (total carbs burned − 60 % of starting stock) ÷ hours, capped at 90 g/h; (c) if it's still red at 90 g/h with loading, lower the intensity.
- **R10 – Hydration (intensity, weight, temperature):** ml/h = base (easy 400, intense 550, racing 700) × weight ÷ 70, + 30 ml/h for each °C above 20 °C, kept between 300 and 1,000 ml/h. Under 1 h: drink to thirst.

**Worked example:** running, 1 h 30, easy, 70 kg, 35 years, 15 °C, VO2max empty, no loading, 30 g/h planned → VO2max 50 → race share 100 − 8 × ln(90 ÷ 7) = 79.6 % → × 0.70 = 55.7 % of VO2max → oxygen 117 L/h → **571 kcal/h, 857 kcal total** · carb share 55 % at the start, 53 % at the end → **77 g/h, 116 g total** · start 525 g, eaten 45 g → final 454 g (86 %, green) · water 400 ml/h.
## Look and feel
Same family as the sister app **Dress2Run** (https://dress2run.github.io/dress2run/): calm, flat, green-and-white, mobile-first, French by default.

- **Colours (same values as Dress2Run):** main green `#2e8656` (hover `#1f6640`), soft green panel `#e8f5ee` with border `#c9e6d5`, text `#242428`, grey text `#6d6d78`, lines `#e6e6eb` / `#cfcfd6`, page background `#f7f7fa`, white cards.
- **Warning colours (kept from the original plan): green / orange / red = safe / tight / too low.** They're used everywhere a status is shown: the status badge on the summary card, the alert and advice boxes, the bars and final row of the hour-by-hour table, and the reserve numbers. Green = Dress2Run's green `#2e8656` (soft background `#e8f5ee`); orange `#e07b00` (soft background `#fff4e5`); red `#c62828` (soft background `#fdecec`). Each status also has an icon and a word (OK / Tight / Too low), so it's readable without seeing colour.
- **Font:** Inter (weights 400–800), falling back to the system font when offline. Numbers use equal-width digits so the table columns line up.
- **Title:** "FUEL2RUN" in bold italic capitals, green, tight letter spacing, like the "DRESS2RUN" logo.
- **Shapes:** flat design with no shadows, 1px light-grey borders, small rounded corners (6px for cards, 4px for buttons and fields).
- **Controls:** choices are joined button groups (segmented "pill toggles"); the selected option is green with white text. Sport (5 options), intensity (3), carb loading (No / Yes) and FR | EN (top right) all use them. Number fields (duration, °C, weight, age, VO2max, g/h) are white with a green border on focus. One solid green "Calculate" button.
- **Icons:** small green line icons (sport, clock, drop, flame, battery). No photos.
- **Layout on phone:** one column, max ~520px wide. The input panel sits in a soft-green header block, with result cards stacked below.
- **Layout on desktop (≥ 860px):** max 980px wide, 2 columns: inputs panel on the left, summary card on the right (big total kcal and carbs). Full-width cards follow: in-race plan (soft-green card, like Dress2Run's outfit card), reserves, hour-by-hour table (rows with a thin green bar showing the remaining stock), alerts and advice (a list with icons, like Dress2Run's tips), then "How is this calculated?".
- **Before the first calculation:** a centred welcome card, "Prêt à faire le plein ?" / "Ready to fuel up?", with one big green button.
- **Footer:** small grey centred line: "Estimates, not medical advice."

## Tech rules
- Plain HTML, CSS and JavaScript only: no frameworks, no libraries, no build step.
- Opens by double-clicking `index.html`, works offline (no internet, no server).
- All reference values and all FR/EN texts live in clearly named sections of the JavaScript so they are easy to check and edit.
- Results update when the user clicks "Calculate" (or live, if simple).

## Out of scope
User accounts, servers or databases; syncing with watches or Strava; medical or diabetic advice; caffeine, protein or fat strategies; weight-loss diets; selling products; languages other than FR and EN.

## Done when
1. I double-click `index.html` and the app opens with no errors, without internet.
2. I enter the worked example (running, 1 h 30, easy, 70 kg, 35 y, 15 °C, VO2max empty): I see about 857 kcal and 116 g of carbs total, 571 kcal and 77 g per hour, 56 % of VO2max, and a green status.
3. I change intensity from easy to racing: energy and carbs burned go up (about 1,246 kcal and 243 g). Then racing for 1 h, 3 h and 6 h: kcal per hour and carbs per hour go down as the duration goes up.
4. Marathon case (same person, VO2max 57, 3 h 30, racing, no loading, 30 g/h planned): the table shows the stock dropping each hour (400 → 280 → 164 → 108 g), and a red alert recommends carb loading and about 59 g/h.
5. Same case with carb loading = yes: the starting reserve goes from 525 g to 755 g and the status improves to green (45 %).
6. I raise the temperature from 15 °C to 30 °C: the recommended water per hour goes up.
7. I click FR / EN: every label, result and alert switches language, and my inputs stay.
8. I open "How is this calculated?" and can follow the numbers to rebuild one hour of the table by hand.
