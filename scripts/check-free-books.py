"""Validate bundled Standard Ebooks archives without network access."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile, ZIP_STORED
from xml.etree import ElementTree as ET
import hashlib, json, posixpath

root = Path(__file__).resolve().parents[1]
directory = root / "prefill-notes/apps/notes-web/public/free-books"
provenance = json.loads((directory / "provenance.json").read_text())
locked = json.loads((root / "scripts/free-books.lock.json").read_text())
assert len(provenance) == len(locked) and len(locked) >= 10
for record in provenance:
    repo = record["repository"].rsplit("/", 1)[-1]
    assert locked[repo] == record["commit"] and "CC0" in record["license"]
    book = directory / (repo + ".epub")
    assert hashlib.sha256(book.read_bytes()).hexdigest() == record["epubSha256"]
    cover = directory / (repo + ".jpg")
    assert cover.read_bytes()[:3] == b"\xff\xd8\xff"
    with ZipFile(book) as epub:
        assert epub.testzip() is None
        first = epub.infolist()[0]
        assert first.filename == "mimetype" and first.compress_type == ZIP_STORED
        assert epub.read("mimetype") == b"application/epub+zip"
        container = ET.fromstring(epub.read("META-INF/container.xml"))
        package_path = container.find(".//{*}rootfile").attrib["full-path"]
        package = ET.fromstring(epub.read(package_path))
        manifest = {item.attrib["id"]: item.attrib["href"] for item in package.findall("./{*}manifest/{*}item")}
        spine = package.findall("./{*}spine/{*}itemref")
        assert len(spine) > 1 and all(item.attrib["idref"] in manifest for item in spine)
        for href in manifest.values():
            url = urlsplit(href)
            if url.scheme or url.netloc:
                continue
            path = posixpath.normpath(posixpath.join(posixpath.dirname(package_path), unquote(url.path)))
            assert path in epub.namelist(), (repo, path)
        for ref in spine:
            path = posixpath.normpath(posixpath.join(posixpath.dirname(package_path), unquote(manifest[ref.attrib["idref"]])))
            ET.fromstring(epub.read(path).replace(b"&nbsp;", b"&#160;"))
        first_path = posixpath.normpath(posixpath.join(posixpath.dirname(package_path), unquote(manifest[spine[0].attrib["idref"]])))
        first_doc = ET.fromstring(epub.read(first_path))
        body = first_doc.find(".//{*}body")
        assert body is not None and "".join(body.itertext()).strip(), (repo, "empty opening page")
    print(repo, len(spine), "spine sections")
print("Validated", len(provenance), "bundled EPUBs")
