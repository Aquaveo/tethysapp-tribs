import asyncio
import logging
import os
import threading
import aioshutil
from pathlib import Path

import numpy as np

from tribs_adapter.resources import Dataset, Project
from tribs_adapter.common.node_timeseries import BASIN_TIME_COLUMN, NODE_TIME_COLUMN, pixel_files_by_node, \
    qout_files_by_point, read_basin_series, read_node_file
from tribs_adapter.common.output_variables import describe as describe_variable, kind_for_dataset_type, \
    split_unit_suffix
from tribs_adapter.resources.dataset import DatasetTypes
from ..backend_actions import BackendActions
from ..exc import LinkedDatasetError, ReportedError, UserError
from ...uploads import validate_uuid
from .resource_backend_handler import ResourceBackendHandler as RBH

log = logging.getLogger(__name__)

# Visualizations draw their legends with matplotlib's pyplot, which acts on one "current figure" for the whole process
# and is not thread-safe. Generate one at a time. Waiters queue on _VISUALIZATION_QUEUE, on the event loop, so they
# don't each hold a worker thread while they wait. _VISUALIZATION_LOCK also covers a worker still running after its
# handler was cancelled (e.g. the tab closed), which releases _VISUALIZATION_QUEUE.
_VISUALIZATION_QUEUE = asyncio.Lock()
_VISUALIZATION_LOCK = threading.Lock()


def _quoted_list(names):
    """``"A"``, ``"A" and "B"`` or ``"A", "B" and "C"``."""
    quoted = [f'"{name}"' for name in names]
    return quoted[0] if len(quoted) == 1 else f'{", ".join(quoted[:-1])} and {quoted[-1]}'


def linked_to_text(scenario_names, realization_names):
    """What a dataset is linked to, for a message: ``scenario "A" and realizations "B" and "C"``."""
    parts = []
    for kind, names in (('scenario', scenario_names), ('realization', realization_names)):
        if names:
            parts.append(f'{kind}{"s" if len(names) > 1 else ""} {_quoted_list(names)}')
    return ' and '.join(parts)


def visualization_hint(dataset_type):
    """What the user can check when the files of a dataset of ``dataset_type`` could not be visualized."""
    try:
        name = DatasetTypes(dataset_type).name
    except ValueError:  # it runs while a failure is cleaned up, so it must not fail itself
        name = ''
    if 'GEOTIFF' in name:
        return 'Check that each file is a GeoTIFF and that the spatial reference is correct.'
    if 'ASCII' in name:
        return 'Check that each file is an ESRI ASCII grid and that the spatial reference is correct.'
    if name == 'FEATURES_SHAPEFILE':
        return 'Check that the zip contains the shapefile\'s .shp, .shx, .dbf and .prj files.'
    if name == 'FEATURES_GEOJSON':
        return 'Check that the file is valid GeoJSON.'
    if name == 'TRIBS_TIN':
        return 'Check that the mesh files (nodes, edges, triangles, elevations and Voronoi cells) are complete and ' \
            'belong to the same mesh.'
    if name.startswith('TRIBS_OUT_'):
        return 'Check that the output files are complete and were written by this model\'s run.'
    return 'Check that the files are complete and match the dataset type chosen.'


def _plot_values(series):
    """The values of a series for a plot: a list with None where the file has no number (nan, inf), which JSON cannot
    carry."""
    values = np.asarray(series, dtype=float)
    plot_values = values.tolist()
    for index in np.flatnonzero(~np.isfinite(values)):
        plot_values[index] = None
    return plot_values


def _read_layer_file(read, path, **kwargs):
    """``read(path, **kwargs)``, with the reason a file can't be read (the adapter's plain one, naming only the file)
    for the user: retrying won't help, so the general message would not do."""
    try:
        return read(path, **kwargs)
    except ValueError as e:
        raise UserError(f'This layer\'s file could not be read: {e}') from e


