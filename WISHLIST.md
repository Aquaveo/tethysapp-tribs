# Wish list

Follow-ups that were noted but deliberately deferred. Newest at the bottom.

## Dev container

- **Vendor the MPI C++ bindings with tRIBSpar instead of mixing package sources.** `tRIBSpar` links
  `libmpi.so.40` and `libmpi_cxx.so.40`. The dev image installs OpenMPI 4 from conda-forge (runtime + `mpirun`) and
  takes `libmpi_cxx.so.40` from Debian bookworm's OpenMPI 4.1.4 package, because conda-forge does not build the C++
  bindings and OpenMPI 5 (Debian 13) dropped them. Cleaner options: ship `libmpi_cxx.so.40` next to the binary in
  `tribs_adapter/tribs/`, or rebuild `tRIBSpar` against a consistently packaged MPI. See `Dockerfile.devcontainer`.
- **Stale PATH in `/etc/environment`.** The base image sets `PATH` to `/opt/conda/miniconda/envs/tethys/bin`, which
  does not exist (the env is `/opt/conda/envs/tethys`). Jobs work because scripts use the `/opt/tethys-python` shebang
  and the tRIBS launcher resolves `mpirun` itself, but anything relying on PATH in a Condor job will not find the env.
- **File database permissions on non-macOS hosts.** Condor jobs run as `condoruser` and write into root-owned file
  database directories. This only works because the Docker Desktop bind mount ignores ownership; on a Linux host the
  same setup would fail with permission errors.

## tRIBS output visualization (glTF)

- **Expose Voronoi cell clipping as a setting.** `tRIBSMeshViz(clip_cells_to_mesh=...)` clips cells to the mesh
  footprint (on by default), which removes the long slivers that flat boundary triangles produce at the outlet (see
  test6). The spatial manager does not pass the flag, so it cannot yet be turned off per dataset or per user.
- **Reduce glTF size further.** Voronoi rendering duplicates vertices per cell, so files are ~3.5x the old TIN
  files (7.4 MB per variable per time step on examplebasin). Dropping the NORMAL attribute or quantizing texture
  coordinates would cut this; one file per variable per time step is also worth revisiting.
- **Convert mesh coordinates without a datum grid when the grid cannot be had.** For a mesh in a NAD83 projection
  (e.g. EPSG:26913) PROJ wants a datum grid file, which it downloads when `PROJ_NETWORK=ON` (the conda environment
  sets it). When the download fails the conversion returns infinity: `tRIBSMeshViz._compute_centers` and
  `_compute_model_bounds` (`tribs_adapter/io/tribs_mesh.py`) then raise "Projection Error", the basin surface is
  skipped with a warning, and the TIN and gridded layers use the same conversion (what they do then is unchecked).
  Seen in the adapter's CI on 2026-12-01 (two basin surface tests, since given EPSG:32613). Retry without the grid
  when the result is infinite (about 0.1 m off on salas), or build the transformer with the network off.
- **Cell value readout follow-ups** (hover and click on mesh layers landed 2026-11-30: `CellProbe.js`,
  `lib/meshCells.js`, values read back from the `.glb` on screen).
  - *Node ID in the readout.* The mesh file does not say which tRIBS node a cell belongs to; the adapter would have
    to write it (a sidecar with one id per cell, or a vertex attribute).
  - *Time series plot of a clicked cell.* Needs the cell's series from the adapter (the browser only has the time
    step on screen).
  - *Exact file values.* The readout is the normalized value in the file scaled back to the variable's range, good
    to about six digits of that range. Raw values would need the sidecar above.
  - *Marker on the default-ramp legend.* With the default ramp the legend is the image written with the files, so
    the selected cell's value is only written under it, not marked on the bar.
  - *Faster hit test for very large meshes.* Every triangle is tested against the ray (fine at tens of thousands of
    cells); a grid over the triangles would keep hover smooth on meshes of several hundred thousand triangles.
