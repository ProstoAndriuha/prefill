"""Build the local search index from the Gutenberg mirror's public RDF archive.

Usage: python3 scripts/build-gutenberg-index.py /path/to/rdf-files.tar.bz2
       python3 scripts/build-gutenberg-index.py --download
Source: https://mirror.cs.odu.edu/gutenberg-epub/feeds/rdf-files.tar.bz2
Only explicitly US-public-domain records with an EPUB format are included.
The archive is not shipped. Record the source archive hash alongside the index.
"""
import argparse
import gzip
import hashlib
import json
import re
import tarfile
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path(__file__).resolve().parent if "__file__" in globals() else None
NS = {
    "d": "http://purl.org/dc/terms/",
    "p": "http://www.gutenberg.org/2009/pgterms/",
    "r": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
}
SOURCE = "https://mirror.cs.odu.edu/gutenberg-epub/feeds/rdf-files.tar.bz2"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("Catalog mirror redirected; review the source URL before refreshing")


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--output-dir", type=Path, default=OUT, help="Directory for the index and provenance")
source = parser.add_mutually_exclusive_group(required=True)
source.add_argument("archive", nargs="?", type=Path, help="Previously downloaded RDF archive")
source.add_argument("--download", action="store_true", help="Download the current mirror export")
args = parser.parse_args()
if args.output_dir is None:
    parser.error("--output-dir is required")
OUT = args.output_dir
if args.download:
    temporary = tempfile.TemporaryDirectory(prefix="prefill-gutenberg-")
    archive = Path(temporary.name) / "rdf-files.tar.bz2"
    request = urllib.request.Request(SOURCE, headers={"User-Agent": "Prefill-Books-Catalog/1.0"})
    opener = urllib.request.build_opener(NoRedirect())
    with opener.open(request, timeout=120) as response, archive.open("wb") as out:
        total = 0
        while block := response.read(1024 * 1024):
            total += len(block)
            if total > 256 * 1024 * 1024:
                raise SystemExit("Catalog export exceeds 256 MiB")
            out.write(block)
else:
    archive = args.archive
digest = hashlib.sha256()
with archive.open("rb") as f:
    for block in iter(lambda: f.read(1024 * 1024), b""):
        digest.update(block)

rows = []
with tarfile.open(archive, "r|bz2") as tar:
    members = 0
    expanded = 0
    for member in tar:
        members += 1
        expanded += member.size
        if members > 250_000 or expanded > 2 * 1024**3:
            raise SystemExit("Catalog archive exceeds expansion limits")
        match = re.search(r"/pg(\d+)\.rdf$", member.name)
        if not match or not member.isfile() or member.size > 2 * 1024 * 1024:
            continue
        try:
            root = ET.fromstring(tar.extractfile(member).read())
            book = root.find("p:ebook", NS)
            if book is None or (book.findtext("d:rights", "", NS).strip().lower() != "public domain in the usa."):
                continue
            if not any(x.text == "application/epub+zip" for x in book.findall(".//d:format//r:value", NS)):
                continue
            title = (book.findtext("d:title", "", NS) or "").strip()
            if not title:
                continue
            names = [x.text for x in book.findall("d:creator/p:agent/p:name", NS) if x.text]
            langs = [x.text for x in book.findall("d:language//r:value", NS) if x.text]
            subjects = [x.text for x in book.findall("d:subject//r:value", NS) if x.text]
            downloads = int(book.findtext("p:downloads", "0", NS) or 0)
            if not 0 <= downloads <= 2**64 - 1 or int(match.group(1)) <= 0:
                continue
            rows.append([int(match.group(1)), title[:350], ", ".join(names)[:240], ",".join(langs)[:80],
                         "; ".join(subjects)[:700], book.findtext("d:issued", "", NS)[:10], downloads])
        except (ET.ParseError, ValueError, AttributeError):
            continue

if len(rows) < 60_000:
    raise SystemExit("Incomplete archive, refusing to replace index")
OUT.mkdir(parents=True, exist_ok=True)
rows.sort(key=lambda row: row[0])
if any(a[0] == b[0] for a, b in zip(rows, rows[1:])):
    raise SystemExit("Duplicate catalog IDs, refusing to replace index")
with (OUT / "gutenberg-index.jsonl.gz").open("wb") as out:
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0) as gz:
        for row in rows:
            gz.write((json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n").encode())
(OUT / "gutenberg-index-source.json").write_text(json.dumps({
    "source": SOURCE,
    "sha256": digest.hexdigest(),
    "records": len(rows),
    "rights": "Public domain in the USA.",
    "columns": ["id", "title", "author", "languages", "subjects", "issued", "downloads"],
}, indent=2) + "\n")
print(f"Indexed {len(rows)} public domain EPUB records")
