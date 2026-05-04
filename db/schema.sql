-- ============================================================================
-- CCS - Compañía Colombiana de Seguimiento de Vehículos
-- Esquema relacional (PostgreSQL 16)
-- Diseño en 3FN. Particionamiento por fecha en `signals`.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Catálogos (enums)
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE vehicle_type AS ENUM ('TRUCK', 'PUBLIC', 'PRIVATE', 'MOTORCYCLE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE device_status AS ENUM ('ACTIVE', 'INACTIVE', 'FAULTY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE signal_type AS ENUM (
        'GPS',
        'SPEED',
        'HEADING',
        'CARGO_STATE',
        'CARGO_TEMPERATURE',
        'PLANNED_STOP',
        'UNPLANNED_STOP',
        'ACCIDENT',
        'PANIC_BUTTON',
        'MOBILE_APP_EMERGENCY'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE event_severity AS ENUM ('INFO', 'WARNING', 'CRITICAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE action_type AS ENUM (
        'NOTIFY_OWNER',
        'ALERT_AUTHORITIES',
        'CALL_EMERGENCY',
        'SEND_SMS',
        'SEND_EMAIL',
        'WEBHOOK'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE execution_status AS ENUM ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'DEAD_LETTER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- owners: propietarios de vehículos
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS owners (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        TEXT NOT NULL,
    email       TEXT NOT NULL UNIQUE,
    phone       TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- vehicles: cada vehículo afiliado a CCS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vehicles (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    UUID NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
    plate       TEXT NOT NULL UNIQUE,
    type        vehicle_type NOT NULL,
    brand       TEXT,
    model       TEXT,
    year        INTEGER CHECK (year BETWEEN 1950 AND 2100),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vehicles_owner ON vehicles(owner_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_type  ON vehicles(type);

-- ---------------------------------------------------------------------------
-- vehicle_devices: sensores/dispositivos físicos instalados en el vehículo
-- 1 vehicle : N devices (un vehículo puede tener varios sensores)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vehicle_devices (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vehicle_id   UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    device_uid   TEXT NOT NULL UNIQUE,
    model        TEXT,
    status       device_status NOT NULL DEFAULT 'ACTIVE',
    installed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devices_vehicle ON vehicle_devices(vehicle_id);

-- ---------------------------------------------------------------------------
-- actions: catálogo de acciones que pueden ejecutarse
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS actions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    type        action_type NOT NULL,
    config      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- rules: reglas configuradas por el propietario
-- vehicle_id NULL  -> regla aplica a TODOS los vehículos del propietario
-- vehicle_id NOT NULL -> regla aplica solo al vehículo indicado
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rules (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id     UUID NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
    vehicle_id   UUID REFERENCES vehicles(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    description  TEXT,
    signal_type  signal_type NOT NULL,
    -- condition:  árbol JSON evaluado por el motor de reglas
    -- ejemplo:     {"operator":"eq","field":"pressed","value":true}
    --              {"operator":"and","conditions":[...]}
    condition    JSONB NOT NULL DEFAULT '{}'::jsonb,
    severity     event_severity NOT NULL DEFAULT 'WARNING',
    priority     INTEGER NOT NULL DEFAULT 100,
    enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- índice crítico para resolver reglas en tiempo real
CREATE INDEX IF NOT EXISTS idx_rules_lookup ON rules(signal_type, enabled, owner_id, vehicle_id);
CREATE INDEX IF NOT EXISTS idx_rules_vehicle ON rules(vehicle_id) WHERE vehicle_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- rule_actions: relación N:M entre reglas y acciones, con parámetros
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rule_actions (
    rule_id    UUID NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
    action_id  UUID NOT NULL REFERENCES actions(id) ON DELETE RESTRICT,
    params     JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (rule_id, action_id)
);
CREATE INDEX IF NOT EXISTS idx_rule_actions_action ON rule_actions(action_id);

-- ---------------------------------------------------------------------------
-- signals: señales recibidas (alto volumen)
-- Particionada por mes con LIST sobre `recorded_year_month`.
-- En entornos productivos esto se maneja con `pg_partman` o particiones
-- declarativas RANGE; aquí se deja una versión simplificada por rango.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS signals (
    id           BIGSERIAL,
    vehicle_id   UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    device_id    UUID REFERENCES vehicle_devices(id) ON DELETE SET NULL,
    type         signal_type NOT NULL,
    payload      JSONB NOT NULL DEFAULT '{}'::jsonb,
    recorded_at  TIMESTAMPTZ NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id, recorded_at)
) PARTITION BY RANGE (recorded_at);

-- Partición por defecto (acepta cualquier valor que no caiga en otra partición)
CREATE TABLE IF NOT EXISTS signals_default
    PARTITION OF signals DEFAULT;

-- Particiones rolling (mes actual y previo). En producción se generan dinámicamente.
DO $$
DECLARE
    cur_start  DATE := date_trunc('month', now())::date;
    cur_end    DATE := (date_trunc('month', now()) + INTERVAL '1 month')::date;
    prev_start DATE := (date_trunc('month', now()) - INTERVAL '1 month')::date;
    prev_end   DATE := date_trunc('month', now())::date;
    cur_name   TEXT := 'signals_' || to_char(cur_start,  'YYYY_MM');
    prev_name  TEXT := 'signals_' || to_char(prev_start, 'YYYY_MM');
BEGIN
    EXECUTE format(
        'CREATE TABLE IF NOT EXISTS %I PARTITION OF signals FOR VALUES FROM (%L) TO (%L);',
        prev_name, prev_start, prev_end);
    EXECUTE format(
        'CREATE TABLE IF NOT EXISTS %I PARTITION OF signals FOR VALUES FROM (%L) TO (%L);',
        cur_name, cur_start, cur_end);
END $$;

-- Índices críticos para consultas en tiempo real
CREATE INDEX IF NOT EXISTS idx_signals_vehicle_recorded ON signals(vehicle_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_type_recorded    ON signals(type, recorded_at DESC);

-- ---------------------------------------------------------------------------
-- events: evento detectado por el motor de reglas a partir de una señal
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS events (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id    BIGINT,
    signal_recorded_at TIMESTAMPTZ,
    vehicle_id   UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    rule_id      UUID NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
    severity     event_severity NOT NULL,
    description  TEXT NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_events_vehicle_time ON events(vehicle_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_rule_time    ON events(rule_id, occurred_at DESC);

-- ---------------------------------------------------------------------------
-- action_executions: traza de ejecución de cada acción derivada de un evento
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS action_executions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    action_id     UUID NOT NULL REFERENCES actions(id) ON DELETE RESTRICT,
    status        execution_status NOT NULL DEFAULT 'PENDING',
    attempts      INTEGER NOT NULL DEFAULT 0,
    started_at    TIMESTAMPTZ,
    completed_at  TIMESTAMPTZ,
    duration_ms   INTEGER,
    response      JSONB,
    error         TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_executions_event   ON action_executions(event_id);
CREATE INDEX IF NOT EXISTS idx_executions_status  ON action_executions(status, created_at DESC);

-- ---------------------------------------------------------------------------
-- Trigger updated_at
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END $$;

DO $$ BEGIN
    CREATE TRIGGER owners_updated_at  BEFORE UPDATE ON owners
        FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TRIGGER vehicles_updated_at BEFORE UPDATE ON vehicles
        FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TRIGGER rules_updated_at BEFORE UPDATE ON rules
        FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