- **Cell edges in the app.** The debugging viewer draws cell outlines; the app could ship a LINES primitive (or a
  second glTF) so outlines can be toggled in Cesium.
- **Mesh time series follow-ups** (the clock-driven animation itself landed 2026-10-08: `viz.variables` from the
  spatial manager, `lib/meshTimeSeries.js`, `MeshClock.js`, double-buffered `GltfLayers.js`, variables listed once in
  `VisibilityPropertyPanel.js`):
  - *Preload a window of time steps.* `GltfLayers.js` double-buffers (current + next), so playback waits for each
    ~7 MB file when the network is slow; a small cache of adjacent steps would smooth it.
  - *Time-step axis in the UI.* The Cesium timeline shows the range, but nothing labels the current time step in
    the Variables panel (the Legends panel does show it).
  - *Other visible meshes only change step when the clock-driving variable does* (deferred from the Copilot review
    of PR #17, 2026-11-10). `MeshClock.js` publishes `meshClockTime` only when the step index of the active
    variable changes. A second visible mesh on a different step grid (driver every 20 h, the other at 0/10/20 h)
    and its legend stay on a stale step until the driver crosses a boundary. Meshes that share the driver's steps,
    the usual case, are not affected. Options: publish when any visible series crosses a step, or have each
    `GltfLayer` derive its step from the clock itself.
  - *Clock hand-over comment in `VariablesPanel.js`* (review of the PR #17 fixes, 2026-11-10). The mount effect's
    comment says a hidden dataset takes the clock when it is revealed. That holds for `RealizationOutputTreeItem`,
    but `GISTreeItem` also mounts the panel and its reveal never calls `setActiveTimeSeries`. Harmless while GIS
    datasets are never time series glTF; correct the comment, or hand over the clock there too if that changes.
- **Detect inconsistent tRIBS mesh files before building Voronoi cells.** tRIBS's own output writer dumps
  `OUTFILENAME.nodes/.z` in internal list order while `.edges/.tri` keep the original ids (verified in tOutput.cpp,
  2026-10-08). Read as mesh input, every cell becomes a mesh-wide sliver (Cedar_Flats_Treated: 237 MB glb, 139 s).
  Our TIN workflows (xms `TRibsFileWriter`) are consistent and MeshBuilder does not touch the text files; the bad set
  came in an uploaded scenario. Plan: in `tRIBSMeshViz`, compare median triangle side to median nearest-node spacing
  (fixtures score 1.5-8.2, Cedar 233); above a threshold rebuild the triangulation with `scipy.spatial.Delaunay` for
  the bare TIN view (6 s, cells median 6.7 m) and raise a clear error for output datasets without a `_voi` file, since
  the output ids cannot be mapped to node rows. Recovering the id permutation without a `_voi` is possible via
  Delaunay/edge-graph isomorphism but was judged not worth it. Neither TIN workflow produces a `_voi`; only tRIBS runs do.

- **Selectable colour ramps follow-ups** (the client-side ramps landed 2026-10-15: `lib/colorRamps.js`,
  `getRampShader` in `GltfLayers.js`, selector + browser-drawn `GltfLegend` in `LegendCard.js`, ramp saved as the
  dataset attribute `color_ramp`, `min`/`max` per variable in `viz.variables`):
  - *Other users only see a saved ramp after reloading.* The consumer answers the requesting socket only
    (`BackendConsumer.send_action` never calls `group_send`), so a ramp change is not pushed to other open sessions.
    Live propagation needs a group event handler in `tethysapp/tribs/consumers/backend.py` and would change every
    action, so it was deferred.
  - *Old datasets have no `min`/`max`.* glTF datasets generated before 2026-10-15 recolour fine but their drawn
    legend has no tick labels until `viz` is rebuilt: run `tribs regenerate-viz` (landed 2026-10-29, see the README)
    on each deployment, e.g. `--dataset-type TRIBS_TIN --dataset-type TRIBS_OUT_TIME_INTEGRATED`. Production has
    not been regenerated yet.
  - *Default ramp as a texture.* The "Topo Atlas" default still uses the texture baked into the GLB, so its swatch in
    the selector is an approximation and its legend is the server PNG. Exposing the baked ramp's colours as a JS
    interpolator would let every ramp share one code path (and drop the PNG legend for glTF datasets entirely).

- **Split the three long glTF methods** (deferred from the tribs-adapter PR #12 review, 2026-11-10). `tRIBSMeshViz.to_gltf`
  (~108 lines, five levels deep) does extents, localization, geometry, the bare-mesh file, the per-variable files,
  the legends and the metadata in one body: extract a bare-mesh writer, a per-file/per-variable writer and a legend
  pass. `tRIBSMeshViz._assemble_gltf` (~140 lines) interleaves accessor, buffer-view and image layout with mesh
  construction: extract `_build_accessors`, `_build_buffer_views` and `_attach_image`. `TribsSpatialManager.
  create_tribs_tin_layer` finds the mesh file, filters output files, looks up the `_voi`, builds the legend labels
  and mutates the dataset: extract `_find_mesh_file` and `_build_variable_labels`. Behaviour-preserving refactors;
  the unit and intermediate tests cover the current behaviour.

- **Mesh layer and legend follow-ups from the PR #17 review** (2026-11-10; the full report listed these as M4 and
  minor items):
  - *Show a failed mesh load.* `GltfLayers.js` `handleHiddenError` only logs to the console and clears the hidden
    slot, so the mesh stays on the previous time step or variable while the clock and legend move on, with no
    retry until the step changes. The visible slot has no `onError` at all. Record the failure on the dataset or
    legend and give the visible slot a handler.
  - *Ramp shader cache is never released.* The module-level `rampShaders` cache in `GltfLayers.js` holds
    `CustomShader`/`TextureUniform` objects tied to the first WebGL context; they go stale if the `Viewer` is
    remounted in one page life. Scope the cache per viewer or destroy the shaders.
  - *A dataset without `viz.origin` renders nothing, silently* (`GltfLayers.js`, TODO only). Log a warning or flag
    the dataset.
  - *An unparseable time step pins playback.* `timestepIndexForTime` in `lib/meshTimeSeries.js` stops at the first
    step whose time it cannot parse, so playback stays on the last good step with no hint that the `viz` metadata
    is bad. Warn once.
  - *`LegendCard.js` is long.* About 145 lines with 7 props, and the legend image callback nests four deep to
    build the url. Split out the ramp selector and the legend images, and extract a `legendImageUrl` helper.

## Hidden output datasets and plot selection

Landed 2026-11-19 (FHMB III 1.1-3 feedback from ASU): the "Control File" and "Hydrograph Runoff Types File" output
datasets are hidden in the project editor (`HIDDEN_DATASET_TYPES` in `reactapp/constants/projectConstants.js`), and
opening a plot in a tilted view no longer zooms out. Deferred:

- **Skip the visualization of hidden output types.** The `.rft` dataset still gets a CZML layer and legend on every
  run, which nobody can show. Skip it in `TribsSpatialManager.create_layer_for_dataset` if the types stay hidden;
  `tribs regenerate-viz` only rebuilds datasets that already have a `viz`, so un-hiding later would then need a way
  to generate the missing ones.
- **Hidden types in the Model Control file selectors.** Unrestricted selectors in `TabContent.js` list every project
  dataset, including the hidden output types.
- **Plot opening in a tilted view.** Opening a plot from a tilted view replaces the view by one from overhead
  that frames the feature above the sheet (`revealAboveSheet`), because moving a tilted camera sideways lowers it,
  into the ground in a level view. Keeping the tilt would need the camera to be placed against real terrain
  (sampled at its destination and along the line of sight), not the globe's coarse height guess.

## Output variable labels and priorities

Landed 2026-10-30 (FHMB III 1.2/1.3): `tribs_adapter/common/output_variables.py` holds the scientist's sheet (qout,
mrf, integrated `_i`); the backend renders only priority/secondary variables of those kinds, labels them with
friendly names and display units in `viz.variables` and the timeseries responses, and the frontend groups secondary
variables under "More variables". Deferred:

- **Extend the sheet to the other output files.** Pixel, `.rft` and SDF station variables are not in the sheet, so
  they keep their raw names (plus the header unit token where there is one) and all stay visible. Once the scientist
  adds them, extend `OUTPUT_VARIABLES` and `KIND_BY_DATASET_TYPE`, then `tribs regenerate-viz` those types.
- **Confirm the combined time-dynamic variables with the scientist.** Snow water equivalent is shown as
  `IWE + LWE` and evapotranspiration as `ET` plus the snow losses (`SnSub`, `SnEvap`, `IntSub`), as the `_d` sheet
  asks (`DERIVED_VARIABLES` in `tribs_adapter/common/output_variables.py`). The snow losses are depths per met time
  step and `ET` is a rate, so they are divided by `METSTEP` to add them as mm/hr; that conversion is ours, not the
  sheet's (the input file template calls `ETISTEP` the snow time step; the two are both one hour by default). The other "do not display by itself" notes (heat fluxes under snow, canopy values per vegetated area)
  are not acted on.
- **Time-dynamic columns outside the sheet.** tRIBS builds other than v5.3.1 also write `Z`, `S`, `CAr`, `SWE`, `DU`,
  `SoilID` and `LUseID` in the `_d` files. They are offered under their column names, up front with the priority
  variables (the panel only tucks away the secondary tier); ask the scientist which to hide and how to label `SWE`.
- **Size of the time-dynamic visualization.** Every time step of every offered variable is a glTF file that repeats
  the whole mesh geometry (about 5.5 MB for an 18,000 cell mesh), and the mesh writer reads every output file and
  keeps every joined column in memory while it works. A run with many output times on a large mesh therefore
  takes gigabytes of disk and memory. Storing the geometry once with one small value array per time step would
  remove both costs.
- **Time-dynamic output of realizations run while it was off.** Realizations run between 2026-10-30 and the
  return of the dataset have no `_d` files in any collection and need to be run or uploaded again; there is no
  backfill command.
- **Snow variables when there is no snow.** `peakWE`, `cSnSub`, `cSnEvap` (priority) are all zero in snow-free
  runs; grey them out or drop to secondary when the range is 0..0 (the sheet asks for this).
- **Plot conveniences from the sheet.** Inverted y-axis for `MDGW` (depth to groundwater), log colour scale for
  `CAr` (contributing area) and `Ks`, and promoting `SCA`/`cMelt` to priority for snow-dominated basins (maybe a
  per-project setting).
- **Constant fields get a 0..1 legend.** When a glTF variable's `min` equals its `max` (every Salas soil moisture
  and runoff variable in the dry test run), the drawn legend falls back to ticks from 0.00 to 1.00, which reads as a
  real range. Show a single value (or "constant") instead, and consider greying the variable out in the picker.
