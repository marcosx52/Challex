-- Confirmación de mayor de 18 al registrarse (spec solo-mayores).
-- Nullable: las cuentas anteriores no tienen confirmación.
ALTER TABLE users ADD COLUMN adult_confirmed_at timestamptz;
