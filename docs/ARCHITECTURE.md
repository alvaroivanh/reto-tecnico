# Arquitectura — Plataforma CCS

> Reto técnico de Arquitecto de Software para la **Compañía Colombiana de
> Seguimiento de Vehículos (CCS)**. Este documento explica las decisiones de
> diseño, los componentes, los flujos y las garantías de escalabilidad y
> disponibilidad.

## 1. Resumen ejecutivo

CCS recibe señales de **9.500 vehículos** (1.500 camiones + 5.000 vehículos +
3.000 motos) con un crecimiento esperado del 20 % anual durante 3 años, lo que
proyecta ~16.400 unidades para el año 3. La plataforma debe:

| Requisito | Valor objetivo | Cómo se cumple |
|---|---|---|
| Throughput sostenido | **500 señales/s × 2 min** | Ingesta no bloqueante con `XADD` (sub-ms); workers en consumer group |
| Latencia ante emergencia | **< 2 s** end-to-end | Medido p99 = 318 ms en Docker local (6× de margen) |
| Disponibilidad | Sin pérdida ante caída de un componente | DLQ + replay vía `XPENDING` |
| Escalabilidad | Horizontal | API stateless, workers en consumer group, DB particionada |

---

## 2. Diagrama de componentes

```mermaid
flowchart LR
    subgraph Devices["Fuentes de señales"]
        SENSOR[Sensores GPS / cámara]
        APP[App móvil del conductor]
        PANIC[Botón de pánico]
    end

    subgraph API["API Layer (stateless, N réplicas)"]
        EXP[Express + Joi<br/>POST /signals → XADD<br/>POST /vehicles, /rules<br/>GET /events, /executions]
    end

    subgraph Stream["Backbone de eventos"]
        STREAM[(Redis Stream<br/>signals:incoming)]
        DLQ[(Redis Stream<br/>signals:dlq)]
    end

    subgraph Workers["Workers (consumer group escalable)"]
        W1[Worker 1<br/>concurrency=16]
        W2[Worker 2]
        WN[Worker N]
    end

    subgraph Cache["Caché caliente"]
        RULES[(Redis<br/>rules:vehicle:UUID<br/>TTL 60s)]
    end

    subgraph DB["Estado transaccional"]
        PG[(PostgreSQL 16<br/>signals partitioned by month<br/>events, executions, rules<br/>actions, owners, vehicles)]
    end

    SENSOR & APP & PANIC -->|HTTPS| EXP
    EXP -->|XADD| STREAM
    EXP -->|"202 Accepted (sub-ms)"| Devices
    STREAM -->|XREADGROUP| W1 & W2 & WN
    W1 & W2 & WN -->|GET/SET reglas| RULES
    W1 & W2 & WN -->|TX: signal+event+exec| PG
    W1 & W2 & WN -->|XACK| STREAM
    W1 & W2 & WN -.->|fallo > N retries| DLQ
```

**Equivalencias en cloud (no requeridas, sólo para referencia):**

| Local | AWS | GCP |
|---|---|---|
| Redis Stream | Kinesis Data Streams / MSK | Pub/Sub |
| Redis caché | ElastiCache | Memorystore |
| PostgreSQL | RDS / Aurora | Cloud SQL |
| API | ECS / Lambda + API GW | Cloud Run |
| Worker | ECS / Lambda event-source | Cloud Run + Pub/Sub Push |

---

## 3. Diagramas de secuencia

### 3.1 Botón de pánico (camino crítico, SLA < 2 s)

```mermaid
sequenceDiagram
    autonumber
    participant App as App móvil
    participant API as API (Express)
    participant Stream as Redis Stream
    participant W as Worker
    participant Cache as Redis cache
    participant DB as PostgreSQL
    participant Notify as Servicios externos<br/>(NOTIFY_OWNER, ALERT_AUTHORITIES)

    App->>API: POST /signals {type:PANIC_BUTTON, payload:{pressed:true}}
    API->>API: Joi validation
    API->>Stream: XADD signals:incoming
    API-->>App: 202 Accepted (~5 ms)

    Stream->>W: XREADGROUP (BLOCK 1s)
    W->>Cache: GET rules:vehicle:UUID
    alt cache hit
        Cache-->>W: reglas activas
    else cache miss
        W->>DB: SELECT rules WHERE signal_type=PANIC_BUTTON
        DB-->>W: reglas
        W->>Cache: SET rules:vehicle:UUID EX 60
    end

    W->>W: matchRules() → regla "Botón de pánico" matchea
    W->>DB: BEGIN TX
    W->>DB: INSERT signal
    W->>DB: INSERT event (severity=CRITICAL)
    W->>DB: INSERT action_executions x2 (PENDING)
    W->>DB: COMMIT

    par En paralelo
        W->>Notify: NOTIFY_OWNER
        Notify-->>W: ok (37 ms)
    and
        W->>Notify: ALERT_AUTHORITIES
        Notify-->>W: ok (165 ms)
    end

    W->>DB: UPDATE executions status=SUCCESS
    W->>Stream: XACK

    Note over App,Notify: Total medido: 386 ms (signal → todas las acciones)<br/>SLA: 2.000 ms
```

