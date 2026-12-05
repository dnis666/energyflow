#!/bin/sh
# Docker Desktop resolves host.docker.internal / host-gateway aliases to an IPv6 address the
# container cannot reach as well as to IPv4. Keep only IPv4 entries for upstream hosts so nginx
# does not mark peers down after "Network unreachable" errors.
set -eu
for var in FINANCIAL_UPSTREAM ENERGY_UPSTREAM COMMERCIAL_UPSTREAM INTELLIGENCE_UPSTREAM WEB_UPSTREAM; do
  eval "target=\${$var:-}"
  host=${target%:*}
  [ -n "$host" ] || continue
  grep -q "[[:space:]]$host\$" /etc/hosts 2>/dev/null || grep -q "[[:space:]]$host[[:space:]]" /etc/hosts 2>/dev/null || continue
  v4=$(getent ahostsv4 "$host" | awk 'NR==1{print $1}')
  [ -n "$v4" ] || continue
  grep -v "[[:space:]]$host\([[:space:]]\|\$\)" /etc/hosts > /tmp/hosts.new
  echo "$v4 $host" >> /tmp/hosts.new
  cat /tmp/hosts.new > /etc/hosts
  echo "prefer-ipv4: $host -> $v4"
done
