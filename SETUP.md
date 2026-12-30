
# Development Setup

This guide outlines the local development environment
for Ordyn.

## Prerequisites

| Requirement | Purpose |
| :--- | :--- |
| Node.js | Application runtime |
| npm | Dependency management |
| Git | Version control |
| Docker | Local infrastructure |
| PostgreSQL | Database |
| Google OAuth credentials | Google authentication testing |

Use the Node.js version specified in `.node-version`.

## Getting Started

### 1. Clone the Repository

```bash
git clone https://github.com/ChaudhariParthh/Ordyn.git
cd Ordyn
```

Repository access is required.

### 2. Install Dependencies

```bash
npm ci
```

### 3. Configure the Environment

Use `.env.example` as the configuration reference.

Configure the required database, authentication and
local service environment variables.

Never commit actual credentials or private environment files.

### 4. Start Local Infrastructure

Review `compose.yaml` and the local environment configuration
before starting the required Docker services.

```bash
docker compose config --services
```

Follow the repository's database migration and local
infrastructure scripts.

### 5. Start the Application

```bash
npm run dev
```

Open:

http://localhost:3000

### 6. Validate the Application

```bash
npm run lint
npm run build
```

To discover available testing, migration and development commands:

```bash
npm run
```

## Development Standards

Refer to the following specifications before making changes:

- `AGENTS.md` — Engineering guidelines.
- `PRD.md` — Product requirements.
- `DESIGN.md` — Design system.
- `ARCHITECTURE.md` — Technical architecture.
- `DATABASE.md` — Database specifications.
- `API.md` — API contracts.
- `IMPLEMENTATION.md` — Implementation roadmap.

## Infrastructure Policy

Ordyn follows a zero-budget development strategy.

Paid services, subscriptions and infrastructure provisioning
require explicit approval.

Local development does not imply production readiness.

## Troubleshooting

Check environment configuration, database connectivity,
service availability and application logs before modifying
the implementation.

Never expose credentials in logs, screenshots or commits.

---

Build deliberately. Ship responsibly.
