import PropTypes from "prop-types";
import { useContext, useMemo } from "react";
import { Viewer, CameraFlyTo } from "resium";
import {
  Ion,
  IonWorldImageryStyle,
  Rectangle,
  createWorldTerrainAsync,
} from "cesium";
import "cesium/Source/Widgets/widgets.css";
import "./timeline.css"; // after Cesium's own: a current-time marker that is easier to see and grab
import { toast } from "react-toastify";

import {
  AppContext,
  GraphicsWindowVisualsContext,
  SidePanelContext,
} from "react-tethys/context";
import CustomCamera from "./CustomCamera";
import SelectionFocus from "./SelectionFocus";
import {
  DATASET_VIZ_TYPES,
  FRAME_OBJECT,
  HOME,
} from "constants/GraphicsWindowConstants";
import { isPlotPanelId, plotPanelId, selectionDatasetId } from "constants/PlotConstants";
import { isVariablesPanelId, variablesPanelId } from "lib/sidePanels";
import CompoundWmsLayer from "./CompoundWmsLayers";
import GltfLayer from "./GltfLayers";
import CellProbe from "./CellProbe";
import MeshClock from "./MeshClock";
import WmsLayer from "./WmsLayers";
import CzmlLayer from "./CzmlLayers";

const PLACEHOLDER_ENTITY_IDS = ["None", "Loading..."]; // CZML placeholders, not features

/**
 * What a change of the globe's selected entity means for the app: the new selection (null when cleared), the
 * panels to close, and the ones to open. Any change closes the open plot sheets except the selected dataset's,
 * which is opened (or kept open, so a new feature of the same dataset only refreshes the plot). An open Variables
 * pane follows the selection to another dataset: it is closed and the selected dataset's is opened in its place.
 */
export function planSelectionChange(entityId, visibleSidePanel = []) {
  const cleared = entityId === undefined || entityId === null || PLACEHOLDER_ENTITY_IDS.includes(entityId);
  const datasetId = cleared ? null : selectionDatasetId(entityId);
  const keep = datasetId ? plotPanelId(datasetId) : null;
  const variables = datasetId ? variablesPanelId(datasetId) : null;
  const otherVariables = variables ? visibleSidePanel.filter((id) => isVariablesPanelId(id) && id !== variables) : [];
  return {
    selection: cleared ? null : entityId,
    hide: [...visibleSidePanel.filter((id) => isPlotPanelId(id) && id !== keep), ...otherVariables],
    show: [...(keep ? [keep] : []), ...(otherVariables.length > 0 ? [variables] : [])],
  };
}

