// The study's seeded mountain drawing, grouped into paths so the rail
// doesn't need thousands of individual SVG elements or client-side animation.
function createLandscape() {
  let seed = 897;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function ridge(points: number[], depth: number): number[] {
    if (!depth) return points;
    return ridge(points.flatMap((y, i) => i
      ? [(y + points[i - 1]) / 2 + (random() - 0.5) * depth ** 2 * 0.95, y]
      : [y]), depth - 1);
  }

  const colors = ["#bccded", "#94aedf", "#748fc9", "#526fb0", "#385795"];
  const layers = [
    [132,111,119,103,85,105,127,116,132,105,114],
    [114,125,123,137,121,147,152,130,119,137,111],
    [175,164,176,160,170,166,155,146,144,127,133],
    [144,153,162,175,183,177,190,188,200,194,182],
    [205,201,212,207,205,199,184,187,171,166,157],
  ].map((points, i) => {
    const heights = ridge(points, 5);
    const outline = heights.map((y, x) => `L${(x * 230 / (heights.length - 1)).toFixed(2)} ${y.toFixed(2)}`).join("");
    const hatch = Array.from({ length: 510 }, () => {
      const x = random() * 230;
      const y = heights[Math.floor(x / 230 * (heights.length - 1))];
      return `M${x.toFixed(1)} ${y.toFixed(1)}l${((i % 2 ? 1 : -1) * random() * 11).toFixed(1)} ${(random() * 25).toFixed(1)}`;
    }).join("");
    return { fill: colors[i], outline: `M0 260${outline}V260Z`, hatch };
  });
  const water = Array.from({ length: 125 }, () =>
    `M${(random() * 230).toFixed(1)} ${(210 + random() * 47).toFixed(1)}h${(random() * 31).toFixed(1)}`
  ).join("");
  return { layers, water };
}

const landscape = createLandscape();

export function MeridianLandscape() {
  return (
    <div aria-hidden="true" className="pointer-events-none relative min-h-10 flex-1 overflow-hidden">
      <svg viewBox="0 0 230 258" className="absolute bottom-0 w-full bg-linear-to-b from-sidebar to-[#ccdafa] dark:to-[#2b4168]">
        <circle cx="148" cy="94" r="28" fill="#fffaf1" />
        <g className="dark:opacity-65">
          {landscape.layers.map(({ fill, outline, hatch }) => (
            <g key={fill}>
              <path fill={fill} d={outline} />
              <path fill="none" stroke="#f0f3f9" strokeOpacity=".32" strokeWidth=".48" d={hatch} />
            </g>
          ))}
          <path fill="none" stroke="#d5e3ff" strokeOpacity=".32" strokeWidth=".5" d={landscape.water} />
          <path fill="#f0f3f9" opacity=".17" d="M0 210H230V258H0Z" />
        </g>
      </svg>
    </div>
  );
}
