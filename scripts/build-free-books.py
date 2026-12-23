"""Build the included EPUBs from Standard Ebooks source archives.

Run `python3 scripts/build-free-books.py --source-dir /path/to/cache --fetch`
from the repository root. Fetching is optional when the pinned source archives
already exist as REPOSITORY.zip in the source directory. Commits are recorded in
free-books.lock.json. Cover conversion requires rsvg-convert and sips on macOS.
Original EPUB content is preserved.
"""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED, ZIP_DEFLATED
import argparse, hashlib, json, subprocess, tempfile

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "prefill-notes/apps/notes-web/public/free-books"
MODULE = ROOT / "prefill-notes/apps/notes-web/src/suite/books/free-books.ts"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--source-dir", required=True, type=Path)
parser.add_argument("--fetch", action="store_true", help="Download missing pinned source archives")
args = parser.parse_args()
SOURCES = args.source_dir
BOOKS = [
 ("jane-austen_pride-and-prejudice", "Pride and Prejudice", "Jane Austen", "Romance", "Elizabeth Bennet and Mr. Darcy navigate family, first impressions, and the social world of Regency England."),
 ("mary-shelley_frankenstein", "Frankenstein", "Mary Shelley", "Gothic", "A young scientist brings a creature to life, with consequences neither of them can escape."),
 ("kate-chopin_the-awakening", "The Awakening", "Kate Chopin", "Fiction", "Edna Pontellier begins to question the expectations of her marriage and society on the Louisiana coast."),
 ("h-g-wells_the-time-machine", "The Time Machine", "H. G. Wells", "Science fiction", "An inventor travels to a far future where humanity has changed in unexpected ways."),
 ("arthur-conan-doyle_the-adventures-of-sherlock-holmes", "The Adventures of Sherlock Holmes", "Arthur Conan Doyle", "Mystery", "Holmes and Watson investigate twelve remarkable cases in Victorian London."),
 ("robert-louis-stevenson_treasure-island", "Treasure Island", "Robert Louis Stevenson", "Adventure", "A treasure map sends Jim Hawkins to sea with a crew whose loyalties are uncertain."),
 ("charlotte-bronte_jane-eyre", "Jane Eyre", "Charlotte Brontë", "Romance", "An independent young governess encounters love and secrets at Thornfield Hall."),
 ("emily-bronte_wuthering-heights", "Wuthering Heights", "Emily Brontë", "Gothic", "A story of love, revenge, and inherited wounds on the Yorkshire moors."),
 ("herman-melville_moby-dick", "Moby-Dick", "Herman Melville", "Adventure", "Ishmael joins the Pequod on Captain Ahab’s obsessive pursuit of a great white whale."),
 ("oscar-wilde_the-picture-of-dorian-gray", "The Picture of Dorian Gray", "Oscar Wilde", "Gothic", "A portrait bears the marks of a young man’s choices while his own face remains unchanged."),
 ("henry-david-thoreau_walden", "Walden", "Henry David Thoreau", "Nature", "Thoreau reflects on simple living, the natural world, and his time beside Walden Pond."),
 ("oscar-wilde_the-importance-of-being-earnest", "The Importance of Being Earnest", "Oscar Wilde", "Drama", "A pair of men use invented identities in a comedy of manners and mistaken engagements."),
]
locked = json.loads((ROOT / "scripts/free-books.lock.json").read_text())
SOURCES.mkdir(parents=True, exist_ok=True)
for repo, *_ in BOOKS:
    archive = SOURCES / (repo + ".zip")
    if not archive.exists() and args.fetch:
        url = "https://codeload.github.com/standardebooks/" + repo + "/zip/" + locked[repo]
        subprocess.run(["curl", "-fLsS", "--retry", "2", url, "-o", str(archive)], check=True)
    if not archive.exists():
        raise SystemExit("Missing source archive " + str(archive) + ". Use --fetch to download pinned sources.")
    with ZipFile(archive) as source:
        if source.comment.decode("ascii", "replace") != locked[repo] or source.testzip():
            raise SystemExit("Source archive does not match the pinned commit or is damaged: " + str(archive))
PUBLIC.mkdir(parents=True, exist_ok=True)
rows = []
provenance = []
for repo, title, author, category, description in BOOKS:
    archive = SOURCES / (repo + ".zip")
    with ZipFile(archive) as source:
        prefix = source.namelist()[0]
        if not prefix.endswith("/"): prefix = prefix.split("/")[0] + "/"
        base = prefix + "src/"
        content = [n for n in source.namelist() if n.startswith(base) and not n.endswith("/")]
        assert base + "mimetype" in content and base + "META-INF/container.xml" in content
        assert base + "epub/content.opf" in content
        dest = PUBLIC / (repo + ".epub")
        with ZipFile(dest, "w") as out:
            out.writestr(ZipInfo("mimetype"), b"application/epub+zip", compress_type=ZIP_STORED)
            for name in sorted(content):
                path = name[len(base):]
                if path == "mimetype": continue
                out.writestr(ZipInfo(path), source.read(name), compress_type=ZIP_DEFLATED, compresslevel=6)
        cover = source.read(base + "epub/images/cover.svg")
        with tempfile.TemporaryDirectory() as temp:
            tmp = Path(temp)
            (tmp / "cover.svg").write_bytes(cover)
            subprocess.run(["rsvg-convert", "-w", "380", "-h", "570", str(tmp / "cover.svg"), "-o", str(tmp / "cover.png")], check=True)
            subprocess.run(["sips", "-s", "format", "jpeg", str(tmp / "cover.png"), "--out", str(PUBLIC / (repo + ".jpg"))], check=True, stdout=subprocess.DEVNULL)
        commit = source.comment.decode("ascii", "replace")
        license = source.read(prefix + "LICENSE.md").decode("utf-8")
        assert "CC0" in license and "United States" in license
        provenance.append({"repository": "https://github.com/standardebooks/" + repo, "commit": commit,
          "epubSha256": hashlib.sha256(dest.read_bytes()).hexdigest(), "license": license})
        rows.append(dict(id=repo, title=title, author=author, category=category, description=description, language="English",
            sourceName="Standard Ebooks", sourceUrl="https://standardebooks.org/ebooks/" + repo.replace("_", "/"),
            file="free-books/" + repo + ".epub", cover="free-books/" + repo + ".jpg",
            license="Source text and artwork believed public domain in the US. Standard Ebooks contributions are CC0 1.0. Check local copyright rules."))
MODULE.write_text("""// Generated by scripts/build-free-books.py. See public/free-books/provenance.json.
export type FreeBook = {
  id: string; title: string; author: string; description: string; category: string;
  language: string; sourceName: string; sourceUrl: string; file: string; license: string; cover?: string;
};
export const freeBooks: FreeBook[] = """ + json.dumps(rows, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
(PUBLIC / "provenance.json").write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("Built", len(rows), "editions")
