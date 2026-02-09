# Voxyz Control Plane

Next.js API for autonomous agent loop system.

## Overview

Voxyz Control Plane provides REST APIs for managing social media operations through autonomous agent loops. It handles proposals, missions, and steps execution with built-in executors.

### Features

- **Proposal Management**: Create, list, approve, reject proposals
- **Mission Management**: Auto-create from approved proposals, track execution state
- **Step Execution**: Claim steps, execute via executors, report results
- **Step Kinds**: Define available step types (crawl, post_tweet, analyze, etc.)
- **Gating Logic**: Rate-limit steps by type, configurable gate periods
- **Worker Heartbeat**: Workers poll for available steps every 30s
- **Auto-Approval**: Proposals auto-approve based on trusted steps
- **Database Persistence**: PostgreSQL with migration support

---

## What It Is

- **Tech Stack**: Next.js 14.2.35, TypeScript 5.1, PostgreSQL 15
- **Architecture**: REST API → PostgreSQL → Worker (polling)
- **Execution Model**: Agent loop system (proposals → missions → steps → completion)
- **Deployment**: Docker Compose (development) / Kubernetes (production)
- **API Style**: RESTful with JSON request/response

---

## Project Structure

```
voxyz-control-plane/
├── app/
│   ├── api/
│   │   ├── ops/
│   │   │   ├── proposals/
│   │   │   │   ├── route.ts (proposal CRUD)
│   │   │   └── steps/ (step management)
│   │   └── heartbeat/ (worker status)
│   ├── lib/
│   │   ├── proposal-service.ts (proposal business logic)
│   │   └── db.ts (database client)
│   ├── public/ (static assets)
│   ├── node_modules/ (dependencies)
│   ├── package.json
│   ├── tsconfig.json
│   └── next-env.d.ts
├── Dockerfile (Next.js build configuration)
├── next.config.js
├── tsconfig.json
└── package.json
```

---

## Getting Started

### Prerequisites

Before running the control plane, ensure:

1. **Node.js 18+** installed
2. **npm** or **yarn** available
3. **PostgreSQL** running (local or remote)
4. **Docker** (for development) or **Kubernetes** (for production)

### Quick Start

```bash
# Clone the repository
git clone https://github.com/YOUR_ORG/voxyz-control-plane.git
cd voxyz-control-plane

# Install dependencies
npm install

# Set up environment variables
cp .env.example .env
# Edit .env with your configuration

# Build the project
npm run build

# Start the development server
npm run dev

# Or use Docker (recommended for development)
docker-compose up -d
```

This will start the control plane on port 3000.

---

## Configuration

### Environment Variables

Required variables for the control plane:

```bash
# Database Connection
DATABASE_URL=postgresql://voxyz:voxyz_secret@localhost:5432/voxyz
DB_HOST=localhost
DB_PORT=5432
DB_NAME=voxyz
DB_USER=voxyz
DB_PASSWORD=voxyz_secret

# API Configuration
API_KEY=test-api-key
NODE_ENV=production

# Docker Configuration
COMPOSE_PROJECT=voxyz
COMPOSE_FILE=docker-compose.yml

# Kubernetes Configuration
REGISTRY=YOUR_REGISTRY
CLUSTER=your-k8s-cluster
NAMESPACE=voxyz
```

For development, copy `.env.example` to `.env` and update with your local values.
For production, ensure these variables are set in your Kubernetes ConfigMaps.

---

## Development

### Running the Development Server

```bash
# Using npm
npm run dev

# This starts the Next.js development server on port 3000
# Hot-reloading is enabled for fast development

# Or use Docker Compose (recommended)
docker-compose up -d
```

The development server provides:
- **Hot-reloading**: Code changes are reflected immediately
- **API endpoints**: All `/api/ops/*` routes are available
- **Database access**: Direct PostgreSQL connection

### Building for Production

```bash
# Build optimized production image
docker build -t voxyz-control-plane -f Dockerfile

# Tag image
docker tag voxyz-control-plane:latest YOUR_REGISTRY/voxyz-control-plane:latest

# Push to registry
docker push YOUR_REGISTRY/voxyz-control-plane:latest
```

---

## API Endpoints

### Health Check
```bash
curl http://localhost:3000/api/health
```

