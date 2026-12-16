import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { datasetPropTypes } from "components/tree/propTypes";
import { Model } from "resium";
import { Cartesian3, CustomShader, LightingModel, TextureUniform, Transforms, UniformType } from "cesium";
import { GraphicsWindowVisualsContext, ProjectContext } from "react-tethys/context";
import { DO_NOT_SET_LAYER } from "constants/GraphicsWindowConstants";
import extractLayerName from "lib/extractLayerName";
import { RAMP_TEXTURE_WIDTH, isDefaultRamp, rampTexels, resolveRampName } from "lib/colorRamps";
import { LOG, SQRT, ZERO_BYTES, isPlainScale, resolveColorScale } from "lib/colorScale";
import { findVariable, getVariables, timestepForTime } from "lib/meshTimeSeries";

/** The variable of a mesh dataset that is shown: the selected one, else its first; null without `viz.variables`. */
export function shownVariable(dataset, visibleCZMLObject) {
  const variables = getVariables(dataset);
  if (!variables) return null;
  return findVariable(dataset, visibleCZMLObject?.[dataset.id]) ?? variables[0];
}

/**
 * The media-relative glTF url a dataset should show right now: the time step of the selected variable at the
 * current mesh clock time, or (datasets without viz.variables) the url matching the selected layer name.
 */
export function desiredGltfUrl(dataset, visibleCZMLObject, meshClockTime) {
  const variable = shownVariable(dataset, visibleCZMLObject);
  if (variable) {
    return timestepForTime(variable, meshClockTime)?.url ?? null;
  }
  const urls = dataset?.viz?.url ?? [];
  if (urls.length > 1) {
    const index = urls.findIndex(
      (url) => extractLayerName(url, dataset.id) === visibleCZMLObject?.[dataset.id]
    );
    return urls[index >= 0 ? index : 0];
  }
  return urls[0] ?? null;
}

const OTHER_SLOT = { a: "b", b: "a" };

/**
 * Relief shading shared by the mesh shaders. Cesium's own lighting is switched off (UNLIT) because it follows the
 * sun, so the mesh brightens and darkens as the clock animates. Instead the surface is shaded by a light fixed
 * relative to the viewer (above and to the left of the camera), which keeps the relief visible and stable while
 * the clock runs.
 */
const HILLSHADE_GLSL = `
  const vec3 LIGHT_DIRECTION_EC = normalize(vec3(-0.4, 0.6, 1.0)); // eye coordinates: x right, y up, z toward the viewer
  const float AMBIENT = 0.35;

  float hillshade(vec3 normalEC) {
    float diffuse = max(dot(normalize(normalEC), LIGHT_DIRECTION_EC), 0.0);
    return AMBIENT + (1.0 - AMBIENT) * diffuse;
  }
`;

let hillshadeShader = null;

/**
 * Shader for meshes drawn with the color ramp baked into the glTF file: keeps the color Cesium sampled from that
 * texture and only applies the relief shading. Built on first use so the cesium module is only touched at run time.
 */
export function getHillshadeShader() {
  if (!hillshadeShader) {
    hillshadeShader = new CustomShader({
      lightingModel: LightingModel.UNLIT,
      fragmentShaderText: `
        ${HILLSHADE_GLSL}
        void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
          material.diffuse *= hillshade(fsInput.attributes.normalEC);
        }
      `,
    });
  }
  return hillshadeShader;
}

const colorVector = (color) => new Cartesian3(color.red, color.green, color.blue);

/**
 * Shader for a mesh drawn in one color with the relief shading: the surface of basin averaged output, which has a
 * single value. The color is a uniform, so it changes (see setSolidColor) without the model being built again.
 */
export function makeSolidColorShader(color) {
  return new CustomShader({
    lightingModel: LightingModel.UNLIT,
    uniforms: { u_color: { type: UniformType.VEC3, value: colorVector(color) } },
    fragmentShaderText: `
      ${HILLSHADE_GLSL}
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        material.diffuse = u_color * hillshade(fsInput.attributes.normalEC);
      }
    `,
  });
}

