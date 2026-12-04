#!/usr/bin/env python3
"""Generates the Kustomize base for EnergyFlow (python3 generate.py). Output is committed."""
import json
import os
import re

SERVICES = [
    # name, port, liveness, readiness, replicas, cpu, mem request, mem limit, runtime
    ("financial-service", 8081, "/actuator/health/liveness", "/actuator/health/readiness", 3, "500m", "768Mi", "1536Mi", "jvm"),
    ("energy-trading-service", 8082, "/actuator/health/liveness", "/actuator/health/readiness", 2, "500m", "768Mi", "1536Mi", "jvm"),
    ("commercial-service", 8083, "/health", "/health/ready", 2, "250m", "256Mi", "512Mi", "node"),
    ("intelligence-service", 8084, "/health", "/health/ready", 2, "250m", "256Mi", "512Mi", "node"),
    ("api-gateway", 8080, "/gateway/health", "/gateway/health", 2, "100m", "64Mi", "128Mi", "nginx"),
    ("web", 8080, "/", "/", 2, "50m", "32Mi", "64Mi", "nginx"),
]


def to_yaml(value, indent=0):
    pad = "  " * indent
    if isinstance(value, dict):
        if not value:
            return "{}"
        lines = []
        for k, v in value.items():
            if isinstance(v, (dict, list)) and v:
                lines.append(f"{pad}{k}:\n{to_yaml(v, indent + 1)}")
            else:
                lines.append(f"{pad}{k}: {scalar(v)}")
        return "\n".join(lines)
    if isinstance(value, list):
        if not value:
            return "[]"
        lines = []
        for item in value:
            if isinstance(item, dict) and item:
                body = to_yaml(item, indent + 1).lstrip()
                lines.append(f"{pad}- {body}")
            else:
                lines.append(f"{pad}- {scalar(item)}")
        return "\n".join(lines)
    return scalar(value)


def scalar(v):
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return str(v)
    if v == {}:
        return "{}"
    if v == []:
        return "[]"
    s = str(v)
    if s == "" or re.search(r"[:#{}\[\],&*?|<>=!%@`'\"]", s) or s.strip() != s or s.lower() in ("true", "false", "yes", "no", "null") or re.fullmatch(r"[0-9.]+", s):
        return json.dumps(s)
    return s