**Response:**
```json
{
  "status": "healthy",
  "database": "connected"
}
```

### Proposals

#### Create Proposal
```bash
curl -X POST http://localhost:3000/api/ops/proposals \
  -H "Content-Type: application/json" \
  -d '{
    "title": "string (required)",
    "description": "string (required)",
    "auto_approve": "boolean (optional)",
    "insight_id": "string (optional)",
    "trigger_id": "string (optional)",
    "created_by": "string (optional)",
    "steps": [
      {
        "step_kind_id": "string (required)",
        "parameters": "object (optional)"
      }
    ]
  }'
```

**Response (201 Created):**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "title": "string",
    "description": "string",
    "status": "pending",
    "auto_approve": "boolean",
    "created_at": "timestamp",
    "updated_at": "timestamp",
    "insight_id": "uuid" | null,
    "trigger_id": "uuid" | null,
    "mission_id": "uuid",
    "created_by": "string"
  }
}
```

#### List Proposals
```bash
# List all proposals
curl http://localhost:3000/api/ops/proposals

# List with filtering
curl http://localhost:3000/api/ops/proposals?status=pending

# List with pagination
curl http://localhost:3000/api/ops/proposals?limit=10&offset=0
```

#### Get Proposal
```bash
# Get specific proposal by ID
curl http://localhost:3000/api/ops/proposals/<PROPOSAL_ID>
```

### Steps

#### Claim Step
```bash
# Worker claims an available step for execution
curl -X POST http://localhost:3000/api/ops/steps/<STEP_ID>/claim \
  -H "Content-Type: application/json" \
  -d '{
    "step_id": "string",
    "worker_id": "string",
    "priority": "number (optional)"
  }'
```

**Response (201 Claimed):**
```json
{
  "success": true,
  "data": {
    "step": {
      "id": "uuid",
      "step_kind_id": "string",
      "mission_id": "uuid",
      "status": "running",
      "worker_id": "string",
      "priority": "number",
      "claimed_at": "timestamp",
      "parameters": {},
      "reserved_by": "string"
    }
  }
}
```

#### Execute Step
```bash
# Worker reports step execution result
curl -X POST http://localhost:3000/api/ops/steps/<STEP_ID>/complete \
  -H "Content-Type: application/json" \
  -d '{
    "success": "boolean (required)",
    "output": "string (optional)",
    "error": "string (optional)"
  }'
```

**Response (200 OK):**
```json
{
  "success": true
}
```

#### Complete Mission
```bash
# Worker completes a mission by marking final step as complete
curl -X POST http://localhost:3000/api/ops/steps/<STEP_ID>/finalize \
  -H "Content-Type: application/json"
