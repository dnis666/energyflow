"""Removes k6 setup_data (access tokens) from summary exports so they can be committed."""
import json
import sys

for path in sys.argv[1:]:
    try:
        with open(path) as f:
            data = json.load(f)
    except FileNotFoundError:
        continue
    if data.pop("setup_data", None) is not None:
        with open(path, "w") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