def _read_point_series(collection_path, dataset_type, dataset_id, point_id, variable):
    """The times and the values of ``variable`` at a point of a node dynamic (pixel) or outlet (qout) dataset.

    Only files are read here, no database, so that it can run in a worker thread: the file of a long run takes long
    enough to read that the other users of the project editor would notice it on the event loop.
    """
    # The file of the point: a pixel file by the node ID it holds, a qout file by its name
    files = os.listdir(collection_path)
    if dataset_type == Dataset.DatasetTypes.TRIBS_OUT_PIXEL:
        point_files = [os.path.join(collection_path, f) for f in files if f.endswith('.pixel')]
        by_node, _ = pixel_files_by_node(point_files)  # a skipped file has no point on the map to ask for
        files_by_point = {str(node): path for node, path in by_node.items()}
    else:
        point_files = [os.path.join(collection_path, f) for f in files if f.endswith('.qout')]
        files_by_point, _ = qout_files_by_point(point_files)
    selected_point_file = files_by_point.get(str(point_id))
    if not selected_point_file:
        log.debug(f'Point file for point ID: "{point_id}" not found in dataset with ID: "{dataset_id}".')
        raise UserError(f'There is no time series for node {point_id} in this layer.')

    df = _read_layer_file(read_node_file, selected_point_file)
    if variable not in df.columns:
        log.debug(
            f'Variable "{variable}" not found in {os.path.basename(selected_point_file)} of dataset with '
            f'ID: "{dataset_id}".'
        )
        raise UserError(f'This layer has no "{variable}" series.')
    return df[NODE_TIME_COLUMN], df[variable]


def _read_basin_series(collection_path, dataset_type, dataset_id, variable, run_hours=None):
    """The times, the values and the units in the file of ``variable`` of a basin averaged (mrf or rft) dataset.
    Reads only files, as ``_read_point_series``. ``run_hours`` is the length of the run (see ``_run_hours``); when
    None it is read from the file name."""
    extension = '.mrf' if dataset_type == Dataset.DatasetTypes.TRIBS_OUT_MRF else '.rft'

    # The first file by name, as the map layer uses
    out_files = sorted(os.path.join(collection_path, f) for f in os.listdir(collection_path) if f.endswith(extension))
    selected_out_file = out_files[0] if out_files else None

    if not selected_out_file:
        log.debug(f'Output file not found in dataset with ID: "{dataset_id}".')
        raise UserError('This layer has no basin averaged output file.')

    # The series as the map layer shows it: without the rows tRIBS writes after the end of the run
    df, units = _read_layer_file(read_basin_series, selected_out_file, run_hours=run_hours)
    if variable not in df.columns:
        log.debug(
            f'Variable "{variable}" not found in {os.path.basename(selected_out_file)} of dataset with '
            f'ID: "{dataset_id}".'
        )
        raise UserError(f'This layer has no "{variable}" series.')
    return df[BASIN_TIME_COLUMN], df[variable], units.get(variable)


def _collection_path(session, dataset):
    return dataset.file_collection_client.path


def _run_hours(session, dataset):
    """The length in hours (RUNTIME) of the run that wrote an output dataset: that of its realization, as the map
    layer uses. None when the dataset has no realization with an input file."""
    realizations = dataset.linked_realizations
    if not realizations or realizations[0].input_file is None:
        return None
    return realizations[0].input_file.run_parameters.time_variables.RUNTIME