```

---

## Database Schema

The control plane uses PostgreSQL for persistence with the following schema:

### Tables

#### proposals
Stores proposal data including:
- `id` (UUID) - Primary key
- `title` (TEXT) - Proposal title
- `description` (TEXT) - Proposal description
- `status` (TEXT) - pending, approved, rejected, started, completed
- `auto_approve` (BOOLEAN) - Auto-approval setting
- `insight_id` (UUID) - Associated insight (for ML-generated proposals)
- `trigger_id` (UUID) - Associated trigger (for automated proposals)
- `created_by` (TEXT) - Who created the proposal
- `created_at` (TIMESTAMP) - Creation time
- `updated_at` (TIMESTAMP) - Last update time
- `approved_at` (TIMESTAMP) - Approval time (null if auto-approved)
- `rejected_at` (TIMESTAMP) - Rejection time (null if approved)
- `rejected_by` (TEXT) - Who rejected the proposal
- `rejection_reason` (TEXT) - Reason for rejection
- `mission_id` (UUID) - Associated mission (auto-created for approved proposals)
- `completed_at` (TIMESTAMP) - Completion time (null until mission completes)

#### missions
Stores mission data including:
- `id` (UUID) - Primary key
- `proposal_id` (UUID) - Associated proposal
- `status` (TEXT) - pending, started, completed, failed
- `created_at` (TIMESTAMP) - Creation time (auto-created when proposal approved)
- `updated_at` (TIMESTAMP) - Last update time
- `completed_at` (TIMESTAMP) - Completion time

#### steps
Stores step execution data including:
- `id` (UUID) - Primary key
- `mission_id` (UUID) - Associated mission
- `step_kind_id` (UUID) - Foreign key to step_kinds table
- `status` (TEXT) - queued, running, completed, failed
- `worker_id` (UUID) - Worker who claimed this step
- `parameters` (JSONB) - Step execution parameters (if any)
- `output` (TEXT) - Step execution output (if any)
- `error` (TEXT) - Error message (if execution failed)
- `reserved_by` (UUID) - Worker who reserved this step (claimed vs reserved for gated steps)
- `claimed_at` (TIMESTAMP) - When step was claimed by worker
- `started_at` (TIMESTAMP) - When step started executing
- `completed_at` (TIMESTAMP) - When step completed execution
- `failed_at` (TIMESTAMP) - When step failed (null if completed)

#### step_kinds
Defines available step types including:
- `id` (UUID) - Primary key
- `name` (TEXT) - Step type name (e.g., "draft_tweet", "crawl")
- `description` (TEXT) - Description of step type
- `gate_limit` (INTEGER) - Max executions allowed in gate period (0 = unlimited)
- `gate_period_seconds` (INTEGER) - Gate period in seconds (default: 86400 = 1 day)
- `gate_current` (INTEGER) - Current executions in current gate period
- `gate_resets_at` (TIMESTAMP) - When gate period will reset
- `created_at` (TIMESTAMP) - Creation time
- `updated_at` (TIMESTAMP) - Last update time

Step types currently available:
- **draft_tweet** - Generate tweet content via LLM
- **post_tweet** - Post generated tweet to X/Twitter
- **crawl** - Web crawling and data extraction
- **analyze** - Data analysis and insights generation
- **write_content** - Long-form content creation
- **diagnose** - Root cause analysis and troubleshooting
- **roundtable** - Multi-agent consensus protocol

#### events
Tracks system events including:
- `id` (UUID) - Primary key
- `event_type` (TEXT) - Type of event (proposal_created, proposal_approved, step_claimed, step_completed, step_failed, mission_completed, mission_failed)
- `proposal_id` (UUID) - Associated proposal (if applicable)
- `step_id` (UUID) - Associated step (if applicable)
- `mission_id` (UUID) - Associated mission (if applicable)
- `data` (JSONB) - Event data (additional context)
- `created_at` (TIMESTAMP) - When event occurred

Event types:
- **proposal_created** - New proposal created
- **proposal_approved** - Proposal approved (manual or auto)
- **proposal_rejected** - Proposal rejected
- **proposal_started** - Mission started (proposal approved)
- **proposal_completed** - Mission completed (all steps finished)
- **proposal_failed** - Mission failed (any step failed)
- **step_claimed** - Step claimed by worker
- **step_completed** - Step completed successfully
- **step_failed** - Step execution failed
- **mission_started** - Mission started (first step claimed)
- **mission_completed** - Mission completed (all steps done)
- **mission_failed** - Mission failed (any step failed)

#### worker_heartbeats
Tracks worker activity including:
- `id` (UUID) - Primary key
- `worker_id` (TEXT) - Worker identifier
- `last_heartbeat` (TIMESTAMP) - Last heartbeat time
- `created_at` (TIMESTAMP) - Worker registration time

Workers send heartbeats every 30 seconds to:
- Indicate they're alive and ready for work
- Allow control plane to detect inactive workers
- Provide last activity timestamp for monitoring

---

## Executors

The control plane includes 7 executors for different task types:

### draft_tweet
Generates tweet content via LLM.

**Input:**
```json
{
  "topic": "string (required)",
  "style": "string (optional)",
  "tone": "string (optional)"
}
```

**Output:**
```json
{
  "success": true,
  "output": "string"
}
```

### post_tweet
Posts generated tweet to X/Twitter.

**Input:**
```json
{
  "tweet_id": "string (required)",
  "media_ids": "array of strings (optional)"
}
```

**Output:**
```json
{
  "success": true
}
```

### crawl
Web crawling and data extraction.

**Input:**
```json
{
  "target_url": "string (required)",
  "depth": "number (optional, default: 2)",
  "max_pages": "number (optional, default: 10)"
}
```

**Output:**
```json
{
  "success": true,
  "data": {
    "url": "string",
    "title": "string",
    "content": "string",
    "excerpt": "string"
  }
}
```

### analyze
Data analysis and insights generation.

**Input:**
```json
{
  "data": "any[] (required)",
  "focus": "string (optional)"
}
```

**Output:**
```json
{
  "success": true,
  "data": {
    "insights": [
      {
        "metric": "string",
        "value": "any" | "number"
      }
    ]
  }
}
```

### write_content
Long-form content creation (articles, blog posts, reports).

**Input:**
```json
{
  "topic": "string (required)",
  "format": "string (optional)",
  "style": "string (optional)",
  "length": "number (optional)"
}
```

**Output:**
```json
{
  "success": true,
  "output": "string"
}
```

### diagnose
Root cause analysis and troubleshooting.

**Input:**
```json
{
  "error": "string (required)",
  "logs": "array of strings (optional)",
  "context": "string (optional)"
}
```

**Output:**
```json
{
  "success": true,
  "output": "string"
}
```

### roundtable
Multi-agent consensus protocol for decision-making.

**Input:**
```json
{
  "topic": "string (required)",
  "agents": [
    {
      "name": "string",
      "vote": "agree" | "disagree" | "disagree" (optional)
    }
  ],
  "threshold": "number (optional, default: 3)" - Votes needed for consensus
}
```

**Output:**
```json
{
  "success": true,
  "consensus": "string",
  "votes": "number"
}
```

---

## Worker Architecture

Workers poll the control plane for available steps via the `/api/ops/steps/claim` endpoint with heartbeats.

### Worker Polling Flow

1. **Worker sends heartbeat** every 30 seconds
2. **Control plane marks worker as active** (updates last_heartbeat)
3. **Worker claims step** when available
4. **Worker executes step** and reports result
5. **Worker completes mission** when all steps done
6. **Control plane updates proposal status** based on step results

### Step Execution Lifecycle

```
queued → running → completed
  ↓          ↓
  ↓          ↓