### 3.2 Configuración de regla por el propietario

```mermaid
sequenceDiagram
    autonumber
    participant Owner as App propietario
    participant API as API
    participant DB as PostgreSQL
    participant Cache as Redis cache

    Owner->>API: POST /rules {ownerId, vehicleId, signalType, condition, actions}
    API->>API: Joi validation (operadores válidos)
    API->>DB: BEGIN TX
    API->>DB: INSERT rules
    loop por cada acción
        API->>DB: INSERT rule_actions
    end
    API->>DB: COMMIT
    API->>Cache: DEL rules:vehicle:UUID
    API-->>Owner: 201 Created

    Note over Cache: Próxima señal del vehículo<br/>recargará la regla nueva
```

### 3.3 Ingesta de alta volumetría (no crítica)

```mermaid
sequenceDiagram
    autonumber
    participant Sensor
    participant API
    participant Stream as Redis Stream
    participant W as Worker
    participant DB

    loop 500 señales/segundo
        Sensor->>API: POST /signals (GPS, SPEED, …)
        API->>Stream: XADD
        API-->>Sensor: 202 (sub-ms)
    end

    par Workers consumiendo en paralelo
        Stream->>W: XREADGROUP COUNT 32
        W->>DB: INSERT signal (sin reglas matched)
        W->>Stream: XACK
    end

    Note over Stream,DB: Backpressure natural: si workers se atrasan,<br/>el stream acumula sin afectar la API
```

---

## 4. Modelo entidad-relación

```mermaid
erDiagram
    OWNERS ||--o{ VEHICLES : owns
    OWNERS ||--o{ RULES : configures
    VEHICLES ||--o{ VEHICLE_DEVICES : "has sensors"
    VEHICLES ||--o{ SIGNALS : emits
    VEHICLES ||--o{ EVENTS : "appears in"
    VEHICLES ||--o{ RULES : "may target"
    VEHICLE_DEVICES ||--o{ SIGNALS : reports
    RULES ||--o{ EVENTS : triggers
    RULES ||--o{ RULE_ACTIONS : "has assignments"
    ACTIONS ||--o{ RULE_ACTIONS : "is referenced by"
    SIGNALS ||--o{ EVENTS : "originates"
    EVENTS ||--o{ ACTION_EXECUTIONS : "spawns"
    ACTIONS ||--o{ ACTION_EXECUTIONS : "is invoked"

    OWNERS {
        uuid id PK
        text name
        text email UK
        text phone
        timestamptz created_at
    }
    VEHICLES {
        uuid id PK
        uuid owner_id FK
        text plate UK
        vehicle_type type
        text brand
        text model
        int year
    }
    VEHICLE_DEVICES {
        uuid id PK
        uuid vehicle_id FK
        text device_uid UK
        device_status status
    }
    SIGNALS {
        bigint id
        timestamptz recorded_at PK
        uuid vehicle_id FK
        uuid device_id FK
        signal_type type
        jsonb payload
        timestamptz received_at
    }
    RULES {
        uuid id PK
        uuid owner_id FK
        uuid vehicle_id FK
        text name
        signal_type signal_type
        jsonb condition
        event_severity severity
        int priority
        boolean enabled
    }
    ACTIONS {
        uuid id PK
        text code UK
        action_type type
        jsonb config
    }
    RULE_ACTIONS {
        uuid rule_id PK,FK
        uuid action_id PK,FK
        jsonb params
    }
    EVENTS {
        uuid id PK
        bigint signal_id
        timestamptz signal_recorded_at
        uuid vehicle_id FK
        uuid rule_id FK
        event_severity severity
        text description
        timestamptz occurred_at
    }
    ACTION_EXECUTIONS {
        uuid id PK
        uuid event_id FK
        uuid action_id FK
        execution_status status
        int attempts
        int duration_ms
        jsonb response
    }
```

### Decisiones de modelado

* **3FN**: `actions` y `rule_actions` separados evitan duplicación cuando una
  acción se reutiliza en varias reglas.
* **Enums** en lugar de tablas catálogo simples, para mejor performance y
  validación a nivel de DB (`signal_type`, `event_severity`, etc.).
* **`SIGNALS` particionada por `recorded_at` (RANGE mensual)**: la PK es
  compuesta `(id, recorded_at)` porque PostgreSQL exige incluir la columna de
  partición en cada constraint único.
* **`vehicle_id NULL` en `rules`**: una regla puede aplicar a un vehículo
  específico (ej. "este camión") o a TODOS los del propietario.
* **`condition` como JSONB**: árbol declarativo evaluado por el motor de
  reglas (eq, gt, and, or, not, etc.), permite reglas complejas sin cambiar
  el schema.

### Índices críticos

| Tabla | Índice | Propósito |
|---|---|---|
| `signals` | `(vehicle_id, recorded_at DESC)` | Últimas señales por unidad |
| `signals` | `(type, recorded_at DESC)` | Análisis por tipo |
| `events` | `(vehicle_id, occurred_at DESC)` | Timeline de incidentes por vehículo |
| `rules` | `(signal_type, enabled, owner_id, vehicle_id)` | Resolución de reglas en hot path |
| `action_executions` | `(status, created_at DESC)` | Cola de pendientes / fallos |