/** Change the color of a shader made by makeSolidColorShader. */
export function setSolidColor(shader, color) {
  shader.setUniform("u_color", colorVector(color));
}

const rampShaders = new Map();

/**
 * Shader for meshes drawn with a user-selected color ramp (see lib/colorRamps). The glTF files store each cell's
 * normalized value (0 = variable minimum, 1 = maximum) as the v texture coordinate, with u = 1 marking cells
 * without a value, so the ramp is looked up in a small ramp texture instead of the one baked into the file. One
 * shader per ramp, shared by every model that uses it, so the texture is uploaded once.
 */
export function getRampShader(rampName) {
  if (isDefaultRamp(rampName)) return getHillshadeShader();
  if (!rampShaders.has(rampName)) {
    rampShaders.set(
      rampName,
      new CustomShader({
        lightingModel: LightingModel.UNLIT,
        uniforms: {
          u_colorRamp: {
            type: UniformType.SAMPLER_2D,
            value: rampTexture(rampName),
          },
        },
        fragmentShaderText: `
          ${HILLSHADE_GLSL}
          void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
            vec2 uv = fsInput.attributes.texCoord_0;
            if (uv.x > 0.5) {
              discard; // no value for this cell
            }
            vec3 color = texture(u_colorRamp, vec2(uv.y, 0.5)).rgb;
            material.diffuse = color * hillshade(fsInput.attributes.normalEC);
          }
        `,
      })
    );
  }
  return rampShaders.get(rampName);
}

const rampTexture = (rampName) => new TextureUniform({
  typedArray: rampTexels(rampName),
  width: RAMP_TEXTURE_WIDTH,
  height: 1,
  repeat: false, // clamp to the edge: the maximum must not blend with the minimum's texel
});

const SCALE_TYPE_CODES = { [SQRT]: 1, [LOG]: 2 }; // linear: 0

/**
 * The uniforms that tell a scale shader (see getScaleShader) the color scale of a variable: the range the files
 * were written for (a cell's v is where its value sits in it), and the type, range and direction of the scale.
 */
export function scaleUniforms(scale) {
  return {
    u_dataMin: scale.dataMin,
    u_dataSpan: scale.dataMax - scale.dataMin,
    u_scaleMin: scale.min,
    u_scaleMax: scale.max,
    u_scaleType: SCALE_TYPE_CODES[scale.type] ?? 0,
    u_reversed: scale.reversed ? 1 : 0,
  };
}

const scaleShaders = new Map();

/**
 * Shader for a mesh drawn with a color scale that is not the plain one (see lib/colorScale): square root or log, a
 * typed range, or a reversed ramp. A cell's value is worked back from its v texture coordinate and the range the
 * files were written for, placed on the scale as lib/colorScale scalePosition does, and looked up in the ramp
 * texture (the baked Topo Atlas ramp too, from its colors). On a log scale a cell at or below zero gets the color
 * of zero.
 *
 * One shader per `key` (a variable of a dataset) and ramp: the scale is in its uniforms, which setScale changes
 * without the models being built again. It is kept while a layer draws with it (see holdScaleShader).
 */