```

**Status Transitions:**
- **queued**: Step is available, waiting for worker to claim
- **running**: Worker has claimed step, executing it
- **completed**: Worker finished step successfully
- **failed**: Step execution failed (error reported)

### Gating Logic

Steps can be rate-limited to prevent abuse:

```json
{
  "step_kind_id": "draft_tweet",
  "gate_limit": 10,
  "gate_period_seconds": 60
}

{
  "step_kind_id": "post_tweet",
  "gate_limit": 50,
  "gate_period_seconds": 60
}

{
  "step_kind_id": "crawl",
  "gate_limit": 0
}
```

**Gate Behavior:**
- **gate_limit = 0**: Unlimited executions
- **gate_limit > 0**: Maximum executions per gate period
- **gate_period_seconds**: Time window for limit
- **gate_current**: Increments with each execution
- **gate_resets_at**: Resets counter when period ends

**Example:**
If `gate_limit` = 10 and `gate_period_seconds` = 60:
- Worker can execute `draft_tweet` up to 10 times per hour
- After 60 seconds, `gate_current` resets to 0
- Worker must wait for next gate period to execute again

---

## Production Deployment

### Docker Build

```bash
# Build optimized production image
docker build -t voxyz-control-plane -f Dockerfile

# Tag image
docker tag voxyz-control-plane:latest YOUR_REGISTRY/voxyz-control-plane:latest

# Push to registry
docker push YOUR_REGISTRY/voxyz-control-plane:latest
```

### Kubernetes Deployment

The control plane is deployed via Kubernetes with the following specifications:

**Replicas:** 3
**Load Balancer:** Kubernetes Service (external access)
**Resource Limits:** 512Mi memory, 500m CPU per replica
**Health Checks:** `/api/health` endpoint every 30s
**Liveness Probes:** `/api/health` endpoint with 10s initial delay

### Environment Variables

Production environment variables are injected via Kubernetes ConfigMaps:

```yaml
env:
  - name: DATABASE_URL
    valueFrom:
      secretKeyRef: voxyz-db-connection
  - name: API_KEY
    valueFrom:
      secretKeyRef: voxyz-api-key