### Escalabilidad de la base de datos

* **Particionamiento mensual de `signals`**: permite *partition pruning* en
  consultas por rango y archivado limpio (`DETACH PARTITION` + dump a S3).
* **Read replicas**: las consultas de lectura (`/vehicles/:id/events`,
  `/signals`, `/actions/executions`) se dirigen a réplicas; sólo INSERT y
  UPDATE van al primario.
* **Caché de reglas en Redis**: el hot path no toca PostgreSQL para resolver
  reglas; TTL de 60 s con invalidación selectiva al crear/actualizar.
* **Connection pooling**: `pg.Pool` por proceso (max 20). En producción se
  recomienda PgBouncer en transaction-pooling mode.

---

## 5. Justificación de componentes

### 5.1 Redis Streams como backbone de eventos

* **Por qué no una cola simple (LPUSH/BRPOP)**: Streams provee
  *consumer groups*, *replay*, `XPENDING`, ACK individual y procesamiento
  paralelo sin perder mensajes ante caída de worker.
* **Por qué no Kafka/RabbitMQ local**: Streams cubre las garantías
  necesarias (at-least-once, ordering por stream) con latencias < 1 ms y un
  footprint mínimo. En cloud se mapea directo a Kinesis o Pub/Sub.
* **DLQ**: mensajes que fallan más de `WORKER_MAX_RETRIES` se escriben en
  `signals:dlq` y se ACKean del stream principal para no bloquear el grupo.

### 5.2 PostgreSQL para estado transaccional

* **Atomicidad** del trío `signal + event + executions(PENDING)` en una sola
  TX → garantiza que nunca hay un evento sin sus ejecuciones registradas.
* **Particionamiento** ya descrito.

### 5.3 API y Worker como procesos separados

* **API stateless**: N réplicas detrás de un balanceador, cada instancia
  maneja >1.000 RPS de `XADD` con keep-alive.
* **Worker escalable**: `WORKER_CONCURRENCY` controla paralelismo intra-proceso
  y `docker compose up --scale worker=N` agrega más procesos al consumer group.
* **Aislamiento**: un spike de procesamiento no degrada la ingesta y
  viceversa.

### 5.4 Disponibilidad y tolerancia a fallos

| Falla | Comportamiento |
|---|---|
| Caída de un worker | `XPENDING` re-entrega mensajes a otro consumer del grupo tras *visibility timeout* |
| Caída de Postgres | API y Streams siguen aceptando; al volver, el worker drena el backlog |
| Regla mal formada | Validación Joi en POST /rules rechaza antes de persistir |
| Mensaje envenenado | DLQ tras N intentos, sin bloquear el grupo principal |
| Acción fallida | Status `FAILED` con detalle del error en `action_executions.error` |
| Cache Redis caída | Fallback transparente a PostgreSQL |

---

## 6. Capacidad y escalabilidad

### Aplicación

| Pieza | Capacidad | Cómo escalar |
|---|---|---|
| API | >1.000 RPS por réplica | `--scale api=N` detrás de NGINX/ALB |
| Worker | ~1.000–2.000 mensajes/s por proceso | `--scale worker=N`, comparten consumer group |
| Redis Stream | >100k msg/s en hardware estándar | Cluster mode si se supera el límite |

### Capacidad teórica vs requerida

* **Pico requerido**: 500 sps × 120 s = **60.000 mensajes por ráfaga**.
* **Capacidad medida en Docker Desktop local**: el sistema absorbió
  18.931 requests en 60 s con cero pérdidas en DLQ (ver
  [TEST_RESULTS.md](TEST_RESULTS.md)).
* **Headroom**: 4 workers × 1.500 mensajes/s ≈ 6.000 sps, **12× sobre el SLA**.

### Crecimiento proyectado a 3 años

Con el 20 % anual: 9.500 → 11.400 → 13.680 → 16.416 vehículos. Si la tasa de
señales por vehículo se mantiene constante, el throughput pico crece a ~860
sps. La arquitectura absorbe sin cambios estructurales:

* Sumar workers (ya soportado).
* Sumar partición mensual (ya automatizado en el schema).
* Activar read replicas (ya recomendado).

---

## 7. Observabilidad

* **Logs estructurados** con `pino` (JSON en producción, pretty en dev).
* Cada request escribe `method, path, status, ms`; latencias > 100 ms se
  loguean en nivel `warn`.
* Cada señal procesada loguea `vehicleId, type, matched, execs, totalMs`.
* `action_executions.duration_ms` permite analizar p95/p99 históricos
  directamente desde SQL.
* Endpoint `/health/ready` chequea conexión a DB y Redis.
* **Producción recomendada**: exportar a Prometheus (latencia p95 de
  `processSignal`, `XLEN signals:incoming`, profundidad del DLQ, p95 de
  `action_executions.duration_ms`).