export function getScaleShader(key, rampName, scale) {
  const shaderKey = `${key}:${rampName}`;
  if (!scaleShaders.has(shaderKey)) {
    const uniforms = Object.fromEntries(
      Object.entries(scaleUniforms(scale)).map(([name, value]) => [name, { type: UniformType.FLOAT, value }])
    );
    scaleShaders.set(
      shaderKey,
      new CustomShader({
        lightingModel: LightingModel.UNLIT,
        uniforms: { ...uniforms, u_colorRamp: { type: UniformType.SAMPLER_2D, value: rampTexture(rampName) } },
        fragmentShaderText: `
          ${HILLSHADE_GLSL}
          const vec3 ZERO_COLOR = vec3(${ZERO_BYTES.map((byte) => (byte / 255).toFixed(4)).join(", ")});

          void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
            vec2 uv = fsInput.attributes.texCoord_0;
            if (uv.x > 0.5) {
              discard; // no value for this cell
            }
            float value = u_dataMin + uv.y * u_dataSpan;
            bool isLog = u_scaleType > 1.5;
            vec3 color = ZERO_COLOR;
            if (!isLog || value > 0.0) {
              float t = isLog
                ? log(max(value, u_scaleMin) / u_scaleMin) / log(u_scaleMax / u_scaleMin)
                : (value - u_scaleMin) / (u_scaleMax - u_scaleMin);
              t = clamp(t, 0.0, 1.0);
              if (u_scaleType > 0.5 && !isLog) {
                t = sqrt(t);
              }
              if (u_reversed > 0.5) {
                t = 1.0 - t;
              }
              color = texture(u_colorRamp, vec2(t, 0.5)).rgb;
            }
            material.diffuse = color * hillshade(fsInput.attributes.normalEC);
          }
        `,
      })
    );
  }
  return scaleShaders.get(shaderKey);
}

const scaleShaderUsers = new Map();

/**
 * Tell that a mesh layer draws with the scale shader of `key` and `rampName`. Returns the function that tells it
 * no longer does: a shader no layer uses is destroyed (its ramp texture with it) and made again when next asked
 * for. That is checked a moment later, so a layer that lets go and takes the shader again at once (it is mounted
 * again, as React does twice in development) keeps it.
 */
export function holdScaleShader(key, rampName) {
  const shaderKey = `${key}:${rampName}`;
  scaleShaderUsers.set(shaderKey, (scaleShaderUsers.get(shaderKey) ?? 0) + 1);
  return () => {
    scaleShaderUsers.set(shaderKey, scaleShaderUsers.get(shaderKey) - 1);
    setTimeout(() => {
      if (scaleShaderUsers.get(shaderKey) > 0) return;
      scaleShaderUsers.delete(shaderKey);
      const shader = scaleShaders.get(shaderKey);
      scaleShaders.delete(shaderKey);
      if (shader && !shader.isDestroyed?.()) shader.destroy?.();
    }, 0);
  };
}

/** Give a shader made by getScaleShader another scale. */
export function setScale(shader, scale) {
  Object.entries(scaleUniforms(scale)).forEach(([name, value]) => shader.setUniform(name, value));
}

/**
 * Renders a glTF mesh dataset with two model "slots" so time steps swap without a blank frame: the visible slot
 * keeps showing the current model while the next url loads hidden in the other slot, then they swap once the
 * hidden model is ready.
 */
