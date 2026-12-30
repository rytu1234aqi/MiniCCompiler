"""Build a self-contained desktop VSIX from local MiniC artifacts."""
import argparse
import json
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

here = Path(__file__).resolve().parent
root = here.parent
p = argparse.ArgumentParser()
p.add_argument("--gui", type=Path, required=True)
p.add_argument("--raylib-license", type=Path, required=True)
p.add_argument("--out", type=Path, default=root / "outputs")
args = p.parse_args()
pkg = json.loads((here / "package.json").read_text(encoding="utf-8"))
files = {f: here / f for f in ["package.json", "extension.cjs", "compiler.mjs", "language.json", "syntax.json", "README.md"]}
files.update({
    "runtime/studio.mjs": root / "web/generated/wasm/studio.js",
    "runtime/studio.wasm": root / "web/generated/wasm/studio.wasm",
    "runtime/minic-gui.exe": args.gui,
    "runtime/api.def": root / "apps/graphics/api.def",
    "runtime/clock.mc": root / "apps/graphics/clock.mc",
    "runtime/raylib-LICENSE.txt": args.raylib_license,
    "THIRD_PARTY_NOTICES.txt": root / "THIRD_PARTY_NOTICES.txt",
})
for f in files.values():
    if not f.is_file():
        raise SystemExit("Missing artifact: " + str(f))
manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id="{pkg['name']}" Publisher="{pkg['publisher']}" Version="{pkg['version']}" />
<DisplayName>{escape(pkg['displayName'])}</DisplayName><Description xml:space="preserve">{escape(pkg['description'])}</Description>
<Tags>minic,compiler</Tags><Categories>Programming Languages,Education</Categories>
<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="{pkg['engines']['vscode']}" /></Properties>
</Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code" /></Installation>
<Dependencies />
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" /></Assets>
</PackageManifest>"""
mime = {"json":"application/json", "mjs":"application/javascript", "cjs":"application/javascript", "mc":"text/plain", "txt":"text/plain", "def":"text/plain", "md":"text/markdown", "exe":"application/octet-stream", "wasm":"application/wasm", "vsixmanifest":"text/xml"}
types = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' + "".join(
    f'<Default Extension="{k}" ContentType="{v}" />' for k,v in mime.items()
) + '</Types>'
args.out.mkdir(parents=True,exist_ok=True)
target = args.out / f"{pkg['name']}-{pkg['version']}.vsix"
with zipfile.ZipFile(target,"w",zipfile.ZIP_DEFLATED) as z:
    z.writestr("extension.vsixmanifest",manifest)
    z.writestr("[Content_Types].xml",types)
    for key, src in files.items():
        z.write(src,"extension/"+key)
print(target)
