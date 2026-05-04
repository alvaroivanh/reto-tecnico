# CCS — Plataforma de Seguimiento de Vehículos

> Reto técnico Arquitecto de Software para la **Compañía Colombiana de
> Seguimiento de Vehículos**. Solución event-driven, contenerizada y
> ejecutable end-to-end con Node.js + PostgreSQL + Redis Streams.

![Node](https://img.shields.io/badge/node-%3E%3D18-43853d)
![Postgres](https://img.shields.io/badge/postgres-16-336791)
![Redis](https://img.shields.io/badge/redis-7-DC382D)
![Coverage](https://img.shields.io/badge/coverage-86%25-brightgreen)
![Tests](https://img.shields.io/badge/tests-56%20passing-brightgreen)
![SLA](https://img.shields.io/badge/SLA%20p99-318ms%20%2F%202000ms-brightgreen)

---

## TL;DR

```bash
docker compose up --build
# API:   http://localhost:3000
# Docs:  http://localhost:3000/docs   (Swagger UI)
# Spec:  http://localhost:3000/openapi.yaml
```

| Documento | Contenido |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Componentes, secuencias y ER (con diagramas Mermaid) |
| [`docs/DATABASE.md`](docs/DATABASE.md) | Documentación completa de los scripts SQL, columnas, enums, triggers y operaciones |
| [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) | Resultados reales de las pruebas funcionales y de carga |
| [`docs/openapi.yaml`](docs/openapi.yaml) | Spec OpenAPI 3.0.3 (Swagger UI servido en `/docs`) |
| [`db/schema.sql`](db/schema.sql) | Esquema 3FN con particionamiento, índices y `COMMENT ON` |
| [`db/seed.sql`](db/seed.sql) | Datos demo (1 owner + 1 vehículo + regla pánico + 6 acciones) |

---

## 1. Resumen de la solución

CCS recibe **500 señales por segundo durante 2 minutos** y debe ejecutar las
acciones asociadas a una señal de emergencia en **menos de 2 segundos**.

La plataforma se divide en tres procesos:

1. **API (Express)** — recibe las señales por HTTP, valida y publica en
   `Redis Stream`. Responde **202 Accepted** sin esperar el procesamiento.
2. **Worker** — consume el stream con un *consumer group*, evalúa las reglas
   (cacheadas en Redis), persiste evento + ejecuciones en una transacción
   atómica de Postgres y dispara las acciones (simuladas).
3. **PostgreSQL** — almacenamiento transaccional con particionamiento por
   fecha en `signals` y catálogo normalizado de reglas y acciones.

Documentación detallada de arquitectura: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
Spec OpenAPI 3.0: [`docs/openapi.yaml`](docs/openapi.yaml).

---

## 2. Prerrequisitos

* **Docker** ≥ 24
* **Docker Compose** v2

Para correr los tests fuera del contenedor:

* **Node.js** ≥ 18
* `npm install` en la raíz

---

## 3. Cómo ejecutar

### 3.1 Levantar todo con Docker Compose

```bash
docker-compose up --build
```

Orden de arranque (gestionado por healthchecks):

1. `postgres` (aplica `db/schema.sql` + `db/seed.sql` desde `docker-entrypoint-initdb.d`)
2. `redis` (AOF habilitado)
3. `api` (puerto **3000** expuesto en el host)
4. `worker` (consumer del stream `signals:incoming`)

Para detener:

```bash
docker-compose down            # mantiene volúmenes
docker-compose down -v         # borra datos
```

### 3.2 Ejecutar fuera de Docker (modo dev)

```bash
# levantar sólo dependencias
docker-compose up -d postgres redis

# instalar deps
npm install

# en una terminal: API
npm run start:api

# en otra terminal: worker
npm run start:worker
```

Variables de entorno disponibles en [`.env.example`](.env.example).

---

## 4. Probar la API

### 4.1 Vía Swagger UI

`http://localhost:3000/docs` permite probar todos los endpoints contra la
instancia local.

### 4.2 Vía cURL — escenario "botón de pánico"

```bash
# 1. health
curl -s http://localhost:3000/health | jq

# 2. enviar señal de pánico (vehículo seed)
curl -s -X POST http://localhost:3000/signals \
  -H 'content-type: application/json' \
  -d '{
    "vehicleId":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    "type":"PANIC_BUTTON",
    "payload":{"pressed":true,"source":"mobile_app"}
  }' | jq

# 3. ver eventos detectados (en pocos cientos de ms)
curl -s http://localhost:3000/vehicles/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/events | jq

# 4. ver acciones ejecutadas
curl -s http://localhost:3000/actions/executions?status=SUCCESS | jq
```

### 4.3 Crear un nuevo vehículo y regla

```bash
curl -s -X POST http://localhost:3000/vehicles \
  -H 'content-type: application/json' \
  -d '{
    "owner": {"name":"Demo", "email":"demo+1@ccs.local"},
    "plate":"AAA-001",
    "type":"PUBLIC"
  }'

curl -s -X POST http://localhost:3000/rules \
  -H 'content-type: application/json' \
  -d '{
    "ownerId":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    "name":"Velocidad alta",
    "signalType":"SPEED",
    "condition":{"operator":"gt","field":"kmh","value":120},
    "severity":"WARNING",
    "actions":[{"actionId":"44444444-4444-4444-4444-444444444444"}]
  }'
```

---

## 5. Tests automáticos y cobertura

```bash
npm install
npm run test              # corre toda la suite
npm run test:coverage     # incluye reporte de cobertura
```

La configuración de Jest exige **≥ 50 %** de cobertura sobre el código de
`src/` (sin contar entry-points). El reporte se genera en `coverage/`.

Las pruebas no requieren PostgreSQL ni Redis: la capa de persistencia se
mockea (`tests/api/setup.js`). Esto permite ejecutar los tests en CI en
segundos.

Cobertura por módulo (objetivo de la suite):

| Módulo | Tipo de prueba |
|---|---|
| `services/ruleEngine.js`     | unitaria pura — operadores, anidamiento |
| `services/actionExecutor.js` | unitaria pura — todos los handlers |
| `services/processor.js`      | integración con mocks — pipeline completo |
| `services/ruleService.js`    | integración con mocks — cache y CRUD |
| `services/vehicleService.js` | integración con mocks |
| `services/signalService.js`  | integración con mocks |
| `services/actionService.js`  | integración con mocks |
| `api/routes/*`               | supertest sobre `createApp()` |

---

## 6. Simulación de carga

Genera tráfico contra la API a 500 req/s durante 2 minutos por defecto:

```bash
npm run simulate
```

Parámetros (vía variables de entorno):

| Variable | Default | Descripción |
|---|---|---|
| `SIMULATE_RPS`              | 500   | Requests por segundo objetivo |
| `SIMULATE_DURATION_SECONDS` | 120   | Duración total |
| `SIMULATE_TARGET_URL`       | http://localhost:3000 | API destino |
| `SIMULATE_PANIC_PROB`       | 0.01  | Probabilidad de generar PANIC_BUTTON |

Ejemplo a 1.000 RPS por 60 s:

```bash
SIMULATE_RPS=1000 SIMULATE_DURATION_SECONDS=60 npm run simulate
```

El simulador imprime cada 5 s las métricas `p50/p95/p99` y al final un
resumen con throughput real vs objetivo.

---

## 7. Estructura del proyecto

```
ccs-platform/
├── docker-compose.yml
├── Dockerfile
├── package.json
├── README.md
├── db/
│   ├── schema.sql      # esquema 3FN + particionamiento + índices
│   └── seed.sql        # 1 owner + 1 vehículo + 1 regla pánico + acciones
├── docs/
│   ├── openapi.yaml    # spec OpenAPI 3.0 (Swagger UI en /docs)
│   └── ARCHITECTURE.md # decisiones, diagramas, escalabilidad
├── src/
│   ├── index.js                 # entry de la API
│   ├── worker.js                # entry del consumer
│   ├── simulate.js              # generador de carga
│   ├── config.js
│   ├── lib/logger.js            # pino
│   ├── db/{pool.js,migrate.js}  # cliente Postgres
│   ├── redis/client.js          # cliente Redis + Streams
│   ├── api/
│   │   ├── app.js
│   │   ├── middleware/{validate.js,errorHandler.js}
│   │   └── routes/{health,vehicles,rules,signals,actions}.js
│   └── services/
│       ├── ruleEngine.js        # JSON-DSL para condiciones
│       ├── ruleService.js       # CRUD + cache
│       ├── vehicleService.js
│       ├── signalService.js
│       ├── actionService.js
│       ├── actionExecutor.js    # handlers simulados (NOTIFY, ALERT, …)
│       └── processor.js         # pipeline: persistir → reglas → eventos → acciones
└── tests/
    ├── unit/{ruleEngine,actionExecutor,processor,services}.test.js
    └── api/{setup,health,vehicles,rules,signals,actions}.test.js
```

---

## 8. Comandos rápidos

| Comando | Descripción |
|---|---|
| `docker-compose up --build`     | Arranca toda la plataforma |
| `docker-compose logs -f worker` | Sigue los logs del consumer |
| `npm run test`                  | Corre Jest |
| `npm run test:coverage`         | Corre Jest con cobertura |
| `npm run simulate`              | Genera carga sintética |
| `npm run migrate`               | Re-aplica schema + seed contra `DATABASE_URL` |

---

## 9. Endpoints principales

| Método | Ruta | Descripción |
|---|---|---|
| `GET`  | `/health`                  | Liveness |
| `GET`  | `/health/ready`            | Readiness (DB + Redis) |
| `POST` | `/vehicles`                | Registrar vehículo |
| `GET`  | `/vehicles/:id`            | Obtener vehículo |
| `GET`  | `/vehicles/:id/events`     | Listar eventos del vehículo |
| `POST` | `/rules`                   | Crear regla con acciones |
| `GET`  | `/rules/:id`               | Obtener regla |
| `POST` | `/signals`                 | Ingestar señal (hot path, 202) |
| `GET`  | `/signals`                 | Histórico de señales |
| `GET`  | `/actions`                 | Catálogo de acciones |
| `GET`  | `/actions/executions`      | Ejecuciones (filtros: status, eventId) |
| `GET`  | `/docs`                    | Swagger UI |

---

## 10. Resultados de pruebas (medidos)

| Métrica | Valor obtenido | SLA / umbral |
|---|---|---|
| Tests automáticos | **56/56** pasando | — |
| Cobertura (statements / lines) | **85.35 % / 86.51 %** | 50 % ✅ |
| Latencia signal → acciones (1 panic) | **386 ms** | < 2.000 ms ✅ |
| Latencia p99 emergencia (10 panics) | **318 ms** | < 2.000 ms ✅ |
| Carga sostenida 60 s | **0 errores, 0 DLQ, 0 pendientes** | — |
| Acciones ejecutadas SUCCESS | **600 / 600** (100 %) | — |

Detalle completo: [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md).

---

## 11. Decisiones de diseño (resumen)

* **Redis Streams en vez de RabbitMQ/Kafka local** — provee consumer
  groups, ACK individual, replay y latencia sub-ms con un footprint mínimo.
* **API y Worker desacoplados** — la API nunca toca Postgres en el hot
  path; sólo `XADD`. El procesamiento ocurre en workers escalables vía
  consumer group.
* **Cache de reglas en Redis** — TTL 60 s con invalidación selectiva al
  crear/actualizar reglas, garantiza < 1 ms de lookup.
* **Particionamiento por fecha en `signals`** — permite archivado por
  `DETACH PARTITION` y *partition pruning* en consultas por rango.
* **Acciones simuladas con tracking completo** — cada ejecución persiste
  estado (PENDING → RUNNING → SUCCESS/FAILED), `duration_ms` y respuesta.
* **DLQ** (`signals:dlq`) para mensajes envenenados o que excedieron
  reintentos, sin bloquear el consumer group principal.
