/* eslint-disable react/prop-types -- the resium Model mock below just echoes its props */
import { act, render, screen } from "@testing-library/react";

import { GraphicsWindowVisualsContext, ProjectContext } from "react-tethys/context";
import { DO_NOT_SET_LAYER } from "constants/GraphicsWindowConstants";
import { makeMesh, makeStaticMesh, makeTimeSeriesMesh } from "config/tests/mocks/meshMock";
import GltfLayer, {
  desiredGltfUrl, getHillshadeShader, getRampShader, getScaleShader, scaleUniforms, holdScaleShader,
} from "./GltfLayers";

const mockModelProps = {};
jest.mock("resium", () => ({
  Model: (props) => {
    // eslint-disable-next-line no-undef
    mockModelProps[props.url] = props;
    return <div data-testid="model" data-url={props.url} data-show={String(props.show)} />;
  },
}));
// Plain functions, not jest.fn: the jest config resets mock implementations before every test.
jest.mock("cesium", () => ({
  Cartesian3: { fromDegrees: () => ({}) },
  CustomShader: function CustomShader(options) {
    this.options = options;
    this.set = {};
    this.setUniform = (name, value) => { this.set[name] = value; };
    this.destroyed = false;
    this.isDestroyed = () => this.destroyed;
    this.destroy = () => { this.destroyed = true; };
  },
  LightingModel: { UNLIT: "UNLIT" },
  TextureUniform: function TextureUniform(options) { this.options = options; },
  Transforms: { northUpEastToFixedFrame: () => ({ matrix: true }) },
  UniformType: { SAMPLER_2D: "sampler2D", FLOAT: "float" },
}));

const T0 = Date.UTC(2004, 5, 1, 0);
const HOUR = 60 * 60 * 1000;
const projectId = "project-1";

const renderLayer = (dataset, visibleCZMLObject, meshClockTime, colorRamps = {}, colorScales = {}) => {
  const value = {
    visibleObjects: { [projectId]: [dataset.id] }, visibleCZMLObject, meshClockTime, colorRamps, colorScales,
  };
  const tree = (
    <ProjectContext.Provider value={{ projectId }}>
      <GraphicsWindowVisualsContext.Provider value={value}>
        <GltfLayer dataset={dataset} />
      </GraphicsWindowVisualsContext.Provider>
    </ProjectContext.Provider>
  );
  const utils = render(tree);
  const rerenderAt = (time, selected = visibleCZMLObject, shown = true) =>
    utils.rerender(
      <ProjectContext.Provider value={{ projectId }}>
        <GraphicsWindowVisualsContext.Provider
          value={{
            ...value,
            visibleObjects: { [projectId]: shown ? [dataset.id] : [] },
            visibleCZMLObject: selected,
            meshClockTime: time,
          }}
        >
          <GltfLayer dataset={dataset} />
        </GraphicsWindowVisualsContext.Provider>
      </ProjectContext.Provider>
    );
  return { ...utils, rerenderAt };
};

const models = () => screen.queryAllByTestId("model").map((el) => ({
  url: el.getAttribute("data-url"),
  show: el.getAttribute("data-show") === "true",
}));

describe("desiredGltfUrl", () => {
  it("picks the time step of the selected variable", () => {
    const dataset = makeTimeSeriesMesh();
    expect(desiredGltfUrl(dataset, { [dataset.id]: "Mu" }, T0)).toContain("0000_00i_Mu.glb");
    expect(desiredGltfUrl(dataset, { [dataset.id]: "Mu" }, T0 + 12 * HOUR)).toContain("0010_00i_Mu.glb");
    expect(desiredGltfUrl(dataset, { [dataset.id]: "Nwt" }, T0 + 12 * HOUR)).toContain("0000_00i_Nwt.glb");
  });
  it("defaults to the first variable and keeps the url behaviour for datasets without variables", () => {
    const dataset = makeTimeSeriesMesh();
    expect(desiredGltfUrl(dataset, {}, null)).toContain("0000_00i_Mu.glb");
    const mesh = makeMesh("x");
    expect(desiredGltfUrl(mesh, {}, null)).toBe(mesh.viz.url[0]);
  });
});