```

### Monitoring

The control plane exposes metrics for monitoring:

- **Health Endpoint:** `/api/health` - Returns `{"status":"healthy","database":"connected"}`
- **Heartbeat Endpoint:** `/api/ops/heartbeat` - Workers send every 30s
- **Prometheus Metrics:** Available for scraping on `/api/health` endpoint

---

## Troubleshooting

### Connection Issues

**Problem:** Cannot connect to PostgreSQL database

**Symptoms:**
- API returns `{"status":"healthy","database":"connected"}` but queries fail
- Worker logs show connection errors

**Solutions:**
1. Check `DATABASE_URL` environment variable
   - Ensure format: `postgresql://user:password@host:port/database`
   - Verify `DB_HOST` and `DB_PORT` match PostgreSQL service
   - For Docker: Use `localhost:5432` (default)
   - For Kubernetes: Use service name `voxyz-postgres`

2. Verify PostgreSQL is running
   ```bash
   docker ps | grep postgres
   kubectl get pods -n voxyz | grep postgres
   ```

3. Check database logs
   ```bash
   docker logs voxyz-postgres | grep "error\|ERROR\|FATAL"
   kubectl logs -n voxyz-db | grep "error\|ERROR\|FATAL"
   ```

4. Test database connection
   ```bash
   psql $DATABASE_URL
   ```

### API Validation Errors

**Problem:** `{"success":false,"error":"invalid input syntax for type uuid: \"draft_tweet\""}`

**Solutions:**
1. Check step_kind_id exists in `step_kinds` table
   ```bash
   docker exec voxyz-db psql -U voxyz -c "SELECT * FROM step_kinds WHERE name = 'draft_tweet'"
   ```

2. Use valid step_kind_id values
   Valid values: `draft_tweet`, `post_tweet`, `crawl`, `analyze`, `write_content`, `diagnose`, `roundtable`

3. Ensure validation logic is updated
   - Control plane must be rebuilt after code changes
   - Restart control plane container

### Worker Issues

**Problem:** Worker not claiming steps

**Symptoms:**
- Worker logs show no step claims
- Steps remain in `queued` status

**Solutions:**
1. Check worker logs
   ```bash
   docker logs voxyz-worker | tail -50
   ```

2. Check control plane logs
   ```bash
   docker logs voxyz-control-plane | grep -iE "step.*claim|available.*step"
   ```

3. Verify worker heartbeat
   ```bash
   curl http://localhost:3000/api/ops/heartbeat
   ```

4. Check if steps are available
   ```bash
   curl http://localhost:3000/api/ops/steps?status=queued
   ```

5. Verify worker configuration
   ```bash
   docker exec voxyz-worker env | grep -iE "VOXYZ_API_URL|API_KEY|WORKER_ID"
   ```

### Health Check Failing

**Problem:** Health check returns HTTP 200 but Docker PS shows `unhealthy`

**Solutions:**
1. Check health check configuration
   - Docker Compose: Check `healthcheck` section in docker-compose.yml
   - Kubernetes: Check `livenessProbe` configuration in deployment.yaml
   - Verify health endpoint is returning correct JSON response
   - Ensure `status` field exists and has correct value

2. Check container logs
   ```bash
   docker logs voxyz-control-plane | grep -iE "health|ERROR\|FATAL\|exit"
   ```

3. Check Docker PS output
   ```bash
   docker ps --format "table {{.Names}}\t{{.Status}}"
   ```
   - Look for health status in actual output vs stale timestamp

### Build Errors

**Problem:** TypeScript compilation fails with type errors

**Solutions:**
1. Check TypeScript version
   ```bash
   npx tsc --version
   ```

2. Check type errors
   ```bash
   npx tsc --noEmit
   ```

3. Fix type errors in source code
   - Update types in affected files
   - Restart build process

4. Clean Next.js cache
   ```bash
   rm -rf .next
   npm run build
   ```

---

## Security

### API Authentication

All API endpoints require an API key for access:

```bash
curl -X POST http://localhost:3000/api/ops/proposals \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: test-api-key" \
  -d '{...}'
```

**Production Configuration:**
- Change `API_KEY` to a strong, randomly generated secret
- Store API key in Kubernetes Secret (voxyz-api-key)
- Inject Secret into worker pods via environment variable

### Database Security

