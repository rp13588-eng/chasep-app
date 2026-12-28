-- Pendientes de correo con la regla del 28-dic-2026: solo lo que una persona le pide (o le delega) a Alejandro y los
-- pagos con fecha límite. De cada uno se guarda la fecha límite y, si la trae, el título del recordatorio que se le
-- crea en su app Recordatorios un día antes a las 9:00.
ALTER TABLE correo_importancia ADD COLUMN pago INTEGER;
ALTER TABLE correo_importancia ADD COLUMN vence TEXT;          -- "AAAA-MM-DD" o NULL
ALTER TABLE correo_importancia ADD COLUMN recordatorio TEXT;   -- título del recordatorio (≤ 60) o NULL
ALTER TABLE correo_importancia ADD COLUMN regla INTEGER;       -- 2 = ya clasificado con la regla del 28-dic-2026
