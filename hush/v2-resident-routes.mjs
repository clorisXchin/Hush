// Repeatable GPS-like route lines around the mapped ways used by the KL Sentral to Little India
// walking routes. These are generated patterns, not observations of individual walkers.

function hash(value) {
  let result = 2166136261;
  for (const character of value) result = Math.imul(result ^ character.charCodeAt(0), 16777619);
  return result >>> 0;
}

export function generateResidentRoutes(roads, geometryForRoad) {
  const features = [];
  for (const road of roads) {
    for (const [partIndex, line] of geometryForRoad(road).coordinates.entries()) {
      if (line.length < 2) continue;
      const metresPerLon = 111320 * Math.cos(line[0][1] * Math.PI / 180);
      const origin = line[0];
      const points = line.map(([lon, lat]) => [
        (lon - origin[0]) * metresPerLon, (lat - origin[1]) * 111320,
      ]);
      const distances = [0];
      for (let index = 1; index < points.length; index++) {
        distances.push(distances.at(-1) + Math.hypot(
          points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
      }
      const total = distances.at(-1);
      if (total < 20) continue;
      const at = distance => {
        const position = Math.max(0, Math.min(total, distance));
        let index = 1;
        while (index < distances.length - 1 && distances[index] < position) index++;
        const length = distances[index] - distances[index - 1];
        const fraction = length ? (position - distances[index - 1]) / length : 0;
        return [0, 1].map(axis => points[index - 1][axis]
          + (points[index][axis] - points[index - 1][axis]) * fraction);
      };
      for (let pass = 0; pass < 4; pass++) {
        const phase = (hash(`${road.id}:${partIndex}:${pass}`) % 6283) / 1000;
        const coordinates = [];
        const steps = Math.ceil(total / 3);
        for (let step = 0; step <= steps; step++) {
          const distance = total * step / steps;
          const centre = at(distance);
          const before = at(distance - 2);
          const after = at(distance + 2);
          const dx = after[0] - before[0], dy = after[1] - before[1];
          const tangentLength = Math.hypot(dx, dy) || 1;
          const taper = Math.min(1, distance / 5, (total - distance) / 5);
          const offset = taper * ((pass - 1.5) * .55
            + .7 * Math.sin(distance / 7 + phase)
            + .3 * Math.sin(distance / 2.2 + phase * 2.3));
          const x = centre[0] - dy / tangentLength * offset;
          const y = centre[1] + dx / tangentLength * offset;
          coordinates.push([origin[0] + x / metresPerLon, origin[1] + y / 111320]);
        }
        features.push({ type: 'Feature', properties: { sourceWay: road.id },
          geometry: { type: 'LineString', coordinates } });
      }
    }
  }
  return { type: 'FeatureCollection', features };
}
