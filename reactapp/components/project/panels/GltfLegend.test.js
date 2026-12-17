import { render, screen } from "@testing-library/react";

import { resolveColorScale } from "lib/colorScale";

import GltfLegend, { MARKER_COLOR } from "./GltfLegend";

it("draws a gradient bar of the ramp labelled from min to max", () => {
  render(<GltfLegend rampName="viridis" min={0} max={10} variableName="Mu" />);
  const ticks = screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent);
  expect(ticks).toEqual(["0.00", "2.50", "5.00", "7.50", "10.00"]);
  expect(screen.getByRole("img", { name: "Mu legend" })).toBeInTheDocument();
  const stops = screen.getAllByTestId("gltf-legend-stop");
  expect(stops.length).toBeGreaterThan(2);
  expect(stops[0].getAttribute("stop-color")).toBe("rgb(68, 1, 84)");
  expect(stops[stops.length - 1].getAttribute("stop-color")).toBe("rgb(253, 231, 37)");
  expect(screen.queryByTestId("gltf-legend-note")).not.toBeInTheDocument();
});

it("labels a zero range like the server legend", () => {
  render(<GltfLegend rampName="turbo" min={3} max={3} />);
  expect(screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent)).toEqual([
    "3.00", "3.25", "3.50", "3.75", "4.00",
  ]);
});

it("labels a range of large values compactly, so the labels do not run into each other", () => {
  // the range of a basin averaged evapotranspiration in Sonia's screenshot (review of #31)
  render(<GltfLegend rampName="viridis" min={-67048400000} max={0} />);
  expect(screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent)).toEqual([
    "-67B", "-50.3B", "-33.5B", "-16.8B", "0.00",
  ]);
});

it("shows the bar without labels and a note when the dataset has no value range", () => {
  render(<GltfLegend rampName="turbo" />);
  expect(screen.queryAllByTestId("gltf-legend-tick")).toHaveLength(0);
  expect(screen.getByTestId("gltf-legend-note")).toHaveTextContent("Value range unavailable");
  expect(screen.getAllByTestId("gltf-legend-stop").length).toBeGreaterThan(2);
});

it("shows the variable title above the bar when given", () => {
  render(<GltfLegend rampName="viridis" min={0} max={100} title="Root-Zone Soil Moisture (% saturation)" />);
  expect(screen.getByTestId("gltf-legend-title")).toHaveTextContent("Root-Zone Soil Moisture (% saturation)");
  expect(screen.getByRole("img", { name: "Root-Zone Soil Moisture (% saturation) legend" })).toBeInTheDocument();
  expect(screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent)).toEqual([
    "0.00", "25.00", "50.00", "75.00", "100.00",
  ]);
});

it("marks a value on the bar at its place in the range, clamped to the bar", () => {
  const { rerender } = render(<GltfLegend rampName="viridis" min={0} max={10} marker={2.5} />);
  expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "85"); // 10 + 300 * 0.25
  rerender(<GltfLegend rampName="viridis" min={0} max={10} marker={12} />);
  expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "310");
  rerender(<GltfLegend rampName="viridis" min={0} max={10} />);
  expect(screen.queryByTestId("gltf-legend-marker")).not.toBeInTheDocument();
});

it("draws the marker in the gold of the timeline's marker", () => {
  render(<GltfLegend rampName="viridis" min={0} max={10} marker={5} />);
  expect(MARKER_COLOR).toBe("#ffc107");
  expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-color", MARKER_COLOR);
});

it("draws a thin tick for each further value, skipping those without one", () => {
  render(<GltfLegend rampName="viridis" min={0} max={10} marker={5} ticks={[0, 2.5, null, 10]} />);
  expect(screen.getAllByTestId("gltf-legend-value-tick").map((el) => el.getAttribute("data-x"))).toEqual(["10", "85", "310"]);
  expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "160");
});

describe("with a color scale", () => {
  const RAIN = { name: "Rain", units: "mm/hr", min: 0, max: 100 };
  const scaleOf = (setting, smallest) => (
    resolveColorScale({ id: "d", attributes: { color_scales: { Rain: setting } } }, RAIN, {}, smallest)
  );
  const tickLabels = () => screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent);

  it("labels the bar and places the marker and the ticks by a square root scale", () => {
    render(<GltfLegend rampName="viridis" scale={scaleOf({ type: "sqrt" })} marker={25} ticks={[1]} />);
    expect(tickLabels()).toEqual(["0.00", "6.25", "25.00", "56.25", "100.00"]);
    expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "160"); // half way
    expect(screen.getByTestId("gltf-legend-value-tick")).toHaveAttribute("data-x", "40"); // a tenth
    expect(screen.queryByTestId("gltf-legend-zero")).not.toBeInTheDocument();
  });

  it("labels the typed range, and writes a small value with the digits it needs", () => {
    render(<GltfLegend rampName="viridis" scale={scaleOf({ type: "log", min: 0.001, max: 10 })} />);
    expect(tickLabels()).toEqual(["0.0010", "0.01", "0.10", "1.00", "10.00"]);
  });

  it("turns the gradient round on a reversed scale", () => {
    render(<GltfLegend rampName="viridis" scale={scaleOf({ type: "linear", reversed: true })} />);
    const stops = screen.getAllByTestId("gltf-legend-stop");
    expect(stops[0].getAttribute("stop-color")).toBe("rgb(253, 231, 37)");
    expect(stops[stops.length - 1].getAttribute("stop-color")).toBe("rgb(68, 1, 84)");
    expect(tickLabels()[0]).toBe("0.00"); // the labels still run from the minimum to the maximum
  });

  it("has a swatch for zero on a log scale, where a marked zero is shown", () => {
    const scale = scaleOf({ type: "log" }, 0.5);
    const { rerender } = render(<GltfLegend rampName="viridis" scale={scale} marker={0} ticks={[0, 100]} />);
    expect(screen.getByTestId("gltf-legend-zero")).toHaveTextContent("0 or less");
    expect(screen.getByTestId("gltf-legend-zero-marker")).toBeInTheDocument();
    expect(screen.queryByTestId("gltf-legend-marker")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("gltf-legend-value-tick")).toHaveLength(1); // zero has no place on the bar
    rerender(<GltfLegend rampName="viridis" scale={scale} marker={100} />);
    expect(screen.queryByTestId("gltf-legend-zero-marker")).not.toBeInTheDocument();
    expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "310");
  });

  it("draws the baked ramp of the meshes from its colors", () => {
    render(<GltfLegend rampName="topo_atlas" scale={scaleOf({ type: "sqrt" })} />);
    expect(screen.getAllByTestId("gltf-legend-stop")[0].getAttribute("stop-color")).toBe("rgb(39, 49, 192)");
  });
});