const GltfLayer = ({ dataset }) => {
  const TETHYS_MEDIA_URL = process.env.TETHYS_MEDIA_URL;
  const {
    visibleObjects, visibleCZMLObject, meshClockTime, colorRamps, colorScales,
  } = useContext(GraphicsWindowVisualsContext);
  const { projectId } = useContext(ProjectContext);
  const [slots, setSlots] = useState({ a: null, b: null, visible: "a" });

  // A hidden dataset is left without a selected layer (see the tree items). While it is hidden the mesh keeps the
  // variable it showed, not its first one: that model would be drawn for a moment when the dataset is shown again,
  // until the model of the variable it comes back with has loaded. (A dataset that is shown without a selected
  // layer is drawn with its first variable, as the cell probe reads it.)
  const hidden = visibleObjects?.[projectId] !== undefined && !visibleObjects[projectId].includes(dataset.id);
  const selected = visibleCZMLObject?.[dataset.id];
  const lastSelectedRef = useRef(null);
  if (selected && selected !== DO_NOT_SET_LAYER) lastSelectedRef.current = selected;
  const layers = hidden && selected === DO_NOT_SET_LAYER && lastSelectedRef.current
    ? { ...visibleCZMLObject, [dataset.id]: lastSelectedRef.current }
    : visibleCZMLObject;

  const desiredUrl = desiredGltfUrl(dataset, layers, meshClockTime);

  useEffect(() => {
    if (!desiredUrl) return;
    setSlots((prev) => {
      const hidden = OTHER_SLOT[prev.visible]; // the slot that is not on screen
      if (prev[prev.visible] === desiredUrl) {
        // Already showing it; drop any load that is no longer wanted.
        return prev[hidden] === null ? prev : { ...prev, [hidden]: null };
      }
      if (prev[prev.visible] === null) {
        // Nothing on screen yet: load straight into the visible slot.
        return { ...prev, [prev.visible]: desiredUrl };
      }
      if (prev[hidden] === desiredUrl) return prev; // Already loading it.
      return { ...prev, [hidden]: desiredUrl }; // Load hidden; swap when ready.
    });
  }, [desiredUrl]);

  const handleHiddenReady = useCallback((slot) => {
    setSlots((prev) => {
      if (prev.visible === slot || prev[slot] === null) return prev;
      return { ...prev, [prev.visible]: null, visible: slot };
    });
  }, []);

  const handleHiddenError = useCallback((slot, error) => {
    console.error(`Failed to load mesh time step for dataset ${dataset.id}`, error);
    setSlots((prev) => (prev.visible === slot ? prev : { ...prev, [slot]: null }));
  }, [dataset.id]);

  const gltf_origin = dataset.viz?.origin;
  const enuMatrix = useMemo(
    () => (gltf_origin ? Transforms.northUpEastToFixedFrame(Cartesian3.fromDegrees(...gltf_origin)) : null),
    [gltf_origin]
  );

  // The color scale of the variable shown (see lib/colorScale). With the plain one the mesh is drawn as its files
  // were written; any other is applied in a shader of the variable, which follows the scale through its uniforms.
  const rampName = resolveRampName(dataset, colorRamps);
  const variable = shownVariable(dataset, layers);
  const scale = useMemo(() => resolveColorScale(dataset, variable, colorScales), [dataset, variable, colorScales]);
  const scaled = scale.min !== undefined && !isPlainScale(scale);
  const scaleKey = scaled ? `${dataset.id}:${variable.name}` : null;
  const customShader = scaleKey ? getScaleShader(scaleKey, rampName, scale) : getRampShader(rampName);
  useEffect(() => {
    if (scaled) setScale(customShader, scale);
  }, [scaled, customShader, scale]);
  // The scale shader is this layer's while it draws with it, and is freed once no layer does
  useEffect(() => (scaleKey ? holdScaleShader(scaleKey, rampName) : undefined), [scaleKey, rampName]);

  if (!enuMatrix) return null; // TODO: add warning icon to dataset to indicate issue

  let show = false;
  if (visibleObjects?.[projectId] !== undefined) {
    show = visibleObjects[projectId].includes(dataset.id);
  }

  return (
    <>
      {["a", "b"].map((slot) => {
        const url = slots[slot];
        if (!url) return null;
        const isVisible = slots.visible === slot;
        return (
          <Model
            key={`graphics-model-${dataset.id}-${slot}-${url}`}
            url={TETHYS_MEDIA_URL + url}
            modelMatrix={enuMatrix}
            minimumPixelSize={10}
            customShader={customShader}
            show={isVisible && show}
            onReady={isVisible ? undefined : () => handleHiddenReady(slot)}
            onError={isVisible ? undefined : (error) => handleHiddenError(slot, error)}
          />
        );
      })}
    </>
  );
};

GltfLayer.propTypes = {
  dataset: datasetPropTypes.isRequired,
  datasetIndex: PropTypes.number,
};

export default GltfLayer;