def build():
    files = {}
    for name, port, live, ready, reps, cpu, mem, memlim, kind in SERVICES:
        labels = {"app.kubernetes.io/name": name, "app.kubernetes.io/part-of": "energyflow"}
        env_from = [{"configMapRef": {"name": "energyflow-common"}}]
        if name not in ("api-gateway", "web"):
            env_from.append({"secretRef": {"name": f"{name}-secrets"}})
        container = {
            "name": name,
            "image": f"ghcr.io/energyflow/{name}:latest",
            "imagePullPolicy": "IfNotPresent",
            "ports": [{"name": "http", "containerPort": port}],
            "envFrom": env_from,
            "resources": {"requests": {"cpu": cpu, "memory": mem}, "limits": {"memory": memlim}},
            "startupProbe": {"httpGet": {"path": live, "port": "http"}, "periodSeconds": 5, "failureThreshold": 36},
            "livenessProbe": {"httpGet": {"path": live, "port": "http"}, "periodSeconds": 10, "failureThreshold": 3},
            "readinessProbe": {"httpGet": {"path": ready, "port": "http"}, "periodSeconds": 5, "failureThreshold": 3},
            "securityContext": {"allowPrivilegeEscalation": False, "readOnlyRootFilesystem": True, "runAsNonRoot": True, "capabilities": {"drop": ["ALL"]}},
            "volumeMounts": [{"name": "tmp", "mountPath": "/tmp"}],
        }
        volumes = [{"name": "tmp", "emptyDir": {}}]
        if kind == "jvm":
            container["env"] = [{"name": "JAVA_TOOL_OPTIONS", "value": "-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError"}]
        if kind == "nginx":
            for vol, path in (("nginx-cache", "/var/cache/nginx"), ("nginx-run", "/var/run"), ("nginx-conf", "/etc/nginx/conf.d")):
                container["volumeMounts"].append({"name": vol, "mountPath": path})
                volumes.append({"name": vol, "emptyDir": {}})
        metrics_path = "/actuator/prometheus" if kind == "jvm" else "/metrics"
        docs = [
            {"apiVersion": "v1", "kind": "ServiceAccount", "metadata": {"name": name, "labels": labels}},
            {"apiVersion": "apps/v1", "kind": "Deployment", "metadata": {"name": name, "labels": labels}, "spec": {
                "replicas": reps, "revisionHistoryLimit": 5,
                "selector": {"matchLabels": {"app.kubernetes.io/name": name}},
                "strategy": {"type": "RollingUpdate", "rollingUpdate": {"maxUnavailable": 0, "maxSurge": 1}},
                "template": {
                    "metadata": {"labels": labels, "annotations": {"prometheus.io/scrape": "true", "prometheus.io/port": str(port), "prometheus.io/path": metrics_path}},
                    "spec": {
                        "serviceAccountName": name,
                        "terminationGracePeriodSeconds": 45,
                        "securityContext": {"runAsNonRoot": True, "runAsUser": 10001, "fsGroup": 10001, "seccompProfile": {"type": "RuntimeDefault"}},
                        "topologySpreadConstraints": [{"maxSkew": 1, "topologyKey": "topology.kubernetes.io/zone", "whenUnsatisfiable": "ScheduleAnyway", "labelSelector": {"matchLabels": {"app.kubernetes.io/name": name}}}],
                        "containers": [container],
                        "volumes": volumes,
                    },
                },
            }},
            {"apiVersion": "v1", "kind": "Service", "metadata": {"name": name, "labels": labels}, "spec": {"selector": {"app.kubernetes.io/name": name}, "ports": [{"name": "http", "port": port, "targetPort": "http"}]}},
            {"apiVersion": "policy/v1", "kind": "PodDisruptionBudget", "metadata": {"name": name}, "spec": {"minAvailable": 1, "selector": {"matchLabels": {"app.kubernetes.io/name": name}}}},
        ]
        if name != "web":
            docs.append({"apiVersion": "autoscaling/v2", "kind": "HorizontalPodAutoscaler", "metadata": {"name": name}, "spec": {
                "scaleTargetRef": {"apiVersion": "apps/v1", "kind": "Deployment", "name": name},
                "minReplicas": reps, "maxReplicas": reps * 4,
                "metrics": [{"type": "Resource", "resource": {"name": "cpu", "target": {"type": "Utilization", "averageUtilization": 65}}}],
                "behavior": {"scaleDown": {"stabilizationWindowSeconds": 300}},
            }})
        files[f"{name}.yaml"] = docs

    files["config.yaml"] = [{"apiVersion": "v1", "kind": "ConfigMap", "metadata": {"name": "energyflow-common"}, "data": {
        "OIDC_ISSUER": "https://auth.energyflow.example/realms/energyflow",
        "OIDC_JWKS_URI": "https://auth.energyflow.example/realms/energyflow/protocol/openid-connect/certs",
        "KAFKA_BOOTSTRAP_SERVERS": "kafka:9092",
        "OTEL_EXPORTER_OTLP_ENDPOINT": "http://otel-collector:4318",
        "FINANCIAL_UPSTREAM": "financial-service:8081",
        "ENERGY_UPSTREAM": "energy-trading-service:8082",
        "COMMERCIAL_UPSTREAM": "commercial-service:8083",
        "INTELLIGENCE_UPSTREAM": "intelligence-service:8084",
        "WEB_UPSTREAM": "web:8080",
        "FINANCIAL_API_URL": "http://financial-service:8081",
        "ENERGY_API_URL": "http://energy-trading-service:8082",
        "COMMERCIAL_API_URL": "http://commercial-service:8083",
    }}]

    policies = [
        {"apiVersion": "networking.k8s.io/v1", "kind": "NetworkPolicy", "metadata": {"name": "default-deny-ingress"}, "spec": {"podSelector": {}, "policyTypes": ["Ingress"]}},
        {"apiVersion": "networking.k8s.io/v1", "kind": "NetworkPolicy", "metadata": {"name": "allow-api-gateway"}, "spec": {
            "podSelector": {"matchLabels": {"app.kubernetes.io/name": "api-gateway"}}, "policyTypes": ["Ingress"], "ingress": [{"ports": [{"port": 8080}]}]}},
    ]
    for name, port, *_ in SERVICES:
        if name == "api-gateway":
            continue
        sources = [{"podSelector": {"matchLabels": {"app.kubernetes.io/name": "api-gateway"}}}]
        if name in ("financial-service", "energy-trading-service", "commercial-service"):
            sources.append({"podSelector": {"matchLabels": {"app.kubernetes.io/name": "intelligence-service"}}})
        sources.append({"namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "monitoring"}}})
        policies.append({"apiVersion": "networking.k8s.io/v1", "kind": "NetworkPolicy", "metadata": {"name": f"allow-{name}"}, "spec": {
            "podSelector": {"matchLabels": {"app.kubernetes.io/name": name}}, "policyTypes": ["Ingress"], "ingress": [{"from": sources, "ports": [{"port": port}]}]}})
    files["network-policies.yaml"] = policies

    os.makedirs("base", exist_ok=True)
    for fname, docs in files.items():
        with open(os.path.join("base", fname), "w") as fh:
            fh.write("\n---\n".join(to_yaml(d) for d in docs) + "\n")
    with open("base/kustomization.yaml", "w") as fh:
        fh.write("apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nnamespace: energyflow\nresources:\n" + "".join(f"  - {f}\n" for f in sorted(files)))


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    build()
