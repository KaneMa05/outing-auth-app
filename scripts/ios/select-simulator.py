"""Select an installed, available iPhone simulator; never download a new runtime."""
import json
import argparse
import re
import sys


def select_device(inventory, os_version=None, device_name=None):
    requested = None
    if os_version:
        if not re.fullmatch(r"\d+\.\d+(?:\.\d+)?", os_version):
            raise ValueError("Invalid requested simulator OS")
        requested = tuple(map(int, os_version.split('.')))
        requested += (0,) * (3 - len(requested))
    choices = []
    for runtime, devices in inventory.get("devices", {}).items():
        match = re.fullmatch(r"com\.apple\.CoreSimulator\.SimRuntime\.iOS-(\d+)-(\d+)(?:-(\d+))?", runtime)
        if not match:
            continue
        version = tuple(int(part or 0) for part in match.groups())
        if version < (16, 0, 0):
            continue
        if requested is not None and version != requested:
            continue
        for device in devices:
            if not device.get("isAvailable") or not device.get("name", "").startswith("iPhone"):
                continue
            if device_name and device.get('name') != device_name:
                continue
            udid = device.get("udid", "")
            if re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", udid):
                choices.append((version, device["name"], udid))
    if not choices:
        raise ValueError("No available iPhone simulator matching the requested installed OS/device on this runner")
    return sorted(choices, reverse=True)[0][2]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--os-version')
    parser.add_argument('--device-name')
    args = parser.parse_args()
    print(select_device(json.load(sys.stdin), args.os_version, args.device_name))
