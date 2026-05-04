-- ============================================================================
-- Datos iniciales (semilla)
-- ============================================================================
BEGIN;

-- Catálogo base de acciones disponibles
INSERT INTO actions (id, code, name, type, config) VALUES
  ('11111111-1111-1111-1111-111111111111', 'NOTIFY_OWNER',     'Notificar al propietario',          'NOTIFY_OWNER',     '{"channel":"push"}'),
  ('22222222-2222-2222-2222-222222222222', 'ALERT_AUTHORITIES','Alertar a las autoridades',          'ALERT_AUTHORITIES','{"channel":"police-api","priority":"high"}'),
  ('33333333-3333-3333-3333-333333333333', 'CALL_EMERGENCY',   'Llamar a emergencia (123)',          'CALL_EMERGENCY',   '{"phone":"123"}'),
  ('44444444-4444-4444-4444-444444444444', 'SEND_SMS',         'Enviar SMS al propietario',          'SEND_SMS',         '{}'),
  ('55555555-5555-5555-5555-555555555555', 'SEND_EMAIL',       'Enviar correo al propietario',       'SEND_EMAIL',       '{}'),
  ('66666666-6666-6666-6666-666666666666', 'WEBHOOK',          'Disparar webhook configurado',        'WEBHOOK',          '{"url":"https://example.test/hook"}')
ON CONFLICT (code) DO NOTHING;

-- Propietario demo
INSERT INTO owners (id, name, email, phone) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Logística Andina S.A.S.', 'demo@ccs.local', '+57-3001234567')
ON CONFLICT (email) DO NOTHING;

-- Vehículo demo (camión)
INSERT INTO vehicles (id, owner_id, plate, type, brand, model, year) VALUES
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
   'ABC123', 'TRUCK', 'Kenworth', 'T800', 2022)
ON CONFLICT (plate) DO NOTHING;

-- Sensor instalado en el vehículo demo
INSERT INTO vehicle_devices (id, vehicle_id, device_uid, model, status) VALUES
  ('cccccccc-cccc-cccc-cccc-cccccccccccc',
   'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'CCS-DEV-001', 'Teltonika FMB920', 'ACTIVE')
ON CONFLICT (device_uid) DO NOTHING;

-- Regla demo: botón de pánico → notificar propietario + alertar autoridades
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

-- Asociación regla → acciones
INSERT INTO rule_actions (rule_id, action_id, params) VALUES
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', '11111111-1111-1111-1111-111111111111', '{"message":"Botón de pánico presionado"}'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', '22222222-2222-2222-2222-222222222222', '{"agency":"Policía Nacional"}')
ON CONFLICT DO NOTHING;

COMMIT;