- **Older mrf column names.** Older tRIBS builds wrote `MGW`, `Max`, `Min`, `%Sat`, `%Rain` (the salas fixtures);
  they are aliased in the table. If other historical spellings show up (`Aspct`-style), add aliases rather than
  fuzzy matching.
- **Post-upgrade regeneration job.** `tribs regenerate-viz` stays a manual step (see README). If regenerations
  become routine, add a version-gated Helm post-upgrade job in the wrapper repo.

- **Guard `get_output_file_units` against files without a units row** (deferred from the tribs-adapter PR #12 review,
  2026-11-10). `czml_converters.get_output_file_units` takes line two of an mrf/rft file as the units row. Every
  tRIBS mrf/rft we have has one, but a file without it would turn the first data row into "units" for variables the
  sheet does not know. Return `{}` (or skip the token) when a token parses as a number.

## App

- **Dev-only React root URL.** `reactapp/config/development.env` now sets `TETHYS_APP_ROOT_URL="/"` for the
  standalone-mode dev container. If the tribs app is also developed in multi-app mode, the dev container should write
  its own copy of that file (as the production Dockerfile does) instead of changing the shared one.

- **`tribs delete-datasets` follow-ups** (minor findings of the independent review of the PR #17 fixes, 2026-11-10):
  - *README wording on `--dry-run`.* "listed as skipped (also by `--dry-run`) and make the command exit with status
    1" reads as if a dry run exits 1 when datasets are skipped. A dry run always exits 0; say so, or make it exit 1.
  - *Unlink before deleting the files.* `delete_dataset` deletes the file collection before `unlink_references` and
    the commit. If unlinking fails, the rollback leaves a dataset that scenarios still refer to with no files.
    Drop the references first.
  - *List-valued `resource_id`.* `_drop_references` handles a `FileDatabasePath` whose `resource_id` is a list by
    assuming `file_collection_id` and `file_collection_paths` are lists of the same length, which the model does
    not guarantee, and leaves `path` unchanged. In a collection, an entry with a list of ids is removed whole.
    Nothing in the app or adapter writes list-valued ids today, so the branch is only reached by its unit test:
    either drop it (leave the card empty) or make the two cases consistent.
  - *Move the reference handling into tribs-adapter.* `_references` / `_drop_references` and the test helper encode
    the shape of the adapter's `FileDatabasePath` (scalar or list ids, what an empty card looks like). They belong
    next to `Scenario.unlink_dataset`, so a change to the model cannot silently break the command.
  - *One transaction model for the CLI tests.* `CommandSession` in `test_regenerate_viz_command.py` gives the
    command a savepoint per transaction, so a rollback after a commit does not undo the fixtures' rows on the
    shared test connection. The delete tests still use `session_maker()`. If more commands roll back after a
    commit, move it to `tests/integrated_tests/conftest.py` beside `session_maker`.

- **Plot sheet follow-ups from the PR #17 review** (2026-11-10). In `PlotlyPanel.js` the effect that requests a
  series nests four levels deep and the y-axis title update is written twice (in the effect's `applyTitles` and in
  `handleTimeseries`). Use early returns and one `setYAxisTitle` helper; the component body is also long enough
  to move the request and title logic into hooks.

- **Backend follow-ups from the PR #17 review** (2026-11-10):
  - *Timeseries file parsing* (`dataset_backend_handler.py`, mrf/rft handler). The header row drops empty cells
    with `x != ''` and the units row with `x.strip()`, so a blank units cell shifts every later unit onto the
    wrong column; a file with only a header raises `IndexError` where it used to give an empty series. Split both
    rows the same way and check the length. `extension` also starts as `None` and is only safe through the
    dataset type check above it: use a type-to-extension mapping.
  - *`info['factor']` is assumed numeric* in both timeseries handlers, including for pixel and rft variables the
    output variable table does not cover. Default it to 1.
  - *A repeated delete is reported as an error.* `ManageResourceDeleteMixin._handle_delete` returns
    `success: False` when the resource is already gone, although there is nothing left to do, and the delete
    thread closes its session only on the not-found path. Return success and close the session in the `finally`.
    Its docstring still documents a `resource` argument, and `delete_resource_artifacts` reads `self._Resource`
    where `_handle_delete` uses `get_resource_model()`.
  - *`upload_realization_exe.py` has no tests.* The upload now fails when no output files are found; neither that
    branch nor any other condor executable is covered. The guard also passes if `realization.init` ever links a
    non-output dataset: check for output types specifically.
  - *CLI helpers.* `make_spatial_manager` repeats the port parsing and engine setup of `init_command.py`, and
    both fall back to the default ports when `GEOSERVER_CLUSTER_PORTS` is set but malformed, the same as when it
    is unset. Have `init` call the helper, and fail on a malformed value. `parse_dataset_type` raises its
    `ValueError` without `from None`.
  - *The two dataset commands share a loop.* `regenerate_viz` and `delete_datasets` repeat the list, dry-run,
    per-dataset try and failure summary; a shared runner in `cli_helpers.py` would keep them from drifting (the
    selection is already shared).

- **Test follow-ups from the PR #17 review** (2026-11-10):
  - *Over-specified delete mixin tests* (`test_manage_resources_delete_mixin.py`).
    `test_delete_resource_artifacts_repairs_cwd_after_each_step` patches eight targets and asserts the exact call
    order, six `validate_cwd` calls included, so any reordering fails it with no behaviour change.
    `test__handle_delete_missing_resource` patches `tethys_apps.decorators.isinstance` with a list tied to how
    often the decorator calls it, and both use bare `MagicMock` sessions. Assert the response and the end state.
  - *CLI command tests* (`tests/integrated_tests/test_cli`). `mock_services`, `run()` and `MISSING_ID` are
    repeated in both files (move to a `conftest.py`); the GeoServer engine is an unspecced `MagicMock`; option
    sets are looped inside one test where `parametrize` would name the failing case; the parser tests chain
    several comparisons in one assert; failures are forced by patching internals instead of the GeoServer
    boundary.
  - *A test that cannot fail.* "should not call setCZMLLayer if the visibleCZMLObject is set to DO_NOT_SET_LAYER"
    in `VariablesPanel.test.js` clicks without `await`, so its assertion runs before the click is handled
    (older than PR #17, found by its review). The same file asserts `toHaveLength(47)` against a large fixture.
  - *Jest suites with loops and large tests.* Assertions inside `for` loops do not say which case failed
    (`colorRamps.test.js`, `SelectionFocus.test.js`, `Panel.test.js`, `MapToolbar.test.js`): use `it.each`.
    `GltfLayers.test.js` has tests with about eleven assertions that pin GLSL source fragments, sets
    `process.env.TETHYS_MEDIA_URL` without restoring it and never resets its module-level `mockModelProps`.
    `GraphicsWindow.test.js` still wraps assertions in `setTimeout`. `MeshClock.test.js` and
    `useLegendEntry.test.js` count calls to internal collaborators.

- **Changing a scenario's project leaves its datasets in the old project** (reported by Nathan, 2026-11-24).
  Editing a scenario and picking another project moves only the scenario: `ModifyTribsScenario` sets
  `resource.project`, and the setter in `tribs_adapter/resources/mixins/project_child_mixin.py` swaps the
  scenario's own parent. The datasets linked to it keep their old project, so they are missing from the new
  project's tree and still listed in the old one, and `Scenario.link_dataset` would now refuse them ("Dataset must
  belong to the same Project as the Scenario"). Realizations are probably affected the same way (read from the
  code, not reproduced): a realization takes its project from its scenario, so it follows the scenario, but its
  output datasets do not; and editing a realization to a scenario of another project (`ModifyTribsRealization`
  sets only `resource.scenario`, the selected project is not used) leaves its datasets behind too. Fix in the
  adapter: a move that takes the linked datasets (and the realizations' datasets) along, deciding first what to do
  with a dataset that another scenario of the old project also links to (copy it, or refuse the move).

- **Create the scenario and the realization from one upload** (requested by Nathan, 2026-11-24). A tRIBS archive
  with inputs and an `Output/` folder has to be uploaded twice today: once on the new scenario page (inputs) and
  once on the new realization page (outputs, with the scenario selected). Add a check box to each page that also
  processes the other half of the same archive:
  - *New scenario page:* "Also create a realization from the outputs in this archive". When checked, the
    realization is created under the new scenario after the scenario upload finishes.
  - *New realization page:* "Also create the scenario from the inputs in this archive". When checked, the scenario
    selector is not needed: the scenario is created first and the realization is put under it.
  To decide when it is built: the name of the second resource, what to do when the box is checked and the archive
  has no outputs (or no inputs), and whether the two Condor jobs (`upload_scenario_exe.py`,
  `upload_realization_exe.py`) are chained or merged into one.

- **Show the time controls only when a shown layer varies in time** (requested by Nathan, 2026-11-24). The Cesium
  animation widget and timeline are always visible and the clock always runs, also when nothing on the map has a
  time axis (for example only the Time-Integrated layer, which is now a single time step). Hide or disable both,
  and stop the clock, unless at least one visible layer has time-varying data: a glTF variable with more than one
  time step (`isTimeDynamic` in `reactapp/lib/meshTimeSeries.js`) or a CZML layer with a clock (Basin Averaged,
  Node Dynamic, Qout, station data). Bring them back when such a layer is shown.

- **Value layer follow-ups** (node, outlet and basin output colored in the browser, 2026-11-24):
  - *One owner for the Cesium clock.* Value layers and glTF meshes are played by `MeshClock` (the last selected
    variable drives it). CZML written with its colors (station data, and node/outlet/basin output not yet
    regenerated) still sets the viewer clock through Cesium's data source clock tracking when it loads, so the two
    can fight over the clock range. Turn off `automaticallyTrackDataSourceClocks` and give station data a time axis
    in `viz` like the others. (Since 2026-12-07 a station document loads when its layer is first shown, and
    `MeshClock` goes on from the time and speed it had when it takes the clock back.)
  - *Station data as a value layer.* A station layer is still one CZML document per variable with a color interval
    per time step: 137 MB each for the Cedar Flats stations (one point, 489,851 hourly intervals, pretty-printed),
    which freezes the page for about 4 s when the layer is shown or its variable is switched. Write it as a value
    layer like node, outlet and basin output (`generate_czml_for_sdf_station` in
    `tribs-adapter/tribs_adapter/common/czml_converters.py`); existing projects need the layer visualized again.
  - *Plot a selected station's record.* Clicking a station point selects it but opens no time-series plot: the plot
    panel is rendered only by realization output (`RealizationOutputTreeItem`), and the backend serves point series
    only for node and outlet output (`DATASET_GET_PIXEL_TIMESERIES`) and basin series. Add a series request for
    station (SDF/MDF) datasets and open the plot panel from the station's tree item.
  - *Unused legend drawing in `CZMLGenerator`.* Its PNG legend, legend factor and reversed-ramp code served the
    baked-color pixel/qout/mrf layers. Only station (SDF) layers use the generator now, without a legend: remove
    that code and its tests, or give station layers values files too.
  - *Size of values files for long runs.* A values file holds every row of every feature for one variable (a qout
    file every 3.75 minutes for a year is about 140,000 rows per point). They are fetched only for the selected
    variable, but a decimated copy for the map (the plot reads the file itself) would keep them small.
  - *Labels and priorities for Node Dynamic variables.* Still shown by header name, all 80 or so of them, until
    the scientists' list covers pixel output. Odd header columns of current tRIBS (`LngRadOut_W_m2A`,
    `VegFraction[]`) keep their raw names and get no units.
  - *A value layer regenerated while the page is open keeps its old values.* The values files and the feature
    document have the same urls after `tribs regenerate-viz`, and the browser caches them by url
    (`lib/layerValues.js`), so the new range arrives with the old values until the page is reloaded. Put a
    generation stamp in the urls.
  - *Scrubbing the timeline inside one clock step does not move the layers.* `MeshClock` publishes the time once
    per step of the variable that drives the clock; for long runs a value layer's clock step is its range divided
    by 500 (`MAX_CLOCK_STEPS`), so a layer can lag the timeline by that much until the next step. The legend
    always names the time of the row shown. The same holds for glTF meshes (see "Mesh time series follow-ups").
  - *Playback skips most rows of a long hourly series (revisit; found 2026-12-04 on the Cedar Flats benchmark).*
    A value layer is redrawn once per clock step with the one row at the step's start, so with 500 steps over a
    long run most rows are never drawn: about 9 of 10 hourly rows of a 5,248 h basin series, 49 of 50 at
    25,248 h. A storm shorter than a step shows only if it is raining when a step begins, so Basin Averaged
    precipitation, runoff and snowmelt look empty during playback whatever the color scale (OP #25041 covers the
    scale). The browser already holds every row, so a legend control could show, per step, the value at that
    instant, the maximum over the step or the mean over the step (rate variables defaulting to the maximum, with
    the legend saying which is shown); or the layer could be redrawn on every row, which matches the plot's time
    bar but lets storms flash by. No backend change is needed for either.
- **Limit how much an upload may unpack to** (deferred from the FHMB III 5.1.1 review, 2026-12-08). The upload
  endpoints (`tethysapp/tribs/uploads.py`) bound pieces per file, files per upload and piece size, but not the total
  size of an upload or what its zip files expand to, so a small zip can fill the workspace disk (a zip bomb). Only
  users with access to the project can upload. Add up `ZipInfo.file_size` in `check_zip_files` and refuse past a
  limit; the limit (and whether it is a setting) needs deciding. The websocket upload had the same gap.
- **Remove abandoned upload folders** (deferred from the FHMB III 5.1.1 review, 2026-12-08). An upload that fails
  (a damaged zip, a closed tab) leaves `<app workspace>/uploads/<project id>/<action id>/` behind; only DATASET_CREATE
  deletes its folder. Remove folders older than a day, for example from a periodic job or when a project is opened.
  The websocket upload left them behind too.
- **Show changes in the other open tabs** (requested by Nathan, 2026-12-09, from manual test 7 of PR #35).
  - *What's wrong:* the project editor's consumer joins a channel group per project (`project_editor_<id>`,
    `consumers/backend.py`) but sends every reply only to the socket that asked. So a dataset, scenario or workflow
    created, renamed or deleted in one tab doesn't appear in another tab, or for another user on the same project,
    until they reload. It has never worked; it isn't a regression.
  - *Fix:* also send the `*_DATA` and `*_DELETE` results to the group (`channel_layer.group_send`, plus a consumer
    handler that forwards them to its socket).
  - *Check:* the browser's handlers must cope with changes they didn't ask for (no pending action, no progress toast).
- **Rename workflow outputs whose name is taken** (GUI workflow test finding G.8, 2026-12-31).
  - *What's wrong:* an upload whose name is already in the project gets " (1)" added, but a workflow output does not.
    Running Prepare Parallelization twice on one TIN leaves two datasets named `CF1_trees_TIN1_flow_2procs.metis`,
    and the dataset pickers and the project tree can't tell them apart.
  - *Fix:* give workflow outputs the same unique-name rule as uploads when the dataset is created.

## Streamflow at interior nodes

Landed 2026-12 (FHMB III 1.1-3 Q, feedback from ASU): `OUTLETNODELIST` is chosen in Model Control and each interior
node's `.qout` is a point of the "Streamflow" layer, with the point named in the plot header. Deferred:

- **Pick the nodes in the app.** The node list is a file the user writes (count, then tRIBS node IDs) and uploads.
  Picking stream nodes on the map, or from the reaches, and writing the list from the selection would spare them
  looking IDs up in the Voronoi output.
- **Interior points on a renumbered mesh.** A point is drawn at the input mesh's node with the ID tRIBS wrote, as
  given. When tRIBS renumbers the mesh (every OPTMESHINPUT but 9), that is not the node the series is for; placing
  points from the output mesh is the output-mesh work (OP #25043).

## Model Control uploads (+ button)

Found with the Q2 fix (2026-12): a dataset uploaded with a file select's + button is now selected when it arrives,
and its Add dialog opens with the field's type. Deferred (independent review of that fix):

- **A cancelled Add leaves the field pending.** `projectObjectLocation` stays set when the Add dialog is cancelled,
  so a later upload from the project tree is recorded for that field (and selected in it the next time Model Control
  is open) and opens with that field's type preselected. Clear it when an Add dialog closes without submitting; the
  select then has to match uploads by their own `objectLocation` rather than the current location.
- **Move the upload tracking out of `SelectInput`.** Every `SelectInput` (enum dropdowns too) subscribes to
  `ProjectObjectContext` for logic only `FileSelect` needs. A `useSelectUploadedDataset(name, setValue)` hook called
  by `FileSelect` would keep it in one place.
