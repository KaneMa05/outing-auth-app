"""Run the scheduled worker check without creating a Windows console."""
import os
from pathlib import Path
import subprocess
import sys


def main():
    if os.name != 'nt' or len(sys.argv) != 3:
        return 2
    root = Path(__file__).resolve().parents[1]
    node = Path(sys.argv[1]).resolve()
    control = Path(sys.argv[2]).resolve()
    if not node.is_file() or control != root / 'scripts' / 'interview-workers-control.cjs':
        return 2
    directory = root / '.tmp' / 'interview-worker-control'
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / 'background-start-error.log').open('ab') as errors:
        try:
            result = subprocess.run(
                [str(node), str(control), 'start', '--automatic'], cwd=root,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=errors,
                creationflags=subprocess.CREATE_NO_WINDOW, timeout=100,
            )
            return result.returncode if result.returncode >= 0 else 1
        except (OSError, subprocess.TimeoutExpired):
            errors.write(b'background_start_failed\n')
            return 1


if __name__ == '__main__':
    sys.exit(main())
