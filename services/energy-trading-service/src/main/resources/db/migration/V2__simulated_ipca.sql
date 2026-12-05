-- SIMULATED monthly IPCA table (NOT official IBGE data). Deterministic curve around ~4.3% a year:
-- monthly_pct = 0.35 + 0.12 * sin(2*pi*(month-1)/12) + 0.03 * (year - 2024), rounded to 4 decimals.
INSERT INTO ipca_index (competence, monthly_pct, simulated)
SELECT d::date,
       ROUND((0.35 + 0.12 * SIN(2 * PI() * (EXTRACT(MONTH FROM d) - 1) / 12) + 0.03 * (EXTRACT(YEAR FROM d) - 2024))::numeric, 4),
       TRUE
FROM generate_series(DATE '2020-01-01', DATE '2030-12-01', INTERVAL '1 month') AS d;
