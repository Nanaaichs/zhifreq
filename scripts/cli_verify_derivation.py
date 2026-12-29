"""Offline derivation gate. Accept a file or stdin, return one JSON object."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from skill_checks import main

if __name__ == "__main__":
    sys.exit(main("derivation"))
