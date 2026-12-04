-- Premio simbólico: lo que se juegan los amigos en un reto de grupo.
--
-- Es solo un texto libre ("el que pierde paga los helados"). No es plata ni
-- Stars: la app no lo cobra, no lo guarda en el ledger y no controla que se
-- cumpla. NO reusar stake_stars, que es del ledger.
-- char_length cuenta caracteres (code points), igual que [...texto].length en la API.

ALTER TABLE challenges
  ADD COLUMN stake_text text NULL
  CHECK (stake_text IS NULL OR (char_length(stake_text) BETWEEN 1 AND 80));
