import PropTypes from "prop-types";
import { useId } from "react";

import { rampStops } from "lib/colorRamps";
import { ZERO_COLOR_CSS, isZeroOnLog, resolveColorScale, scalePosition, scaleTicks } from "lib/colorScale";
import { formatValue } from "lib/formatValue";

const BAR_X = 10;
const BAR_WIDTH = 300;
// The swatch of zero under the bar of a log scale
const ZERO_SWATCH = { x: BAR_X, y: 58, width: 16, height: 12 };
// The gold of the current-time marker on the timeline and of the time bar on the plots
export const MARKER_COLOR = "#ffc107";

/**
 * Legend for a glTF mesh variable drawn with a user-selected color ramp (see lib/colorRamps): a gradient bar of
 * the ramp labelled from the variable's minimum to its maximum, like the server-drawn PNG of the default ramp.
 * Datasets generated before the value range was recorded get the bar without labels and a note.
 *
 * `marker` is a value to point out on the bar (the value a selected feature has at the time shown): a line across
 * the bar at its place in the range, in the gold of the timeline's marker on a dark outline so it shows on every
 * ramp. `ticks` are further values (those of the layer's other features) drawn as thin ticks under it.
 *
 * `scale` is the layer's color scale (see lib/colorScale; without one the bar is linear from `min` to `max`): the
 * labels, the marker and the ticks are placed by it, and a reversed scale turns the gradient round. A log scale
 * of a variable that can be zero has a swatch of the color of zero under the bar, where a marked zero is shown.
 */
const GltfLegend = ({ rampName, min, max, scale: givenScale, variableName, title, marker, ticks: valueTicks = [] }) => {
  const gradientId = `gltf-legend-gradient-${useId().replace(/:/g, "")}`;
  const scale = givenScale ?? resolveColorScale(null, { min, max }, null);
  const ticks = scaleTicks(scale);
  const barX = (value) => {
    const at = scalePosition(value, scale); // null without a value
    return at === null || isZeroOnLog(value, scale) ? null : BAR_X + BAR_WIDTH * at;
  };
  const markerX = barX(marker);
  const markerIsZero = scale.zeroColor && isZeroOnLog(marker, scale);
  const tickXs = valueTicks.map(barX).filter((x) => x !== null);
  const anchor = (i) => (i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle");

  return (
    <div data-testid="gltf-legend">
      {title && (
        <div data-testid="gltf-legend-title" style={{ fontSize: "0.9em", fontWeight: 600, marginBottom: "0.25rem" }}>
          {title}
        </div>
      )}
      <svg viewBox={`0 0 320 ${scale.zeroColor ? 76 : 60}`} style={{ width: "100%", maxWidth: "400px" }} role="img" aria-label={`${title ?? variableName ?? ""} legend`}>
        <defs>
          <linearGradient id={gradientId} x1="0" x2="1" y1="0" y2="0">
            {rampStops(rampName, 32, scale.reversed).map(({ offset, color }) => (
              <stop key={offset} offset={offset} stopColor={color} data-testid="gltf-legend-stop" />
            ))}
          </linearGradient>
        </defs>
        <rect x={BAR_X} y="5" width={BAR_WIDTH} height="25" fill={`url(#${gradientId})`} stroke="#999" strokeWidth="0.5" />
        {tickXs.map((x, i) => (
          <g key={i} data-testid="gltf-legend-value-tick" data-x={x}>
            <line x1={x} x2={x} y1="5" y2="30" stroke="#fff" strokeWidth="3" strokeOpacity="0.8" />
            <line x1={x} x2={x} y1="5" y2="30" stroke="#212529" strokeWidth="1" />
          </g>
        ))}
        {markerX !== null && (
          <g data-testid="gltf-legend-marker" data-x={markerX} data-color={MARKER_COLOR}>
            <line x1={markerX} x2={markerX} y1="1" y2="34" stroke="#212529" strokeWidth="5" />
            <line x1={markerX} x2={markerX} y1="2" y2="33" stroke={MARKER_COLOR} strokeWidth="3" />
          </g>
        )}
        {ticks.map((value, i) => (
          <text
            key={i}
            x={BAR_X + (BAR_WIDTH * i) / (ticks.length - 1)}
            y="48"
            textAnchor={anchor(i)}
            fontSize="11"
            data-testid="gltf-legend-tick"
          >
            {formatValue(value)}
          </text>
        ))}
        {scale.zeroColor && (
          <g data-testid="gltf-legend-zero">
            <rect {...ZERO_SWATCH} fill={ZERO_COLOR_CSS} stroke="#999" strokeWidth="0.5" />
            {markerIsZero && (
              <rect
                {...ZERO_SWATCH}
                fill="none"
                stroke={MARKER_COLOR}
                strokeWidth="3"
                data-testid="gltf-legend-zero-marker"
              />
            )}
            <text x={ZERO_SWATCH.x + ZERO_SWATCH.width + 6} y={ZERO_SWATCH.y + 10} fontSize="11">0 or less</text>
          </g>
        )}
      </svg>
      {ticks.length === 0 && (
        <div data-testid="gltf-legend-note" style={{ fontSize: "0.85em", color: "#666" }}>
          Value range unavailable for this ramp. Regenerate the visualization to label the legend.
        </div>
      )}
    </div>
  );
};

GltfLegend.propTypes = {
  rampName: PropTypes.string.isRequired,
  min: PropTypes.number,
  max: PropTypes.number,
  scale: PropTypes.shape({ type: PropTypes.string, min: PropTypes.number, max: PropTypes.number }), // lib/colorScale
  variableName: PropTypes.string,
  title: PropTypes.string, // "Root-Zone Soil Moisture (% saturation)"
  marker: PropTypes.number, // a value to point out on the bar
  ticks: PropTypes.arrayOf(PropTypes.number), // further values, drawn as thin ticks
};

export default GltfLegend;
