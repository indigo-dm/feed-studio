"""Build a public search index from Avito, without reading any project data."""
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

URL = "https://autoload.avito.ru/format/New_developments.xml"
PREVIOUS = "https://indigo-dm.github.io/feed-studio/avito-directory.json"


def download(url):
    with urllib.request.urlopen(url, timeout=25) as response:
        return response.read(40_000_000)


def index(xml):
    if b"<!DOCTYPE" in xml.upper():
        raise ValueError("Unexpected XML doctype")
    root = ET.fromstring(xml)
    rows = []
    for region in root.findall("Region"):
        for city in region.findall("City"):
            for obj in city.findall("Object"):
                houses = [[h.get("id"), h.get("name", ""), h.get("address", "")] for h in obj.findall("Housing")]
                rows.append([obj.get("id"), obj.get("name", ""), city.get("name", ""), region.get("name", ""),
                             obj.get("address", ""), obj.get("developer", ""), houses])
    if not rows or not all(str(r[0]).isdigit() and all(str(h[0]).isdigit() for h in r[6]) for r in rows):
        raise ValueError("Invalid directory")
    return {"date": datetime.now(timezone.utc).date().isoformat(), "rows": rows}


if __name__ == "__main__":
    if len(sys.argv) > 2:
        data = index(Path(sys.argv[2]).read_bytes())
    else:
        try:
            data = index(download(URL))
        except Exception as error:
            print(f"::warning::Avito directory unavailable ({type(error).__name__}), using last snapshot")
            data = json.loads(download(PREVIOUS))
            if not data.get("rows"):
                raise ValueError("Empty previous snapshot")
    Path(sys.argv[1]).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
