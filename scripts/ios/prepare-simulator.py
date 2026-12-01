"""Warm an installed simulator's graphical session within a fixed time budget."""
import argparse
import os
import re
import subprocess
import time
from pathlib import Path, PurePosixPath


def warm_device(udid, screenshot, timeout=180):
    if not re.fullmatch(r'[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}', udid):
        raise ValueError('Invalid simulator identifier')
    deadline = time.monotonic() + timeout

    def run(command, check=True, time_limit=None):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('Simulator graphical startup exceeded its time budget')
        if time_limit is not None:
            remaining = min(remaining, time_limit)
        result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, timeout=remaining, check=False)
        print(result.stdout, end='', flush=True)
        if check and result.returncode:
            raise RuntimeError('Simulator preparation command failed: ' + command[0])
        return result

    # This starts the normal graphical session; it changes no permissions or security settings.
    developer = os.environ.get('DEVELOPER_DIR')
    simulator_app = str(PurePosixPath(developer) / 'Applications/Simulator.app') if developer else 'Simulator'
    run(['open', '-a', simulator_app, '--args', '-CurrentDeviceUDID', udid])
    # boot may report an already booted device; bootstatus below is the authoritative gate.
    run(['xcrun', 'simctl', 'boot', udid], check=False)
    run(['xcrun', 'simctl', 'bootstatus', udid, '-b'])
    # simctl can write a complete image and then stall on first capture. This diagnostic
    # must not replace or prevent the mandatory XCTest execution and its strict result gate.
    try:
        run(['xcrun', 'simctl', 'io', udid, 'screenshot', str(screenshot)], time_limit=20)
    except (OSError, RuntimeError, TimeoutError, subprocess.TimeoutExpired) as error:
        print('Diagnostic simulator screenshot was not completed: ' + str(error), flush=True)
    if screenshot.is_file() and screenshot.stat().st_size:
        print('Diagnostic simulator image retained: ' + str(screenshot), flush=True)
    else:
        print('Diagnostic simulator image was not produced; actual XCTest remains required.', flush=True)
    print('Simulator boot completed; actual XCTest must still prove AX/UI readiness.', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('udid')
    parser.add_argument('screenshot', type=Path)
    parser.add_argument('--timeout', type=int, default=180)
    args = parser.parse_args()
    if not 1 <= args.timeout <= 300:
        parser.error('timeout must be between 1 and 300 seconds')
    try:
        warm_device(args.udid, args.screenshot, args.timeout)
    except (OSError, RuntimeError, TimeoutError, ValueError, subprocess.TimeoutExpired) as error:
        raise SystemExit('Simulator preparation failed: ' + str(error))