class DatasetBackendHandler(RBH):
    SEND_DATA_ACTION: BackendActions = BackendActions.DATASET_DATA
    UPDATABLE_PROPS: list[str] = ['name', 'description', 'attributes', 'public', 'status', 'dataset_type']
    READONLY_ATTRS = ['files', 'input_file', 'dataset_type', 'viz']

    @property
    def receiving_actions(self) -> dict[BackendActions, callable]:
        return {
            BackendActions.DATASET_CREATE: self.receive_create,
            BackendActions.DATASET_DATA: self.receive_data,
            BackendActions.DATASET_DELETE: self.receive_delete,
            BackendActions.DATASET_DUPLICATE: self.receive_duplicate,
            BackendActions.DATASET_GET_PIXEL_TIMESERIES: self.receive_czml_point_timeseries,
            BackendActions.DATASET_GET_MRF_OR_RFT_TIMESERIES: self.receive_mrf_or_rft_timeseries,
            BackendActions.DATASET_UPDATE: self.receive_update,
        }

    @RBH.action_handler
    async def receive_create(self, event, action, data, session):
        """Handle received create dataset messages."""
        project = await self.get_project(session)
        # The action id names the upload directory, so refuse anything but a UUID (e.g. "../..")
        action_id = validate_uuid(action.get('id'), 'action id')
        app_user = await self.get_app_user(session)

        # Locate files
        uploads_dir = await self.get_uploads_dir()
        action_uploads_dir = uploads_dir / action_id
        assert await action_uploads_dir.exists(
        ), f'Uploads directory for DATASET_CREATE action "{action_id}" does not exist.'
        items = [Path(f) async for f in action_uploads_dir.glob('*')]
        log.debug(f'Found {len(items)} files in action uploads directory: "{action_uploads_dir}"')

        def _new_dataset(
            session, project_id, app_user_class, app_user_id, name, description, dataset_type, srid, items, relative_to
        ):
            # Runs in a worker thread: copying the uploaded files into the file collection can take a while
            user = session.get(app_user_class, app_user_id) if app_user_id else None
            return Dataset.new(
                session=session,
                name=name,
                description=description,
                created_by=user.username if user else 'unknown',
                project=session.get(Project, project_id),
                dataset_type=dataset_type,
                srid=srid,
                items=items,
                relative_to=relative_to,
                organizations=user.organizations if user else [],
            ).id

        name = await self.make_unique(data.get('name'), Dataset, project)
        # Don't hold this session's transaction open while the worker copies files
        await session.commit()
        new_dataset_id = await self.run_in_worker(
            _new_dataset,
            project_id=project.id,
            app_user_class=type(app_user),
            app_user_id=app_user.id if app_user else None,
            name=name,
            description=data.get('description'),
            dataset_type=Dataset.DatasetTypes(data.get('dataset_type', 'UNKNOWN')),
            srid=data.get('srid'),
            items=items,
            relative_to=action_uploads_dir,
        )
        new_dataset = await self.get_dataset(session, new_dataset_id)

        # Clean-up action uploads directory
        log.debug(f'Cleaning up action uploads directory: "{action_uploads_dir}"')
        await aioshutil.rmtree(action_uploads_dir, ignore_errors=True)

        # Create viz
        await self._generate_visualization(session, action, new_dataset)

        log.debug(f'Created new dataset named: "{new_dataset.name}"')
        await self.send_data(session, new_dataset, action.get('id'))

    @RBH.action_handler
    async def receive_data(self, event, action, data, session):
        """Handle received get dataset messages."""
        dataset_id = data.get('id')
        dataset = await self.get_dataset(session, dataset_id)
        await self.send_data(session, dataset, action.get('id'))

    @RBH.action_handler
    async def receive_delete(self, event, action, data, session):
        """Handle received delete dataset messages."""
        dataset_id = data.get('id')
        log.debug(f'Deleting dataset with ID: "{dataset_id}"')
        dataset = await self.get_dataset(session, dataset_id)

        def _check_for_links(_, dataset):
            if dataset.linked_scenarios or dataset.linked_realizations:
                linked_to = linked_to_text(
                    [s.name for s in dataset.linked_scenarios], [r.name for r in dataset.linked_realizations]
                )
                raise LinkedDatasetError(
                    f'Dataset "{dataset.name}" cannot be deleted because it is linked to {linked_to}.', dataset
                )

        await session.run_sync(_check_for_links, dataset)
        await self.set_status(session, dataset, dataset.STATUS_DELETING)
        await self.send_processing_progress(
            session=session,
            for_action=action,
            dataset=dataset,
            status=dataset.STATUS_PROCESSING,
            message=f'Deleting dataset "{dataset.name}", please wait.',
        )
        await self._delete_dataset(session, dataset)
        await self.send_processing_progress(
            session=session,
            for_action=action,
            dataset=dataset,
            status=dataset.STATUS_COMPLETE,
            message=f'Deleted dataset "{dataset.name}".',
        )
        log.debug(f'Deleted dataset with ID: "{dataset_id}"')
        await self.send_action(BackendActions.DATASET_DELETE, {"id": str(dataset_id)})

    @RBH.action_handler
    async def receive_duplicate(self, event, action, data, session):
        """Handle received duplicate dataset messages."""
        dataset_id = data.get('id')
        log.debug(f'Duplicating dataset with ID: "{dataset_id}"')
        project = await self.get_project(session)
        og_dataset = await self.get_dataset(session, dataset_id)
        user = self.backend_consumer.scope.get('user')
        name = await self.make_unique(og_dataset.name, Dataset, project)

        def _duplicate_dataset(session, dataset_id, created_by, name):
            # Runs in a worker thread: duplicating copies all of the dataset's files
            return Dataset.duplicate(
                dataset=session.get(Dataset, dataset_id),
                created_by=created_by,
                name=name,
            ).id

        # Don't hold this session's transaction open while the worker copies files
        await session.commit()
        dup_dataset_id = await self.run_in_worker(
            _duplicate_dataset, og_dataset.id, user.username if user else 'unknown', name
        )
        dup_dataset = await self.get_dataset(session, dup_dataset_id)

        # Generate visualization
        await self._generate_visualization(session, action, dup_dataset)
        await self.send_data(session, dup_dataset, action.get('id'))

    @staticmethod
    def _describe_timeseries_variable(dataset, variable, file_units=None):
        """How to present a time series variable: ``{'label', 'units', 'tier', 'description', 'factor'}`` from the
        output variable table, or the raw name with the units of the file header for variables it does not cover.

        Args:
            dataset (Dataset): Dataset the variable belongs to (its type selects the variable table).
            variable (str): Layer name as the frontend knows it (``'Nwt_mm'``, ``'Qstrm_m3-s'`` or ``'MAP'``).
            file_units (str): Units of the variable from the mrf/rft units row, if any.
        """
        kind = kind_for_dataset_type(dataset.dataset_type)
        if dataset.dataset_type in (Dataset.DatasetTypes.TRIBS_OUT_PIXEL, Dataset.DatasetTypes.TRIBS_OUT_QOUT):
            base, unit_token = split_unit_suffix(variable)
            return describe_variable(kind, base, unit_token=unit_token)
        return describe_variable(kind, variable, file_units=file_units)

    @RBH.action_handler
    async def receive_czml_point_timeseries(self, event, action, data, session):
        """Handle received get timeseries messages."""
        dataset_id = data.get('id')
        point_id = data.get('point_id')
        variable = data.get('variable')
        dataset = await self.get_dataset(session, dataset_id)

        if dataset.dataset_type not in [Dataset.DatasetTypes.TRIBS_OUT_PIXEL, Dataset.DatasetTypes.TRIBS_OUT_QOUT]:
            raise UserError('Only node output and streamflow layers have time series at a point.')

        collection_path = await session.run_sync(_collection_path, dataset)
        time, variable_data = await asyncio.to_thread(
            _read_point_series, collection_path, dataset.dataset_type, dataset_id, point_id, variable
        )
        info = self._describe_timeseries_variable(dataset, variable)

        # The series for a plot, with values in display units and how to label it. What was asked for (dataset, point
        # and variable) is sent back so the frontend can tell which request a reply answers.
        await self.send_action(
            BackendActions.DATASET_GET_PIXEL_TIMESERIES, {
                'x': _plot_values(time),
                'y': _plot_values(variable_data * info['factor']),
                'dataset_id': str(dataset.id),
                'point_id': point_id,
                'name': variable,
                'label': info['label'],
                'units': info['units'],
            }
        )

    @RBH.action_handler
    async def receive_mrf_or_rft_timeseries(self, event, action, data, session):
        """Handle received get mrf/rft timeseries messages."""
        dataset_id = data.get('id')
        variable = data.get('variable')
        dataset = await self.get_dataset(session, dataset_id)

        if dataset.dataset_type not in [DatasetTypes.TRIBS_OUT_MRF, DatasetTypes.TRIBS_OUT_RFT]:
            raise UserError('Only basin averaged layers have basin averaged time series.')

        collection_path = await session.run_sync(_collection_path, dataset)
        run_hours = await session.run_sync(_run_hours, dataset)
        time, variable_data, file_units = await asyncio.to_thread(
            _read_basin_series, collection_path, dataset.dataset_type, dataset_id, variable, run_hours
        )
        info = self._describe_timeseries_variable(dataset, variable, file_units=file_units)

        # The series for a plot, with values in display units and how to label it. What was asked for (dataset and
        # variable) is sent back so the frontend can tell which request a reply answers.
        await self.send_action(
            BackendActions.DATASET_GET_MRF_OR_RFT_TIMESERIES, {
                'x': _plot_values(time),
                'y': _plot_values(variable_data * info['factor']),
                'dataset_id': str(dataset.id),
                'name': variable,
                'label': info['label'],
                'units': info['units'],
            }
        )

    @RBH.action_handler
    async def receive_update(self, event, action, data, session):
        """Handle received update dataset messages."""
        dataset_id = data.get('id')
        dataset = await self.get_dataset(session, dataset_id)
        log.debug(f'Updating dataset with ID: "{dataset.id}" with "{data}"')

        def _update_dataset(session, dataset, data):
            for prop, val in data.items():
                if prop not in self.UPDATABLE_PROPS:
                    continue
                if prop == 'attributes':
                    for attr, aval in val.items():
                        if attr in self.READONLY_ATTRS:
                            continue
                        dataset.set_attribute(attr, aval)
                elif prop == 'status':
                    if val not in dataset.valid_statuses():
                        log.warning(f'Invalid status "{val}" for Dataset with ID: "{dataset_id}", skipping...')
                        continue
                    dataset.set_status(status=val)
                else:
                    # Only set properties that exist on the dataset
                    if getattr(dataset, prop, self.PROP_DNE) != self.PROP_DNE:  # None is valid
                        log.debug(f'Setting property "{prop}" to "{val}"')
                        setattr(dataset, prop, val)
            session.commit()

        await session.run_sync(_update_dataset, dataset, data)

        log.debug(f'Successfully updated dataset with ID: "{dataset_id}"')
        await self.send_data(session, dataset, action.get('id'))

    async def send_processing_progress(self, session, for_action, dataset, status, message, details=None):
        """Send a processing progress message for the given dataset.

        Args:
            session (Session): SQLAlchemy session.
            for_action (dict): Action that processing progress update is for.
            dataset (Dataset): Dataset that is being processed.
            status (str): One of 'processing', 'success', 'error', or 'warning'.
            message (str): A user-friendly message to be displayed to the user.
            details (dict|str): Additional details about the processing progress.
        """
        # Send the progress update
        for_action_id = for_action.get('id')
        await self.send_action(
            BackendActions.DATASET_PROCESSING_PROGRESS, {
                'id': str(dataset.id),
                'progress':
                    {
                        'forActionId': str(for_action_id),
                        'status': status,
                        'message': message,
                        'details': details,
                    },
            }
        )

    async def _generate_visualization(self, session, action, dataset):
        """Generate visualization artifacts for the given dataset.

        Args:
            session (Session): SQLAlchemy session.
            action (dict): Action that triggered the visualization generation.
            dataset (Dataset): Dataset to generate visualization for.

        Raises:
            ReportedError: generating the visualization failed. The browser has been told, with the reason, and the
                dataset is deleted.
        """
        await self.set_status(session, dataset, dataset.STATUS_PROCESSING)
        await self.send_processing_progress(
            session=session,
            for_action=action,
            dataset=dataset,
            status=dataset.STATUS_PROCESSING,
            message=f'Generating visualization for "{dataset.name}", please wait.',
        )
        try:
            spatial_manager = await self.get_spatial_manager()

            def _generate(worker_session, dataset_id):
                # Runs in a worker thread: GeoServer requests and raster or mesh processing can take minutes
                with _VISUALIZATION_LOCK:
                    worker_session.get(Dataset, dataset_id).generate_visualization(worker_session, spatial_manager)

            # Wait for turn on the event loop, so a queued visualization doesn't hold a worker thread
            async with _VISUALIZATION_QUEUE:
                await self.run_in_worker(_generate, dataset.id)
            # Load what the worker saved (the viz attributes) before this session writes the dataset again
            await session.refresh(dataset)
            await self.set_status(session, dataset, dataset.STATUS_COMPLETE)
            await self.send_processing_progress(
                session=session,
                for_action=action,
                dataset=dataset,
                status=dataset.STATUS_COMPLETE,
                message=f'Finished generating visualization for "{dataset.name}".',
            )
        except Exception as e:
            # Remove dataset and file collection if viz creation fails. The user gets what to check (bad files are
            # the usual cause, but GeoServer can fail too); the error, a technical one with server paths, is logged
            # with the ReportedError raised from it.
            message = f'Couldn\'t add "{dataset.name}": its map layer could not be made.'
            await self.set_status(session, dataset, dataset.STATUS_ERROR)
            await self.send_processing_progress(
                session=session,
                for_action=action,
                dataset=dataset,
                status=dataset.STATUS_ERROR,
                message=message,
                details=visualization_hint(dataset.dataset_type),
            )
            await self._delete_dataset(session, dataset)
            raise ReportedError(message) from e

    async def _remove_visualization(self, session, dataset):
        # Clean up viz
        try:
            spatial_manager = await self.get_spatial_manager()

            def _remove(worker_session, dataset_id):
                # Runs in a worker thread: GeoServer requests, slowest when GeoServer is what just failed
                worker_session.get(Dataset, dataset_id).remove_visualization(worker_session, spatial_manager)

            await self.run_in_worker(_remove, dataset.id)
        except Exception as e:
            log.exception(f'Failed to remove visualization for dataset with ID: "{dataset.id}". {e}')

    async def _delete_dataset(self, session, dataset, delete_viz=True):
        """Delete the given dataset."""
        # Clean up viz
        if delete_viz:
            await self._remove_visualization(session, dataset)

        # Clean up file collection
        try:

            def _delete_file_collection(_):
                dataset.file_collection_client.delete()

            await session.run_sync(_delete_file_collection)
        except AttributeError as e:
            if "'NoneType' object has no attribute 'id'" in str(e):
                log.warning(f"File collection for dataset with ID: '{dataset.id}' was already deleted. Skipping...")
            else:
                raise e

        await session.delete(dataset)
        await session.commit()
