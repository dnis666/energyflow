terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
    tls = { source = "hashicorp/tls", version = "~> 4.0" }
  }
  # Remote state is intentionally not configured: this is a reference architecture and
  # must not be applied without explicit authorization (see docs/architecture/deployment.md).
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "energyflow", Environment = "prod", ManagedBy = "terraform" }
  }
}

variable "region" {
  type    = string
  default = "sa-east-1"
}

locals {
  name     = "energyflow-prod"
  services = ["financial-service", "energy-trading-service", "commercial-service", "intelligence-service"]
  azs      = ["sa-east-1a", "sa-east-1b", "sa-east-1c"]
}

module "network" {
  source = "../../modules/network"
  name   = local.name
  cidr   = "10.40.0.0/16"
  azs    = local.azs
}

module "eks" {
  source              = "../../modules/eks"
  name                = local.name
  kubernetes_version  = "1.33"
  subnet_ids          = module.network.private_subnet_ids
  node_instance_types = ["m7g.large"]
  node_min            = 3
  node_max            = 9
}

module "data" {
  source                    = "../../modules/data"
  name                      = local.name
  vpc_id                    = module.network.vpc_id
  subnet_ids                = module.network.data_subnet_ids
  allowed_security_group_id = module.eks.cluster_security_group_id
  db_instance_class         = "db.m7g.large"
  redis_node_type           = "cache.m7g.large"
}

module "messaging" {
  source                    = "../../modules/messaging"
  name                      = local.name
  vpc_id                    = module.network.vpc_id
  subnet_ids                = module.network.private_subnet_ids
  allowed_security_group_id = module.eks.cluster_security_group_id
  broker_instance_type      = "kafka.m7g.large"
  kafka_version             = "3.8.x"
}

module "security" {
  source            = "../../modules/security"
  name              = local.name
  services          = local.services
  oidc_provider_arn = module.eks.oidc_provider_arn
  oidc_provider_url = module.eks.oidc_provider_url
  msk_cluster_arn   = module.messaging.cluster_arn
  artifacts_bucket  = module.data.artifacts_bucket
}

output "cluster_name" { value = module.eks.cluster_name }
output "postgres_endpoint" { value = module.data.postgres_endpoint }
output "redis_endpoint" { value = module.data.redis_primary_endpoint }
output "kafka_bootstrap" { value = module.messaging.bootstrap_brokers_iam }
output "ecr_repositories" { value = module.security.ecr_repositories }
