#!/usr/bin/env python3
"""Prints Markdown tables from k6 summaries. Usage: report.py <label> [<label-to-compare>]"""
import csv
import json
import os
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
RUNS = ['read-steady', 'read-stress', 'write-mix', 'read-gateway']


def load(label, run):
    path = os.path.join(HERE, 'results', label, f'{run}.summary.json')
    if not os.path.exists(path):
        return None
    return json.load(open(path))['metrics']


def overall(m):
    d = m['http_req_duration']
    failed = m['http_req_failed']
    total = failed.get('passes', 0) + failed.get('fails', 0)
    return {
        'reqs': m['http_reqs']['count'],
        'rps': m['http_reqs']['rate'],
        'dropped': m.get('dropped_iterations', {}).get('count', 0),
        'err': failed['value'] * 100 if total else 0.0,
        'p50': d['med'], 'p95': d['p(95)'], 'p99': d['p(99)'], 'max': d['max'],
    }


def endpoints(m):
    out = {}
    for k, v in m.items():
        if k.startswith('http_req_duration{name:'):
            out[k.split('name:')[1].rstrip('}')] = v
    return out


def fmt(x):
    return f'{x:,.1f}'


def summary_table(labels):
    print('| Run | Label | Requests | Achieved req/s | Dropped iterations | Errors | p50 ms | p95 ms | p99 ms | max ms |')
    print('|---|---|---|---|---|---|---|---|---|---|')
    for run in RUNS:
        for label in labels:
            m = load(label, run)
            if not m:
                continue
            o = overall(m)
            print(f"| {run} | {label} | {o['reqs']:,} | {fmt(o['rps'])} | {o['dropped']:,} | {o['err']:.2f}% | "
                  f"{fmt(o['p50'])} | {fmt(o['p95'])} | {fmt(o['p99'])} | {fmt(o['max'])} |")


def endpoint_table(labels, run):
    per = {label: endpoints(load(label, run) or {}) for label in labels}
    names = sorted({n for e in per.values() for n in e}, key=lambda n: -per[labels[0]].get(n, {}).get('p(95)', 0))
    head = ' | '.join(f'{l} p50 | {l} p95' for l in labels)
    print(f'| Endpoint | {head} |')
    print('|---' * (1 + 2 * len(labels)) + '|')
    for n in names:
        cells = []
        for l in labels:
            v = per[l].get(n)
            cells += [fmt(v['med']), fmt(v['p(95)'])] if v else ['—', '—']
        print(f"| {n} | {' | '.join(cells)} |")


def capacity_table(labels):
    rates = sorted({int(f[len('capacity-'):-len('.summary.json')]) for l in labels
                    for f in os.listdir(os.path.join(HERE, 'results', l)) if f.startswith('capacity-') and f.endswith('.summary.json')})
    print('| Target req/s | Label | Achieved req/s | Dropped | Errors | p50 ms | p95 ms | p99 ms |')
    print('|---|---|---|---|---|---|---|---|')
    for r in rates:
        for label in labels:
            m = load(label, f'capacity-{r}')
            if not m:
                continue
            o = overall(m)
            print(f"| {r} | {label} | {fmt(o['rps'])} | {o['dropped']:,} | {o['err']:.2f}% | {fmt(o['p50'])} | {fmt(o['p95'])} | {fmt(o['p99'])} |")


def cpu_table(labels):
    print('| Label | Container | mean CPU % | max CPU % |')
    print('|---|---|---|---|')
    for label in labels:
        path = os.path.join(HERE, 'results', label, 'container-samples.csv')
        if not os.path.exists(path):
            continue
        vals = defaultdict(list)
        for row in csv.DictReader(open(path)):
            try:
                vals[row['container']].append(float(row['cpu_pct']))
            except ValueError:
                pass
        for c, xs in sorted(vals.items()):
            print(f"| {label} | {c.replace('energyflow-', '').removesuffix('-1')} | {sum(xs) / len(xs):.0f} | {max(xs):.0f} |")


if __name__ == '__main__':
    labels = sys.argv[1:]
    print('## Overall\n')
    summary_table(labels)
    for run in ['read-steady', 'write-mix']:
        print(f'\n## Endpoints, {run}\n')
        endpoint_table(labels, run)
    print('\n## Capacity sweep (read mix, 90 s per rate)\n')
    capacity_table(labels)
    print('\n## Container CPU over the whole suite\n')
    cpu_table(labels)