describe("GltfLayer double buffering", () => {
  beforeEach(() => {
    process.env.TETHYS_MEDIA_URL = "/media/";
  });

  it("keeps the current model visible until the next time step is ready", () => {
    const dataset = makeTimeSeriesMesh();
    const selected = { [dataset.id]: "Mu" };
    const { rerenderAt } = renderLayer(dataset, selected, T0);

    expect(models()).toEqual([{ url: "/media/" + dataset.viz.variables[0].timesteps[0].url, show: true }]);

    rerenderAt(T0 + 10 * HOUR);
    const step1 = "/media/" + dataset.viz.variables[0].timesteps[1].url;
    expect(models()).toEqual([
      { url: "/media/" + dataset.viz.variables[0].timesteps[0].url, show: true },
      { url: step1, show: false },
    ]);

    act(() => mockModelProps[step1].onReady());
    expect(models()).toEqual([{ url: step1, show: true }]);
  });

  it("replaces an in-flight load when the desired time step changes again", () => {
    const dataset = makeTimeSeriesMesh();
    const selected = { [dataset.id]: "Mu" };
    const { rerenderAt } = renderLayer(dataset, selected, T0);
    rerenderAt(T0 + 10 * HOUR);
    rerenderAt(T0 + 20 * HOUR);
    const step2 = "/media/" + dataset.viz.variables[0].timesteps[2].url;
    expect(models().map((m) => m.url)).toEqual(["/media/" + dataset.viz.variables[0].timesteps[0].url, step2]);
    act(() => mockModelProps[step2].onReady());
    expect(models()).toEqual([{ url: step2, show: true }]);
  });

  it("switches variables through the hidden slot too", () => {
    const dataset = makeTimeSeriesMesh();
    const { rerenderAt } = renderLayer(dataset, { [dataset.id]: "Mu" }, T0);
    rerenderAt(T0, { [dataset.id]: "Nwt" });
    const nwt0 = "/media/" + dataset.viz.variables[1].timesteps[0].url;
    expect(models().map((m) => m.url)).toContain(nwt0);
    act(() => mockModelProps[nwt0].onReady());
    expect(models()).toEqual([{ url: nwt0, show: true }]);
  });

  it("keeps the variable it showed while its dataset is hidden, so it comes back without its first one", () => {
    const dataset = makeTimeSeriesMesh(); // Mu first, then Nwt
    const { rerenderAt } = renderLayer(dataset, { [dataset.id]: "Mu" }, T0);
    rerenderAt(T0, { [dataset.id]: "Nwt" });
    const nwt0 = "/media/" + dataset.viz.variables[1].timesteps[0].url;
    act(() => mockModelProps[nwt0].onReady());
    // hidden: the tree item leaves the dataset without a selected layer
    rerenderAt(T0, { [dataset.id]: DO_NOT_SET_LAYER }, false);
    expect(models().map((model) => model.url)).toEqual([nwt0]); // no model of Mu is loaded behind it
    // and shown again with the variable it showed
    rerenderAt(T0, { [dataset.id]: "Nwt" });
    expect(models()).toEqual([{ url: nwt0, show: true }]);
  });

  it("is drawn with its first variable when it is shown without a selected layer, as the cell probe reads it", () => {
    const dataset = makeTimeSeriesMesh();
    const { rerenderAt } = renderLayer(dataset, { [dataset.id]: "Nwt" }, T0);
    const mu0 = "/media/" + dataset.viz.variables[0].timesteps[0].url;
    rerenderAt(T0, { [dataset.id]: DO_NOT_SET_LAYER }, true); // shown by the show-all of its realization
    expect(models().map((model) => model.url)).toContain(mu0);
  });

  it("falls back to its first variable when the one it showed is no longer among its variables", () => {
    const dataset = makeTimeSeriesMesh();
    const { rerenderAt } = renderLayer(dataset, { [dataset.id]: "Gone" }, T0);
    const mu0 = "/media/" + dataset.viz.variables[0].timesteps[0].url;
    rerenderAt(T0, { [dataset.id]: DO_NOT_SET_LAYER }, false);
    expect(models().map((model) => model.url)).toEqual([mu0]);
  });

  it("is drawn with its first variable while it has shown none yet", () => {
    const dataset = makeTimeSeriesMesh();
    renderLayer(dataset, { [dataset.id]: DO_NOT_SET_LAYER }, T0);
    expect(models().map((model) => model.url)).toEqual(["/media/" + dataset.viz.variables[0].timesteps[0].url]);
  });

  it("shades every model with a viewer-fixed light instead of the sun", () => {
    const dataset = makeTimeSeriesMesh();
    renderLayer(dataset, { [dataset.id]: "Mu" }, T0);
    const props = mockModelProps["/media/" + dataset.viz.variables[0].timesteps[0].url];
    expect(props.customShader.options.lightingModel).toBe("UNLIT");
    expect(props.customShader.options.fragmentShaderText).toContain("fsInput.attributes.normalEC");
    expect(props.customShader.options.uniforms).toBeUndefined(); // default ramp: the color baked into the file
    expect(props.customShader).toBe(getHillshadeShader());
  });

  it("colors the model with the ramp saved on the dataset, on both slots across a time step swap", () => {
    const dataset = { ...makeTimeSeriesMesh(), attributes: { color_ramp: "viridis" } };
    const { rerenderAt } = renderLayer(dataset, { [dataset.id]: "Mu" }, T0);
    rerenderAt(T0 + 10 * HOUR);
    const [step0, step1] = dataset.viz.variables[0].timesteps.map((t) => "/media/" + t.url);
    const shader = mockModelProps[step0].customShader;
    expect(mockModelProps[step1].customShader).toBe(shader);
    expect(shader).toBe(getRampShader("viridis"));
    expect(shader).not.toBe(getHillshadeShader());
    expect(shader.options.lightingModel).toBe("UNLIT");
    const glsl = shader.options.fragmentShaderText;
    expect(glsl).toContain("fsInput.attributes.texCoord_0");
    expect(glsl).toContain("texture(u_colorRamp");
    expect(glsl).toContain("discard");
    expect(glsl).toContain("fsInput.attributes.normalEC");
    const texture = shader.options.uniforms.u_colorRamp;
    expect(texture.type).toBe("sampler2D");
    expect(texture.value.options).toMatchObject({ width: 256, height: 1, repeat: false });
    expect(texture.value.options.typedArray).toBeInstanceOf(Uint8Array);
    expect(texture.value.options.typedArray.length).toBe(256 * 4);
  });

  it("draws a mesh with a color scale in a shader of its variable, the baked ramp too", () => {
    const dataset = makeTimeSeriesMesh(); // Nwt: 1.5 .. 3.5
    const scales = { [dataset.id]: { Nwt: { type: "sqrt", max: 3, reversed: true } } };
    renderLayer(dataset, { [dataset.id]: "Nwt" }, T0, {}, scales);
    const shader = mockModelProps["/media/" + dataset.viz.variables[1].timesteps[0].url].customShader;
    expect(shader).not.toBe(getHillshadeShader());
    const { uniforms, fragmentShaderText: glsl } = shader.options;
    expect(uniforms.u_colorRamp.value.options.typedArray.slice(0, 3)).toEqual(new Uint8Array([39, 49, 192])); // Topo Atlas
    expect(uniforms.u_dataMin).toEqual({ type: "float", value: 1.5 });
    expect(glsl).toContain("u_dataMin + uv.y * u_dataSpan");
    expect(glsl).toContain("sqrt(t)");
    expect(glsl).toContain("log(");
    expect(glsl).toContain("discard");
    expect(glsl).toContain("ZERO_COLOR = vec3(0.8824, 0.8824, 0.8824)");
    // the scale is in the uniforms
    expect(shader.set).toEqual({
      u_dataMin: 1.5, u_dataSpan: 2, u_scaleMin: 1.5, u_scaleMax: 3, u_scaleType: 1, u_reversed: 1,
    });
  });

  it("follows a changed scale through the uniforms of the same shader, and goes back to the files' colors", () => {
    const dataset = makeTimeSeriesMesh();
    const url = "/media/" + dataset.viz.variables[1].timesteps[0].url;
    const withScale = (setting) => (
      <ProjectContext.Provider value={{ projectId }}>
        <GraphicsWindowVisualsContext.Provider
          value={{
            visibleObjects: { [projectId]: [dataset.id] },
            visibleCZMLObject: { [dataset.id]: "Nwt" },
            meshClockTime: T0,
            colorRamps: {},
            colorScales: { [dataset.id]: { Nwt: setting } },
          }}
        >
          <GltfLayer dataset={dataset} />
        </GraphicsWindowVisualsContext.Provider>
      </ProjectContext.Provider>
    );
    const { rerender } = render(withScale({ type: "log" }));
    const shader = mockModelProps[url].customShader;
    expect(shader.set).toMatchObject({ u_scaleType: 2, u_scaleMin: 1.5, u_scaleMax: 3.5, u_reversed: 0 });
    rerender(withScale({ type: "linear", min: 2 }));
    expect(mockModelProps[url].customShader).toBe(shader);
    expect(shader.set).toMatchObject({ u_scaleType: 0, u_scaleMin: 2 });
    rerender(withScale({ type: "linear" })); // the plain scale
    expect(mockModelProps[url].customShader).toBe(getHillshadeShader());
  });

  it("frees a scale shader once no layer draws with it, and not one that is taken again at once", () => {
    jest.useFakeTimers();
    try {
      const scale = { type: "sqrt", min: 0, max: 4, dataMin: 0, dataMax: 4, reversed: false };
      const shader = getScaleShader("free:Nwt", "viridis", scale);
      const first = holdScaleShader("free:Nwt", "viridis");
      first();
      const second = holdScaleShader("free:Nwt", "viridis"); // mounted again before the check
      jest.runAllTimers();
      expect(shader.isDestroyed()).toBe(false);
      expect(getScaleShader("free:Nwt", "viridis", scale)).toBe(shader);
      second();
      jest.runAllTimers();
      expect(shader.isDestroyed()).toBe(true);
      expect(getScaleShader("free:Nwt", "viridis", scale)).not.toBe(shader); // made again when next asked for
    } finally {
      jest.useRealTimers();
    }
  });

  it("frees the scale shader of a layer that is removed or goes back to the plain scale", () => {
    jest.useFakeTimers();
    try {
      const dataset = makeTimeSeriesMesh();
      const scales = { [dataset.id]: { Nwt: { type: "sqrt" } } };
      const { unmount } = renderLayer(dataset, { [dataset.id]: "Nwt" }, T0, { [dataset.id]: "plasma" }, scales);
      const shader = mockModelProps["/media/" + dataset.viz.variables[1].timesteps[0].url].customShader;
      jest.runAllTimers();
      expect(shader.isDestroyed()).toBe(false);
      unmount();
      jest.runAllTimers();
      expect(shader.isDestroyed()).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it("keeps one scale shader per variable and ramp", () => {
    const scale = { type: "sqrt", min: 0, max: 4, dataMin: 0, dataMax: 4, reversed: false };
    expect(getScaleShader("d:Nwt", "viridis", scale)).toBe(getScaleShader("d:Nwt", "viridis", scale));
    expect(getScaleShader("d:Nwt", "viridis", scale)).not.toBe(getScaleShader("d:Mu", "viridis", scale));
    expect(getScaleShader("d:Nwt", "viridis", scale)).not.toBe(getScaleShader("d:Nwt", "turbo", scale));
    expect(scaleUniforms({ ...scale, type: "log", reversed: true })).toMatchObject({ u_scaleType: 2, u_reversed: 1 });
  });

  it("shares one shader per ramp and lets the session selection override the saved ramp", () => {
    expect(getRampShader("turbo")).toBe(getRampShader("turbo"));
    expect(getRampShader("turbo")).not.toBe(getRampShader("viridis"));
    expect(getRampShader("no-such-ramp")).toBe(getHillshadeShader());

    const dataset = { ...makeStaticMesh(), attributes: { color_ramp: "viridis" } };
    renderLayer(dataset, {}, null, { [dataset.id]: "turbo" });
    const props = mockModelProps["/media/" + dataset.viz.url[0]];
    expect(props.customShader).toBe(getRampShader("turbo"));
  });

  it("hides the model when the dataset is not visible and renders nothing without an origin", () => {
    const dataset = makeTimeSeriesMesh();
    const value = { visibleObjects: { [projectId]: [] }, visibleCZMLObject: {}, meshClockTime: null };
    render(
      <ProjectContext.Provider value={{ projectId }}>
        <GraphicsWindowVisualsContext.Provider value={value}>
          <GltfLayer dataset={dataset} />
          <GltfLayer dataset={{ ...makeMesh("y"), viz: { ...makeMesh("y").viz, origin: undefined } }} />
        </GraphicsWindowVisualsContext.Provider>
      </ProjectContext.Provider>
    );
    expect(models()).toEqual([{ url: "/media/" + dataset.viz.variables[0].timesteps[0].url, show: false }]);
  });
});
