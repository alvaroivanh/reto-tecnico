-- ============================================================================
-- CCS — Datos iniciales (semilla)
-- ============================================================================
-- Este script se ejecuta automáticamente por docker-entrypoint-initdb.d
-- después de schema.sql. Usa UUIDs estables (todos a's, b's, c's, etc.)
-- para que los ejemplos del README y la suite de tests sean reproducibles.
--
-- Crea:
--   * 6 acciones del catálogo (todos los tipos soportados por el ejecutor)
--   * 1 propietario demo
--   * 1 vehículo demo (camión Kenworth T800)
--   * 1 dispositivo instalado en el vehículo
--   * 1 regla "Botón de pánico" con 2 acciones asociadas
--
-- Todos los INSERT son idempotentes (ON CONFLICT DO NOTHING).
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Catálogo de acciones disponibles
-- ---------------------------------------------------------------------------
-- Cada fila representa un "tipo de efecto secundario" que las reglas pueden
-- invocar. La columna `config` lleva la configuración estática (URL, teléfono,
-- canal, etc.); los parámetros específicos por regla viven en rule_actions.params.
-- Todos los handlers están implementados en src/services/actionExecutor.js.
-- ---------------------------------------------------------------------------
INSERT INTO actions (id, code, name, type, config) VALUES
  ('11111111-1111-1111-1111-111111111111', 'NOTIFY_OWNER',     'Notificar al propietario',     'NOTIFY_OWNER',     '{"channel":"push"}'),
  ('22222222-2222-2222-2222-222222222222', 'ALERT_AUTHORITIES','Alertar a las autoridades',     'ALERT_AUTHORITIES','{"channel":"police-api","priority":"high"}'),
  ('33333333-3333-3333-3333-333333333333', 'CALL_EMERGENCY',   'Llamar a emergencia (123)',     'CALL_EMERGENCY',   '{"phone":"123"}'),
  ('44444444-4444-4444-4444-444444444444', 'SEND_SMS',         'Enviar SMS al propietario',     'SEND_SMS',         '{}'),
  ('55555555-5555-5555-5555-555555555555', 'SEND_EMAIL',       'Enviar correo al propietario',  'SEND_EMAIL',       '{}'),
  ('66666666-6666-6666-6666-666666666666', 'WEBHOOK',          'Disparar webhook configurado',  'WEBHOOK',          '{"url":"https://example.test/hook"}')
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Propietario demo
-- ---------------------------------------------------------------------------
-- Representa una empresa de logística. Es el dueño del vehículo y quien
-- configura las reglas. ID estable para que los ejemplos del README funcionen.
-- ---------------------------------------------------------------------------
INSERT INTO owners (id, name, email, phone) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Logística Andina S.A.S.', 'demo@ccs.local', '+57-3001234567')
ON CONFLICT (email) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Vehículo demo
-- ---------------------------------------------------------------------------
-- Camión de carga (TRUCK), placa ABC123. Pertenece al propietario demo.
-- Este es el vehicleId que usa el simulador y los ejemplos cURL del README.
-- ---------------------------------------------------------------------------
INSERT INTO vehicles (id, owner_id, plate, type, brand, model, year) VALUES
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
   'ABC123', 'TRUCK', 'Kenworth', 'T800', 2022)
ON CONFLICT (plate) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Dispositivo instalado en el vehículo demo
-- ---------------------------------------------------------------------------
-- Sensor Teltonika FMB920 en estado ACTIVE. Es el origen físico de las
-- señales del vehículo. La columna device_id en signals es opcional, así
-- que la API puede recibir señales sin device específico.
-- ---------------------------------------------------------------------------
INSERT INTO vehicle_devices (id, vehicle_id, device_uid, model, status) VALUES
  ('cccccccc-cccc-cccc-cccc-cccccccccccc',
   'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'CCS-DEV-001', 'Teltonika FMB920', 'ACTIVE')
ON CONFLICT (device_uid) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. Regla demo: botón de pánico
-- ---------------------------------------------------------------------------
-- Caso de uso del reto: cuando una señal PANIC_BUTTON llega con
-- payload.pressed = true, generar un evento CRITICAL y disparar dos acciones:
-- notificar al propietario y alertar a las autoridades.
--
-- La condición {"operator":"eq","field":"pressed","value":true} es interpretada
-- por src/services/ruleEngine.js. Equivale a: payload.pressed === true.
--
-- Esta es la regla que se evalúa en TEST_RESULTS.md para medir el SLA < 2s.
-- ---------------------------------------------------------------------------
INSERT INTO rules (id, owner_id, vehicle_id, name, description, signal_type, condition, severity, priority, enabled) VALUES
  ('dddddddd-dddd-dddd-dddd-dddddddddddd',
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
   'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'Botón de pánico activado',
   'Cuando el conductor presiona el botón de pánico, notificar al propietario y alertar autoridades',
   'PANIC_BUTTON',
   '{"operator":"eq","field":"pressed","value":true}',
   'CRITICAL',
   1,
   TRUE)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 6. Asociación regla → acciones (relación N:M)
-- ---------------------------------------------------------------------------
-- Cada fila aquí es "esta regla, al matchear, debe ejecutar esta acción con
-- estos parámetros". Los parámetros se mergean con actions.config en runtime.
-- ---------------------------------------------------------------------------
INSERT INTO rule_actions (rule_id, action_id, params) VALUES
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', '11111111-1111-1111-1111-111111111111', '{"message":"Botón de pánico presionado"}'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', '22222222-2222-2222-2222-222222222222', '{"agency":"Policía Nacional"}')
ON CONFLICT DO NOTHING;

COMMIT;