- **Connection:** Use SSL for production PostgreSQL connections
- **Authentication:** Use strong passwords stored in Kubernetes Secrets (voxyz-db-connection)
- **Network:** Kubernetes NetworkPolicies to restrict inter-service communication
- **RBAC:** Enable Role-Based Access Control (if required)

### Secrets Management

Kubernetes Secrets for production:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: voxyz-api-key
type: Opaque
stringData:
  api-key: YOUR_PRODUCTION_API_KEY

---

apiVersion: v1
kind: Secret
metadata:
  name: voxyz-db-connection
type: Opaque
stringData:
  db-url: postgresql://voxyz:voxyz_secret@voxyz-postgres:5432/voxyz
```

### Network Security

- Use Kubernetes NetworkPolicies to restrict inter-service communication
- Allow control plane to access only PostgreSQL and worker can access only control plane
- Configure ingress for external access with SSL/TLS

---

## Performance

### Resource Requirements

**Development:**
- CPU: 500m per replica
- Memory: 512Mi per replica
- Database: 1 replica (PostgreSQL)

**Production:**
- CPU: 500m per replica (control plane)
- Memory: 1Gi per replica (control plane)
- Workers: 250m per replica (6 total)
- Database: 2Gi per replica (PostgreSQL)
- Network: 1Gbps per service (control plane)
- Storage: 20Gi per service

### Throughput Targets

**Control Plane:** 100 proposals per second
**Workers:** 10 steps per second (1.67 steps per worker)
**Database:** 1000 queries per second

---

## Testing

### Unit Tests

Run unit tests for core business logic:

```bash
npm test
```

### Integration Tests

Test end-to-end workflow:

1. **Create Proposal**
   ```bash
   curl -X POST http://localhost:3000/api/ops/proposals \
     -H "Content-Type: application/json" \
     -d '{
       "title": "Integration Test Proposal",
       "description": "Testing full workflow",
       "auto_approve": true,
       "steps": [{
         "step_kind_id": "crawl",
         "parameters": {
           "target_url": "https://example.com"
         }
       }]
     }'
   ```

2. **Verify Proposal Created**
   ```bash
   PROPOSAL_ID=$(curl -s http://localhost:3000/api/ops/proposals | jq -r '.id')
   echo "✅ Proposal ID: $PROPOSAL_ID"
   ```

3. **Verify Mission Created**
   ```bash
   curl -s http://localhost:3000/api/ops/proposals/$PROPOSAL_ID | jq -r '.mission_id'
   echo "✅ Mission ID: $MISSION_ID"
   ```

4. **Claim Step**
   ```bash
   STEP_ID=$(curl -s http://localhost:3000/api/ops/steps | jq -r '.[0].id')
   curl -X POST http://localhost:3000/api/ops/steps/$STEP_ID/claim \
     -H "Content-Type: application/json" \
     -d '{"step_id":"'"$STEP_ID"'","worker_id":"test-worker","priority":1}'
   echo "✅ Step claimed"
   ```

5. **Execute Step**
   ```bash
   curl -X POST http://localhost:3000/api/ops/steps/$STEP_ID/complete \
     -H "Content-Type: application/json" \
     -d '{"success": true}'
   echo "✅ Step executed"
   ```

6. **Complete Mission**
   ```bash
   curl -X POST http://localhost:3000/api/ops/steps/$STEP_ID/finalize \
     -H "Content-Type: application/json"
   echo "✅ Mission completed"
   ```

7. **Verify Database State**
   ```bash
   docker exec voxyz-db psql -U voxyz -c "\dt" | grep -iE "proposals|missions|steps|events|worker_heartbeats"
   echo "✅ Database verified"
   ```

8. **Check Worker Logs**
   ```bash
   docker logs voxyz-worker | tail -20
   echo "✅ Worker logs checked"
   ```

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines on how to contribute to Voxyz.

---

## License

MIT License - See [LICENSE.md](LICENSE.md) for details.

---

## Support

For issues, questions, or contributions:
- Create an issue on [GitHub](https://github.com/richginz/voxyz-control-plane/issues)
- Contact maintainers

---

## Version

Current version: 1.0.0

**Last Updated:** 2025-02-08

---

## Acknowledgments

Built with Next.js 14.2.35, TypeScript 5.1, PostgreSQL 15.
