"""Build the bundled Gutenberg catalog from the public RDF archive.

Usage: python3 scripts/build-gutenberg-index.py /path/to/rdf-files.tar.bz2
       python3 scripts/build-gutenberg-index.py --download
"""
import runpy
from pathlib import Path

root = Path(__file__).resolve().parents[1]
script = root / "prefill-notes/apps/notes-api/src/discovery/gutenberg_index.py"
runpy.run_path(str(script), run_name="__main__")
