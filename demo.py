"""Create the Atlas sample repository in a new directory."""
import argparse
import os
from pathlib import Path
import subprocess


PLACES = """export const places = [
  { name: "North Head", region: "Coast", distanceKm: 4.8 },
  { name: "Cedar Ridge", region: "Forest", distanceKm: 8.2 },
  { name: "Fern Creek", region: "Valley", distanceKm: 3.1 },
];

export function findPlace(name) {
  return places.find((place) => place.name === name);
}
"""

FILTERS = """export const defaultFilters = {
  region: "all",
  maxDistanceKm: 20,
};

export function matchesRegion(place, region) {
  return region === "all" || place.region === region;
}

export function matchesDistance(place, maxDistanceKm) {
  return place.distanceKm <= maxDistanceKm;
}

export function filterPlaces(places, filters = defaultFilters) {
  return places.filter((place) =>
    matchesRegion(place, filters.region) &&
    matchesDistance(place, filters.maxDistanceKm)
  );
}
"""


def create_demo(destination):
    repo = Path(destination).absolute()
    repo.mkdir(parents=True, exist_ok=False)

    def git(*args, env=None):
        return subprocess.run(
            ["git", "-C", str(repo), *args], check=True, capture_output=True,
            text=True, env=env,
        )

    def write(name, contents):
        path = repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(contents, encoding="utf-8")

    def append(name, contents):
        with (repo / name).open("a", encoding="utf-8") as handle:
            handle.write(contents)

    people = ("Maya Chen", "Leo Park", "Nora Ellis")
    days = (1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 7, 8, 8, 9)
    sequence = 0

    def commit(message, author, merge=None):
        nonlocal sequence
        person = people[author]
        stamp = f"2026-12-{days[sequence]:02d}T{9 + sequence % 8:02d}:24:00+00:00"
        sequence += 1
        env = os.environ.copy()
        for role in ("AUTHOR", "COMMITTER"):
            env[f"GIT_{role}_NAME"] = person
            env[f"GIT_{role}_EMAIL"] = person.lower().replace(" ", ".") + "@atlas.example"
            env[f"GIT_{role}_DATE"] = stamp
        if merge:
            git("merge", "--no-ff", "-m", message, merge, env=env)
        else:
            git("add", "--all")
            git("commit", "-m", message, env=env)

    git("init", "-b", "main")
    git("config", "user.name", "Atlas Developer")
    git("config", "user.email", "developer@atlas.example")
    git("config", "commit.gpgSign", "false")
    write("README.md", "# Atlas\n\nA field guide to nearby trails and scenic places.\n")
    commit("Start the Atlas field guide", 0)
    write("package.json", '{\n  "name": "atlas",\n  "private": true,\n  "type": "module"\n}\n')
    write("src/data/places.js", PLACES)
    commit("Add the first three trail records", 1)
    write("src/format.js", 'export const distanceLabel = (km) => `${km.toFixed(1)} km`;\n')
    commit("Format trail distances consistently", 2)
    write("src/cards.js", 'import { distanceLabel } from "./format.js";\n\nexport function trailCard(place) {\n  return `${place.name} · ${distanceLabel(place.distanceKm)}`;\n}\n')
    commit("Show distance on trail cards", 0)
    git("tag", "v0.1.0")
    git("switch", "-c", "feature/region-filter")
    write("src/filters.js", FILTERS)
    commit("Filter trails by region and distance", 1)
    write("test/filters.test.js", 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { matchesRegion } from "../src/filters.js";\n\ntest("all regions includes coastal trails", () => {\n  assert.ok(matchesRegion({ region: "Coast" }, "all"));\n});\n')
    commit("Cover the all-regions filter", 1)
    git("switch", "main")
    write("docs/trails.md", "# Trail records\n\nEach trail has a name, region, and distance in kilometers.\n")
    commit("Document the trail record format", 2)
    commit("Merge region filters into main", 0, merge="feature/region-filter")
    append("src/format.js", '\nexport const regionLabel = (region) => region || "Unknown region";\n')
    commit("Handle trails with missing region labels", 2)
    write("src/search.js", 'export function searchPlaces(places, query) {\n  const term = query.trim().toLowerCase();\n  return places.filter((place) => place.name.toLowerCase().includes(term));\n}\n')
    commit("Search trails by name", 0)
    git("tag", "v0.2.0")
    git("switch", "-c", "feature/saved-places")
    write("src/saved.js", 'export function savePlace(saved, name) {\n  return [...new Set([...saved, name])];\n}\n')
    commit("Keep a list of saved places", 1)
    append("src/saved.js", '\nexport function removePlace(saved, name) {\n  return saved.filter((item) => item !== name);\n}\n')
    commit("Remove trails from saved places", 1)
    git("switch", "main")
    append("docs/trails.md", "\nUse the full trail name and its locally recognized region.\n")
    commit("Clarify trail naming conventions", 2)
    write("src/data/places.js", PLACES.replace("];", '  { name: "Stone Arch", region: "Valley", distanceKm: 6.4 },\n];'))
    commit("Add Stone Arch to the valley guide", 2)
    append("src/search.js", '\nexport function sortByDistance(places) {\n  return [...places].sort((a, b) => a.distanceKm - b.distanceKm);\n}\n')
    commit("Sort nearby trails by distance", 1)
    append("src/cards.js", '\nexport function nearbyCards(places, limit = 3) {\n  return sortByDistance(places).slice(0, limit).map(trailCard);\n}\n')
    cards = (repo / "src/cards.js").read_text(encoding="utf-8")
    write("src/cards.js", 'import { sortByDistance } from "./search.js";\n' + cards)
    append("README.md", "\nThe nearby view highlights the three closest trails.\n")
    commit("Show the closest trails in the nearby view", 0)

    write("src/filters.js", FILTERS.replace("maxDistanceKm: 20", "maxDistanceKm: 12")
          .replace("return places.filter", "return [...places].sort((a, b) => a.distanceKm - b.distanceKm).filter"))
    append("docs/trails.md", "\nThe default distance filter includes trails within 12 kilometers.\n")
    return repo


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="new directory for the Atlas repository")
    args = parser.parse_args()
    if args.destination.exists():
        parser.error(f"destination already exists: {args.destination}")
    print(create_demo(args.destination))