const GraphicsWindow = ({ datasets }) => {
  const { tethysApp } = useContext(AppContext);
  const {
    framedObject,
    setFramedObject,
    zoomToExtent,
    setZoomToExtent,
    setSelectedCZMLPoint,
  } = useContext(GraphicsWindowVisualsContext);
  const { showPanel, hideSidePanel, visibleSidePanel } = useContext(SidePanelContext);
  // The glTF mesh layers, whose cells can be read under the mouse (see CellProbe)
  const gltfDatasets = useMemo(
    () => Object.values(datasets ?? {})
      .flatMap((group) => (group?.name === "Mesh Data" ? group.datasets : group) ?? [])
      .filter((dataset) => dataset?.viz?.type === DATASET_VIZ_TYPES.GLTF),
    [datasets]
  );

  Ion.defaultAccessToken = tethysApp.customSettings.Cesium_API_Key.value;
  const terrain_provider = createWorldTerrainAsync({
    requestVertexNormals: true,
    requestWaterMask: true,
    style: IonWorldImageryStyle.AERIAL_WITH_LABELS,
  });

  const handleComplete = () => {
    setFramedObject(null, FRAME_OBJECT);
    setZoomToExtent(null);
  };

  // Cesium raises this with undefined when the selection is cleared (a click on empty globe, or SelectionFocus
  // mirroring a cleared app selection); any change closes the plot sheets that no longer match the selection.
  const handleSelectedEntityChange = (entity) => {
    const { selection, hide, show } = planSelectionChange(entity?.id, visibleSidePanel);
    setSelectedCZMLPoint(selection);
    hide.forEach(hideSidePanel);
    show.forEach(showPanel);
  };

  return (
    <Viewer
      full
      homeButton={false} // Cesium's "View Home" flies to the whole globe; the map toolbar's Zoom to Home replaces it
      style={{ top: "50px" }}
      defaultAccessToken={Ion}
      terrainProvider={terrain_provider}
      onSelectedEntityChange={handleSelectedEntityChange}
    >
      <CustomCamera />
      <MeshClock />
      <SelectionFocus />
      <CellProbe datasets={gltfDatasets} />
      {zoomToExtent !== null &&
        zoomToExtent === HOME &&
        framedObject?.[zoomToExtent] !== undefined && (
          <CameraFlyTo
            destination={Rectangle.fromDegrees(...framedObject[zoomToExtent])}
            onComplete={handleComplete}
          />
        )}
      {zoomToExtent !== null &&
        zoomToExtent === FRAME_OBJECT &&
        framedObject?.[zoomToExtent] !== undefined && (
          <CameraFlyTo
            destination={(() => {
              const [min_x, min_y, max_x, max_y] = framedObject[FRAME_OBJECT];
              const width = max_x - min_x;
              const height = max_y - min_y;
              const buffer_width = 0.5 * width;
              const buffer_height = 0.5 * height;
              const expanded_min_x = min_x - buffer_width;
              const expanded_min_y = min_y - buffer_height;
              const expanded_max_x = max_x + buffer_width;
              const expanded_max_y = max_y + buffer_height;
              return Rectangle.fromDegrees(
                expanded_min_x,
                expanded_min_y,
                expanded_max_x,
                expanded_max_y
              );
            })()}
            onComplete={handleComplete}
          />
        )}
      {Object.values(datasets)
        .reverse()
        .map((dataset_array) => {
          if (dataset_array?.name === "Mesh Data") {
            dataset_array = dataset_array.datasets;
          }
          return dataset_array
            .slice(0)
            .reverse()
            .map((dataset, i) => {
              if (dataset.viz === undefined) {
                return null;
              }
              if (dataset.viz.type === DATASET_VIZ_TYPES.GLTF) {
                return (
                  <GltfLayer
                    key={`gltf-layer-${dataset.id}`}
                    dataset={dataset}
                    datasetIndex={i}
                  />
                );
              } else if (dataset.viz.type === DATASET_VIZ_TYPES.WMS) {
                return (
                  <WmsLayer
                    key={`wms-layer-${dataset.id}`}
                    dataset={dataset}
                    datasetIndex={i}
                  />
                );
              } else if (dataset.viz.type === DATASET_VIZ_TYPES.WMS_COMPOUND) {
                return (
                  <CompoundWmsLayer
                    key={`compound-wms-layer-${dataset.id}`}
                    dataset={dataset}
                  />
                );
              } else if (dataset.viz.type === DATASET_VIZ_TYPES.CZML) {
                return (
                  <CzmlLayer
                    key={`czml-layer-${dataset.id}`}
                    dataset={dataset}
                    datasetIndex={i}
                  />
                );
              }
              toast.error(
                `This dataset's viz type is not handled. Dataset Id: ${dataset.id} Type: ${dataset.viz.type}`,
                {
                  position: "top-right",
                  autoClose: 3000,
                  hideProgressBar: false,
                  closeOnClick: true,
                  pauseOnHover: true,
                  draggable: true,
                  progress: undefined,
                }
              );
              return null;
            });
        })}
    </Viewer>
  );
};

GraphicsWindow.propTypes = {
  datasets: PropTypes.object, // This gets checked before the datasets gets populated unfortunately :/
};

export default GraphicsWindow;
