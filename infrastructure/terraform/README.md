# Terraform — AWS reference architecture

Reference only. **Nothing here has been applied**; it is validated with
`terraform init -backend=false && terraform validate` (CI job `terraform-validate`).
Applying it creates billable resources (EKS, RDS Multi-AZ, ElastiCache, MSK, NAT) and
requires explicit authorization plus a configured remote state backend.

| Module | Resources |
|---|---|
| `network` | VPC, public/private/data subnets in 3 AZs, IGW, NAT, route tables, VPC flow logs |
| `eks` | EKS cluster (private endpoint, KMS-encrypted secrets, audit logs), Graviton node group, IRSA OIDC provider |
| `data` | RDS PostgreSQL 17 Multi-AZ (managed master secret, PITR 14d, Performance Insights, pg_stat_statements), ElastiCache Redis (TLS, auth, failover), S3 artifacts bucket (KMS, versioning, lifecycle) |
| `messaging` | Amazon MSK (IAM auth, TLS, replication 3 / min ISR 2, auto-create off, JMX/node exporters, CloudWatch logs) |
| `security` | Secrets Manager secret per service, ECR repositories (immutable tags, scan on push), IRSA role per service with least-privilege MSK/S3 access, CloudWatch log groups |

The ALB is created by the AWS Load Balancer Controller from the Kubernetes `Ingress` in
`infrastructure/kubernetes/overlays/aws` (with WAF and ACM certificate annotations).
Secrets reach pods through External Secrets Operator (`ClusterSecretStore` → Secrets Manager).

```bash
cd infrastructure/terraform/envs/prod
docker run --rm -v "$PWD/../..:/tf" -w /tf/envs/prod hashicorp/terraform:latest init -backend=false
docker run --rm -v "$PWD/../..:/tf" -w /tf/envs/prod hashicorp/terraform:latest validate
```
