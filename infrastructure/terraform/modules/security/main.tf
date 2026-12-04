variable "name" { type = string }
variable "services" { type = list(string) }
variable "oidc_provider_arn" { type = string }
variable "oidc_provider_url" { type = string }
variable "msk_cluster_arn" { type = string }
variable "artifacts_bucket" { type = string }

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

resource "aws_secretsmanager_secret" "service" {
  for_each                = toset(var.services)
  name                    = "energyflow/prod/${each.value}"
  recovery_window_in_days = 7
}

resource "aws_ecr_repository" "service" {
  for_each             = toset(concat(var.services, ["api-gateway", "web"]))
  name                 = "energyflow/${each.value}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "KMS" }
}

resource "aws_iam_role" "service" {
  for_each = toset(var.services)
  name     = "${var.name}-${each.value}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = var.oidc_provider_arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = { StringEquals = { "${replace(var.oidc_provider_url, "https://", "")}:sub" = "system:serviceaccount:energyflow:${each.value}" } }
    }]
  })
}

resource "aws_iam_role_policy" "service" {
  for_each = toset(var.services)
  role     = aws_iam_role.service[each.value].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:Connect", "kafka-cluster:DescribeCluster"]
        Resource = var.msk_cluster_arn
      },
      {
        Effect   = "Allow"
        Action   = ["kafka-cluster:*Topic*", "kafka-cluster:ReadData", "kafka-cluster:WriteData", "kafka-cluster:AlterGroup", "kafka-cluster:DescribeGroup"]
        Resource = ["arn:aws:kafka:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:topic/${var.name}/*", "arn:aws:kafka:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:group/${var.name}/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject"]
        Resource = "arn:aws:s3:::${var.artifacts_bucket}/${each.value}/*"
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "service" {
  for_each          = toset(var.services)
  name              = "/energyflow/${var.name}/${each.value}"
  retention_in_days = 30
}

output "service_role_arns" { value = { for k, v in aws_iam_role.service : k => v.arn } }
output "ecr_repositories" { value = { for k, v in aws_ecr_repository.service : k => v.repository_url } }
