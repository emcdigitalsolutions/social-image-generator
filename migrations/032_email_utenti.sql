-- Email degli utenti: ci arriva il codice di accesso (26/12/2026). Vuota = casella EMC.
ALTER TABLE users ADD COLUMN email TEXT;
