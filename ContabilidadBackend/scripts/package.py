"""Package the built Wix worker and its reproducible, credential-free source."""
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
dest = Path(sys.argv[1]).resolve()
dest.mkdir(parents=True, exist_ok=True)

def package(name, paths):
    with ZipFile(dest / name, "w", ZIP_DEFLATED) as archive:
        for path in paths:
            files = sorted(path.rglob("*")) if path.is_dir() else [path]
            for file in files:
                if file.is_file() and not file.name.startswith((".env", ".dev.vars")):
                    archive.write(file, file.relative_to(root).as_posix())
    print(name, (dest / name).stat().st_size)

package("accounting-build.zip", [root / "dist", root / ".wix"])
package("accounting-source.zip", [root / path for path in (
    "src", "scripts", "tests", "package.json", "package-lock.json", "astro.config.mjs",
    "wix.config.json", "wrangler.json", "env.example", "collections.json", "README.md",
) if (root / path).exists()])
