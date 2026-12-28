# SPDX-License-Identifier: Apache-2.0
"""Run the test files next to this one, four at a time. Fails if a file has no test."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import subprocess
import sys

FOLDER = Path(__file__).resolve().parent


def run(name):
    result = subprocess.run([sys.executable, '-m', 'unittest', 'discover', '-s', str(FOLDER), '-p', name],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    count = re.search(r'^Ran (\d+) tests?', result.stdout, re.M)
    return name, result, int(count[1]) if count else 0


def main():
    # The largest files first, so that no long one runs alone at the end.
    found = sorted(FOLDER.glob('test_*.py'), key=lambda p: -p.stat().st_size)
    names = [f'test_{name}.py' for name in sys.argv[1:]] or [p.name for p in found]
    total, failed = 0, []
    with ThreadPoolExecutor(4) as pool:
        for name, result, count in pool.map(run, names):
            print(f'{name}: {count} tests, {"ok" if result.returncode == 0 and count else "FAILED"}', flush=True)
            if result.returncode or not count:
                print(result.stdout, flush=True)
                failed.append(name)
            total += count
    if failed or not total:
        sys.exit(f'FAILED: {", ".join(failed) or "no tests"}')
    print(f'PASS: {total} tests in {len(names)} files')


if __name__ == '__main__':
    main()
