# Multica — HealthyCo Project Task Manager

> Task management for the HealthyCo Referral Processing interview prototype.

| Field | Value |
|-------|-------|
| **Frontend** | https://79.76.44.246 |
| **Backend** | http://79.76.44.246:8080 |
| **Project ID** | `f4f52877-4491-4434-a789-f0d0e8aec056` |
| **SSH** | `ssh -i ~/.ssh/multica-oracle ubuntu@79.76.44.246` |
| **Login Code** | `ssh -i ~/.ssh/multica-oracle ubuntu@79.76.44.246 "docker logs multica-backend-1 2>&1 \| grep 'Verification code' \| tail -1"` |

---

## Issues

### Hour 1: Project Setup + GLM-OCR Integration

| ID | Title | Status |
|----|-------|--------|
| MUL-5 | Initialize Next.js project with Shadcn/ui | `todo` |
| MUL-7 | Set up GLM-OCR API integration | `todo` |
| MUL-9 | Create Zod schemas for extraction | `todo` |

### Hour 2: Confidence Scoring + Validation

| ID | Title | Status |
|----|-------|--------|
| MUL-6 | Implement composite confidence scorer | `todo` |
| MUL-8 | Add business rule validation | `todo` |

### Hour 3: Eval Harness

| ID | Title | Status |
|----|-------|--------|
| MUL-10 | Build eval harness (types, harness, metrics) | `todo` |
| MUL-12 | Create golden dataset (10 examples) | `todo` |

### Hour 4: UI + Polish

| ID | Title | Status |
|----|-------|--------|
| MUL-14 | Build upload UI and extraction result display | `todo` |
| MUL-11 | Add field editing and Post to NetSuite button | `todo` |

### Skill Adaptation

| ID | Title | Status |
|----|-------|--------|
| MUL-15 | Populate scaffold Knowledge docs (development.md, infra.md, eval.md) | `todo` |
| MUL-16 | Adapt @commit skill for Pit 1 project | `done` |
| MUL-17 | Adapt @create-pr skill for Pit 1 project | `done` |
| MUL-18 | Adapt @plan skill for Pit 1 project | `todo` |
| MUL-19 | Adapt @eval skill for Pit 1 project | `todo` |
| MUL-20 | Adapt @review skill for Pit 1 project | `todo` |
| MUL-21 | Adapt @verify skill for Pit 1 project | `todo` |
| MUL-22 | Smoke test adapted @commit and @create-pr skills | `todo` |
| MUL-23 | Simplify @verify skill for Pit 1 project | `todo` |

### Hour 5: Demo Prep

| ID | Title | Status |
|----|-------|--------|
| MUL-13 | Run eval harness and write README | `todo` |

---

## Commands

### Issue Workflow

```bash
# Assign + start work on an issue
multica issue assign MUL-5 --agent claude --output json
multica issue status MUL-5 in_progress --output json

# Check progress
multica issue get MUL-5 --output json
multica issue runs MUL-5 --output json
multica issue run-messages MUL-5 --output json

# Complete
multica issue status MUL-5 done --output json

# Cancel + rerun stuck task
multica issue cancel-task MUL-5 --output json
multica issue rerun MUL-5 --output json
```

### Project Queries

```bash
# List all issues with status
multica issue list --output json | jq '.issues[] | select(.project_id == "f4f52877-4491-4434-a789-f0d0e8aec056") | "\(.identifier): \(.status) - \(.title)"'

# Start next todo item
multica issue list --output json | jq -r '.issues[] | select(.project_id == "f4f52877-4491-4434-a789-f0d0e8aec056" and .status == "todo") | .identifier' | head -1 | xargs -I {} sh -c 'multica issue assign {} --agent claude --output json && multica issue status {} in_progress --output json'
```

### Server

```bash
# Health check
curl http://79.76.44.246:8080/health

# Restart
ssh -i ~/.ssh/multica-oracle ubuntu@79.76.44.246 "cd multica && docker compose -f docker-compose.selfhost.yml restart"

# Logs
ssh -i ~/.ssh/multica-oracle ubuntu@79.76.44.246 "docker logs -f multica-backend-1"

# Daemon
multica daemon status
multica daemon start
multica daemon stop
```

---

## Status Transitions

`todo` → `in_progress` → `done`

| From | To | Command |
|------|-----|--------|
| `todo` | `in_progress` | `multica issue status <id> in_progress` |
| `in_progress` | `done` | `multica issue status <id> done` |
| `done` | `todo` | `multica issue status <id> todo` (reopen) |

**Note:** Assigning an agent does NOT change status. You must explicitly move to `in_progress`.
