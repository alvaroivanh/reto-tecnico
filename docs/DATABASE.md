# Base de Datos — CCS

Documentación de los scripts SQL y del modelo de datos.

> Para la justificación arquitectónica completa (escalabilidad, particionamiento, cache, etc.) ver [`ARCHITECTURE.md`](ARCHITECTURE.md#4-modelo-entidad-relación).
> Para los resultados de pruebas medidos sobre este esquema, ver [`TEST_RESULTS.md`](TEST_RESULTS.md).

---

## 1. Archivos

| Archivo | Propósito | Cuándo se ejecuta |
|---|---|---|
| [`db/schema.sql`](../db/schema.sql) | DDL: enums, tablas, FKs, índices, triggers, particionamiento, comentarios. | Automáticamente al primer arranque del contenedor `postgres` (mount en `/docker-entrypoint-initdb.d/01-schema.sql`). |
| [`db/seed.sql`](../db/seed.sql) | Datos demo: 6 acciones, 1 propietario, 1 vehículo, 1 dispositivo, 1 regla "botón de pánico" con 2 acciones asociadas. | Tras `schema.sql` (mount como `02-seed.sql`). |
| [`src/db/migrate.js`](../src/db/migrate.js) | Reaplica ambos scripts contra `DATABASE_URL`. Útil cuando ya inicializaste la DB y necesitas re-aplicar (ej. tests de integración). | `npm run migrate`. |

Los scripts son **idempotentes**: usan `IF NOT EXISTS`, `ON CONFLICT DO NOTHING` y `DO $$ ... EXCEPTION WHEN duplicate_object THEN NULL END $$` para los enums.

---

## 2. Cómo está documentado

| Nivel | Mecanismo | Cómo consultar |
|---|---|---|
| **Cabeceras de sección** | Bloques `-- ---` en `schema.sql` | Leer el archivo |
| **Notas inline** | Comentarios `-- ` sobre líneas concretas (ej. nullability de `rules.vehicle_id`, particionamiento) | Leer el archivo |
| **Metadatos PostgreSQL** | `COMMENT ON TABLE / COMMENT ON COLUMN` (al final de `schema.sql`) | `psql \d+ <tabla>` o `SELECT * FROM pg_description` |
| **Documento dedicado** | Este archivo `docs/DATABASE.md` | GitHub render |
| **ER diagram** | Mermaid en [`ARCHITECTURE.md`](ARCHITECTURE.md#4-modelo-entidad-relación) | GitHub render |

Ejemplo: tras levantar el stack, podés consultar la documentación inline desde psql:

```bash
docker exec -it ccs_postgres psql -U ccs -d ccs -c "\d+ rules"
docker exec -it ccs_postgres psql -U ccs -d ccs -c "\d+ signals"
```

Los comentarios `COMMENT ON COLUMN` aparecerán en la salida.

---

## 3. Diagrama lógico (resumen)

```
owners ─┬─< vehicles ─┬─< vehicle_devices
        │             ├─< signals ─< events ─< action_executions >─ actions
        │             └─< rules    ─< events
        └─< rules     ─< rule_actions >─ actions
```

ER detallado con tipos: ver [`ARCHITECTURE.md`](ARCHITECTURE.md#4-modelo-entidad-relación).

---

## 4. Catálogo de tipos (enums)

| Enum | Valores | Uso |
|---|---|---|
| `vehicle_type` | `TRUCK`, `PUBLIC`, `PRIVATE`, `MOTORCYCLE` | Tipo de vehículo afiliado. |
| `device_status` | `ACTIVE`, `INACTIVE`, `FAULTY` | Estado operativo de cada sensor. |
| `signal_type` | `GPS`, `SPEED`, `HEADING`, `CARGO_STATE`, `CARGO_TEMPERATURE`, `PLANNED_STOP`, `UNPLANNED_STOP`, `ACCIDENT`, `PANIC_BUTTON`, `MOBILE_APP_EMERGENCY` | Tipo de señal recibida. Discrimina qué reglas evaluar. |
| `event_severity` | `INFO`, `WARNING`, `CRITICAL` | Severidad del evento generado por una regla matched. |
| `action_type` | `NOTIFY_OWNER`, `ALERT_AUTHORITIES`, `CALL_EMERGENCY`, `SEND_SMS`, `SEND_EMAIL`, `WEBHOOK` | Tipo del efecto secundario; mapea 1:1 con un handler en `src/services/actionExecutor.js`. |
| `execution_status` | `PENDING`, `RUNNING`, `SUCCESS`, `FAILED`, `DEAD_LETTER` | Ciclo de vida de cada ejecución de acción. |

**¿Por qué enum y no tabla catálogo?** Mejor performance (4 bytes, ordenable, indexable directo), validación a nivel de DB sin JOIN, y los valores casi nunca cambian. Para cambios futuros: `ALTER TYPE ... ADD VALUE`.

---

## 5. Tablas — referencia completa

### 5.1 `owners`

| Columna | Tipo | Constraint | Notas |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `name` | TEXT | NOT NULL | |
| `email` | TEXT | NOT NULL, **UNIQUE** | Business key usado por `vehicleService.ensureOwner()` para upserts. |
| `phone` | TEXT | | |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | Actualizado por trigger `owners_updated_at`. |

### 5.2 `vehicles`

| Columna | Tipo | Constraint | Notas |
|---|---|---|---|
| `id` | UUID | PK | |
| `owner_id` | UUID | NOT NULL, **FK → owners(id) ON DELETE RESTRICT** | No se permite borrar un owner con vehículos. |
| `plate` | TEXT | NOT NULL, **UNIQUE** | |
| `type` | `vehicle_type` | NOT NULL | |
| `brand`, `model` | TEXT | | |
| `year` | INTEGER | CHECK 1950–2100 | |

**Índices**: `(owner_id)`, `(type)`.

### 5.3 `vehicle_devices`

1 vehículo : N dispositivos. Útil cuando un vehículo lleva GPS + cámara + botón de pánico como dispositivos físicos separados.

| Columna | Tipo | Constraint |
|---|---|---|
| `id` | UUID | PK |
| `vehicle_id` | UUID | NOT NULL, FK → vehicles(id) ON DELETE CASCADE |
| `device_uid` | TEXT | NOT NULL, UNIQUE |
| `status` | `device_status` | NOT NULL, default `ACTIVE` |
| `installed_at` | TIMESTAMPTZ | NOT NULL, default `now()` |

### 5.4 `actions`

Catálogo. Los seeds definen los 6 tipos soportados.

| Columna | Tipo | Constraint | Ejemplo |
|---|---|---|---|
| `id` | UUID | PK | |
| `code` | TEXT | UNIQUE | `NOTIFY_OWNER` |
| `name` | TEXT | NOT NULL | `Notificar al propietario` |
| `type` | `action_type` | NOT NULL | `NOTIFY_OWNER` |
| `config` | JSONB | default `'{}'` | `{"channel":"push"}` |

### 5.5 `rules`

| Columna | Tipo | Constraint | Notas |
|---|---|---|---|
| `id` | UUID | PK | |
| `owner_id` | UUID | NOT NULL, FK → owners(id) ON DELETE CASCADE | |
| `vehicle_id` | UUID | **NULLABLE**, FK → vehicles(id) ON DELETE CASCADE | NULL = aplica a todos los vehículos del propietario. NOT NULL = sólo a ese vehículo. |
| `name` | TEXT | NOT NULL | |
| `signal_type` | `signal_type` | NOT NULL | Filtro principal: las reglas se buscan por tipo. |
| `condition` | JSONB | default `'{}'` | Árbol declarativo evaluado por el motor. Ver §7. |
| `severity` | `event_severity` | NOT NULL, default `WARNING` | Severidad del evento que se generará. |
| `priority` | INTEGER | NOT NULL, default 100 | 1 = máxima. Usado para ordenar matches. |
| `enabled` | BOOLEAN | NOT NULL, default `TRUE` | Permite desactivar sin borrar. |

**Índices**:
- `idx_rules_lookup (signal_type, enabled, owner_id, vehicle_id)` — usado por el worker en cache miss.
- `idx_rules_vehicle (vehicle_id) WHERE vehicle_id IS NOT NULL` — partial index, sólo indexa reglas no-globales.

### 5.6 `rule_actions`

Relación N:M entre reglas y acciones.

| Columna | Tipo | Constraint | Notas |
|---|---|---|---|
| `rule_id` | UUID | **PK**, FK → rules(id) ON DELETE CASCADE | |
| `action_id` | UUID | **PK**, FK → actions(id) ON DELETE RESTRICT | No se puede borrar una acción referenciada. |
| `params` | JSONB | default `'{}'` | Parámetros propios de esta asociación. Se mergean con `actions.config` al ejecutar. |

PK compuesta `(rule_id, action_id)` — una acción no puede asociarse a la misma regla dos veces.

### 5.7 `signals` (tabla caliente, particionada)

| Columna | Tipo | Constraint | Notas |
|---|---|---|---|
| `id` | BIGSERIAL | parte de PK | |
| `recorded_at` | TIMESTAMPTZ | NOT NULL, **parte de PK, columna de partición** | Timestamp en que el dispositivo registró la señal. |
| `vehicle_id` | UUID | NOT NULL, FK → vehicles(id) ON DELETE CASCADE | |
| `device_id` | UUID | FK → vehicle_devices(id) ON DELETE SET NULL | Opcional. |
| `type` | `signal_type` | NOT NULL | |
| `payload` | JSONB | default `'{}'` | Datos específicos del tipo. Ver §6. |
| `received_at` | TIMESTAMPTZ | NOT NULL, default `now()` | Timestamp en que CCS recibió la señal. |

**Particionada por RANGE en `recorded_at`** (1 partición por mes). PK compuesta `(id, recorded_at)` porque PostgreSQL exige incluir la columna de partición en cualquier constraint único.

**Particiones creadas por defecto:**
- `signals_default` — captura cualquier valor fuera de las particiones declaradas.
- `signals_YYYY_MM` para el mes actual y el previo, generadas dinámicamente al ejecutar `schema.sql`.

**Índices** (cada uno se crea automáticamente sobre cada partición):
- `idx_signals_vehicle_recorded (vehicle_id, recorded_at DESC)` — últimas señales por vehículo.
- `idx_signals_type_recorded (type, recorded_at DESC)` — análisis por tipo.

### 5.8 `events`

| Columna | Tipo | Constraint | Notas |
|---|---|---|---|
| `id` | UUID | PK | |
| `signal_id` | BIGINT | | NO es FK declarada — `signals` es particionada y Postgres no permite FK simple sobre PK compuesta. |
| `signal_recorded_at` | TIMESTAMPTZ | | Junto con `signal_id` permite localizar la fila exacta en la partición correcta. |
| `vehicle_id` | UUID | NOT NULL, FK → vehicles(id) ON DELETE CASCADE | |
| `rule_id` | UUID | NOT NULL, FK → rules(id) ON DELETE CASCADE | |
| `severity` | `event_severity` | NOT NULL | Heredada de `rules.severity` al matchear. |
| `description` | TEXT | NOT NULL | |
| `occurred_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Índices**:
- `idx_events_vehicle_time (vehicle_id, occurred_at DESC)` — `GET /vehicles/:id/events`.
- `idx_events_rule_time (rule_id, occurred_at DESC)` — análisis por regla.

### 5.9 `action_executions`

Traza de cada efecto secundario disparado por un evento. Es la tabla que se consulta para análisis de SLA.

| Columna | Tipo | Constraint | Notas |
|---|---|---|---|
| `id` | UUID | PK | |
| `event_id` | UUID | NOT NULL, FK → events(id) ON DELETE CASCADE | |
| `action_id` | UUID | NOT NULL, FK → actions(id) ON DELETE RESTRICT | |
| `status` | `execution_status` | NOT NULL, default `PENDING` | Ciclo: `PENDING → RUNNING → SUCCESS|FAILED`, o `DEAD_LETTER` si excede max retries. |
| `attempts` | INTEGER | NOT NULL, default 0 | Para reintentos con backoff. |
| `started_at` / `completed_at` | TIMESTAMPTZ | | |
| `duration_ms` | INTEGER | | Latencia de la acción. Usado para p95/p99 históricos. |
| `response` | JSONB | | Respuesta del handler. |
| `error` | TEXT | | Detalle si `status = FAILED`. |

**Índices**:
- `idx_executions_event (event_id)`.
- `idx_executions_status (status, created_at DESC)` — útil para listar PENDING/FAILED rápidamente.

---

## 6. Forma del `payload` por tipo de señal

```jsonc
// GPS
{ "lat": 4.711, "lng": -74.0721 }

// SPEED
{ "kmh": 87 }

// HEADING
{ "degrees": 142 }

// CARGO_STATE
{ "doors": "OPEN" | "CLOSED", "weight_kg": 12500 }

// CARGO_TEMPERATURE
{ "celsius": 3.4 }

// PLANNED_STOP / UNPLANNED_STOP
{ "reason": "fuel" | "traffic" | "mechanical" }

// ACCIDENT
{ "severity": "minor" | "major", "airbag": true }

// PANIC_BUTTON
{ "pressed": true, "source": "vehicle_button" | "mobile_app" }

// MOBILE_APP_EMERGENCY
{ "type": "MECHANICAL" | "SECURITY", "notes": "..." }
```

Como `payload` es JSONB, la forma exacta no está validada por el schema. La validación se hace en la capa de aplicación (`src/api/routes/signals.js` con Joi); se priorizó flexibilidad para extender tipos sin migraciones.

---

## 7. Forma del `condition` en `rules`

`condition` es un árbol JSONB evaluado recursivamente por [`src/services/ruleEngine.js`](../src/services/ruleEngine.js).

```jsonc
// Comparación simple
{ "operator": "eq", "field": "pressed", "value": true }

// Numérica
{ "operator": "gt", "field": "kmh", "value": 120 }

// Dot-notation contra payload anidado
{ "operator": "lt", "field": "cargo.temperature", "value": 0 }

// Lógica anidada
{
  "operator": "and",
  "conditions": [
    { "operator": "gt", "field": "kmh", "value": 80 },
    {
      "operator": "or",
      "conditions": [
        { "operator": "eq",  "field": "cargo.alarm",       "value": true },
        { "operator": "lt",  "field": "cargo.temperature", "value": 0 }
      ]
    }
  ]
}

// Negación
{ "operator": "not", "condition": { "operator": "eq", "field": "valid", "value": true } }
```

**Operadores soportados**: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `nin`, `exists`, `and`, `or`, `not`.

---

## 8. Triggers

| Trigger | Tabla | Comportamiento |
|---|---|---|
| `owners_updated_at`   | owners   | Actualiza `updated_at = now()` antes de cada UPDATE. |
| `vehicles_updated_at` | vehicles | Idem. |
| `rules_updated_at`    | rules    | Idem. |

Implementados con la función `trg_set_updated_at()` definida una sola vez en el script.

---

## 9. Estrategia de escalabilidad (resumen)

Detalle completo en [`ARCHITECTURE.md`](ARCHITECTURE.md#4-modelo-entidad-relación). Resumen:

| Decisión | Beneficio |
|---|---|
| **Particionamiento mensual** de `signals` por `recorded_at` | Partition pruning + archivado con `DETACH PARTITION` sin downtime |
| **Índices compuestos** `(vehicle_id, *_at DESC)` y `(signal_type, enabled, …)` | Consultas API < 10 ms sin scans secuenciales |
| **Cache de reglas** en Redis (TTL 60 s, invalidación selectiva) | El hot path no toca Postgres en condiciones normales |
| **`actions` ↔ `rule_actions`** (3FN) | Cambios de catálogo en un solo lugar; reutilización entre reglas |
| **`rules.vehicle_id` nullable** | Reglas globales por owner sin duplicar filas |
| **JSONB en `payload` y `condition`** | Extensible sin migraciones; índices GIN bajo demanda |
| **TX corta** (signal+event+executions PENDING) | Locks < 5 ms, alta concurrencia sin deadlocks |
| **Read replicas** (recomendado en prod) | Lecturas por API a réplicas; primario sólo recibe writes |
| **PgBouncer** (recomendado en prod) | Multiplexa miles de clientes lógicos sobre decenas de conexiones físicas |

---

## 10. Operaciones comunes

### Aplicar el schema desde fuera de Docker

```bash
DATABASE_URL=postgres://ccs:ccs_password@localhost:5432/ccs npm run migrate
```

### Crear una nueva partición mensual

```sql
CREATE TABLE signals_2026_06
    PARTITION OF signals
    FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');
```

En producción esto se automatiza con `pg_partman` (recomendado) o un job mensual.

### Archivar una partición vieja

```sql
-- 1. Sacarla del set de particiones (no bloquea escritura sobre el resto)
ALTER TABLE signals DETACH PARTITION signals_2024_05;

-- 2. Exportarla a S3/Glacier
COPY signals_2024_05 TO PROGRAM 'aws s3 cp - s3://ccs-archive/signals_2024_05.csv' WITH CSV;

-- 3. Borrarla
DROP TABLE signals_2024_05;
```

### Inspeccionar comentarios desde psql

```bash
docker exec -it ccs_postgres psql -U ccs -d ccs

\d+ rules
\d+ signals
\d+ action_executions

-- O en SQL plano:
SELECT obj_description('rules'::regclass);
SELECT col_description('rules'::regclass, attnum)
FROM pg_attribute WHERE attrelid='rules'::regclass AND attnum>0;
```

### Métricas de SLA desde SQL

```sql
SELECT
  count(*)                                                       AS executions,
  round(avg(duration_ms))                                        AS avg_ms,
  round(percentile_disc(0.50) WITHIN GROUP (ORDER BY duration_ms)) AS p50_ms,
  round(percentile_disc(0.95) WITHIN GROUP (ORDER BY duration_ms)) AS p95_ms,
  round(percentile_disc(0.99) WITHIN GROUP (ORDER BY duration_ms)) AS p99_ms
FROM action_executions
WHERE status = 'SUCCESS'
  AND completed_at > now() - INTERVAL '1 hour';
```
