// Fetch an OpenStreetMap extract for Brickfields and KL Sentral through Overpass.
import { writeFile } from 'node:fs/promises';

const [south, west, north, east] = [3.1215, 101.6775, 3.1405, 101.6955];
const bbox = `${south},${west},${north},${east}`;
const query = `[out:json][timeout:120];
(
  way["highway"](${bbox});
  way["building"](${bbox});
  way["leisure"~"park|garden|playground|pitch"](${bbox});
  way["landuse"~"grass|recreation_ground"](${bbox});
  node["highway"~"crossing|bus_stop|traffic_signals"](${bbox});
  node["public_transport"~"station|stop_position|platform"](${bbox});
  node["railway"~"station|halt"](${bbox});
  way["railway"~"station|platform"](${bbox});
  node["natural"="tree"](${bbox});
  way["natural"="tree_row"](${bbox});
  node["amenity"](${bbox});
  way["amenity"](${bbox});
  node["shop"](${bbox});
  way["shop"](${bbox});
  node["tourism"](${bbox});
  node["historic"](${bbox});
  way["historic"](${bbox});
);
out body geom;`;

const mirrors = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
for (const url of mirrors) {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'hush-map-builder/1.0' },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(150000),
    });
    const text = await response.text();
    if (!response.ok || !text.startsWith('{')) throw new Error(`${response.status} ${text.slice(0, 120)}`);
    const data = JSON.parse(text);
    await writeFile(process.argv[2], text);
    const counts = {};
    for (const element of data.elements) counts[element.type] = (counts[element.type] || 0) + 1;
    console.log(`OK from ${url}: ${JSON.stringify(counts)}, timestamp ${data.osm3s?.timestamp_osm_base}`);
    process.exit(0);
  } catch (error) {
    console.log(`Failed ${url}: ${error.message}`);
  }
}
process.exit(1);
