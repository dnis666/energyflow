# Runbook — failed deployment

1. Kubernetes keeps the previous ReplicaSet serving (`maxUnavailable: 0`, readiness gates). Check `kubectl rollout status deploy/<svc> -n energyflow`.
2. Roll back: `kubectl rollout undo deploy/<svc> -n energyflow`.
3. Flyway/Prisma migrations are forward-only and must be backward compatible with the previous release (expand → migrate → contract). If a migration failed midway, do not roll back the schema manually; fix forward.
4. Events: new event fields are additive; a rollback of a producer is safe for consumers that ignore unknown fields.
